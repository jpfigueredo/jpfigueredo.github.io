#!/usr/bin/env node
// Hashing and provenance checks for scripts/e2e-exec.sh, in Node (crypto)
// rather than sha256sum, find and sort from PATH: under yarn and turbo, PATH
// starts with node_modules/.bin, where any package can put a bin with any
// name.
//
// Usage:
//   node scripts/e2e-verify.mjs sha256 <file>
//       prints the SHA-256 (hex) of the file.
//   node scripts/e2e-verify.mjs provenance <file.intoto.jsonl> <sha256> <builder> <keyid>
//       checks the DSSE envelope of an in-toto statement (SLSA provenance, as
//       the Chrome for Testing bucket publishes it next to each zip): exactly
//       one signature, whose keyid is <keyid>; exactly one subject, whose
//       sha256 is <sha256>; builder id <builder>. Prints the build times.
//       The DSSE signature itself is NOT verified: its public key (a Google
//       Cloud KMS key) is not published anywhere this repository could pin.
//   node scripts/e2e-verify.mjs tree <browsers-dir> <install-dir>...
//       prints one SHA-256 over every file, symlink and directory under the
//       install directories (relative path, type, mode, symlink target, file
//       SHA-256), sorted by path, leaving out the two markers Playwright
//       writes at the top of each (INSTALLATION_COMPLETE, and
//       DEPENDENCIES_VALIDATED on the first launch).
//   node scripts/e2e-verify.mjs nar <dir> [top-level name to skip]...
//       prints the NAR hash (sha256-<base64>) of the directory, the format
//       nixpkgs' fetchzip pins: to compare an installed browser with the hash
//       nixpkgs recorded for the same build (CONTRIBUTING.md, "Playwright
//       upgrades").
// Exit 1 on a failed check, 2 on a usage error or an unreadable file.

import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, readlinkSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export class VerifyError extends Error {}

export const sha256Hex = (buf) => createHash('sha256').update(buf).digest('hex');

const MARKERS = new Set(['INSTALLATION_COMPLETE', 'DEPENDENCIES_VALIDATED']);
const byBytes = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b));

// The in-toto statement of a DSSE envelope (one JSON object per line; the
// bucket's files have one line). Returns { builder, started, finished }.
export function checkProvenance(text, sha256, builder, keyid) {
  const lines = text.split('\n').filter((l) => l.trim() !== '');
  if (lines.length !== 1) throw new VerifyError(`expected one DSSE envelope, found ${lines.length} lines`);
  let envelope;
  let statement;
  try {
    envelope = JSON.parse(lines[0]);
  } catch (e) {
    throw new VerifyError(`not JSON: ${e.message}`);
  }
  const signatures = Array.isArray(envelope.signatures) ? envelope.signatures : [];
  if (signatures.length !== 1) throw new VerifyError(`expected exactly one signature, found ${signatures.length}`);
  if (signatures[0]?.keyid !== keyid) {
    throw new VerifyError(`the signature's keyid is ${JSON.stringify(signatures[0]?.keyid)}, the pinned one is ${keyid}`);
  }
  if (envelope.payloadType !== 'application/vnd.in-toto+json' || typeof envelope.payload !== 'string') {
    throw new VerifyError(`not an in-toto DSSE envelope (payloadType ${JSON.stringify(envelope.payloadType)})`);
  }
  try {
    statement = JSON.parse(Buffer.from(envelope.payload, 'base64').toString('utf8'));
  } catch (e) {
    throw new VerifyError(`payload is not base64 JSON: ${e.message}`);
  }
  if (!/^https:\/\/in-toto\.io\/Statement\/v[0-9.]+$/.test(statement._type ?? '')) {
    throw new VerifyError(`not an in-toto statement (_type ${JSON.stringify(statement._type)})`);
  }
  if (!/^https:\/\/slsa\.dev\/provenance\/v[0-9.]+$/.test(statement.predicateType ?? '')) {
    throw new VerifyError(`not SLSA provenance (predicateType ${JSON.stringify(statement.predicateType)})`);
  }
  const subjects = Array.isArray(statement.subject) ? statement.subject : [];
  if (subjects.length !== 1) throw new VerifyError(`expected exactly one subject, found ${subjects.length}`);
  const got = subjects[0]?.digest?.sha256;
  if (got !== sha256) {
    throw new VerifyError(`the provenance subject has sha256 ${JSON.stringify(got)}, the pinned zip is ${sha256}`);
  }
  const p = statement.predicate ?? {};
  if (p.builder?.id !== builder) {
    throw new VerifyError(`the builder is ${JSON.stringify(p.builder?.id)}, the pinned one is ${builder}`);
  }
  return {
    builder: p.builder.id,
    started: p.metadata?.buildStartedOn ?? '(none)',
    finished: p.metadata?.buildFinishedOn ?? '(none)',
  };
}

