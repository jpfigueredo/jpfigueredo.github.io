#!/usr/bin/env node
// Checks that e2e/browsers.sha256 pins the browser builds of the
// playwright-core the end-to-end suite runs with.
//
// playwright-core decides which headless shell and ffmpeg builds
// `playwright install` downloads (its browsers.json), and yarn.lock pins
// playwright-core. e2e/browsers.sha256 pins the SHA-256 of those zips. A PR
// that updates Playwright (from Dependabot, say) changes the first two but
// not the third; without this check the end-to-end run would fail on a
// missing hash, or, worse, nobody would notice that the new zips were never
// checked. This fails up front and says what to change, like
// scripts/check-rust-toolchain.sh does for the Rust version.
//
// It reads:
//   - e2e/browsers.sha256 (closed format, see the file);
//   - the playwright-core that e2e's @playwright/test loads (resolved from
//     e2e/ through @playwright/test -> playwright -> playwright-core), its
//     package.json and browsers.json;
//   - yarn.lock: exactly one playwright-core version, the same one.
// and fails unless the three versions agree and the pinned zip paths are
// exactly the ones that browsers.json gives for linux x64.
//
// Usage:
//   node scripts/check-browser-pin.mjs [--root <repo>] [--entries]
// Prints a summary and "Result: PASS" (exit 0), or ::error lines (exit 1).
// Exit 2: usage error, or a file that cannot be read.
// --entries also prints, after the summary, the lines scripts/e2e-exec.sh
// reads:
//   VERSION <playwright-core version>
//   CLI <name> <absolute path>              playwright, bddgen
//   CORE <absolute path of playwright-core's index.mjs>
//   ZIP <sha256> <path> <install dir> <url>...   download sources in order
//   PROVENANCE <path> <url> <builder> <keyid>   SLSA provenance of that zip
//                                           and what it must name
//                                           (headless shell only)
//   GENERATION <path> <n>                   bucket object generation seen
//                                           when the zip was pinned

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseYarnLock, SEMVER } from './lib/lockfile-grammar.mjs';
import { escapeData } from './lib/gate-report.mjs';

export const PIN_FILE = 'e2e/browsers.sha256';
const TITLE = 'Browser pin mismatch';

// Where each kind of zip can be downloaded from, in order. The pinned bytes
// are the publisher's:
//   headless shell: the Chrome for Testing bucket (Google's), first; the
//     Playwright CDN URL the installer uses is only a fallback, and on
//     2026-11-28 it answered with a 307 redirect to that same object;
//   ffmpeg: the Playwright mirrors (Microsoft's), in the installer's order.
const CFT_BUCKET = 'https://storage.googleapis.com/chrome-for-testing-public';
export function sourcesFor(zipPath) {
  if (zipPath.startsWith('builds/cft/')) {
    return [`${CFT_BUCKET}/${zipPath.slice('builds/cft/'.length)}`, `https://cdn.playwright.dev/${zipPath}`];
  }
  return [
    `https://cdn.playwright.dev/dbazure/download/playwright/${zipPath}`,
    `https://playwright.download.prss.microsoft.com/dbazure/download/playwright/${zipPath}`,
    `https://cdn.playwright.dev/${zipPath}`,
  ];
}

// The SLSA provenance the Chrome for Testing bucket publishes next to each
// zip (<zip URL>.intoto.jsonl), or null for a zip that has none (ffmpeg).
export function provenanceFor(zipPath) {
  return zipPath.startsWith('builds/cft/') ? `${CFT_BUCKET}/${zipPath.slice('builds/cft/'.length)}.intoto.jsonl` : null;
}

export class PinError extends Error {}

