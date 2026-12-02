interface EdgeEnv {
  BFF_HOST?: string;
  // Local development only (see allowedOrigin). Set in .dev.vars, which
  // wrangler deploy does not upload.
  DEV_ALLOW_LOCALHOST_ORIGIN?: string;
}

// The Worker answers plain text and passes JSON through from the BFF: no
// response is a page, so nothing may load from it and nothing may frame it.
const API_CSP = "default-src 'none'; frame-ancestors 'none'";

function withSecurityHeaders(resp: Response): Response {
  const headers = new Headers(resp.headers);
  headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains; preload');
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Referrer-Policy', 'no-referrer-when-downgrade');
  headers.set('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
  headers.set('Content-Security-Policy', API_CSP);
  return new Response(resp.body, { status: resp.status, statusText: resp.statusText, headers });
}

// Methods proxied under /api/ (OPTIONS is the CORS preflight). Anything else
// gets a 405 and never reaches the BFF.
const PROXY_METHODS = ['GET', 'POST', 'HEAD', 'OPTIONS'];

// Browser origins allowed to read responses cross-origin: exact match on
// scheme, host and port. Any other origin gets no Access-Control-* header.
// Change it in a PR, not through the environment.
const ALLOWED_ORIGINS = new Set(['https://jpfigueredo.github.io']);

// Host names of `wrangler dev` (the Worker on this machine). URL.hostname
// keeps the brackets of an IPv6 address.
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

// http://localhost[:port], http://127.0.0.1[:port] or http://[::1][:port],
// written exactly as a browser sends it in Origin (no path, no trailing slash).
function isLoopbackOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    return url.protocol === 'http:' && LOOPBACK_HOSTS.has(url.hostname) && url.origin === origin;
  } catch {
    return false;
  }
}

// The request's Origin when it may read the response, else null.
// Localhost origins need both DEV_ALLOW_LOCALHOST_ORIGIN = "true" and the
// Worker itself being served on a loopback host, which only happens under
// `wrangler dev`: a deployed Worker ignores the flag even if it is set.
function allowedOrigin(request: Request, env: EdgeEnv): string | null {
  const origin = request.headers.get('Origin');
  if (origin === null) return null;
  if (ALLOWED_ORIGINS.has(origin)) return origin;
  if (
    env.DEV_ALLOW_LOCALHOST_ORIGIN === 'true' &&
    LOOPBACK_HOSTS.has(new URL(request.url).hostname) &&
    isLoopbackOrigin(origin)
  ) {
    return origin;
  }
  return null;
}

// The edge owns CORS: every Access-Control-* header (from the BFF too) is
// dropped, and only an allowed origin gets them back, with its own value.
// `Vary: Origin` always, so a cache never serves one origin's answer to
// another.
function setCors(headers: Headers, origin: string | null): void {
  for (const name of [...headers.keys()]) {
    if (name.startsWith('access-control-')) headers.delete(name);
  }
  const vary = headers.get('Vary');
  if (vary === null) {
    headers.set('Vary', 'Origin');
  } else if (!vary.split(',').some((t) => ['origin', '*'].includes(t.trim().toLowerCase()))) {
    headers.set('Vary', `${vary}, Origin`);
  }
  if (origin === null) return;
  headers.set('Access-Control-Allow-Origin', origin);
  headers.set('Access-Control-Allow-Methods', PROXY_METHODS.join(','));
  headers.set('Access-Control-Allow-Headers', 'Authorization,Content-Type');
}

// BFF paths the edge answers 404 for and never proxies. Matched the way
// Express 4 routes by default (any case, optional trailing slash), on the
// path as sent and percent-decoded, so no spelling of it reaches the BFF.
const BLOCKED_PATH = /^\/api\/echo\/?$/i;

function isBlockedPath(pathname: string): boolean {
  if (BLOCKED_PATH.test(pathname)) return true;
  try {
    return BLOCKED_PATH.test(decodeURIComponent(pathname));
  } catch {
    return false;
  }
}

// BFF_HOST must be a lowercase host name, optionally with a port. Anything
// else (scheme, path, credentials, upper case) is rejected, so the value
// never reaches the URL host setter unchecked.
const BFF_HOST_PATTERN = /^[a-z0-9.-]+(:\d{1,5})?$/;
// Placeholder values from wrangler.toml and the old fallback: not a BFF.
const PLACEHOLDER_HOSTS = new Set(['api.example.com', 'your-cloud-run-host']);

