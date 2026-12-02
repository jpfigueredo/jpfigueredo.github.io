import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createApp } from '../src/app.js';
import { send, withServer } from './helpers.mjs';

const REQUESTS = [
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
  test(`${name}: no X-Powered-By, X-Content-Type-Options: nosniff`, async () => {
    await withServer(createApp({ env: 'production', log: () => {} }), async (base) => {
      const res = await send(base, path, options);
      assert.equal(res.headers['x-powered-by'], undefined);
      assert.equal(res.headers['x-content-type-options'], 'nosniff');
    });
  });
}
