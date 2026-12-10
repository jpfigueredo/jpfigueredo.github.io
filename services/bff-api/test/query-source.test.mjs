import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Routes read query parameters only through queryParam(): the simple parser
// still gives an array for a repeated key, and queryParam() is the one place
// that narrows it to a string. Any other `.query` read in src/ fails here.
const SRC = fileURLToPath(new URL('../src/', import.meta.url));
const HELPER = /export function queryParam\([^)]*\) \{[\s\S]*?\n\}/;

const sources = readdirSync(SRC, { recursive: true })
  .map(String)
  .filter((f) => f.endsWith('.js'))
  .map((f) => ({ file: f, text: readFileSync(join(SRC, f), 'utf8') }));

// Guards against passing on nothing: there are files to scan, and the helper
// the scan skips is really there (a renamed helper would hide every read).
test('src/ has JavaScript files to scan', () => {
  assert.ok(sources.length > 0);
});

test('src/ defines queryParam()', () => {
  assert.ok(sources.some(({ text }) => HELPER.test(text)));
});

test('req.query is read only inside queryParam()', () => {
  const hits = [];
  for (const { file, text } of sources) {
    const code = text
      .replace(HELPER, '') // the helper itself
      .replace(/\/\/.*$/gm, ''); // line comments
    for (const m of code.matchAll(/\.query\b|\{[^}]*\bquery\b[^}]*\}\s*=\s*\w+/g)) hits.push(`${file}: ${m[0]}`);
  }
  assert.deepEqual(hits, []);
});