// The BFF origin (https://host[:port]), or null when BFF_HOST is missing,
// invalid or a placeholder.
function bffOrigin(bffHost: string | undefined): string | null {
  if (bffHost === undefined || !BFF_HOST_PATTERN.test(bffHost)) return null;
  const hostname = bffHost.split(':')[0];
  if (PLACEHOLDER_HOSTS.has(hostname)) return null;
  try {
    // Throws on a port above 65535. The host name must come back unchanged
    // (no normalisation, e.g. of numeric IPv4 forms).
    const origin = new URL(`https://${bffHost}`);
    return origin.hostname === hostname ? origin.origin : null;
  } catch {
    return null;
  }
}

function apiError(status: number, message: string, origin: string | null, extra: Record<string, string> = {}): Response {
  const headers = new Headers({ 'Content-Type': 'text/plain', ...extra });
  setCors(headers, origin);
  return withSecurityHeaders(new Response(message, { status, headers }));
}

// One log line per /api/ request. Allowlist: these fields are the only data
// ever logged. Never add headers, cookies, IP, user agent, query string, body
// or error messages (an upstream error can carry the URL and its query).
type ApiReason = 'ok' | 'bad_method' | 'not_found' | 'upstream_not_configured' | 'upstream_error';
interface ApiLog {
  method: string; // request method, or OTHER if it is not a known one
  path: string; // URL path; logged only if it is in API_ROUTES
  status: number; // status sent to the client
  reason: ApiReason;
  upstream_ms: number | null; // time to the BFF response headers; null if not called
}
// BFF routes logged by name. Any other /api/ path is logged as API_OTHER, so
// no attacker-chosen path text reaches the log. Update this list when the BFF
// gets a new route (services/bff-api).
const API_ROUTES = new Set(['/api/health', '/api/kafka-viz/state']);
const API_OTHER = '/api/:other';
const KNOWN_METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS', 'CONNECT', 'TRACE']);

function logApi(entry: ApiLog): void {
  const line: ApiLog = {
    method: KNOWN_METHODS.has(entry.method) ? entry.method : 'OTHER',
    path: API_ROUTES.has(entry.path) ? entry.path : API_OTHER,
    status: entry.status,
    reason: entry.reason,
    upstream_ms: entry.upstream_ms
  };
  console.log(JSON.stringify(line));
}

export default {
  async fetch(request: Request, env: EdgeEnv): Promise<Response> {
    const url = new URL(request.url);
    const corsOrigin = allowedOrigin(request, env);

    if (url.pathname.startsWith('/api/')) {
      const log = { method: request.method, path: url.pathname };
      if (!PROXY_METHODS.includes(request.method)) {
        logApi({ ...log, status: 405, reason: 'bad_method', upstream_ms: null });
        return apiError(405, 'method not allowed', corsOrigin, { Allow: PROXY_METHODS.join(', ') });
      }
      if (isBlockedPath(url.pathname)) {
        logApi({ ...log, status: 404, reason: 'not_found', upstream_ms: null });
        return apiError(404, 'not found', corsOrigin);
      }
      // Fail closed: no valid BFF_HOST, no request leaves the Worker.
      const origin = bffOrigin(env.BFF_HOST);
      if (origin === null) {
        logApi({ ...log, status: 503, reason: 'upstream_not_configured', upstream_ms: null });
        return apiError(503, 'upstream not configured', corsOrigin);
      }
      const target = new URL(url.pathname + url.search, origin);
      const started = Date.now();
      let proxied: Response;
      try {
        proxied = await fetch(new Request(target.toString(), request));
      } catch {
        // fetch() rejected: the BFF could not be reached.
        logApi({ ...log, status: 502, reason: 'upstream_error', upstream_ms: Date.now() - started });
        return apiError(502, 'bad gateway', corsOrigin);
      }
      const upstreamMs = Date.now() - started;
      const resp = new Response(proxied.body, proxied);
      setCors(resp.headers, corsOrigin);
      logApi({ ...log, status: resp.status, reason: 'ok', upstream_ms: upstreamMs });
      return withSecurityHeaders(resp);
    }

    if (request.method === 'OPTIONS') {
      const headers = new Headers();
      setCors(headers, corsOrigin);
      return new Response(null, { status: 204, headers });
    }

    return withSecurityHeaders(new Response('edge-proxy ok', { status: 200 }));
  }
} satisfies ExportedHandler<EdgeEnv>;
