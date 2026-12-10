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

// The BFF routes the edge proxies (services/bff-api), each with the methods
// the BFF serves on it. Allowlist: any other /api/ path answers 404 here and
// never reaches the BFF, whatever spelling the BFF's router would accept; a
// method not listed for the route answers 405 (with Allow). OPTIONS on a
// route is the CORS preflight: the edge answers it and does not proxy it.
// Paths are compared with the path as the Worker parsed it (dot segments
// resolved, percent-encoding kept), exactly. These are also the only paths
// logged by name; any other is logged as API_OTHER, so no attacker-chosen
// path text reaches the log. Add a route here when the BFF gets one that the
// site calls.
const API_ROUTES = new Map<string, readonly string[]>([
  ['/api/health', ['GET', 'HEAD']],
  ['/api/kafka-viz/state', ['GET', 'HEAD']]
]);

// Allow header of a route: its methods plus the preflight.
function allowHeader(methods: readonly string[]): string {
  return [...methods, 'OPTIONS'].join(', ');
}

// Methods the Worker answers itself outside /api/ (the status text).
const LOCAL_METHODS: readonly string[] = ['GET', 'HEAD'];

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
// another. Access-Control-Allow-Methods lists `methods` (the methods of the
// route that answers, none for a path that is not a route) plus OPTIONS, so a
// preflight never announces another route's methods.
function setCors(headers: Headers, origin: string | null, methods: readonly string[]): void {
  for (const name of [...headers.keys()]) {
    if (name.startsWith('access-control-')) headers.delete(name);
  }
  const vary = headers.get('Vary');
  if (vary === null) {
    headers.set('Vary', 'Origin');
  } else if (!vary.split(',').some((t) => ['origin', '*'].includes(t.trim().toLowerCase()))) {
    // `*` already means "varies on everything" (RFC 9110, 12.5.5), so it is
    // left alone instead of becoming `*, Origin`.
    headers.set('Vary', `${vary}, Origin`);
  }
  if (origin === null) return;
  headers.set('Access-Control-Allow-Origin', origin);
  headers.set('Access-Control-Allow-Methods', [...methods, 'OPTIONS'].join(','));
  headers.set('Access-Control-Allow-Headers', 'Authorization,Content-Type');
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

// Request headers that ask a server to run another method or path than the
// request line's: method override (Express method-override, ASP.NET and
// others) and URL rewrite (IIS, some PHP frameworks). The edge checked the
// request line's method and path, so the BFF never gets them. Headers match
// names in any case.
const OVERRIDE_HEADERS = [
  'X-HTTP-Method-Override',
  'X-HTTP-Method',
  'X-Method-Override',
  'X-Original-URL',
  'X-Rewrite-URL'
];

// The query parameter that asks a server to run another method (Express
// method-override, Rails, Laravel and others), compared lower case.
const METHOD_OVERRIDE_PARAM = '_method';

// Percent-decodes every %XX as one char code; never throws (a malformed or
// non-UTF-8 sequence stays as it is or becomes a non-ASCII char, which no
// ASCII key can match).
function decodeLoose(text: string): string {
  return text.replace(/%([0-9a-fA-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
}

// True when the query may carry a `_method` key for a parser. Pairs split on
// `&` or `;`, the key before the first `=`, percent-decoded, lower case. Then
// the key counts if any piece of it between `[`, `]` or `.` is `_method`:
// parsers disagree on brackets (qs reads `_method[]`, `_method[0]` and also
// `[_method]` as `_method`), so the check errs on refusing, and `a[_method]`
// is refused too. Empty value or no `=` still counts. A `+` in the key is a
// space to a parser, so it can never spell `_method` and is left as is.
function hasMethodOverrideParam(search: string): boolean {
  for (const pair of search.slice(1).split(/[&;]/)) {
    const key = decodeLoose(pair.split('=', 1)[0]).toLowerCase();
    if (key.split(/[[\].]/).includes(METHOD_OVERRIDE_PARAM)) return true;
  }
  return false;
}

// The request sent to the BFF: the client's method, headers and body, without
// the override headers. GET and HEAD go without a body: workerd hands the
// Worker a GET body and would forward it, a POST in disguise.
function upstreamRequest(target: URL, request: Request): Request {
  const bodyless = request.method === 'GET' || request.method === 'HEAD';
  const forwarded = bodyless
    ? new Request(target.toString(), { method: request.method, headers: request.headers, redirect: request.redirect })
    : new Request(target.toString(), request);
  for (const name of OVERRIDE_HEADERS) forwarded.headers.delete(name);
  return forwarded;
}

function apiError(
  status: number,
  message: string,
  origin: string | null,
  methods: readonly string[],
  extra: Record<string, string> = {}
): Response {
  const headers = new Headers({ 'Content-Type': 'text/plain', ...extra });
  setCors(headers, origin, methods);
  return withSecurityHeaders(new Response(message, { status, headers }));
}

// One log line per /api/ request. Allowlist: these fields are the only data
// ever logged. Never add headers, cookies, IP, user agent, query string, body
// or error messages (an upstream error can carry the URL and its query).
type ApiReason = 'ok' | 'preflight' | 'bad_method' | 'bad_query' | 'not_found' | 'upstream_not_configured' | 'upstream_error';
interface ApiLog {
  method: string; // request method, or OTHER if it is not a known one
  path: string; // URL path; logged only if it is in API_ROUTES
  status: number; // status sent to the client
  reason: ApiReason;
  upstream_ms: number | null; // time to the BFF response headers; null if not called
}
// Paths outside API_ROUTES are logged as this.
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
      const methods = API_ROUTES.get(url.pathname);
      if (methods === undefined) {
        logApi({ ...log, status: 404, reason: 'not_found', upstream_ms: null });
        return apiError(404, 'not found', corsOrigin, []);
      }
      if (request.method === 'OPTIONS') {
        logApi({ ...log, status: 204, reason: 'preflight', upstream_ms: null });
        const headers = new Headers({ Allow: allowHeader(methods) });
        setCors(headers, corsOrigin, methods);
        return withSecurityHeaders(new Response(null, { status: 204, headers }));
      }
      if (!methods.includes(request.method)) {
        logApi({ ...log, status: 405, reason: 'bad_method', upstream_ms: null });
        return apiError(405, 'method not allowed', corsOrigin, methods, { Allow: allowHeader(methods) });
      }
      // `_method` would make the BFF run another method than the one checked
      // above; refused rather than removed, so the URL sent is the one checked.
      if (hasMethodOverrideParam(url.search)) {
        logApi({ ...log, status: 400, reason: 'bad_query', upstream_ms: null });
        return apiError(400, 'bad request', corsOrigin, methods);
      }
      // Fail closed: no valid BFF_HOST, no request leaves the Worker.
      const origin = bffOrigin(env.BFF_HOST);
      if (origin === null) {
        logApi({ ...log, status: 503, reason: 'upstream_not_configured', upstream_ms: null });
        return apiError(503, 'upstream not configured', corsOrigin, methods);
      }
      const target = new URL(url.pathname + url.search, origin);
      const started = Date.now();
      let proxied: Response;
      try {
        proxied = await fetch(upstreamRequest(target, request));
      } catch {
        // fetch() rejected: the BFF could not be reached.
        logApi({ ...log, status: 502, reason: 'upstream_error', upstream_ms: Date.now() - started });
        return apiError(502, 'bad gateway', corsOrigin, methods);
      }
      const upstreamMs = Date.now() - started;
      const resp = new Response(proxied.body, proxied);
      setCors(resp.headers, corsOrigin, methods);
      logApi({ ...log, status: resp.status, reason: 'ok', upstream_ms: upstreamMs });
      return withSecurityHeaders(resp);
    }

    if (request.method === 'OPTIONS') {
      const headers = new Headers();
      setCors(headers, corsOrigin, LOCAL_METHODS);
      return withSecurityHeaders(new Response(null, { status: 204, headers }));
    }

    return withSecurityHeaders(new Response('edge-proxy ok', { status: 200 }));
  }
} satisfies ExportedHandler<EdgeEnv>;
