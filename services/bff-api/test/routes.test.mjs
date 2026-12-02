import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createApp } from '../src/app.js';
import { send, withServer } from './helpers.mjs';

const MARK = 'reflected-marker-7f3a';

// /api/echo reflected the query string back; it is gone. Express matches
// routes case-insensitively and with an optional trailing slash, so those
// spellings are checked too.
for (const path of ['/api/echo', '/api/echo/', '/API/Echo', '/api/%65cho']) {
  for (const method of ['GET', 'POST']) {
    test(`${method} ${path} is a 404 that does not reflect the query`, async () => {
      await withServer(createApp({ env: 'production', log: () => {} }), async (base) => {
        const res = await send(base, `${path}?q=${MARK}`, { method });
        assert.equal(res.status, 404);
        assert.doesNotMatch(res.text, new RegExp(MARK));
        assert.deepEqual(JSON.parse(res.text), { error: 'Not Found' });
      });
    });
  }
}

test('the remaining routes still answer', async () => {
  await withServer(createApp({ env: 'production' }), async (base) => {
    assert.deepEqual(JSON.parse((await send(base, '/health')).text), { status: 'ok', version: '1.0.0-beta.1' });
    assert.deepEqual(JSON.parse((await send(base, '/api/health')).text), { ok: true });
    const state = await send(base, '/api/kafka-viz/state?scenario=multi-broker');
    assert.equal(state.status, 200);
    assert.equal(JSON.parse(state.text).scenario, 'multi-broker');
  });
});
