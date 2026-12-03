// Tests for scripts/e2e-summary.mjs (the summary.json the e2e CI job
// uploads on every run). Built-in test runner, no network, no dependencies:
// Playwright JSON reports are written to a temp dir.
//   node --test scripts/e2e-summary.test.mjs

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { summarize } from './e2e-summary.mjs';

const SCRIPT = join(dirname(fileURLToPath(import.meta.url)), 'e2e-summary.mjs');
const SHA = 'b'.repeat(40);

const temps = [];
after(() => {
  for (const d of temps) rmSync(d, { recursive: true, force: true });
});
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'e2e-summary-'));
  temps.push(d);
  return d;
};

// One spec as the Playwright JSON reporter writes it (1.65 shape).
const spec = (title, status, results, tags = []) => ({
  title,
  tags,
  file: 'features/site/home.feature.spec.js',
  line: 6,
  tests: [{ projectName: 'chromium', status, results: results.map(([s, duration], retry) => ({ status: s, duration, retry })) }],
});

function report({ forbidOnly = true, retries = 1, specs = [spec('shows the heading', 'expected', [['passed', 678]])], stats } = {}) {
  return {
    config: { version: '1.65.1', forbidOnly, projects: [{ name: 'chromium', retries }] },
    suites: [
      {
        title: 'features/site/home.feature.spec.js',
        file: 'features/site/home.feature.spec.js',
        specs: [],
        suites: [{ title: 'Home page', file: 'features/site/home.feature.spec.js', specs, suites: [] }],
      },
    ],
    errors: [],
    stats: stats ?? { startTime: '2026-12-01T20:27:25.443Z', duration: 2091.99, expected: 1, skipped: 0, unexpected: 0, flaky: 0 },
  };
}

// Runs the CLI with only the environment given (plus PATH), like CI does.
function run(dir, { reportDoc, reportText, args = [], env = {} } = {}) {
  const reportPath = join(dir, 'report', 'e2e.json');
  const summaryPath = join(dir, 'out', 'summary.json');
  if (reportDoc || reportText !== undefined) {
    spawnSync('mkdir', ['-p', join(dir, 'report')]);
    writeFileSync(reportPath, reportText ?? JSON.stringify(reportDoc));
  }
  const r = spawnSync(process.execPath, [SCRIPT, reportPath, summaryPath, ...args], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, ...env },
  });
  const summary = existsSync(summaryPath) ? JSON.parse(readFileSync(summaryPath, 'utf8')) : null;
  return { ...r, summary, summaryPath };
}

