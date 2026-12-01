// Tests for scripts/e2e-verify.mjs (hashing and provenance checks of
// scripts/e2e-exec.sh). Built-in test runner, no network, no dependencies:
// provenance envelopes and directory trees are made in a temp dir.
//   node --test scripts/e2e-verify.test.mjs

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkProvenance, narHash, treeDigest, VerifyError } from './e2e-verify.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'e2e-verify.mjs');
const PIN = '77a6442fd3c8acd3bef9e1067fc26f5ef464277d22f0e8cb58dc3e4077a3e458';
const OTHER = 'a'.repeat(64);
const BUILDER = '//bcid.corp.google.com/builders/luci/chrome/l2';
const KEYID = 'gcpkms://projects/chops-kms/locations/global/keyRings/chrome-official/cryptoKeys/official-signing-key-bcid-l2/cryptoKeyVersions/1';

const temps = [];
after(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'e2e-verify-'));
  temps.push(d);
  return d;
};

// A DSSE envelope as the Chrome for Testing bucket publishes it (shape of
// the 159.0.8154.6 file), with the parts a test wants to change.
function envelope({ subject = [{ name: '_', digest: { sha256: PIN } }], type = 'https://in-toto.io/Statement/v0.1', predicateType = 'https://slsa.dev/provenance/v0.2', payloadType = 'application/vnd.in-toto+json', payload, builder = BUILDER, signatures = [{ keyid: KEYID, sig: 'AAAA' }] } = {}) {
  const statement = {
    _type: type,
    predicateType,
    subject,
    predicate: {
      builder: { id: builder },
      metadata: { buildStartedOn: '2026-11-11 21:16:29 +0000 UTC', buildFinishedOn: '2026-11-11 23:34:36 +0000 UTC' },
    },
  };
  return JSON.stringify({
    payloadType,
    payload: payload ?? Buffer.from(JSON.stringify(statement)).toString('base64'),
    signatures,
  });
}

const run = (args) => {
  const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  return { code: r.status, out: r.stdout, err: r.stderr };
};

describe('checkProvenance', () => {
  it('accepts a statement whose one subject is the pinned SHA-256', () => {
    const r = checkProvenance(`${envelope()}\n`, PIN, BUILDER, KEYID);
    assert.equal(r.builder, '//bcid.corp.google.com/builders/luci/chrome/l2');
    assert.equal(r.finished, '2026-11-11 23:34:36 +0000 UTC');
  });

  const bad = {
    'another digest (tampered provenance)': envelope({ subject: [{ name: '_', digest: { sha256: OTHER } }] }),
    'a subject without sha256': envelope({ subject: [{ name: '_', digest: { sha512: PIN } }] }),
    'two subjects, one of them the pin': envelope({ subject: [{ digest: { sha256: PIN } }, { digest: { sha256: OTHER } }] }),
    'no subject': envelope({ subject: [] }),
    'another payload type': envelope({ payloadType: 'text/plain' }),
    'a payload that is not base64 JSON': envelope({ payload: 'not json' }),
    'a statement that is not in-toto': envelope({ type: 'https://example.com/Statement' }),
    'a predicate that is not SLSA provenance': envelope({ predicateType: 'https://example.com/other' }),
    'two envelopes': `${envelope()}\n${envelope()}\n`,
    'not JSON': 'hello\n',
    'another builder': envelope({ builder: '//example.com/builders/other' }),
    'no builder': envelope({ builder: null }),
    'another signing key id': envelope({ signatures: [{ keyid: 'gcpkms://projects/other/key', sig: 'AAAA' }] }),
    'no signature': envelope({ signatures: [] }),
    'two signatures': envelope({ signatures: [{ keyid: KEYID, sig: 'AAAA' }, { keyid: KEYID, sig: 'BBBB' }] }),
    'an empty file': '',
  };
  for (const [name, text] of Object.entries(bad)) {
    it(`rejects ${name}`, () => {
      assert.throws(() => checkProvenance(text, PIN, BUILDER, KEYID), VerifyError);
    });
  }
});