// e2e/browsers.sha256 -> { version, entries: [{ sha256, path }],
// provenance: Map path -> { builder, keyid }, generation: Map path -> n }.
export function parsePin(text) {
  const lines = text.split('\n');
  if (lines.at(-1) === '') lines.pop();
  let version = null;
  const entries = [];
  const provenance = new Map();
  const generation = new Map();
  const ZIP_PATH = 'builds\\/[A-Za-z0-9._-]+(?:\\/[A-Za-z0-9._-]+)*\\.zip';
  lines.forEach((line, i) => {
    const where = `${PIN_FILE} line ${i + 1}`;
    if (line === '' || line.startsWith('#')) return;
    const v = /^playwright-core (\S+)$/.exec(line);
    if (v) {
      if (version !== null) throw new PinError(`${where}: a second "playwright-core" line`);
      if (!SEMVER.test(v[1])) throw new PinError(`${where}: "${v[1]}" is not a version`);
      version = v[1];
      return;
    }
    const pv = new RegExp(`^provenance (${ZIP_PATH}) (//[A-Za-z0-9._/-]+) (gcpkms://[A-Za-z0-9._/-]+)$`).exec(line);
    if (pv) {
      if (provenance.has(pv[1])) throw new PinError(`${where}: a second provenance line for ${pv[1]}`);
      provenance.set(pv[1], { builder: pv[2], keyid: pv[3] });
      return;
    }
    const g = new RegExp(`^generation (${ZIP_PATH}) ([0-9]{1,20})$`).exec(line);
    if (g) {
      if (generation.has(g[1])) throw new PinError(`${where}: a second generation line for ${g[1]}`);
      generation.set(g[1], g[2]);
      return;
    }
    const e = new RegExp(`^([0-9a-f]{64}) {2}(${ZIP_PATH})$`).exec(line);
    if (!e) {
      throw new PinError(`${where}: expected "playwright-core <version>", "<sha256, 64 lowercase hex>  builds/<path>.zip", "provenance builds/<path>.zip //<builder> gcpkms://<keyid>" or "generation builds/<path>.zip <number>", got ${JSON.stringify(line.slice(0, 120))}`);
    }
    if (e[2].split('/').some((s) => s === '.' || s === '..')) throw new PinError(`${where}: "." or ".." in ${e[2]}`);
    if (entries.some((x) => x.path === e[2])) throw new PinError(`${where}: ${e[2]} is pinned twice`);
    entries.push({ sha256: e[1], path: e[2] });
  });
  if (version === null) throw new PinError(`${PIN_FILE}: no "playwright-core <version>" line`);
  if (entries.length === 0) throw new PinError(`${PIN_FILE}: no zip is pinned`);
  for (const p of [...provenance.keys(), ...generation.keys()]) {
    if (!entries.some((e) => e.path === p)) throw new PinError(`${PIN_FILE}: a provenance or generation line for ${p}, which has no SHA-256 line`);
  }
  return { version, entries, provenance, generation };
}

// browsers.json of playwright-core -> the zips `playwright install chromium
// --only-shell` downloads on linux x64, with the directory each one is
// installed to.
export function expectedZips(browsersJson) {
  const byName = new Map((browsersJson.browsers ?? []).map((b) => [b.name, b]));
  const shell = byName.get('chromium-headless-shell');
  const ffmpeg = byName.get('ffmpeg');
  if (!shell || !ffmpeg) throw new PinError('browsers.json of playwright-core has no chromium-headless-shell or no ffmpeg entry');
  for (const b of [shell, ffmpeg]) {
    if (!/^[0-9]+$/.test(String(b.revision))) throw new PinError(`browsers.json: ${b.name} revision ${JSON.stringify(b.revision)} is not a number`);
    // A revision override replaces the build for some platforms; the pin
    // does not model that, so it must not happen silently.
    if (b.revisionOverrides && Object.keys(b.revisionOverrides).length > 0) {
      throw new PinError(`browsers.json: ${b.name} has revisionOverrides (${Object.keys(b.revisionOverrides).join(', ')}), which ${PIN_FILE} does not support`);
    }
  }
  if (!/^[0-9]+(\.[0-9]+){3}$/.test(String(shell.browserVersion))) {
    throw new PinError(`browsers.json: chromium-headless-shell browserVersion ${JSON.stringify(shell.browserVersion)} is not a Chrome version`);
  }
  return [
    {
      name: 'chromium-headless-shell',
      label: `chrome-headless-shell ${shell.browserVersion} (revision ${shell.revision})`,
      browserVersion: shell.browserVersion,
      path: `builds/cft/${shell.browserVersion}/linux64/chrome-headless-shell-linux64.zip`,
      dir: `chromium_headless_shell-${shell.revision}`,
    },
    {
      name: 'ffmpeg',
      label: `ffmpeg (revision ${ffmpeg.revision})`,
      path: `builds/ffmpeg/${ffmpeg.revision}/ffmpeg-linux.zip`,
      dir: `ffmpeg-${ffmpeg.revision}`,
    },
  ];
}

