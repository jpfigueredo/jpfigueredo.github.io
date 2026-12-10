// Tests of the edge-proxy Worker, run in workerd through Miniflare.
//
// - The Worker is bundled the way it is deployed (`wrangler deploy --dry-run`)
//   into a temp dir, so these tests run the same JavaScript as production.
// - Miniflare and workerd are the versions wrangler itself depends on (resolved
//   from wrangler's own package), so no extra dependency and no version drift.
// - No network: every fetch the Worker makes goes to `fakeBff` or
//   `droppingBff` below (Miniflare outboundService, in this process). The BFF
//   host used here (`bff.test`) is never resolved.
// - Every Miniflare instance is disposed in `after`, so no workerd process is
//   left behind.
import { after, before, describe, mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const pkgDir = dirname(dirname(fileURLToPath(import.meta.url)));
const wranglerPkgJson = createRequire(join(pkgDir, 'package.json')).resolve('wrangler/package.json');
const wranglerBin = join(dirname(wranglerPkgJson), 'bin', 'wrangler.js');
const { Miniflare } = await import(
  pathToFileURL(createRequire(wranglerPkgJson).resolve('miniflare')).href
);

const compatibilityDate = readFileSync(join(pkgDir, 'wrangler.toml'), 'utf8').match(
  /^compatibility_date\s*=\s*"([^"]+)"/m,
)?.[1];
assert.ok(compatibilityDate, 'compatibility_date not found in wrangler.toml');

const SECURITY_HEADERS = {
  'strict-transport-security': 'max-age=31536000; includeSubDomains; preload',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer-when-downgrade',
  'permissions-policy': 'geolocation=(), microphone=(), camera=()',
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
};
// The one production origin allowed to read /api/ responses cross-origin.
const SITE = 'https://jpfigueredo.github.io';
// CORS headers a request from SITE gets back.
const CORS_HEADERS = {
  'access-control-allow-origin': SITE,
  'access-control-allow-methods': 'GET,HEAD,OPTIONS',
  'access-control-allow-headers': 'Authorization,Content-Type',
};
const FROM_SITE = { Origin: SITE };
// Origins that must never get Access-Control-Allow-Origin in production.
const REFUSED_ORIGINS = [
  'https://evil.github.io',
  'https://github.io',
  'http://jpfigueredo.github.io',
  'https://evil.jpfigueredo.github.io',
  'https://jpfigueredo.github.io.evil.test',
  'https://jpfigueredo.github.io:8443',
  'https://JPFIGUEREDO.github.io',
  'https://jpfigueredo.github.io/',
  'null',
  '*',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
];

function assertHeaders(res, expected) {
  for (const [name, value] of Object.entries(expected)) {
    assert.equal(res.headers.get(name), value, `header ${name}`);
  }
}
// No CORS grant at all: no Access-Control-* header, and `Vary: Origin`.
function assertNoCors(res) {
  const cors = [...res.headers.keys()].filter((name) => name.startsWith('access-control-'));
  assert.deepEqual(cors, [], 'no Access-Control-* header');
  assertVaryOrigin(res);
}
// `Vary` lists Origin exactly once.
function assertVaryOrigin(res) {
  const tokens = (res.headers.get('vary') ?? '').split(',').map((t) => t.trim().toLowerCase());
  assert.equal(tokens.filter((t) => t === 'origin').length, 1, `Vary: ${res.headers.get('vary')}`);
}

// Fake BFF (Miniflare `fetcher` outbound service: gets the exact Request the
// Worker fetched). Records what reached it. The edge proxies only the BFF
// routes, so the answer is picked with `?fake=` on one of them.
// `upstream` is one array shared by every test (reset in `call`), so the tests
// must run one at a time: do not turn on `concurrency` in this file.
const upstream = [];
async function fakeBff(req) {
  const url = new URL(req.url);
  const body = req.method === 'GET' || req.method === 'HEAD' ? '' : await req.text();
  upstream.push({ method: req.method, url: req.url, headers: Object.fromEntries(req.headers), body });
  const fake = url.searchParams.get('fake');
  if (fake === 'err') {
    return new Response('nope', { status: 503, statusText: 'Busy', headers: { 'Retry-After': '5' } });
  }
  if (fake === 'cors') {
    return new Response('c', {
      headers: { 'Access-Control-Allow-Origin': 'https://only.me', 'X-Frame-Options': 'DENY', 'Set-Cookie': 'a=1' },
    });
  }
  if (fake === 'vary') {
    return new Response('v', { headers: { Vary: 'Accept-Encoding' } });
  }
  if (fake === 'vary-star') {
    return new Response('v', { headers: { Vary: '*' } });
  }
  if (fake === 'vary-origin') {
    return new Response('v', {
      headers: { Vary: 'Origin', 'Access-Control-Allow-Origin': 'https://evil.github.io', 'Access-Control-Allow-Credentials': 'true' },
    });
  }
  if (fake === 'redirect') {
    return new Response(null, { status: 302, headers: { Location: 'https://elsewhere.test/x' } });
  }
  return new Response(JSON.stringify({ path: url.pathname + url.search, method: req.method, len: body.length }), {
    headers: { 'Content-Type': 'application/json', 'X-Upstream': 'bff' },
  });
}

