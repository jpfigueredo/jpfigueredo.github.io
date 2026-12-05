import { request } from 'node:http';

// Starts `app` on a free local port, runs `fn(baseUrl)` and always closes the
// server.
export async function withServer(app, fn) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => {
    server.once('listening', resolve);
    server.once('error', reject);
  });
  const { port } = /** @type {import('node:net').AddressInfo} */ (server.address());
  try {
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

// node:http instead of fetch: fetch may refuse or rewrite headers such as
// Origin, and these tests must send them exactly.
/** @typedef {{ method?: string, headers?: Record<string, string | string[]>, body?: string }} SendOptions */
/**
 * @param {string} baseUrl
 * @param {string} path
 * @param {SendOptions} [options]
 * @returns {Promise<{ status: number | undefined, headers: import('node:http').IncomingHttpHeaders, text: string }>}
 */
export function send(baseUrl, path, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(new URL(path, baseUrl), { method, headers }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => (text += chunk));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

// Runs `fn` with process.env.NODE_ENV set to `value` (undefined unsets it).
// Express reads NODE_ENV when the app is created, so create the app inside.
export async function withNodeEnv(value, fn) {
  const saved = process.env.NODE_ENV;
  if (value === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = value;
  try {
    return await fn();
  } finally {
    if (saved === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = saved;
  }
}

// A V8 stack frame line ("    at fn (file:1:2)").
export const STACK_FRAME = /\n\s+at /;
