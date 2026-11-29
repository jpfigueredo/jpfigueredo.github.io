// Tests for scripts/check-lockfile-sync.mjs (the check that runs before every
// install in CI and in the deploys). Built-in test runner, no network, no
// dependencies. Each case copies the script into a throwaway yarn workspace in
// a temp dir (the script reads the repository above its own folder) and runs
// it there; yarn 1 must be on PATH (`yarn workspaces info`). One case runs it
// against this repository.
//   node --test scripts/check-lockfile-sync.test.mjs

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'check-lockfile-sync.mjs');

const temps = [];
after(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});

// yarn 1's lockfile writer quotes a key that starts with anything but a
// letter, starts with true/false, or contains `:`, whitespace, `\`, `"`, `,`,
// `[` or `]` (so `web@*` stays bare, `"@demo/config@^1.0.0"` and
// `"foo@npm:web@^0.0.2"` are quoted). `quote` forces the other form.
const yarnKey = (p) =>
  /^(true|false)/.test(p) || /[:\s\\",[\]]/.test(p) || /^[0-9]/.test(p) || !/^[a-zA-Z]/.test(p) ? `"${p}"` : p;

// One lock entry in yarn 1 format.
const entry = (patterns, version, { quote } = {}) =>
  `${patterns.map((p) => (quote === undefined ? yarnKey(p) : quote ? `"${p}"` : p)).join(', ')}:\n` +
  `  version "${version}"\n` +
  `  resolved "https://registry.yarnpkg.com/x/-/x-${version}.tgz#0000000000000000000000000000000000000000"\n` +
  `  integrity sha512-AAAA\n`;

// A root with two workspaces: `web` (unscoped, prerelease) and `@demo/config`,
// both depending on one registry package.
function workspace({ lockEntries = [], webDeps = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'lockfile-sync-'));
  temps.push(dir);
  const files = {
    'package.json': { name: 'demo-root', version: '1.0.0', private: true, workspaces: ['web', 'packages/*'] },
    'web/package.json': {
      name: 'web',
      version: '1.0.0-beta.1',
      private: true,
      dependencies: { 'left-pad': '^1.3.0', '@demo/config': '*', ...webDeps },
    },
    'packages/config/package.json': { name: '@demo/config', version: '0.1.0', private: true, dependencies: { 'left-pad': '^1.3.0' } },
  };
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), `${JSON.stringify(content, null, 2)}\n`);
  }
  const lock = ['# yarn lockfile v1', '', '', entry(['left-pad@^1.3.0'], '1.3.0'), ...lockEntries].join('\n');
  writeFileSync(join(dir, 'yarn.lock'), lock);
  mkdirSync(join(dir, 'scripts'));
  copyFileSync(SCRIPT, join(dir, 'scripts', 'check-lockfile-sync.mjs'));
  return dir;
}

function check(dir) {
  const r = spawnSync(process.execPath, [join(dir, 'scripts', 'check-lockfile-sync.mjs')], { cwd: tmpdir(), encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

describe('registry copies of local packages in yarn.lock', () => {
  it('passes a lock with registry packages only', () => {
    const r = check(workspace());
    assert.equal(r.code, 0, r.err);
    assert.match(r.out, /in sync with 3 package\.json files/);
  });

  it('fails on an unscoped workspace name, as yarn writes it (bare web@*)', () => {
    // The entry yarn 1 wrote when "web": "*" did not match 1.0.0-beta.1.
    const lockEntry = entry(['web@*'], '0.0.2');
    assert.match(lockEntry, /^web@\*:\n/);
    const r = check(workspace({ lockEntries: [lockEntry] }));
    assert.equal(r.code, 1);
    assert.match(r.err, /yarn\.lock: web@\* \(version 0\.0\.2\) is a registry copy of the local package web/);
    assert.match(r.err, /never "\*"/);
  });

  it('fails on the same entry with a quoted key', () => {
    const r = check(workspace({ lockEntries: [entry(['web@*'], '0.0.2', { quote: true })] }));
    assert.equal(r.code, 1);
    assert.match(r.err, /yarn\.lock: web@\* \(version 0\.0\.2\) is a registry copy of the local package web/);
  });

  it('fails on an alias whose target is a workspace', () => {
    const r = check(
      workspace({ webDeps: { foo: 'npm:web@^0.0.2' }, lockEntries: [entry(['foo@npm:web@^0.0.2'], '0.0.2')] }),
    );
    assert.equal(r.code, 1);
    assert.match(r.err, /yarn\.lock: foo@npm:web@\^0\.0\.2 \(version 0\.0\.2\) is a registry copy of the local package web/);
  });

  it('fails on an alias whose target is a scoped workspace', () => {
    const r = check(workspace({ lockEntries: [entry(['foo@npm:@demo/config@^1.0.0'], '1.0.0')] }));
    assert.equal(r.code, 1);
    assert.match(r.err, /local package @demo\/config/);
  });

  it('fails on a scoped workspace name', () => {
    const r = check(workspace({ lockEntries: [entry(['@demo/config@^1.0.0'], '1.0.0')] }));
    assert.equal(r.code, 1);
    assert.match(r.err, /yarn\.lock: @demo\/config@\^1\.0\.0 \(version 1\.0\.0\) is a registry copy of the local package @demo\/config/);
  });

  it('fails on every pattern of a shared entry', () => {
    const r = check(workspace({ lockEntries: [entry(['web@*', 'web@^0.0.2'], '0.0.2')] }));
    assert.equal(r.code, 1);
    assert.match(r.err, /web@\* \(version 0\.0\.2\)/);
    assert.match(r.err, /web@\^0\.0\.2 \(version 0\.0\.2\)/);
  });

  it('fails on an alias that installs under a workspace name', () => {
    const r = check(workspace({ lockEntries: [entry(['web@npm:left-pad@^1.3.0'], '1.3.0')] }));
    assert.equal(r.code, 1);
    assert.match(r.err, /web@npm:left-pad@\^1\.3\.0 .* local package web/);
  });

  it('fails on the root package name', () => {
    const r = check(workspace({ lockEntries: [entry(['demo-root@^1.0.0'], '1.0.0')] }));
    assert.equal(r.code, 1);
    assert.match(r.err, /local package demo-root/);
  });

  it('does not flag names that only start like a workspace', () => {
    const r = check(
      workspace({
        webDeps: { 'web-vitals': '^4.0.0', '@demo/config-extra': '^1.0.0', webpack: '^5.0.0' },
        lockEntries: [entry(['web-vitals@^4.0.0'], '4.2.4'), entry(['@demo/config-extra@^1.0.0'], '1.0.0'), entry(['webpack@^5.0.0'], '5.0.0')],
      }),
    );
    assert.equal(r.code, 0, r.err);
  });

  it('still reports a workspace range the local version does not satisfy', () => {
    // web is 1.0.0-beta.1: "*" does not match a prerelease in yarn 1.
    const dir = workspace();
    writeFileSync(
      join(dir, 'packages/config/package.json'),
      `${JSON.stringify({ name: '@demo/config', version: '0.1.0', private: true, dependencies: { web: '*' } }, null, 2)}\n`,
    );
    const r = check(dir);
    assert.equal(r.code, 1);
    assert.match(r.err, /workspace dependency web does not match the local workspace version/);
  });
});

describe('this repository', () => {
  it('has no registry copy of a local package in yarn.lock', () => {
    const r = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stderr, /registry copy/);
  });
});
