import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

import { send } from './helpers.mjs';

const INDEX = fileURLToPath(new URL('../src/index.js', import.meta.url));

// Starts the real entry point (as Render does: `node src/index.js`) on a free
// port with the given environment, runs `fn(baseUrl)`, then stops it.
async function withEntryPoint(env, fn) {
  const child = spawn(process.execPath, [INDEX], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  try {
    const port = await new Promise((resolve, reject) => {
      let out = '';
      const timer = setTimeout(() => reject(new Error(`no listening line in 10 s: ${out}`)), 10_000);
      child.stdout.setEncoding('utf8');
      child.stdout.on('data', (chunk) => {
        out += chunk;
        const m = out.match(/listening on :(\d+)/);
        if (m) {
          clearTimeout(timer);
          resolve(Number(m[1]));
        }
      });
      child.once('exit', (code) => reject(new Error(`exited with ${code} before listening: ${out}`)));
    });
    assert.ok(port > 0, 'listens on a real port');
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    child.kill();
  }
}

// Environment of the child without NODE_ENV (and PORT=0: any free port).
function envWithout(name, extra) {
  const env = { ...process.env, ...extra };
  delete env[name];
  return env;
}

test('src/index.js without NODE_ENV: the Pages origin gets CORS, localhost does not', async () => {
  await withEntryPoint(envWithout('NODE_ENV', { PORT: '0' }), async (base) => {
    const pages = await send(base, '/health', { headers: { Origin: 'https://jpfigueredo.github.io' } });
    assert.equal(pages.status, 200);
    assert.equal(pages.headers['access-control-allow-origin'], 'https://jpfigueredo.github.io');
    const local = await send(base, '/health', { headers: { Origin: 'http://localhost:5173' } });
    assert.equal(local.status, 200);
    assert.equal(local.headers['access-control-allow-origin'], undefined);
  });
});

test('src/index.js with NODE_ENV=production: localhost gets no CORS', async () => {
  await withEntryPoint({ ...process.env, PORT: '0', NODE_ENV: 'production' }, async (base) => {
    const local = await send(base, '/health', { headers: { Origin: 'http://localhost:5173' } });
    assert.equal(local.headers['access-control-allow-origin'], undefined);
  });
});

test('src/index.js with NODE_ENV=development: localhost gets CORS', async () => {
  await withEntryPoint({ ...process.env, PORT: '0', NODE_ENV: 'development' }, async (base) => {
    const local = await send(base, '/health', { headers: { Origin: 'http://localhost:5173' } });
    assert.equal(local.headers['access-control-allow-origin'], 'http://localhost:5173');
  });
});