// Lines the Worker wrote with console.* (Miniflare structured logs), for
// every instance; reset in `call`, like `upstream`.
const logs = [];
// The one JSON log line of an /api/ request. Logs reach Node from workerd's
// stdout after the response, so wait for it.
async function apiLog() {
  const deadline = Date.now() + 5000;
  for (;;) {
    const line = logs.find((l) => l.message.startsWith('{'));
    if (line) return JSON.parse(line.message);
    assert.ok(Date.now() < deadline, `no /api/ log line; got ${JSON.stringify(logs)}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
// Lets late log lines arrive before a test greps all of them.
const settleLogs = () => new Promise((resolve) => setTimeout(resolve, 200));
const API_LOG_FIELDS = ['method', 'path', 'status', 'reason', 'upstream_ms'];
function assertApiLog(log, expected) {
  assert.deepEqual(Object.keys(log), API_LOG_FIELDS);
  for (const [name, value] of Object.entries(expected)) assert.equal(log[name], value, `log field ${name}`);
}
// Marked values for the credential test: none may reach a log.
const MARK = 'SECRET';

// BFF that is down: it drops every connection, so the Worker's fetch()
// rejects (a `fetcher` that throws would still answer with a 500 response).
function droppingBff(req) {
  upstream.push({ method: req.method, url: `(dropped) ${req.headers.host}${req.url}` });
  req.socket.destroy();
}

// BFF as a plain Node HTTP handler (Miniflare `node-handler`): it sees the
// request as the Worker sent it on the wire, body and framing headers
// included. `fakeBff` gets a Request rebuilt by undici, which would hide a GET
// body by dropping it on its own.
function wireBff(req, res) {
  let body = '';
  req.setEncoding('latin1');
  req.on('data', (chunk) => (body += chunk));
  req.on('end', () => {
    upstream.push({ method: req.method, url: req.url, headers: req.headers, body });
    res.end('ok');
  });
}

let outDir;
let script;
const instances = [];

function startWorker(bffHost, outboundService = { type: 'fetcher', handler: fakeBff }, vars = {}, code = script) {
  const env = bffHost === undefined ? {} : { BFF_HOST: { type: 'text', value: bffHost } };
  for (const [name, value] of Object.entries(vars)) env[name] = { type: 'text', value };
  const mf = new Miniflare({
    handleStructuredLogs: (log) => logs.push(log),
    workers: [
      {
        config: {
          name: 'edge-proxy',
          compatibilityDate,
          manifest: { mainModule: 'index.js', modules: { 'index.js': { type: 'esm', contents: code } } },
          env,
        },
        dev: { outboundService },
      },
    ],
  });
  instances.push(mf);
  return mf;
}

// One request; returns the response (body read) and what reached the BFF.
// `base` is the URL the Worker is served on (edge.test stands for production).
async function call(mf, path, init = {}, base = 'http://edge.test') {
  upstream.length = 0;
  logs.length = 0;
  const res = await mf.dispatchFetch(`${base}${path}`, init);
  const text = await res.text();
  return { res, text, upstream: [...upstream] };
}

// One raw HTTP/1.1 request, so the request-target reaches workerd exactly as
// written (fetch() in Node would normalise it first). `rest` is sent after the
// fixed headers: more header lines, the blank line and a body (fetch() in
// Node refuses a GET or HEAD with a body). Returns the status and what reached
// the BFF.
async function rawRequest(mf, method, target, rest = '\r\n') {
  upstream.length = 0;
  logs.length = 0;
  const port = Number(new URL(await mf.ready).port);
  const reply = await new Promise((resolve, reject) => {
    const socket = connect(port, '127.0.0.1');
    let buf = '';
    socket.setEncoding('latin1');
    socket.on('data', (chunk) => (buf += chunk));
    socket.on('end', () => resolve(buf));
    socket.on('error', reject);
    socket.write(`${method} ${target} HTTP/1.1\r\nHost: edge.test\r\nConnection: close\r\n${rest}`);
  });
  return { status: Number(reply.split('\r\n')[0].split(' ')[1]), upstream: [...upstream] };
}
const rawGet = (mf, target, rest) => rawRequest(mf, 'GET', target, rest);

before(() => {
  outDir = mkdtempSync(join(tmpdir(), 'edge-proxy-test-'));
  execFileSync(process.execPath, [wranglerBin, 'deploy', '--dry-run', '--outdir', outDir], {
    cwd: pkgDir,
    env: { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' },
    stdio: ['ignore', 'ignore', 'inherit'],
    timeout: 120_000,
  });
  script = readFileSync(join(outDir, 'index.js'), 'utf8');
});

after(async () => {
  await Promise.all(instances.map((mf) => mf.dispose()));
  if (outDir) rmSync(outDir, { recursive: true, force: true });
});

describe('outside /api/ (BFF_HOST set)', () => {
  let mf;
  before(() => {
    mf = startWorker('bff.test');
  });

  test('GET / answers locally with the security headers', async () => {
    const { res, text, upstream } = await call(mf, '/', { headers: FROM_SITE });
    assert.equal(res.status, 200);
    // Only /api/ requests are logged (nothing is waited for here, so this
    // only catches a log that arrives with the response).
    assert.deepEqual(logs, []);
    assert.equal(text, 'edge-proxy ok');
    assertHeaders(res, SECURITY_HEADERS);
    assert.equal(res.headers.get('access-control-allow-origin'), null);
    assert.deepEqual(upstream, []);
  });

  test('HEAD / has no body and does not reach the BFF', async () => {
    const { res, text, upstream } = await call(mf, '/', { method: 'HEAD' });
    assert.equal(res.status, 200);
    assert.equal(text, '');
    assertHeaders(res, SECURITY_HEADERS);
    assert.deepEqual(upstream, []);
  });

  test('POST / is not proxied', async () => {
    const { res, text, upstream } = await call(mf, '/', { method: 'POST', body: 'x' });
    assert.equal(res.status, 200);
    assert.equal(text, 'edge-proxy ok');
    assert.deepEqual(upstream, []);
  });

  test('CORS preflight outside /api/ answers 204 with the CORS headers', async () => {
    const { res, text, upstream } = await call(mf, '/', {
      method: 'OPTIONS',
      headers: { ...FROM_SITE, 'Access-Control-Request-Method': 'POST' },
    });
    assert.equal(res.status, 204);
    assert.equal(text, '');
    assertHeaders(res, { ...CORS_HEADERS, ...SECURITY_HEADERS });
    assertVaryOrigin(res);
    assert.deepEqual(upstream, []);
  });

  for (const origin of ['https://evil.github.io', 'https://github.io']) {
    test(`CORS preflight outside /api/ from ${origin} gets no CORS grant`, async () => {
      const { res, upstream } = await call(mf, '/', {
        method: 'OPTIONS',
        headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' },
      });
      assert.equal(res.status, 204);
      assertNoCors(res);
      assertHeaders(res, SECURITY_HEADERS);
      assert.deepEqual(upstream, []);
    });
  }

  for (const path of ['/api', '/apix', '/API/x']) {
    test(`${path} is not proxied (only the /api/ prefix is)`, async () => {
      const { res, text, upstream } = await call(mf, path);
      assert.equal(res.status, 200);
      assert.equal(text, 'edge-proxy ok');
      assert.deepEqual(upstream, []);
    });
  }
});

describe('proxy to the BFF (BFF_HOST set)', () => {
  let mf;
  before(() => {
    mf = startWorker('bff.test');
  });

  test('GET keeps path and query, switches to https on BFF_HOST', async () => {
    const { res, text, upstream } = await call(mf, '/api/health?q=1&r=%C3%A7');
    assert.equal(res.status, 200);
    assert.deepEqual(JSON.parse(text), { path: '/api/health?q=1&r=%C3%A7', method: 'GET', len: 0 });
    assert.equal(upstream.length, 1);
    assert.equal(upstream[0].method, 'GET');
    assert.equal(upstream[0].url, 'https://bff.test/api/health?q=1&r=%C3%A7');
    assert.equal(res.headers.get('x-upstream'), 'bff');
    assert.equal(res.headers.get('content-type'), 'application/json');
  });

  test('logs method, path without query, status, reason and upstream time, and no credentials', async () => {
    const { res } = await call(mf, `/api/kafka-viz/state?token=${MARK}456`, {
      headers: {
        Authorization: `Bearer ${MARK}123`,
        Cookie: `session=${MARK}789`,
        'User-Agent': `${MARK}-UA`,
        'X-Forwarded-For': '203.0.113.7',
      },
    });
    assert.equal(res.status, 200);
    const log = await apiLog();
    assertApiLog(log, { method: 'GET', path: '/api/kafka-viz/state', status: 200, reason: 'ok' });
    assert.equal(typeof log.upstream_ms, 'number');
    assert.ok(log.upstream_ms >= 0);
    await settleLogs();
    const all = JSON.stringify(logs);
    assert.ok(!all.includes(MARK), `a marked value reached the log: ${all}`);
    assert.ok(!all.includes('203.0.113.7'), `the client IP reached the log: ${all}`);
  });

  test('a BFF error status is logged as the final status', async () => {
    await call(mf, '/api/health?fake=err');
    assertApiLog(await apiLog(), { method: 'GET', path: '/api/health', status: 503, reason: 'ok' });
  });

  test('a path outside the BFF routes is logged as /api/:other', async () => {
    const { res, upstream } = await call(mf, `/api/x/${MARK}999/y`);
    assert.equal(res.status, 404);
    assert.deepEqual(upstream, []);
    assertApiLog(await apiLog(), { method: 'GET', path: '/api/:other', status: 404, reason: 'not_found', upstream_ms: null });
    await settleLogs();
    const all = JSON.stringify(logs);
    assert.ok(!all.includes(MARK), `a marked value reached the log: ${all}`);
  });

  for (const route of ['/api/health', '/api/kafka-viz/state']) {
    test(`the BFF route ${route} is logged by name`, async () => {
      await call(mf, route);
      assertApiLog(await apiLog(), { method: 'GET', path: route, status: 200, reason: 'ok' });
    });
  }

  test('proxied response gets the CORS and security headers', async () => {
    const { res } = await call(mf, '/api/health', { headers: FROM_SITE });
    assertHeaders(res, { ...CORS_HEADERS, ...SECURITY_HEADERS });
    assertVaryOrigin(res);
  });

  test('non-ASCII path outside the BFF routes answers 404', async () => {
    const { res, upstream } = await call(mf, '/api/ação/\u{1F600}');
    assert.equal(res.status, 404);
    assert.deepEqual(upstream, []);
  });

  test('GET forwards Authorization and Cookie', async () => {
    const { res, upstream } = await call(mf, '/api/kafka-viz/state', {
      headers: { Authorization: 'Bearer t', Cookie: 'k=v' },
    });
    assert.equal(res.status, 200);
    assert.equal(upstream.length, 1);
    assert.equal(upstream[0].method, 'GET');
    assert.equal(upstream[0].headers.authorization, 'Bearer t');
    assert.equal(upstream[0].headers.cookie, 'k=v');
  });

  test('method-override headers never reach the BFF, in any case', async () => {
    const { res, upstream } = await call(mf, '/api/health', {
      headers: {
        'X-HTTP-Method-Override': 'DELETE',
        'x-http-method': 'PUT',
        'X-METHOD-OVERRIDE': 'PATCH',
        Authorization: 'Bearer t',
      },
    });
    assert.equal(res.status, 200);
    assert.equal(upstream.length, 1);
    assert.equal(upstream[0].method, 'GET');
    for (const name of ['x-http-method-override', 'x-http-method', 'x-method-override']) {
      assert.equal(upstream[0].headers[name], undefined, `${name} reached the BFF`);
    }
    assert.equal(upstream[0].headers.authorization, 'Bearer t');
  });

  for (const route of ['/api/health', '/api/kafka-viz/state']) {
    test(`preflight on ${route} is answered by the edge, not proxied`, async () => {
      const { res, text, upstream } = await call(mf, route, {
        method: 'OPTIONS',
        headers: { ...FROM_SITE, 'Access-Control-Request-Method': 'GET' },
      });
      assert.equal(res.status, 204);
      assert.equal(text, '');
      assert.deepEqual(upstream, []);
      assert.equal(res.headers.get('allow'), 'GET, HEAD, OPTIONS');
      assertHeaders(res, { ...CORS_HEADERS, ...SECURITY_HEADERS });
      assertVaryOrigin(res);
      assertApiLog(await apiLog(), { method: 'OPTIONS', path: route, status: 204, reason: 'preflight', upstream_ms: null });
    });
  }

  test('preflight under /api/ from another origin gets no CORS grant', async () => {
    const { res, upstream } = await call(mf, '/api/kafka-viz/state', {
      method: 'OPTIONS',
      headers: { Origin: 'https://evil.github.io', 'Access-Control-Request-Method': 'GET' },
    });
    assert.equal(res.status, 204);
    assert.deepEqual(upstream, []);
    assertNoCors(res);
  });

  test('BFF error status, status text and headers pass through', async () => {
    const { res, text } = await call(mf, '/api/health?fake=err', { headers: FROM_SITE });
    assert.equal(res.status, 503);
    assert.equal(res.statusText, 'Busy');
    assert.equal(res.headers.get('retry-after'), '5');
    assert.equal(text, 'nope');
    assertHeaders(res, CORS_HEADERS);
  });

  test('BFF CORS and frame headers are overwritten, other headers kept', async () => {
    const { res } = await call(mf, '/api/health?fake=cors', { headers: FROM_SITE });
    assertHeaders(res, { ...CORS_HEADERS, ...SECURITY_HEADERS });
    assert.equal(res.headers.get('set-cookie'), 'a=1');
  });

  test('HEAD is proxied', async () => {
    const { res, text, upstream } = await call(mf, '/api/health', { method: 'HEAD' });
    assert.equal(res.status, 200);
    assert.equal(text, '');
    assert.equal(upstream.length, 1);
    assert.equal(upstream[0].method, 'HEAD');
  });

  // Both BFF routes are GET (and HEAD) only.
  for (const route of ['/api/health', '/api/kafka-viz/state']) {
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH', 'PROPFIND']) {
      test(`${method} ${route} gets 405 with Allow and never reaches the BFF`, async () => {
        const { res, upstream } = await call(mf, route, {
          method,
          body: method === 'DELETE' ? undefined : 'p',
          headers: FROM_SITE,
        });
        assert.equal(res.status, 405);
        assert.equal(res.headers.get('allow'), 'GET, HEAD, OPTIONS');
        assertHeaders(res, { ...CORS_HEADERS, ...SECURITY_HEADERS });
        assertVaryOrigin(res);
        assert.deepEqual(upstream, []);
        assertApiLog(await apiLog(), {
          method: method === 'PROPFIND' ? 'OTHER' : method,
          path: route,
          status: 405,
          reason: 'bad_method',
          upstream_ms: null,
        });
      });
    }
  }

  test('BFF redirect is returned, not followed', async () => {
    const { res, upstream } = await call(mf, '/api/health?fake=redirect', { redirect: 'manual' });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), 'https://elsewhere.test/x');
    assert.equal(upstream.length, 1);
  });
});

describe('CORS: one exact origin (BFF_HOST set)', () => {
  let mf;
  before(() => {
    mf = startWorker('bff.test');
  });

  test(`${SITE} gets its own origin back, with Vary: Origin`, async () => {
    const { res, upstream } = await call(mf, '/api/health', { headers: FROM_SITE });
    assert.equal(res.status, 200);
    assertHeaders(res, CORS_HEADERS);
    assertVaryOrigin(res);
    assert.equal(res.headers.get('access-control-allow-credentials'), null);
    assert.equal(upstream.length, 1);
  });

  for (const origin of REFUSED_ORIGINS) {
    test(`${origin} gets no CORS grant (the request is still proxied)`, async () => {
      const { res, upstream } = await call(mf, '/api/health', { headers: { Origin: origin } });
      assert.equal(res.status, 200);
      assertNoCors(res);
      assert.equal(upstream.length, 1);
    });
  }

  test('no Origin header: no CORS grant, Vary: Origin', async () => {
    const { res } = await call(mf, '/api/health');
    assertNoCors(res);
  });

  test('every Access-Control-* header from the BFF is dropped', async () => {
    const { res } = await call(mf, '/api/health?fake=vary-origin', { headers: { Origin: 'https://evil.github.io' } });
    assertNoCors(res);
  });

  test(`Access-Control-Allow-Credentials from the BFF is dropped for ${SITE} too`, async () => {
    const { res, upstream } = await call(mf, '/api/health?fake=vary-origin', { headers: FROM_SITE });
    assert.equal(upstream.length, 1);
    assertHeaders(res, CORS_HEADERS);
    assert.equal(res.headers.get('access-control-allow-credentials'), null);
  });

  test('Vary from the BFF is kept and Origin is added once', async () => {
    const { res } = await call(mf, '/api/health?fake=vary', { headers: FROM_SITE });
    assert.equal(res.headers.get('vary'), 'Accept-Encoding, Origin');
    const again = await call(mf, '/api/health?fake=vary-origin', { headers: FROM_SITE });
    assert.equal(again.res.headers.get('vary'), 'Origin');
    assertHeaders(again.res, CORS_HEADERS);
  });

  test('Vary: * from the BFF stays * (it already covers Origin)', async () => {
    const { res } = await call(mf, '/api/health?fake=vary-star', { headers: FROM_SITE });
    assert.equal(res.headers.get('vary'), '*');
    assertHeaders(res, CORS_HEADERS);
  });

  test('an error answered by the edge (405) follows the same rule', async () => {
    const { res } = await call(mf, '/api/health', { method: 'PUT', body: 'p', headers: { Origin: 'https://github.io' } });
    assert.equal(res.status, 405);
    assertNoCors(res);
  });

  test('the localhost flag does nothing on a non-loopback host (production)', async () => {
    const dev = startWorker('bff.test', undefined, { DEV_ALLOW_LOCALHOST_ORIGIN: 'true' });
    for (const origin of ['http://localhost:5173', 'http://127.0.0.1:5173']) {
      const { res } = await call(dev, '/api/health', { headers: { Origin: origin } });
      assertNoCors(res);
    }
  });
});

// Access-Control-Allow-Methods comes from the route that answers. Every real
// route is GET and HEAD, so this block runs the deployed bundle with one more
// route added to its table (test only), with other methods.
describe('CORS: each route announces its own methods', () => {
  const TABLE_START = 'var API_ROUTES = /* @__PURE__ */ new Map([';
  let mf;
  before(() => {
    assert.equal(script.split(TABLE_START).length, 2, 'route table not found once in the bundle');
    mf = startWorker('bff.test', undefined, {}, script.replace(TABLE_START, `${TABLE_START}["/api/test-write", ["POST", "PUT"]],`));
  });

  for (const [route, methods, allow] of [
    ['/api/health', 'GET,HEAD,OPTIONS', 'GET, HEAD, OPTIONS'],
    ['/api/kafka-viz/state', 'GET,HEAD,OPTIONS', 'GET, HEAD, OPTIONS'],
    ['/api/test-write', 'POST,PUT,OPTIONS', 'POST, PUT, OPTIONS'],
  ]) {
    test(`the preflight on ${route} announces only ${methods}`, async () => {
      const { res, upstream } = await call(mf, route, {
        method: 'OPTIONS',
        headers: { ...FROM_SITE, 'Access-Control-Request-Method': 'PUT' },
      });
      assert.equal(res.status, 204);
      assert.deepEqual(upstream, []);
      assert.equal(res.headers.get('access-control-allow-methods'), methods);
      assert.equal(res.headers.get('allow'), allow);
    });
  }

  test('a 405 on a GET route announces that route\'s methods', async () => {
    const { res, upstream } = await call(mf, '/api/health', { method: 'PUT', body: 'p', headers: FROM_SITE });
    assert.equal(res.status, 405);
    assert.deepEqual(upstream, []);
    assert.equal(res.headers.get('access-control-allow-methods'), 'GET,HEAD,OPTIONS');
  });
});

describe('CORS: localhost origins in local development (wrangler dev)', () => {
  const LOCAL = 'http://localhost:8787';
  let dev;
  let noFlag;
  before(() => {
    dev = startWorker('bff.test', undefined, { DEV_ALLOW_LOCALHOST_ORIGIN: 'true' });
    noFlag = startWorker('bff.test');
  });

  for (const origin of ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://[::1]:5173', 'http://localhost']) {
    test(`with the flag, ${origin} is allowed`, async () => {
      const { res } = await call(dev, '/api/health', { headers: { Origin: origin } }, LOCAL);
      assert.equal(res.headers.get('access-control-allow-origin'), origin);
      assertVaryOrigin(res);
    });
  }

  for (const origin of [
    'https://localhost:5173',
    'http://localhost.evil.test:5173',
    'http://evil.test',
    'http://localhost:5173/',
    'https://evil.github.io',
  ]) {
    test(`with the flag, ${origin} is still refused`, async () => {
      const { res } = await call(dev, '/api/health', { headers: { Origin: origin } }, LOCAL);
      assertNoCors(res);
    });
  }

  test(`with the flag, ${SITE} is still allowed`, async () => {
    const { res } = await call(dev, '/api/health', { headers: FROM_SITE }, LOCAL);
    assertHeaders(res, CORS_HEADERS);
  });

  test('without the flag, localhost is refused', async () => {
    const { res } = await call(noFlag, '/api/health', { headers: { Origin: 'http://localhost:5173' } }, LOCAL);
    assertNoCors(res);
  });

  for (const value of ['1', 'TRUE', 'yes', '']) {
    test(`the flag must be exactly "true" (${JSON.stringify(value)} is off)`, async () => {
      const other = startWorker('bff.test', undefined, { DEV_ALLOW_LOCALHOST_ORIGIN: value });
      const { res } = await call(other, '/api/health', { headers: { Origin: 'http://localhost:5173' } }, LOCAL);
      assertNoCors(res);
    });
  }
});

// Only the exact paths of the BFF routes are proxied. The spellings below
// include every one that Express 4 (the BFF's router) or a URL parser could
// turn into /api/echo; sent raw, so the Worker sees them as written.
describe('route allowlist (BFF_HOST set)', () => {
  let mf;
  before(() => {
    mf = startWorker('bff.test');
  });

  for (const path of ['/api/health', '/api/./health', '/api/x/../health', '/api/kafka-viz/state', '/api/health?q=1']) {
    test(`GET ${path} is proxied as its route`, async () => {
      const { status, upstream } = await rawGet(mf, path);
      assert.equal(status, 200);
      assert.equal(upstream.length, 1);
      assert.ok(['/api/health', '/api/kafka-viz/state'].includes(new URL(upstream[0].url).pathname));
    });
  }

  // Under /api/ and not a route: 404 at the edge.
  for (const path of [
    '/api/echo', '/api/ECHO', '/api/echo/', '/api/%65cho', '/api//echo', '/api/./echo', '/api/%2e/echo',
    '/api/x/../echo', '/api/x/%2e%2e/echo', '/api/echo;x', '/api/echo%2F', '/api/%2565cho', '/api/ech%6F',
    '/api/echo%20', '/api/echo/.', '/api/echo/%2e', '/api/echo%00', '/api\\echo', '/api/echo\\', '/api/echo?q=1',
    '/api/echo//', '/api/echo%3F', '/api/echo%23', '/api/ec%68o', '/api/echo#x', 'http://edge.test/api/echo',
    '/api/%e9cho', '/api/echo%ff', '/api/./././echo', '/api/health/../echo', '/api/echo/..', '/api/echo/..;/',
    '/api/echoes', '/api/health/', '/api/HEALTH', '/api//health', '/api/health;x', '/api/%68ealth', '/api/',
  ]) {
    test(`GET ${path} answers 404 and never reaches the BFF`, async () => {
      const { status, upstream } = await rawGet(mf, path);
      assert.equal(status, 404);
      assert.deepEqual(upstream, []);
    });
  }

  // Not under /api/ once parsed: answered locally, never proxied.
  for (const path of ['/api%2Fecho', '/API/echo', '//api/echo']) {
    test(`GET ${path} is not proxied`, async () => {
      const { status, upstream } = await rawGet(mf, path);
      assert.equal(status, 200);
      assert.deepEqual(upstream, []);
    });
  }

  test('a 404 gets the CORS and security headers and an /api/:other log line', async () => {
    const { res, text, upstream } = await call(mf, '/api/echo?q=1', { headers: FROM_SITE });
    assert.equal(res.status, 404);
    assert.equal(text, 'not found');
    // Not a route, so no route's methods are announced.
    assertHeaders(res, { ...CORS_HEADERS, 'access-control-allow-methods': 'OPTIONS', ...SECURITY_HEADERS });
    assertVaryOrigin(res);
    assert.deepEqual(upstream, []);
    assertApiLog(await apiLog(), { method: 'GET', path: '/api/:other', status: 404, reason: 'not_found', upstream_ms: null });
  });

  // An unknown path is 404 whatever the method (the path is checked first).
  for (const method of ['POST', 'HEAD', 'OPTIONS', 'PUT']) {
    test(`${method} /api/echo answers 404 and never reaches the BFF`, async () => {
      const { res, upstream } = await call(mf, '/api/echo', { method, body: ['POST', 'PUT'].includes(method) ? 'x' : undefined });
      assert.equal(res.status, 404);
      assert.deepEqual(upstream, []);
    });
  }

  test('a path outside the routes answers 404 even without a BFF_HOST', async () => {
    const bare = startWorker(undefined);
    const { res, upstream } = await call(bare, '/api/echo');
    assert.equal(res.status, 404);
    assert.deepEqual(upstream, []);
  });
});

// workerd answers 501 to a method it does not know (lowercase `patch`, `FOO`)
// before the Worker runs, so these call the bundled handler directly in Node,
// as another runtime or a future workerd could. Node's Request upper-cases
// only the standard methods, so `patch` and `FOO` reach the handler as
// written and must still be refused by the route's allowlist.
describe('handler called directly with non-standard method spellings', () => {
  let worker;
  const fetched = [];
  const lines = [];
  before(async () => {
    worker = (await import(pathToFileURL(join(outDir, 'index.js')).href)).default;
    mock.method(globalThis, 'fetch', async (req) => {
      fetched.push(req.method);
      return new Response('ok');
    });
    mock.method(console, 'log', (line) => lines.push(line));
  });
  after(() => mock.restoreAll());

  for (const method of ['patch', 'Patch', 'propfind', 'FOO']) {
    test(`${method} /api/health gets 405 and never reaches the BFF`, async () => {
      fetched.length = 0;
      lines.length = 0;
      const req = new Request('https://edge.test/api/health', { method, headers: FROM_SITE });
      assert.equal(req.method, method, 'the method reaches the handler as written');
      const res = await worker.fetch(req, { BFF_HOST: 'bff.test' });
      assert.equal(res.status, 405);
      assert.equal(res.headers.get('allow'), 'GET, HEAD, OPTIONS');
      assert.deepEqual(fetched, []);
      assert.equal(lines.length, 1);
      assertApiLog(JSON.parse(lines[0]), { method: 'OTHER', path: '/api/health', status: 405, reason: 'bad_method', upstream_ms: null });
    });
  }
});

// A GET or HEAD with a body (a POST in disguise) reaches workerd and the
// Worker as is; the edge sends the BFF the same method without it.
describe('GET and HEAD with a body (BFF_HOST set, BFF seen on the wire)', () => {
  let mf;
  before(() => {
    mf = startWorker('bff.test', { type: 'node-handler', handler: wireBff });
  });

  for (const method of ['GET', 'HEAD']) {
    for (const [label, rest] of [
      ['Content-Length', 'Content-Type: application/json\r\nContent-Length: 7\r\n\r\n{"a":1}'],
      ['chunked', 'Content-Type: application/json\r\nTransfer-Encoding: chunked\r\n\r\n7\r\n{"a":1}\r\n0\r\n\r\n'],
    ]) {
      test(`a ${method} ${label} body is not sent to the BFF`, async () => {
        const { status, upstream } = await rawRequest(mf, method, '/api/health', rest);
        assert.equal(status, 200);
        assert.equal(upstream.length, 1);
        assert.equal(upstream[0].method, method);
        assert.equal(upstream[0].body, '');
        assert.equal(upstream[0].headers['transfer-encoding'], undefined);
        assert.ok([undefined, '0'].includes(upstream[0].headers['content-length']), `content-length ${upstream[0].headers['content-length']}`);
      });
    }
  }
});

// `_method` in the query asks a server (Express method-override, Rails, Laravel
// and others) to run another method than the request line's, like the
// method-override headers. The edge answers 400 instead of rewriting the URL it
// checked. Pairs split on `&` or `;`, the key (before the first raw `=`) is
// percent-decoded once and lower-cased, then cut at `[`, `]` and `.`: if any
// piece is `_method`, the request is refused (qs reads `_method[]` and
// `[_method]` as `_method`; `a[_method]` is refused too, on purpose). Sent
// raw, BFF seen on the wire.
describe('_method in the query (BFF_HOST set, BFF seen on the wire)', () => {
  let mf;
  before(() => {
    mf = startWorker('bff.test', { type: 'node-handler', handler: wireBff });
  });

  for (const query of [
    '?_method=DELETE', '?_METHOD=put', '?x=1&_method=patch', '?_method=', '?_method', '?x=1&_method',
    '?_method=GET&_method=DELETE', '?%5Fmethod=DELETE', '?%5fmethod=DELETE', '?_%6Dethod=DELETE',
    '?%5F%4D%45%54%48%4F%44=x', '?_method[]=DELETE', '?_method[0]=DELETE', '?x=1;_method=DELETE',
    '?_method=DELETE+x', '?_Method=Delete&x=1', '?&&_method=DELETE',
    // qs reads `[_method]` as `_method`; any bracket or dot piece counts.
    '?[_method]=DELETE', '?%5B_method%5D=DELETE', '?a=1&[_method]=PUT', '?[_method]x=DELETE',
    '?[_method][]=DELETE', '?a[_method]=1', '?a._method=1', '?a%2E_METHOD=1',
  ]) {
    test(`GET /api/health${query} answers 400 and never reaches the BFF`, async () => {
      const { status, upstream } = await rawGet(mf, `/api/health${query}`);
      assert.equal(status, 400);
      assert.deepEqual(upstream, []);
    });
  }

  test('HEAD with _method answers 400 and never reaches the BFF', async () => {
    const { status, upstream } = await rawRequest(mf, 'HEAD', '/api/kafka-viz/state?_method=DELETE');
    assert.equal(status, 400);
    assert.deepEqual(upstream, []);
  });

  // A key that only looks like _method is another key for the BFF's parser.
  for (const query of [
    '?__method=DELETE', '?_methods=DELETE', '?method=DELETE', '?x=_method', '?x=1&y=_method%3DDELETE',
    '?_method+=DELETE', '?+_method=DELETE', '?a=%ZZ&b=1', '?x_method=DELETE',
    // Decoded once, in the key only, split on a raw `=` only.
    '?x=%26_method=1', '?%255Fmethod=x', '?_method%3D1', '?[__method]=1', '?a[_methods]=1',
  ]) {
    test(`GET /api/health${query} is proxied with the query as sent`, async () => {
      const { status, upstream } = await rawGet(mf, `/api/health${query}`);
      assert.equal(status, 200);
      assert.equal(upstream.length, 1);
      assert.equal(upstream[0].method, 'GET');
      assert.equal(upstream[0].url, `/api/health${query}`);
    });
  }

  // The fragment is not part of the URL the BFF gets.
  for (const [target, sent] of [
    ['/api/health#_method=DELETE', '/api/health'],
    ['/api/health?x=1#&_method=DELETE', '/api/health?x=1'],
  ]) {
    test(`GET ${target} reaches the BFF as ${sent}`, async () => {
      const { status, upstream } = await rawGet(mf, target);
      assert.equal(status, 200);
      assert.equal(upstream.length, 1);
      assert.equal(upstream[0].url, sent);
    });
  }

  test('a 400 gets the CORS and security headers and a bad_query log line', async () => {
    const { res, text, upstream } = await call(mf, '/api/health?_method=DELETE', { headers: FROM_SITE });
    assert.equal(res.status, 400);
    assert.equal(text, 'bad request');
    assertHeaders(res, { ...CORS_HEADERS, ...SECURITY_HEADERS, 'content-type': 'text/plain' });
    assertVaryOrigin(res);
    assert.deepEqual(upstream, []);
    assertApiLog(await apiLog(), { method: 'GET', path: '/api/health', status: 400, reason: 'bad_query', upstream_ms: null });
  });

  test('_method answers 400 even without a BFF_HOST', async () => {
    const bare = startWorker(undefined);
    const { res, text, upstream } = await call(bare, '/api/health?_method=DELETE');
    assert.equal(res.status, 400);
    assert.equal(text, 'bad request');
    assert.deepEqual(upstream, []);
    assertApiLog(await apiLog(), { method: 'GET', path: '/api/health', status: 400, reason: 'bad_query', upstream_ms: null });
  });

  test('the preflight is still answered by the edge (nothing is proxied)', async () => {
    const { res, upstream } = await call(mf, '/api/health?_method=DELETE', {
      method: 'OPTIONS',
      headers: { ...FROM_SITE, 'Access-Control-Request-Method': 'GET' },
    });
    assert.equal(res.status, 204);
    assert.deepEqual(upstream, []);
  });

  test('a write method with _method still gets 405', async () => {
    const { res, upstream } = await call(mf, '/api/health?_method=GET', { method: 'POST', body: 'p' });
    assert.equal(res.status, 405);
    assert.deepEqual(upstream, []);
  });
});

// X-Original-URL and X-Rewrite-URL ask a server (IIS, some PHP frameworks) to
// route another path than the request line's, the one the edge checked.
describe('URL rewrite headers (BFF_HOST set, BFF seen on the wire)', () => {
  let mf;
  before(() => {
    mf = startWorker('bff.test', { type: 'node-handler', handler: wireBff });
  });

  for (const method of ['GET', 'HEAD']) {
    test(`${method}: X-Original-URL and X-Rewrite-URL never reach the BFF, in any case`, async () => {
      const { status, upstream } = await rawRequest(
        mf,
        method,
        '/api/health',
        'X-Original-URL: /api/echo\r\nx-rewrite-url: /api/echo\r\nX-REWRITE-URL: /admin\r\nAuthorization: Bearer t\r\n\r\n',
      );
      assert.equal(status, 200);
      assert.equal(upstream.length, 1);
      assert.equal(upstream[0].method, method);
      assert.equal(upstream[0].url, '/api/health');
      assert.equal(upstream[0].headers['x-original-url'], undefined);
      assert.equal(upstream[0].headers['x-rewrite-url'], undefined);
      assert.equal(upstream[0].headers.authorization, 'Bearer t');
    });
  }

  test('method-override headers never reach the BFF on the wire either', async () => {
    const { status, upstream } = await rawGet(
      mf,
      '/api/health',
      'X-HTTP-Method-Override: DELETE\r\nx-http-method: PUT\r\nX-Method-Override: PATCH\r\n\r\n',
    );
    assert.equal(status, 200);
    assert.equal(upstream.length, 1);
    for (const name of ['x-http-method-override', 'x-http-method', 'x-method-override']) {
      assert.equal(upstream[0].headers[name], undefined, `${name} reached the BFF`);
    }
  });
});

describe('BFF down', () => {
  test('a dropped connection gives a 502 with reason upstream_error', async () => {
    const mf = startWorker('bff.test', { type: 'node-handler', handler: droppingBff });
    const { res, text, upstream } = await call(mf, `/api/kafka-viz/state?token=${MARK}456`, {
      headers: { ...FROM_SITE, Authorization: `Bearer ${MARK}123`, Cookie: `session=${MARK}789` },
    });
    assert.ok(upstream.length >= 1, 'the Worker tried the BFF');
    assert.equal(upstream[0].url, `(dropped) bff.test/api/kafka-viz/state?token=${MARK}456`);
    assert.equal(res.status, 502);
    assert.equal(text, 'bad gateway');
    assertHeaders(res, { ...CORS_HEADERS, ...SECURITY_HEADERS });
    const log = await apiLog();
    assertApiLog(log, { method: 'GET', path: '/api/kafka-viz/state', status: 502, reason: 'upstream_error' });
    assert.equal(typeof log.upstream_ms, 'number');
    // The error message (it can hold the upstream URL and query) is not logged.
    await settleLogs();
    const all = JSON.stringify(logs);
    assert.ok(!all.includes(MARK), `a marked value reached the log: ${all}`);
  });
});

describe('BFF_HOST with a port', () => {
  test('the port is kept', async () => {
    const mf = startWorker('bff.test:8443');
    const { res, upstream } = await call(mf, '/api/health?q=1');
    assert.equal(res.status, 200);
    assert.equal(upstream[0].url, 'https://bff.test:8443/api/health?q=1');
  });
});

// Missing, invalid or placeholder BFF_HOST: /api/ answers 503 and nothing
// leaves the Worker.
for (const [label, bffHost] of [
  ['missing', undefined],
  ['the wrangler.toml placeholder', 'api.example.com'],
  ['the old fallback placeholder', 'your-cloud-run-host'],
  ['a placeholder with a port', 'api.example.com:443'],
  ['a URL with a scheme', 'https://x'],
  ['with credentials', 'a@b'],
  ['upper case', 'BFF.test'],
  ['a port above 65535', 'bff.test:70000'],
]) {
  describe(`BFF_HOST ${label}`, () => {
    let mf;
    before(() => {
      mf = startWorker(bffHost);
    });

    test('/api/ answers 503 without calling the BFF', async () => {
      const { res, text, upstream } = await call(mf, '/api/health?q=1', { headers: FROM_SITE });
      assert.equal(res.status, 503);
      assert.equal(text, 'upstream not configured');
      assertHeaders(res, { ...CORS_HEADERS, ...SECURITY_HEADERS });
      assert.deepEqual(upstream, []);
      assertApiLog(await apiLog(), {
        method: 'GET',
        path: '/api/health',
        status: 503,
        reason: 'upstream_not_configured',
        upstream_ms: null,
      });
    });
  });
}

describe('BFF_HOST missing, outside /api/', () => {
  test('GET / still answers locally', async () => {
    const mf = startWorker(undefined);
    const { res, text, upstream } = await call(mf, '/');
    assert.equal(res.status, 200);
    assert.equal(text, 'edge-proxy ok');
    assert.deepEqual(upstream, []);
  });
});
