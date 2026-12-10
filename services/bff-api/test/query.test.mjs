import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createApp, queryParam } from '../src/app.js';
import { send, withServer } from './helpers.mjs';

// Runs GET /api/kafka-viz/state<query> through the real app and returns the
// req.query the route saw, next to the response. The capture wraps res.json
// on this app's own response prototype, so routing, middleware and the query
// parser are the ones the app really uses.
async function queryAsSeen(query) {
  const app = createApp({ env: 'production', log: () => {} });
  /** @type {Record<string, unknown> | undefined} */
  let seen;
  const json = app.response.json;
  app.response.json = function (body) {
    seen = this.req.query;
    return json.call(this, body);
  };
  const res = await withServer(app, (base) => send(base, `/api/kafka-viz/state${query}`));
  assert.equal(res.status, 200);
  assert.ok(seen, 'the route answered through res.json');
  return { query: seen, scenario: JSON.parse(res.text).scenario };
}

// Every value the simple parser (Node's querystring) produces is a string or
// an array of strings: never a nested object.
function assertFlat(query) {
  for (const [key, value] of Object.entries(query)) {
    const ok = typeof value === 'string' || (Array.isArray(value) && value.every((v) => typeof v === 'string'));
    assert.ok(ok, `query[${JSON.stringify(key)}] is ${JSON.stringify(value)}`);
  }
}

test('?scenario[a]=1 does not reach the route as an object', async () => {
  const { query, scenario } = await queryAsSeen('?scenario[a]=1');
  assertFlat(query);
  assert.equal(Object.hasOwn(query, 'scenario'), false);
  assert.equal(query['scenario[a]'], '1');
  assert.equal(scenario, 'single-broker');
});

// Brackets as sent and percent-encoded: the key stays literal.
for (const key of ['[_method]', '%5B_method%5D', '[_method][]', 'a[_method]', 'a._method']) {
  test(`?${key}=x does not create _method`, async () => {
    const { query } = await queryAsSeen(`?${key}=x`);
    assertFlat(query);
    assert.equal('_method' in query, false);
    assert.deepEqual(Object.keys(query), [decodeURIComponent(key)]);
  });
}

// Other qs shapes (array brackets, dots, prototype keys) stay literal keys.
for (const [raw, key] of [
  ['scenario[]=multi-broker', 'scenario[]'],
  ['scenario[0]=multi-broker', 'scenario[0]'],
  ['scenario.a=multi-broker', 'scenario.a'],
  ['__proto__[scenario]=multi-broker', '__proto__[scenario]'],
]) {
  test(`?${raw} keeps ${key} as a literal key and falls back to single-broker`, async () => {
    const { query, scenario } = await queryAsSeen(`?${raw}`);
    assertFlat(query);
    assert.deepEqual(Object.keys(query), [key]);
    assert.equal(Object.hasOwn(query, 'scenario'), false);
    assert.equal(scenario, 'single-broker');
  });
}

test('req.query has no prototype, so ?__proto__=x is a plain own key', async () => {
  const { query } = await queryAsSeen('?__proto__=multi-broker');
  assert.equal(Object.getPrototypeOf(query), null);
  assert.equal(Object.hasOwn(query, '__proto__'), true);
});

// A repeated key is the one non-string shape the simple parser still gives:
// an array. The route treats it as a missing parameter (default scenario),
// whatever the values are.
for (const query of [
  '?scenario=multi-broker&scenario=multi-broker',
  '?scenario=multi-broker&scenario=single-broker',
  '?scenario=single-broker&scenario=multi-broker',
]) {
  test(`repeated key ${query} arrives as an array and answers single-broker`, async () => {
    const seen = await queryAsSeen(query);
    assert.ok(Array.isArray(seen.query.scenario));
    assert.equal(seen.scenario, 'single-broker');
  });
}

// Regression: plain queries keep working, with the usual decoding.
for (const [query, expected] of [
  ['?scenario=multi-broker', 'multi-broker'],
  ['?scenario=multi%2Dbroker', 'multi-broker'],
  ['?utm_source=x&scenario=multi-broker&_=123', 'multi-broker'],
  ['?&scenario=multi-broker&', 'multi-broker'],
  ['?scenario=multi+broker', 'single-broker'],
  ['?scenario=', 'single-broker'],
  ['?scenario', 'single-broker'],
  ['?Scenario=multi-broker', 'single-broker'],
]) {
  test(`plain query ${query} answers ${expected}`, async () => {
    const seen = await queryAsSeen(query);
    assertFlat(seen.query);
    assert.equal(seen.scenario, expected);
  });
}

test('queryParam returns a string value and nothing else', () => {
  const query = Object.assign(Object.create(null), {
    one: 'multi-broker',
    empty: '',
    many: ['multi-broker', 'single-broker'],
    nested: { a: '1' },
  });
  const req = { query };
  assert.equal(queryParam(req, 'one'), 'multi-broker');
  assert.equal(queryParam(req, 'empty'), '');
  assert.equal(queryParam(req, 'many'), undefined);
  assert.equal(queryParam(req, 'nested'), undefined);
  assert.equal(queryParam(req, 'missing'), undefined);
  assert.equal(queryParam({ query: {} }, 'toString'), undefined);
});
