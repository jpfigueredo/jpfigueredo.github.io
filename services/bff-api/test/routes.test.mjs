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

const SINGLE_BROKER = {
  scenario: 'single-broker',
  brokers: [
    {
      id: 'broker-0',
      host: 'kafka-0:9092',
      isLeader: true,
      partitions: [
        { id: 0, topic: 'user-events', leader: 'broker-0', replicas: ['broker-0'], logSize: 42 },
        { id: 1, topic: 'user-events', leader: 'broker-0', replicas: ['broker-0'], logSize: 37 },
        { id: 2, topic: 'user-events', leader: 'broker-0', replicas: ['broker-0'], logSize: 55 },
      ],
    },
  ],
  producers: [{ id: 'prod-0', topic: 'user-events', partitionStrategy: 'round-robin' }],
  consumers: [{ id: 'cons-0', groupId: 'my-group', topic: 'user-events', assignedPartitions: [0, 1, 2], lag: 3 }],
};

const MULTI_BROKER = {
  scenario: 'multi-broker',
  brokers: [
    {
      id: 'broker-0',
      host: 'kafka-0:9092',
      isLeader: true,
      partitions: [
        { id: 0, topic: 'orders', leader: 'broker-0', replicas: ['broker-0', 'broker-1'], logSize: 120 },
        { id: 1, topic: 'orders', leader: 'broker-0', replicas: ['broker-0', 'broker-2'], logSize: 98 },
      ],
    },
    {
      id: 'broker-1',
      host: 'kafka-1:9092',
      isLeader: false,
      partitions: [{ id: 2, topic: 'orders', leader: 'broker-1', replicas: ['broker-1', 'broker-0'], logSize: 110 }],
    },
    { id: 'broker-2', host: 'kafka-2:9092', isLeader: false, partitions: [] },
  ],
  producers: [
    { id: 'prod-0', topic: 'orders', partitionStrategy: 'key-hash' },
    { id: 'prod-1', topic: 'orders', partitionStrategy: 'key-hash' },
  ],
  consumers: [
    { id: 'cons-0', groupId: 'order-processors', topic: 'orders', assignedPartitions: [0], lag: 0 },
    { id: 'cons-1', groupId: 'order-processors', topic: 'orders', assignedPartitions: [1], lag: 5 },
    { id: 'cons-2', groupId: 'order-processors', topic: 'orders', assignedPartitions: [2], lag: 2 },
  ],
};

// [query, expected payload]: the front end reads this shape.
/** @type {Array<[string, typeof SINGLE_BROKER]>} */
const KAFKA_CASES = [
  ['', SINGLE_BROKER],
  ['?scenario=single-broker', SINGLE_BROKER],
  ['?scenario=multi-broker', MULTI_BROKER],
  ['?scenario=unknown', SINGLE_BROKER],
  ['?scenario=multi-broker&scenario=multi-broker', SINGLE_BROKER],
];

for (const [query, expected] of KAFKA_CASES) {
  test(`GET /api/kafka-viz/state${query} answers the ${expected.scenario} payload as JSON`, async () => {
    await withServer(createApp({ env: 'production' }), async (base) => {
      const res = await send(base, `/api/kafka-viz/state${query}`);
      assert.equal(res.status, 200);
      assert.match(res.headers['content-type'] ?? '', /^application\/json; charset=utf-8$/);
      assert.deepEqual(JSON.parse(res.text), expected);
    });
  });
}
