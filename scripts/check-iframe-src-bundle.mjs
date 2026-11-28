#!/usr/bin/env node
// Fails CI when the built site would embed its apps from anywhere but its own
// origin. web/src/main.tsx picks the iframe src with iframeSrc() from
// packages/config: a same-origin path (basePath + index.html) in a build, the
// app's own dev server in `vite dev`. If the build picked the dev mode, or an
// absolute production URL came back, unit tests and the build would still
// pass, and the site would publish iframes pointing at localhost or at the
// copy already deployed (so a local build would not show its own apps).
//
// What it reads: every .js, .html and .css file under the web build
// (default web/dist), and the built packages/config (dist/index.js) for the
// apps' basePath and devUrl. Run it after `turbo run build`.
//
// Fails (exit 1) if:
//   - any file has a vite dev server URL (localhost or 127.0.0.1, ports
//     5170-5179, or the origin of an app's devUrl);
//   - any file has an absolute URL under https://jpfigueredo.github.io/apps/
//     (with http:, https: or protocol-relative);
//   - positive proof is missing: the JS must contain each app's basePath as
//     a string literal and the src built from it (`${x.basePath}index.html`
//     or x.basePath+"index.html"). If a minifier change rewrites that
//     expression, this fails closed: update the pattern here.
// Exit 2: nothing to check (no web build, no JS, no built packages/config).
// Prints exactly one `Result: PASS` line when it passes.
//
// Usage: node scripts/check-iframe-src-bundle.mjs [web-dist-dir]

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { annotation, oneLine } from './lib/gate-report.mjs';

const TITLE = 'iframe src bundle guard';
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.resolve(process.argv[2] ?? path.join(repoRoot, 'web/dist'));
const configDist = path.join(repoRoot, 'packages/config/dist/index.js');

function stop(code, message) {
  console.error(annotation('error', TITLE, message));
  console.log(`Result: ${code === 1 ? 'FAIL' : 'ERROR'}`);
  process.exit(code);
}

if (!existsSync(distDir) || !statSync(distDir).isDirectory()) {
  stop(2, `${distDir} is not a directory: build web first.`);
}
if (!existsSync(configDist)) stop(2, `${configDist} is missing: build packages/config first.`);

const { apps } = await import(pathToFileURL(configDist).href);
const appList = Object.entries(apps ?? {});
if (appList.length === 0) stop(2, `no apps exported by ${configDist}.`);

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const full = path.join(dir, e.name);
    return e.isDirectory() ? walk(full) : [full];
  });
}
const files = walk(distDir).filter((f) => /\.(js|mjs|html|css)$/.test(f));
const jsFiles = files.filter((f) => /\.m?js$/.test(f));
if (jsFiles.length === 0) stop(2, `no .js file under ${distDir}: build web first.`);

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const forbidden = [
  { what: 'a vite dev server URL', re: /(?:localhost|127\.0\.0\.1):517\d/ },
  { what: 'an absolute URL of a published app', re: /(?:https?:)?\/\/jpfigueredo\.github\.io\/apps\// },
  ...appList.map(([key, app]) => ({
    what: `the dev server of ${key}`,
    re: new RegExp(escape(new URL(app.devUrl).origin)),
  })),
];

const errors = [];
const rel = (f) => path.relative(repoRoot, f);
for (const file of files) {
  const text = readFileSync(file, 'utf8');
  for (const { what, re } of forbidden) {
    const m = text.match(re);
    if (m) errors.push(`${rel(file)} has ${what}: "${oneLine(m[0])}"`);
  }
}

const js = jsFiles.map((f) => readFileSync(f, 'utf8')).join('\n');
const srcFromBasePath = /\$\{[\w$]+\.basePath\}index\.html|[\w$]+\.basePath\s*\+\s*["'`]index\.html/;
if (!srcFromBasePath.test(js)) {
  errors.push('no iframe src built from basePath (`${x.basePath}index.html`) in the web JS');
}
for (const [key, app] of appList) {
  const literal = new RegExp(`["'\`]${escape(app.basePath)}["'\`]`);
  if (!literal.test(js)) errors.push(`the web JS lacks the basePath of ${key} ("${app.basePath}")`);
}

if (errors.length > 0) {
  for (const e of errors) console.error(annotation('error', TITLE, e));
  console.log('Result: FAIL');
  process.exit(1);
}
console.log(
  `${TITLE}: ${files.length} file(s) in ${rel(distDir)}, apps: ` +
    appList.map(([key, app]) => `${key} -> ${app.basePath}index.html`).join(', '),
);
console.log('Result: PASS');
