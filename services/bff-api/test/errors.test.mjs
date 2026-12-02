import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

import * as appModule from '../src/app.js';
import { STACK_FRAME, send, withNodeEnv, withServer } from './helpers.mjs';

const { createApp } = appModule;
const ENVS = ['production', 'development', 'test', undefined];
const INVALID_JSON = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"a":' };

function assertJsonError(res, status) {
  assert.equal(res.status, status);
  assert.match(res.headers['content-type'] ?? '', /^application\/json\b/);
  const body = JSON.parse(res.text);
  assert.deepEqual(Object.keys(body), ['error']);
  assert.equal(typeof body.error, 'string');
  assert.doesNotMatch(res.text, STACK_FRAME);
  assert.doesNotMatch(res.text, /SyntaxError|Unexpected|node_modules|\.js:\d/);
}

// A small app with a JSON route, a throwing route and the BFF's own 404 and
// error handlers (the BFF itself has no route that reads a body).
function probeApp() {
  assert.equal(typeof appModule.errorHandler, 'function', 'src/app.js exports errorHandler');
  assert.equal(typeof appModule.notFound, 'function', 'src/app.js exports notFound');
  const lines = [];
  const app = express();
  app.post('/json', express.json(), (req, res) => res.json(req.body));
  app.get('/boom', () => {
    throw new Error('boom with a secret detail');
  });
  app.get('/teapot', (_req, _res, next) => next(Object.assign(new Error('odd'), { status: 302 })));
  // Values that make String(err) or property reads throw.
  app.get('/null-proto', (_req, _res, next) => next(Object.create(null)));
  app.get('/getter', (_req, _res, next) =>
    next(
      Object.defineProperty({}, 'status', {
        get() {
          throw new Error('getter');
        },
      }),
    ),
  );
  app.use(appModule.notFound);
  app.use(appModule.errorHandler((line) => lines.push(line)));
  return { app, lines };
}

for (const env of ENVS) {
  const label = `NODE_ENV=${env ?? '(unset)'}`;

  test(`${label}: invalid JSON to the BFF never gets a stack trace`, async () => {
    await withNodeEnv(env, () =>
      withServer(createApp({ env, log: () => {} }), async (base) => {
        // No BFF route reads a body, so the body is never parsed: plain 404.
        const res = await send(base, '/api/health', INVALID_JSON);
        assertJsonError(res, 404);
      }),
    );
  });

  test(`${label}: unknown path is a JSON 404`, async () => {
    await withNodeEnv(env, () =>
      withServer(createApp({ env, log: () => {} }), async (base) => {
        const res = await send(base, '/api/nope?x=<script>');
        assertJsonError(res, 404);
        assert.doesNotMatch(res.text, /nope|script/);
      }),
    );
  });

  test(`${label}: error handler answers invalid JSON with 400, logs it without a stack`, async () => {
    await withNodeEnv(env, async () => {
      const { app, lines } = probeApp();
      await withServer(app, async (base) => {
        const res = await send(base, '/json', INVALID_JSON);
        assertJsonError(res, 400);
      });
      assert.equal(lines.length, 1);
      assert.doesNotMatch(lines[0], STACK_FRAME);
      assert.deepEqual(JSON.parse(lines[0]), { status: 400, type: 'entity.parse.failed' });
    });
  });

  test(`${label}: error handler answers a thrown error with 500 and no detail`, async () => {
    await withNodeEnv(env, async () => {
      const { app, lines } = probeApp();
      await withServer(app, async (base) => {
        const res = await send(base, '/boom');
        assertJsonError(res, 500);
        assert.doesNotMatch(res.text, /boom|secret/);
        // A status outside 4xx/5xx is not trusted: 500.
        assertJsonError(await send(base, '/teapot'), 500);
      });
      // 5xx keeps the stack, in the server log only.
      assert.equal(lines.length, 2);
      assert.match(lines[0], STACK_FRAME);
    });
  });

  test(`${label}: error handler survives errors it cannot describe`, async () => {
    await withNodeEnv(env, async () => {
      const { app, lines } = probeApp();
      await withServer(app, async (base) => {
        assertJsonError(await send(base, '/null-proto'), 500);
        assertJsonError(await send(base, '/getter'), 500);
      });
      assert.equal(lines.length, 2);
    });
  });

  test(`${label}: error handler still answers when the logger throws`, async () => {
    await withNodeEnv(env, async () => {
      const app = express();
      app.get('/boom', () => {
        throw new Error('boom');
      });
      app.use(
        appModule.errorHandler(() => {
          throw new Error('logger down');
        }),
      );
      await withServer(app, async (base) => assertJsonError(await send(base, '/boom'), 500));
    });
  });
}

test('valid JSON still reaches a route that mounts express.json()', async () => {
  const { app } = probeApp();
  await withServer(app, async (base) => {
    const res = await send(base, '/json', { ...INVALID_JSON, body: '{"a":1}' });
    assert.equal(res.status, 200);
    assert.deepEqual(JSON.parse(res.text), { a: 1 });
  });
});

test('after the headers are sent, the error handler drops the connection and writes nothing', () => {
  const calls = [];
  const req = { socket: { destroy: () => calls.push('destroy') } };
  const res = {
    headersSent: true,
    status: () => calls.push('status') && res,
    json: () => calls.push('json'),
  };
  const lines = [];
  appModule.errorHandler((line) => lines.push(line))(new Error('late'), req, res, () => calls.push('next'));
  assert.deepEqual(calls, ['destroy']);
  assert.equal(lines.length, 1);
});