function readText(file) {
  try {
    return readFileSync(file, 'utf8');
  } catch (e) {
    const err = new Error(`cannot read ${file}: ${e.message}`);
    err.exitCode = 2;
    throw err;
  }
}

// The playwright-core that e2e's @playwright/test loads, and the two CLIs.
export function resolvePlaywright(root) {
  const from = (dir) => createRequire(path.join(dir, 'noop.js'));
  const e2e = path.join(root, 'e2e');
  try {
    const testPkg = from(e2e).resolve('@playwright/test/package.json');
    const pwPkg = from(path.dirname(testPkg)).resolve('playwright/package.json');
    const corePkg = from(path.dirname(pwPkg)).resolve('playwright-core/package.json');
    const bddPkg = from(e2e).resolve('playwright-bdd/package.json');
    const bdd = JSON.parse(readText(bddPkg));
    const test = JSON.parse(readText(testPkg));
    return {
      coreDir: path.dirname(corePkg),
      playwrightCli: path.join(path.dirname(testPkg), test.bin.playwright),
      bddgenCli: path.join(path.dirname(bddPkg), bdd.bin.bddgen),
    };
  } catch (e) {
    if (e.exitCode) throw e;
    const err = new Error(`cannot resolve @playwright/test -> playwright -> playwright-core and playwright-bdd from ${e2e} (run yarn install:all): ${e.message}`);
    err.exitCode = 2;
    throw err;
  }
}

