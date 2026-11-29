// Tests for scripts/check-browser-pin.mjs (the check that e2e/browsers.sha256
// pins the browser zips of the playwright-core in use). Built-in test runner,
// no network, no dependencies. Most cases build a throwaway repository in a
// temp dir (yarn.lock, a node_modules with @playwright/test -> playwright ->
// playwright-core and playwright-bdd, e2e/browsers.sha256) and run the CLI
// with --root there; one runs it against this repository, so it needs
// `yarn install` first.
//   node --test scripts/check-browser-pin.test.mjs

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { expectedZips, parsePin, PinError, provenanceFor, sourcesFor } from './check-browser-pin.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'check-browser-pin.mjs');
const SHELL_SHA = '77a6442fd3c8acd3bef9e1067fc26f5ef464277d22f0e8cb58dc3e4077a3e458';
const FFMPEG_SHA = 'ee986434d158f74fb5d9c5ff1092026ceedb63f324fe90b5be89460926b7b679';

const temps = [];
after(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});

const browsersJson = ({ shellVersion = '159.0.8154.6', shellRevision = '1255', ffmpegRevision = '1013', overrides } = {}) => ({
  browsers: [
    { name: 'chromium', revision: shellRevision, browserVersion: shellVersion },
    {
      name: 'chromium-headless-shell',
      revision: shellRevision,
      browserVersion: shellVersion,
      ...(overrides ? { revisionOverrides: overrides } : {}),
    },
    { name: 'ffmpeg', revision: ffmpegRevision },
  ],
});

const lockEntry = (name, version) =>
  `${name}@${version}:\n` +
  `  version "${version}"\n` +
  `  resolved "https://registry.yarnpkg.com/${name}/-/${name}-${version}.tgz#0000000000000000000000000000000000000000"\n` +
  `  integrity sha512-AAAA\n`;

const BUILDER = '//bcid.corp.google.com/builders/luci/chrome/l2';
const KEYID = 'gcpkms://projects/chops-kms/locations/global/keyRings/chrome-official/cryptoKeys/official-signing-key-bcid-l2/cryptoKeyVersions/1';
const pinText = ({ version = '1.65.1', shellPath = 'builds/cft/159.0.8154.6/linux64/chrome-headless-shell-linux64.zip', ffmpegPath = 'builds/ffmpeg/1013/ffmpeg-linux.zip', meta = `provenance ${shellPath} ${BUILDER} ${KEYID}\ngeneration ${shellPath} 1794440055755891\n`, extra = '' } = {}) =>
  `# comment\n\nplaywright-core ${version}\n${SHELL_SHA}  ${shellPath}\n${FFMPEG_SHA}  ${ffmpegPath}\n${meta}${extra}`;

// A repository where everything agrees on 1.65.1, unless overridden.
function repo({ coreVersion = '1.65.1', lockVersions = [coreVersion], browsers = browsersJson(), pin = pinText(), noModules = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'browser-pin-'));
  temps.push(dir);
  const files = {
    'yarn.lock': ['# yarn lockfile v1', '', '', ...lockVersions.map((v) => lockEntry('playwright-core', v))].join('\n'),
    'e2e/browsers.sha256': pin,
    'e2e/package.json': JSON.stringify({ name: '@demo/e2e', private: true }),
  };
  if (!noModules) {
    Object.assign(files, {
      'node_modules/@playwright/test/package.json': JSON.stringify({ name: '@playwright/test', version: coreVersion, bin: { playwright: 'cli.js' } }),
      'node_modules/playwright/package.json': JSON.stringify({ name: 'playwright', version: coreVersion }),
      'node_modules/playwright-core/package.json': JSON.stringify({ name: 'playwright-core', version: coreVersion }),
      'node_modules/playwright-core/browsers.json': JSON.stringify(browsers),
      'node_modules/playwright-bdd/package.json': JSON.stringify({ name: 'playwright-bdd', version: '9.2.1', bin: { bddgen: 'dist/cli/index.js' } }),
    });
  }
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, rel)), { recursive: true });
    writeFileSync(join(dir, rel), content);
  }
  return dir;
}

const run = (args) => {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
};