describe('summarize()', () => {
  it('counts the outcomes and lists each test with its attempts', () => {
    const doc = report({
      specs: [
        spec('passes', 'expected', [['passed', 100]], ['@smoke']),
        spec('flakes', 'flaky', [['failed', 200], ['passed', 150]]),
        spec('fails', 'unexpected', [['failed', 300], ['failed', 310]]),
        spec('skipped', 'skipped', [['skipped', 0]]),
      ],
      stats: { startTime: 't', duration: 1000, expected: 1, skipped: 1, unexpected: 1, flaky: 1 },
    });
    const s = summarize({ reportText: JSON.stringify(doc), env: {}, suiteExitCode: 1 });
    assert.equal(s.report, 'ok');
    assert.deepEqual(s.stats, { startTime: 't', durationMs: 1000, expected: 1, unexpected: 1, flaky: 1, skipped: 1 });
    assert.deepEqual(
      s.tests.map((t) => [t.title, t.status, t.attempts, t.durationMs]),
      [
        ['Home page › passes', 'expected', 1, 100],
        ['Home page › flakes', 'flaky', 2, 350],
        ['Home page › fails', 'unexpected', 2, 610],
        ['Home page › skipped', 'skipped', 1, 0],
      ],
    );
    assert.deepEqual(s.tests[0].tags, ['@smoke']);
    assert.equal(s.tests[0].project, 'chromium');
    assert.equal(s.suiteExitCode, 1);
  });

  it('records forbidOnly and the retries of each project from the report', () => {
    const s = summarize({ reportText: JSON.stringify(report({ forbidOnly: false, retries: 0 })), env: {}, suiteExitCode: 0 });
    assert.equal(s.forbidOnly, false);
    assert.deepEqual(s.retries, { chromium: 0 });
    assert.equal(s.playwright, '1.65.1');
  });

  it('records the run from the GitHub variables, and null outside Actions', () => {
    const env = { CI: 'true', GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '2', GITHUB_SHA: SHA, GITHUB_JOB: 'e2e', E2E_SUMMARY_HEAD_SHA: 'c'.repeat(40) };
    const s = summarize({ reportText: JSON.stringify(report()), env, suiteExitCode: 0 });
    assert.deepEqual(s.run, { repository: 'o/r', runId: 123, runAttempt: 2, sha: SHA, headSha: 'c'.repeat(40), job: 'e2e' });
    assert.equal(s.ci, true);
    const local = summarize({ reportText: JSON.stringify(report()), env: {}, suiteExitCode: 0 });
    assert.deepEqual(local.run, { repository: null, runId: null, runAttempt: null, sha: null, headSha: null, job: null });
    assert.equal(local.ci, false);
  });

  it('drops a run id or SHA that is not well formed', () => {
    const env = { GITHUB_RUN_ID: '12x', GITHUB_RUN_ATTEMPT: '-1', GITHUB_SHA: 'nothex', E2E_SUMMARY_HEAD_SHA: `${SHA}\n` };
    const s = summarize({ reportText: JSON.stringify(report()), env, suiteExitCode: 0 });
    assert.equal(s.run.runId, null);
    assert.equal(s.run.runAttempt, null);
    assert.equal(s.run.sha, null);
    assert.equal(s.run.headSha, null);
  });

  it('marks a missing or unreadable report, with no counts', () => {
    for (const [reportText, want] of [[null, 'missing'], ['{not json', 'unreadable'], ['{"config":{}}', 'unreadable'], ['[]', 'unreadable']]) {
      const s = summarize({ reportText, env: {}, suiteExitCode: 1 });
      assert.equal(s.report, want, String(reportText));
      assert.equal(s.stats, null);
      assert.deepEqual(s.tests, []);
      assert.equal(s.forbidOnly, null);
    }
  });

  it('records the outcome of the install, build and suite steps', () => {
    const env = { E2E_SUMMARY_INSTALL_OUTCOME: 'success', E2E_SUMMARY_BUILD_OUTCOME: 'failure', E2E_SUMMARY_SUITE_OUTCOME: 'skipped' };
    const s = summarize({ reportText: null, env, suiteExitCode: null });
    assert.deepEqual(s.steps, { install: 'success', build: 'failure', suite: 'skipped' });
    const none = summarize({ reportText: null, env: {}, suiteExitCode: null });
    assert.deepEqual(none.steps, { install: null, build: null, suite: null });
  });

  it('drops a step outcome that is not one GitHub reports', () => {
    const env = { E2E_SUMMARY_INSTALL_OUTCOME: 'Success', E2E_SUMMARY_BUILD_OUTCOME: 'success\n::notice::x', E2E_SUMMARY_SUITE_OUTCOME: 'cancelled' };
    const s = summarize({ reportText: null, env, suiteExitCode: null });
    assert.deepEqual(s.steps, { install: null, build: null, suite: 'cancelled' });
  });

  it('marks a report with an unknown test status as invalid, with no counts', () => {
    for (const status of ['passed', 'expected\n::notice::x', '::notice::x', 7, null]) {
      const s = summarize({ reportText: JSON.stringify(report({ specs: [spec('t', status, [['passed', 1]])] })), env: {}, suiteExitCode: 0 });
      assert.equal(s.report, 'invalid', String(status));
      assert.equal(s.stats, null);
      assert.deepEqual(s.tests, []);
      assert.match(s.reportError, /status/);
    }
  });

  it('keeps no error text, output or attachment from the report', () => {
    const doc = report();
    const t = doc.suites[0].suites[0].specs[0].tests[0];
    t.results[0].error = { message: 'Error: SECRET-IN-ERROR' };
    t.results[0].stdout = [{ text: 'SECRET-IN-STDOUT' }];
    t.results[0].attachments = [{ name: 'trace', path: '/x/SECRET-PATH/trace.zip' }];
    doc.errors = [{ message: 'SECRET-GLOBAL' }];
    const text = JSON.stringify(summarize({ reportText: JSON.stringify(doc), env: {}, suiteExitCode: 1 }));
    assert.doesNotMatch(text, /SECRET/);
  });
});