// Returns { ok, lines } where lines is what to print. Throws (exitCode 2)
// only when something cannot be read.
export function checkBrowserPin(root) {
  const out = [];
  const errors = [];
  const error = (message) => errors.push(`::error file=${PIN_FILE},title=${TITLE}::${escapeData(message)}`);

  const pw = resolvePlaywright(root);
  const core = JSON.parse(readText(path.join(pw.coreDir, 'package.json')));
  const browsers = JSON.parse(readText(path.join(pw.coreDir, 'browsers.json')));
  out.push(`playwright-core (node_modules): ${core.version} at ${pw.coreDir}`);

  let lockVersions;
  try {
    const { byPackage } = parseYarnLock(readText(path.join(root, 'yarn.lock')));
    lockVersions = [...byPackage.values()].filter((p) => p.name === 'playwright-core').map((p) => p.version).sort();
  } catch (e) {
    if (e.exitCode) throw e;
    lockVersions = null;
    error(`yarn.lock could not be parsed: ${e.message}`);
  }
  if (lockVersions) out.push(`playwright-core (yarn.lock):    ${lockVersions.join(', ') || 'none'}`);

  let pin = null;
  try {
    pin = parsePin(readText(path.join(root, PIN_FILE)));
    out.push(`playwright-core (${PIN_FILE}): ${pin.version}`);
  } catch (e) {
    if (e.exitCode) throw e;
    error(e.message);
  }

  let expected = null;
  try {
    expected = expectedZips(browsers);
    for (const z of expected) out.push(`browsers.json: ${z.label} -> ${z.path}`);
  } catch (e) {
    error(e.message);
  }

  if (lockVersions && (lockVersions.length !== 1 || lockVersions[0] !== core.version)) {
    error(`yarn.lock has playwright-core ${lockVersions.join(', ') || 'none'}, node_modules has ${core.version}: exactly one version is expected, the installed one. Run yarn install:all; if yarn.lock still has two, run \`yarn why playwright-core\` and align the ranges that pull it in (the @playwright/test version in e2e/package.json and any other package that depends on playwright or playwright-core) so they resolve to one version: two versions would mean two browser builds, one of them unpinned.`);
  }

  if (pin && expected) {
    const howTo = `A PR that updates Playwright must update ${PIN_FILE} in the same PR: set "playwright-core ${core.version}" and, for each zip below, the SHA-256 of the zip as its publisher serves it: the headless shell from the Chrome for Testing bucket, checked against the SLSA provenance next to it; ffmpeg from the Playwright mirrors, compared with the hash nixpkgs recorded when it has one. See CONTRIBUTING.md, "Playwright upgrades". Zips of ${core.version}: ${expected.map((z) => `${z.path} (${z.label}; ${sourcesFor(z.path).join(' , ')})`).join('; ')}.`;
    if (pin.version !== core.version) {
      error(`playwright-core is ${core.version}, but ${PIN_FILE} pins the browser zips of ${pin.version}. ${howTo}`);
    } else {
      const want = new Set(expected.map((z) => z.path));
      const have = new Set(pin.entries.map((e) => e.path));
      const missing = [...want].filter((p) => !have.has(p));
      const extra = [...have].filter((p) => !want.has(p));
      for (const z of expected) {
        const needs = provenanceFor(z.path) !== null;
        if (needs && (!pin.provenance.has(z.path) || !pin.generation.has(z.path))) {
          error(`${PIN_FILE} has no "provenance ${z.path} <builder> <keyid>" or no "generation ${z.path} <number>" line: the headless shell is pinned with the builder and signing key its SLSA provenance names and the bucket object generation. ${howTo}`);
        }
        if (!needs && (pin.provenance.has(z.path) || pin.generation.has(z.path))) {
          error(`${PIN_FILE} has a provenance or generation line for ${z.path}, which has no provenance in the Chrome for Testing bucket.`);
        }
      }
      if (missing.length || extra.length) {
        error(`${PIN_FILE} does not pin the zips of playwright-core ${core.version}${missing.length ? `; missing: ${missing.join(', ')}` : ''}${extra.length ? `; not used by this version: ${extra.join(', ')}` : ''}. ${howTo}`);
      }
    }
  }

  if (errors.length) return { ok: false, lines: [...out, ...errors] };
  out.push(`OK: ${PIN_FILE} pins the browser zips of playwright-core ${core.version}.`);
  out.push('Result: PASS');
  const entries = [
    `VERSION ${core.version}`,
    `CLI playwright ${pw.playwrightCli}`,
    `CLI bddgen ${pw.bddgenCli}`,
    `CORE ${path.join(pw.coreDir, 'index.mjs')}`,
    ...expected.map((z) => {
      const { sha256 } = pin.entries.find((e) => e.path === z.path);
      return ['ZIP', sha256, z.path, z.dir, ...sourcesFor(z.path)].join(' ');
    }),
    ...expected.filter((z) => provenanceFor(z.path)).flatMap((z) => {
      const { builder, keyid } = pin.provenance.get(z.path);
      return [`PROVENANCE ${z.path} ${provenanceFor(z.path)} ${builder} ${keyid}`, `GENERATION ${z.path} ${pin.generation.get(z.path)}`];
    }),
  ];
  return { ok: true, lines: out, entries, browserVersion: expected[0].browserVersion };
}

function main(argv) {
  let root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  let printEntries = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--entries') printEntries = true;
    else if (argv[i] === '--root' && argv[i + 1]) root = path.resolve(argv[++i]);
    else {
      console.error('usage: node scripts/check-browser-pin.mjs [--root <repo>] [--entries]');
      return 2;
    }
  }
  try {
    const result = checkBrowserPin(root);
    for (const line of result.lines) console.log(line);
    if (!result.ok) return 1;
    if (printEntries) {
      console.log(`BROWSER_VERSION ${result.browserVersion}`);
      for (const line of result.entries) console.log(line);
    }
    return 0;
  } catch (e) {
    // Not a mismatch: the check could not read what it compares.
    console.error(`::error file=${PIN_FILE},title=Browser pin check could not run::${escapeData(e.message)}`);
    return e.exitCode ?? 2;
  }
}

// Run only as the CLI, not when the tests import it.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
