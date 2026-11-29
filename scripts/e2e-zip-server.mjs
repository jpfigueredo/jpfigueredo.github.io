#!/usr/bin/env node
// Serves the browser zips that scripts/e2e-exec.sh has already checked, so
// that `playwright install` downloads them from 127.0.0.1 and nowhere else.
// Started and stopped by scripts/e2e-exec.sh; not meant to be run by hand.
//
// Serves exactly the files given on the command line, by their relative
// path, and nothing else: no directory listing, no other path (404), only
// GET and HEAD (405). Listens on 127.0.0.1 on a port the system picks, and
// writes that port to <port-file> once it listens. Logs one line per request
// to <log-file> when its response ends: "GET /<path> 200 <size> bytes" for a
// zip sent whole, "GET /<path> aborted" when the client hung up first (the
// installer then retries), "<method> <url> <status>" otherwise. e2e-exec.sh
// reads it to check what the installer asked for.
//
// Usage: node scripts/e2e-zip-server.mjs <dir> <port-file> <log-file> <path>...

import { appendFileSync, createReadStream, renameSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';

const [dir, portFile, logFile, ...paths] = process.argv.slice(2);
if (!dir || !portFile || !logFile || paths.length === 0) {
  console.error('usage: node scripts/e2e-zip-server.mjs <dir> <port-file> <log-file> <path>...');
  process.exit(2);
}

// "/<path>" -> { file, size }, fixed before the server starts.
const files = new Map();
for (const p of paths) {
  if (!/^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(p) || p.split('/').some((s) => s === '.' || s === '..')) {
    console.error(`e2e-zip-server: not a plain relative path: ${JSON.stringify(p)}`);
    process.exit(2);
  }
  const file = path.join(dir, p);
  files.set(`/${p}`, { file, size: statSync(file).size });
}

const log = (line) => appendFileSync(logFile, `${line}\n`);

const server = createServer((req, res) => {
  const entry = files.get(req.url);
  let status = 200;
  if (req.method !== 'GET' && req.method !== 'HEAD') status = 405;
  else if (!entry) status = 404;
  if (status !== 200) {
    log(`${req.method} ${req.url} ${status}`);
    res.writeHead(status, { 'content-length': '0', connection: 'close' });
    res.end();
    return;
  }
  res.on('close', () => {
    log(res.writableFinished ? `${req.method} ${req.url} 200 ${entry.size} bytes` : `${req.method} ${req.url} aborted`);
  });
  res.writeHead(200, { 'content-type': 'application/zip', 'content-length': String(entry.size) });
  if (req.method === 'HEAD') {
    res.end();
    return;
  }
  createReadStream(entry.file).pipe(res);
});

server.listen(0, '127.0.0.1', () => {
  const { address, port } = server.address();
  log(`listening on http://${address}:${port}`);
  // Written whole, then renamed: e2e-exec.sh never reads half a number.
  writeFileSync(`${portFile}.tmp`, `${port}\n`);
  renameSync(`${portFile}.tmp`, portFile);
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => process.exit(0));
}
