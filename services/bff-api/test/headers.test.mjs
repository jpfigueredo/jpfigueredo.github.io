import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createApp } from '../src/app.js';
import { send, withServer } from './helpers.mjs';

/** @type {Array<[string, string, import('./helpers.mjs').SendOptions]>} */
const REQUESTS = [
  [
    'preflight (OPTIONS)',
    '/api/health',
    { method: 'OPTIONS', headers: { Origin: 'https://jpfigueredo.github.io', 'Access-Control-Request-Method': 'GET' } },
  ],
  ['GET /health', '/health', {}],
  ['GET /api/kafka-viz/state', '/api/kafka-viz/state?scenario=multi-broker', {}],
  ['GET of an unknown path (404)', '/api/nope', {}],
  [
    'POST with invalid JSON (404, the body is not parsed)',
    '/api/health',
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"a":' },
  ],
];

for (const [name, path, options] of REQUESTS) {
  test(`${name}: no X-Powered-By, nosniff, CSP default-src 'none'`, async () => {
    await withServer(createApp({ env: 'production', log: () => {} }), async (base) => {
      const res = await send(base, path, options);
      assert.equal(res.headers['x-powered-by'], undefined);
      assert.equal(res.headers['x-content-type-options'], 'nosniff');
      assert.equal(res.headers['content-security-policy'], "default-src 'none'; frame-ancestors 'none'");
    });
  });
}