describe('e2e-summary.mjs (CLI)', () => {
  it('writes summary.json and exits 0 for a CI run with forbidOnly and retries on', () => {
    const r = run(tmp(), { reportDoc: report(), args: ['--suite-exit-code', '0'], env: { CI: 'true' } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.summary.report, 'ok');
    assert.equal(r.summary.suiteExitCode, 0);
    assert.match(r.stdout, /^e2e-summary: forbidOnly: true, retries: chromium=1$/m);
  });

  it('fails a CI run whose report has forbidOnly off, after writing summary.json', () => {
    const r = run(tmp(), { reportDoc: report({ forbidOnly: false }), args: ['--suite-exit-code', '0'], env: { CI: 'true' } });
    assert.equal(r.status, 1);
    assert.match(r.stdout, /::error title=e2e summary::.*forbidOnly/);
    assert.equal(r.summary.forbidOnly, false);
  });

  it('fails a CI run whose report has a project without a retry', () => {
    const r = run(tmp(), { reportDoc: report({ retries: 0 }), args: ['--suite-exit-code', '0'], env: { CI: 'true' } });
    assert.equal(r.status, 1);
    assert.match(r.stdout, /::error title=e2e summary::.*retries/);
  });

  it('accepts forbidOnly and retries off outside CI (a local run)', () => {
    const r = run(tmp(), { reportDoc: report({ forbidOnly: false, retries: 0 }), args: ['--suite-exit-code', '0'] });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /^e2e-summary: forbidOnly: false, retries: chromium=0$/m);
  });

  it('fails when the suite exited 0 but left no readable report', () => {
    for (const opts of [{}, { reportText: 'garbage' }]) {
      const r = run(tmp(), { ...opts, args: ['--suite-exit-code', '0'], env: { CI: 'true' } });
      assert.equal(r.status, 1, JSON.stringify(opts));
      assert.match(r.stdout, /::error title=e2e summary::/);
      assert.ok(r.summary, 'summary.json is still written');
    }
  });

  it('only warns about a missing report when the suite already failed', () => {
    for (const code of ['1', 'unknown']) {
      const r = run(tmp(), { args: ['--suite-exit-code', code], env: { CI: 'true' } });
      assert.equal(r.status, 0, r.stdout + r.stderr);
      assert.match(r.stdout, /::warning title=e2e summary::/);
      assert.equal(r.summary.report, 'missing');
      assert.equal(r.summary.suiteExitCode, code === '1' ? 1 : null);
    }
  });

  it('appends the flaky and unexpected counts to GITHUB_OUTPUT', () => {
    const dir = tmp();
    const out = join(dir, 'github-output');
    writeFileSync(out, 'previous=1\n');
    const doc = report({ stats: { startTime: 't', duration: 1, expected: 0, skipped: 0, unexpected: 1, flaky: 2 } });
    const r = run(dir, { reportDoc: doc, args: ['--suite-exit-code', '1'], env: { GITHUB_OUTPUT: out } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(out, 'utf8'), 'previous=1\nflaky=2\nunexpected=1\n');
  });

  it('writes 0 counts to GITHUB_OUTPUT when there is no report', () => {
    const dir = tmp();
    const out = join(dir, 'github-output');
    writeFileSync(out, '');
    const r = run(dir, { args: ['--suite-exit-code', '1'], env: { GITHUB_OUTPUT: out } });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(readFileSync(out, 'utf8'), 'flaky=0\nunexpected=0\n');
  });

  it('fails on a report with an unknown test status, whatever the suite exit code', () => {
    for (const code of ['0', '1']) {
      const doc = report({ specs: [spec('t', 'expected\n::notice::injected', [['passed', 1]])] });
      const r = run(tmp(), { reportDoc: doc, args: ['--suite-exit-code', code], env: { CI: 'true' } });
      assert.equal(r.status, 1, code);
      assert.equal(r.summary.report, 'invalid');
      assert.match(r.stdout, /^::error title=e2e summary::.*::notice::injected/m);
      assert.doesNotMatch(r.stdout, /^::notice/m);
    }
  });

  it('starts every line it prints with its own prefix, whatever the titles hold', () => {
    const doc = report({
      specs: [
        spec('::notice::title at the start', 'expected', [['passed', 1]]),
        spec('a\n::warning::after a newline', 'flaky', [['failed', 1], ['passed', 1]]),
        spec('b\r\n::error::after CRLF\u2028::notice::x', 'expected', [['passed', 1]]),
      ],
      stats: { startTime: 't', duration: 1, expected: 2, skipped: 0, unexpected: 0, flaky: 1 },
    });
    doc.suites[0].suites[0].title = 'Suite\n::notice::in a suite title';
    const r = run(tmp(), { reportDoc: doc, args: ['--suite-exit-code', '0'], env: { CI: 'true' } });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const lines = r.stdout.split('\n').filter((l) => l !== '');
    assert.ok(lines.length > 5);
    for (const line of lines) assert.match(line, /^e2e-summary: /, line);
    assert.match(r.stdout, /::notice::title at the start/);
  });

  it('prints the step outcomes', () => {
    const env = { CI: 'true', E2E_SUMMARY_INSTALL_OUTCOME: 'success', E2E_SUMMARY_BUILD_OUTCOME: 'failure', E2E_SUMMARY_SUITE_OUTCOME: 'skipped' };
    const r = run(tmp(), { args: ['--suite-exit-code', 'unknown'], env });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /^e2e-summary: steps: install success, build failure, suite skipped$/m);
    assert.deepEqual(r.summary.steps, { install: 'success', build: 'failure', suite: 'skipped' });
  });

  it('exits 2 on bad usage', () => {
    for (const args of [[], ['only-one'], ['a', 'b', '--suite-exit-code'], ['a', 'b', '--other']]) {
      const r = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH } });
      assert.equal(r.status, 2, JSON.stringify(args));
    }
  });
});
