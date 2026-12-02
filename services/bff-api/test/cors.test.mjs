import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createApp } from '../src/app.js';
import { send, withNodeEnv, withServer } from './helpers.mjs';

const PAGES = 'https://jpfigueredo.github.io';
const DEV = 'http://localhost:5173';

// Origins refused in every environment.
const ALWAYS_REFUSED = [
  'https://evil.github.io',
  'https://github.io',
  'https://jpfigueredo.github.io.evil.com',
  'https://evil.com/https://jpfigueredo.github.io',
  'http://jpfigueredo.github.io',
  'https://jpfigueredo.github.io:8443',
  'http://evil.localhost:3000',
  'https://notlocalhost:8443',
  'http://notlocalhost:8443',
  'http://localhost:3000.evil.com',
  'https://localhost:5173',
  'http://localhost:123456',
  'http://localhost',
  'http://127.0.0.1:5173',
  'null',
];

// [NODE_ENV, origins allowed, origins refused on top of ALWAYS_REFUSED]
const CASES = [
  ['production', [PAGES], [DEV, 'http://localhost:3000']],
  ['development', [PAGES, DEV, 'http://localhost:3000', 'http://localhost:1'], []],
  // Not explicitly development: the dev origins stay off (fail closed).
  [undefined, [PAGES], [DEV]],
  ['test', [PAGES], [DEV]],
];

async function corsFor(env, origin, method = 'GET') {
  return withNodeEnv(env, () =>
    withServer(createApp({ env }), (base) => {
      const headers = { Origin: origin };
      if (method === 'OPTIONS') headers['Access-Control-Request-Method'] = 'GET';
      return send(base, '/api/health', { method, headers });
    }),
  );
}

for (const [env, allowed, refused] of CASES) {
  const label = `NODE_ENV=${env ?? '(unset)'}`;

  for (const origin of allowed) {
    test(`${label}: ${origin} is allowed (GET and preflight), with Vary: Origin`, async () => {
      for (const method of ['GET', 'OPTIONS']) {
        const res = await corsFor(env, origin, method);
        assert.equal(res.headers['access-control-allow-origin'], origin, method);
        assert.match(res.headers['vary'] ?? '', /\bOrigin\b/, method);
      }
    });
  }

  for (const origin of [...ALWAYS_REFUSED, ...refused]) {
    test(`${label}: ${origin} is refused (GET and preflight), with Vary: Origin`, async () => {
      for (const method of ['GET', 'OPTIONS']) {
        const res = await corsFor(env, origin, method);
        assert.equal(res.headers['access-control-allow-origin'], undefined, method);
        assert.match(res.headers['vary'] ?? '', /\bOrigin\b/, method);
      }
    });
  }
}

test('a request without Origin gets no Access-Control-Allow-Origin', async () => {
  await withServer(createApp({ env: 'production' }), async (base) => {
    const res = await send(base, '/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.headers['access-control-allow-origin'], undefined);
  });
});