describe('check-browser-pin CLI', () => {
  it('passes on this repository (needs yarn install)', () => {
    const r = run([]);
    assert.equal(r.code, 0, r.out + r.err);
    assert.equal(r.out.split('\n').filter((l) => l === 'Result: PASS').length, 1);
  });

  it('passes when the pin, node_modules and yarn.lock agree', () => {
    const r = run(['--root', repo()]);
    assert.equal(r.code, 0, r.out + r.err);
    assert.match(r.out, /^Result: PASS$/m);
    assert.doesNotMatch(r.out, /^ZIP /m, 'no entries without --entries');
  });

  it('--entries prints the zips, install directories and sources in order', () => {
    const root = repo();
    const r = run(['--root', root, '--entries']);
    assert.equal(r.code, 0, r.out + r.err);
    const zips = r.out.split('\n').filter((l) => l.startsWith('ZIP '));
    assert.deepEqual(zips, [
      `ZIP ${SHELL_SHA} builds/cft/159.0.8154.6/linux64/chrome-headless-shell-linux64.zip chromium_headless_shell-1255 ` +
        'https://storage.googleapis.com/chrome-for-testing-public/159.0.8154.6/linux64/chrome-headless-shell-linux64.zip ' +
        'https://cdn.playwright.dev/builds/cft/159.0.8154.6/linux64/chrome-headless-shell-linux64.zip',
      `ZIP ${FFMPEG_SHA} builds/ffmpeg/1013/ffmpeg-linux.zip ffmpeg-1013 ` +
        'https://cdn.playwright.dev/dbazure/download/playwright/builds/ffmpeg/1013/ffmpeg-linux.zip ' +
        'https://playwright.download.prss.microsoft.com/dbazure/download/playwright/builds/ffmpeg/1013/ffmpeg-linux.zip ' +
        'https://cdn.playwright.dev/builds/ffmpeg/1013/ffmpeg-linux.zip',
    ]);
    assert.deepEqual(
      r.out.split('\n').filter((l) => l.startsWith('PROVENANCE ')),
      [
        'PROVENANCE builds/cft/159.0.8154.6/linux64/chrome-headless-shell-linux64.zip ' +
          `https://storage.googleapis.com/chrome-for-testing-public/159.0.8154.6/linux64/chrome-headless-shell-linux64.zip.intoto.jsonl ${BUILDER} ${KEYID}`,
      ],
      'provenance for the headless shell only',
    );
    assert.match(r.out, /^GENERATION builds\/cft\/159\.0\.8154\.6\/linux64\/chrome-headless-shell-linux64\.zip 1794440055755891$/m);
    assert.match(r.out, /^VERSION 1\.65\.1$/m);
    assert.match(r.out, /^BROWSER_VERSION 159\.0\.8154\.6$/m);
    assert.ok(r.out.includes(`CLI playwright ${join(root, 'node_modules/@playwright/test/cli.js')}\n`));
    assert.ok(r.out.includes(`CLI bddgen ${join(root, 'node_modules/playwright-bdd/dist/cli/index.js')}\n`));
    assert.ok(r.out.includes(`CORE ${join(root, 'node_modules/playwright-core/index.mjs')}\n`));
  });

  it('fails a Playwright update that did not update the pin, and says what to change', () => {
    // What a Dependabot PR looks like: yarn.lock and node_modules move to the
    // new playwright-core (with new browser builds), the pin does not.
    const root = repo({ coreVersion: '1.66.0', browsers: browsersJson({ shellVersion: '160.0.8200.1', shellRevision: '1260', ffmpegRevision: '1014' }) });
    const r = run(['--root', root, '--entries']);
    assert.equal(r.code, 1, r.out + r.err);
    assert.doesNotMatch(r.out, /Result: PASS/);
    assert.doesNotMatch(r.out, /^ZIP /m, 'no entries when the check fails');
    const error = r.out.split('\n').find((l) => l.startsWith('::error file=e2e/browsers.sha256,title=Browser pin mismatch::'));
    assert.ok(error, r.out);
    assert.match(error, /playwright-core is 1\.66\.0, but e2e\/browsers\.sha256 pins the browser zips of 1\.65\.1/);
    assert.match(error, /set "playwright-core 1\.66\.0"/);
    assert.match(error, /from the Chrome for Testing bucket, checked against the SLSA provenance/);
    assert.doesNotMatch(error, /both origins/);
    assert.match(error, /CONTRIBUTING\.md, "Playwright upgrades"/);
    assert.match(error, /builds\/cft\/160\.0\.8200\.1\/linux64\/chrome-headless-shell-linux64\.zip/);
    assert.match(error, /storage\.googleapis\.com\/chrome-for-testing-public\/160\.0\.8200\.1\//);
    assert.match(error, /builds\/ffmpeg\/1014\/ffmpeg-linux\.zip/);
  });

  it('fails when the pinned paths are not the ones browsers.json gives', () => {
    const root = repo({ browsers: browsersJson({ ffmpegRevision: '1014' }) });
    const r = run(['--root', root]);
    assert.equal(r.code, 1, r.out + r.err);
    assert.match(r.out, /missing: builds\/ffmpeg\/1014\/ffmpeg-linux\.zip/);
    assert.match(r.out, /not used by this version: builds\/ffmpeg\/1013\/ffmpeg-linux\.zip/);
  });

  it('fails when the pin has a zip this version does not use', () => {
    const extra = `${'a'.repeat(64)}  builds/cft/159.0.8154.6/linux64/chrome-linux64.zip\n`;
    const r = run(['--root', repo({ pin: pinText({ extra }) })]);
    assert.equal(r.code, 1, r.out + r.err);
    assert.match(r.out, /not used by this version: builds\/cft\/159\.0\.8154\.6\/linux64\/chrome-linux64\.zip/);
  });

  it('fails with two playwright-core versions in yarn.lock', () => {
    const r = run(['--root', repo({ lockVersions: ['1.65.1', '1.64.0'] })]);
    assert.equal(r.code, 1, r.out + r.err);
    assert.match(r.out, /yarn\.lock has playwright-core 1\.64\.0, 1\.65\.1, node_modules has 1\.65\.1: exactly one version/);
    assert.match(r.out, /`yarn why playwright-core` and align the ranges/);
  });

  it('fails when yarn.lock and node_modules disagree', () => {
    const r = run(['--root', repo({ lockVersions: ['1.66.0'] })]);
    assert.equal(r.code, 1, r.out + r.err);
    assert.match(r.out, /yarn\.lock has playwright-core 1\.66\.0, node_modules has 1\.65\.1/);
  });

  it('fails when browsers.json has a revision override', () => {
    const r = run(['--root', repo({ browsers: browsersJson({ overrides: { 'ubuntu24.04-x64': '1250' } }) })]);
    assert.equal(r.code, 1, r.out + r.err);
    assert.match(r.out, /revisionOverrides \(ubuntu24\.04-x64\)/);
  });

  it('fails on a malformed pin file', () => {
    const r = run(['--root', repo({ pin: pinText({ extra: 'not a pin line\n' }) })]);
    assert.equal(r.code, 1, r.out + r.err);
    assert.match(r.out, /e2e\/browsers\.sha256 line 8: expected/);
  });

  it('fails when the headless shell has no provenance or no generation line', () => {
    const shell = 'builds/cft/159.0.8154.6/linux64/chrome-headless-shell-linux64.zip';
    for (const meta of ['', `provenance ${shell} ${BUILDER} ${KEYID}\n`, `generation ${shell} 1\n`]) {
      const r = run(['--root', repo({ pin: pinText({ meta }) })]);
      assert.equal(r.code, 1, r.out + r.err);
      assert.match(r.out, /has no "provenance builds\/cft\/.* <builder> <keyid>" or no "generation/);
    }
  });

  it('fails on a provenance line for ffmpeg, which has none', () => {
    const extra = `provenance builds/ffmpeg/1013/ffmpeg-linux.zip ${BUILDER} ${KEYID}\n`;
    const r = run(['--root', repo({ pin: pinText({ extra }) })]);
    assert.equal(r.code, 1, r.out + r.err);
    assert.match(r.out, /provenance or generation line for builds\/ffmpeg\/1013\/ffmpeg-linux\.zip, which has no provenance/);
  });

  it('exits 2 when playwright is not installed', () => {
    const r = run(['--root', repo({ noModules: true })]);
    assert.equal(r.code, 2, r.out + r.err);
    assert.match(r.err, /cannot resolve @playwright\/test/);
  });

  it('exits 2 on an unknown argument', () => {
    const r = run(['--bogus']);
    assert.equal(r.code, 2);
    assert.match(r.err, /usage:/);
  });
});

describe('parsePin', () => {
  it('reads the version and the entries, skipping comments and blank lines', () => {
    const shell = 'builds/cft/159.0.8154.6/linux64/chrome-headless-shell-linux64.zip';
    assert.deepEqual(parsePin(pinText()), {
      version: '1.65.1',
      entries: [
        { sha256: SHELL_SHA, path: shell },
        { sha256: FFMPEG_SHA, path: 'builds/ffmpeg/1013/ffmpeg-linux.zip' },
      ],
      provenance: new Map([[shell, { builder: BUILDER, keyid: KEYID }]]),
      generation: new Map([[shell, '1794440055755891']]),
    });
  });

  const bad = {
    'an uppercase hash': `playwright-core 1.65.1\n${SHELL_SHA.toUpperCase()}  builds/a.zip\n`,
    'a short hash': `playwright-core 1.65.1\n${SHELL_SHA.slice(1)}  builds/a.zip\n`,
    'one space between hash and path': `playwright-core 1.65.1\n${SHELL_SHA} builds/a.zip\n`,
    'a path outside builds/': `playwright-core 1.65.1\n${SHELL_SHA}  other/a.zip\n`,
    'a path with ..': `playwright-core 1.65.1\n${SHELL_SHA}  builds/../a.zip\n`,
    'a path that is not a zip': `playwright-core 1.65.1\n${SHELL_SHA}  builds/a.tar\n`,
    'trailing whitespace': `playwright-core 1.65.1\n${SHELL_SHA}  builds/a.zip \n`,
    'a path pinned twice': `playwright-core 1.65.1\n${SHELL_SHA}  builds/a.zip\n${FFMPEG_SHA}  builds/a.zip\n`,
    'two version lines': `playwright-core 1.65.1\nplaywright-core 1.65.1\n${SHELL_SHA}  builds/a.zip\n`,
    'no version line': `${SHELL_SHA}  builds/a.zip\n`,
    'a version that is not SemVer': `playwright-core 1.65\n${SHELL_SHA}  builds/a.zip\n`,
    'no entries': 'playwright-core 1.65.1\n',
    'a provenance line for a zip that is not pinned': `playwright-core 1.65.1\n${SHELL_SHA}  builds/a.zip\nprovenance builds/b.zip ${BUILDER} ${KEYID}\n`,
    'two provenance lines for one zip': `playwright-core 1.65.1\n${SHELL_SHA}  builds/a.zip\nprovenance builds/a.zip ${BUILDER} ${KEYID}\nprovenance builds/a.zip ${BUILDER} ${KEYID}\n`,
    'a provenance key id that is not gcpkms://': `playwright-core 1.65.1\n${SHELL_SHA}  builds/a.zip\nprovenance builds/a.zip ${BUILDER} https://key\n`,
    'a generation that is not a number': `playwright-core 1.65.1\n${SHELL_SHA}  builds/a.zip\ngeneration builds/a.zip 12a\n`,
  };
  for (const [name, text] of Object.entries(bad)) {
    it(`rejects ${name}`, () => {
      assert.throws(() => parsePin(text), PinError);
    });
  }
});

describe('expectedZips and sourcesFor', () => {
  it('maps browsers.json to the linux x64 zips and install directories', () => {
    assert.deepEqual(
      expectedZips(browsersJson()).map((z) => [z.path, z.dir]),
      [
        ['builds/cft/159.0.8154.6/linux64/chrome-headless-shell-linux64.zip', 'chromium_headless_shell-1255'],
        ['builds/ffmpeg/1013/ffmpeg-linux.zip', 'ffmpeg-1013'],
      ],
    );
  });

  it('rejects a browsers.json without the headless shell or ffmpeg', () => {
    assert.throws(() => expectedZips({ browsers: [{ name: 'ffmpeg', revision: '1013' }] }), PinError);
    assert.throws(() => expectedZips({}), PinError);
  });

  it('rejects a browser version that is not a Chrome version', () => {
    assert.throws(() => expectedZips(browsersJson({ shellVersion: '159.0' })), PinError);
  });

  it('lists the Chrome for Testing bucket (the publisher) first for the headless shell, then the Playwright CDN', () => {
    assert.deepEqual(sourcesFor('builds/cft/1.2.3.4/linux64/x.zip'), [
      'https://storage.googleapis.com/chrome-for-testing-public/1.2.3.4/linux64/x.zip',
      'https://cdn.playwright.dev/builds/cft/1.2.3.4/linux64/x.zip',
    ]);
  });

  it('gives the provenance URL next to a Chrome for Testing zip, and none for ffmpeg', () => {
    assert.equal(
      provenanceFor('builds/cft/1.2.3.4/linux64/x.zip'),
      'https://storage.googleapis.com/chrome-for-testing-public/1.2.3.4/linux64/x.zip.intoto.jsonl',
    );
    assert.equal(provenanceFor('builds/ffmpeg/1013/ffmpeg-linux.zip'), null);
  });
});