// One digest over the install directories, see the usage above.
export function treeDigest(browsersDir, installDirs) {
  const lines = [];
  const walk = (rel, top) => {
    const abs = path.join(browsersDir, rel);
    const st = lstatSync(abs);
    const mode = (st.mode & 0o7777).toString(8);
    if (st.isSymbolicLink()) lines.push(`l ${mode} ${rel}\t${readlinkSync(abs)}`);
    else if (st.isFile()) lines.push(`f ${mode} ${rel}\t${sha256Hex(readFileSync(abs))}`);
    else if (st.isDirectory()) {
      lines.push(`d ${mode} ${rel}`);
      for (const name of readdirSync(abs).sort(byBytes)) {
        if (top && MARKERS.has(name)) continue;
        walk(`${rel}/${name}`, false);
      }
    } else lines.push(`? ${mode} ${rel}`);
  };
  for (const dir of [...installDirs].sort(byBytes)) walk(dir, true);
  return sha256Hex(lines.join('\n'));
}

// NAR serialization (Nix archive), hashed as nixpkgs' fetchzip does.
export function narHash(root, skipTop = []) {
  const h = createHash('sha256');
  const str = (value) => {
    const b = Buffer.isBuffer(value) ? value : Buffer.from(value);
    const len = Buffer.alloc(8);
    len.writeBigUInt64LE(BigInt(b.length));
    h.update(len);
    h.update(b);
    const pad = (8 - (b.length % 8)) % 8;
    if (pad) h.update(Buffer.alloc(pad));
  };
  const node = (p, top) => {
    const st = lstatSync(p);
    str('(');
    if (st.isSymbolicLink()) {
      str('type'); str('symlink'); str('target'); str(readlinkSync(p));
    } else if (st.isFile()) {
      str('type'); str('regular');
      if (st.mode & 0o100) { str('executable'); str(''); }
      str('contents'); str(readFileSync(p));
    } else if (st.isDirectory()) {
      str('type'); str('directory');
      for (const name of readdirSync(p).filter((n) => !(top && skipTop.includes(n))).sort(byBytes)) {
        str('entry'); str('('); str('name'); str(name); str('node'); node(path.join(p, name), false); str(')');
      }
    } else {
      throw new VerifyError(`${p}: not a file, directory or symlink`);
    }
    str(')');
  };
  str('nix-archive-1');
  node(root, true);
  return `sha256-${h.digest('base64')}`;
}

function main([command, ...args]) {
  try {
    if (command === 'sha256' && args.length === 1) {
      console.log(sha256Hex(readFileSync(args[0])));
    } else if (command === 'provenance' && args.length === 4 && /^[0-9a-f]{64}$/.test(args[1])) {
      const r = checkProvenance(readFileSync(args[0], 'utf8'), args[1], args[2], args[3]);
      console.log(`provenance: subject sha256 ${args[1]}, builder ${r.builder} and signing key id match the pin; built ${r.started} .. ${r.finished}; DSSE signature not verified`);
    } else if (command === 'tree' && args.length >= 2) {
      console.log(treeDigest(args[0], args.slice(1)));
    } else if (command === 'nar' && args.length >= 1) {
      console.log(narHash(args[0], args.slice(1)));
    } else {
      console.error('usage: node scripts/e2e-verify.mjs sha256 <file> | provenance <file> <sha256> <builder> <keyid> | tree <browsers-dir> <install-dir>... | nar <dir> [skip]...');
      return 2;
    }
    return 0;
  } catch (e) {
    if (e instanceof VerifyError) {
      console.error(`e2e-verify: ${e.message}`);
      return 1;
    }
    console.error(`e2e-verify: ${e.message}`);
    return 2;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}