describe('treeDigest', () => {
  function tree() {
    const root = tmp();
    mkdirSync(join(root, 'shell-1/bin'), { recursive: true });
    mkdirSync(join(root, 'ffmpeg-1'));
    writeFileSync(join(root, 'shell-1/bin/chrome'), 'binary');
    chmodSync(join(root, 'shell-1/bin/chrome'), 0o755);
    symlinkSync('chrome', join(root, 'shell-1/bin/link'));
    writeFileSync(join(root, 'ffmpeg-1/ffmpeg'), 'ffmpeg');
    return root;
  }
  const digest = (root) => treeDigest(root, ['shell-1', 'ffmpeg-1']);

  it('is the same for the same tree, whatever the order of the directories', () => {
    const a = tree();
    assert.equal(digest(a), digest(tree()));
    assert.equal(treeDigest(a, ['ffmpeg-1', 'shell-1']), digest(a));
  });

  it('leaves out the two top-level markers Playwright writes', () => {
    const a = tree();
    const before = digest(a);
    writeFileSync(join(a, 'shell-1/INSTALLATION_COMPLETE'), '');
    writeFileSync(join(a, 'ffmpeg-1/DEPENDENCIES_VALIDATED'), '');
    assert.equal(digest(a), before);
  });

  it('changes when the content, the mode, a symlink target or the file list changes', () => {
    const changes = [
      (r) => writeFileSync(join(r, 'ffmpeg-1/ffmpeg'), 'ffmpeg!'),
      (r) => chmodSync(join(r, 'shell-1/bin/chrome'), 0o644),
      (r) => { rmSync(join(r, 'shell-1/bin/link')); symlinkSync('other', join(r, 'shell-1/bin/link')); },
      (r) => writeFileSync(join(r, 'shell-1/bin/extra'), ''),
      (r) => writeFileSync(join(r, 'shell-1/bin/INSTALLATION_COMPLETE'), ''), // a marker below the top counts
    ];
    const base = digest(tree());
    for (const change of changes) {
      const r = tree();
      change(r);
      assert.notEqual(digest(r), base, change.toString());
    }
  });
});

describe('narHash', () => {
  function dir() {
    const root = tmp();
    writeFileSync(join(root, 'ffmpeg-linux'), 'x');
    chmodSync(join(root, 'ffmpeg-linux'), 0o755);
    writeFileSync(join(root, 'COPYING'), 'license');
    return root;
  }

  it('is in the sha256-<base64> form fetchzip pins, and deterministic', () => {
    const h = narHash(dir());
    assert.match(h, /^sha256-[A-Za-z0-9+/]{43}=$/);
    assert.equal(narHash(dir()), h);
  });

  it('skips the given top-level names, and counts the executable bit', () => {
    const a = dir();
    const before = narHash(a);
    writeFileSync(join(a, 'INSTALLATION_COMPLETE'), '');
    assert.notEqual(narHash(a), before);
    assert.equal(narHash(a, ['INSTALLATION_COMPLETE']), before);
    chmodSync(join(a, 'ffmpeg-linux'), 0o644);
    assert.notEqual(narHash(a, ['INSTALLATION_COMPLETE']), before);
  });
});

describe('e2e-verify CLI', () => {
  it('sha256 prints the hex SHA-256 of a file', () => {
    const f = join(tmp(), 'abc');
    writeFileSync(f, 'abc');
    const r = run(['sha256', f]);
    assert.equal(r.code, 0, r.err);
    assert.equal(r.out, 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad\n');
  });

  it('provenance exits 0 on a match and 1 on another digest', () => {
    const d = tmp();
    writeFileSync(join(d, 'good.intoto.jsonl'), `${envelope()}\n`);
    writeFileSync(join(d, 'bad.intoto.jsonl'), `${envelope({ subject: [{ name: '_', digest: { sha256: OTHER } }] })}\n`);
    const ok = run(['provenance', join(d, 'good.intoto.jsonl'), PIN, BUILDER, KEYID]);
    assert.equal(ok.code, 0, ok.err);
    assert.match(ok.out, /match the pin.*DSSE signature not verified/);
    const bad = run(['provenance', join(d, 'bad.intoto.jsonl'), PIN, BUILDER, KEYID]);
    assert.equal(bad.code, 1);
    assert.match(bad.err, new RegExp(`subject has sha256 "${OTHER}", the pinned zip is ${PIN}`));
  });

  it('exits 2 on a missing file and on a usage error', () => {
    assert.equal(run(['sha256', join(tmp(), 'missing')]).code, 2);
    assert.equal(run(['provenance', 'x']).code, 2);
    assert.equal(run(['provenance', 'x', 'not-a-sha', BUILDER, KEYID]).code, 2);
    assert.equal(run(['provenance', 'x', PIN]).code, 2, 'builder and keyid are required');
    assert.equal(run(['provenance', join(tmp(), 'missing'), PIN, BUILDER, KEYID]).code, 2, 'missing provenance');
    assert.equal(run(['bogus']).code, 2);
  });
});
