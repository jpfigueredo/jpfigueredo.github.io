#!/usr/bin/env node
// Writes e2e/report/summary.json from the Playwright JSON report of an
// end-to-end run. The e2e CI job uploads it on every run (pass or fail), so
// runs and re-runs of the job can be counted later: failures, flaky tests,
// duration, and whether the run had forbidOnly and retries on.
//
// What goes into summary.json: the run (GITHUB_REPOSITORY, GITHUB_RUN_ID,
// GITHUB_RUN_ATTEMPT, GITHUB_SHA, GITHUB_JOB, and E2E_SUMMARY_HEAD_SHA, the
// pull request head, when set), the exit code of the suite step, the
// Playwright version, forbidOnly, the retries of each project, the report's
// totals, and per test its title, file, tags, project, status, attempts and
// duration. Nothing else: no error message, output, attachment or path, so
// the file holds only what the job log already shows. The artifact is public
// to anyone signed in to GitHub.
//
// Always writes summary.json, also when the report is missing or unreadable
// (then "report" says so and there are no counts). Exit:
//   0  written;
//   1  written, but: CI is set and the report has forbidOnly off or a project
//      with no retry (playwright.config.ts turns both on when CI is set, so
//      the variable did not reach Playwright); or the suite exited 0 and
//      left no readable report;
//   2  bad usage, or summary.json could not be written.
// With GITHUB_OUTPUT set, appends flaky=<n> and unexpected=<n> to it.
//
// Usage: node scripts/e2e-summary.mjs <e2e.json> <summary.json> [--suite-exit-code <n>]

import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { annotation, oneLine } from './lib/gate-report.mjs';

const TITLE = 'e2e summary';
const SHA_RE = /^[0-9a-f]{40}$/;
const UINT_RE = /^[0-9]{1,18}$/;

const uint = (v) => (typeof v === 'string' && UINT_RE.test(v) ? Number(v) : null);
const sha = (v) => (typeof v === 'string' && SHA_RE.test(v) ? v : null);
const str = (v) => (typeof v === 'string' && v !== '' ? oneLine(v) : null);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);

function runOf(env) {
  return {
    repository: str(env.GITHUB_REPOSITORY),
    runId: uint(env.GITHUB_RUN_ID),
    runAttempt: uint(env.GITHUB_RUN_ATTEMPT),
    sha: sha(env.GITHUB_SHA),
    headSha: sha(env.E2E_SUMMARY_HEAD_SHA),
    job: str(env.GITHUB_JOB),
  };
}

// Every test of the report, depth first, titled "Suite › Sub-suite › spec"
// (the file-level suite, whose title is the file, is left out of the title).
function testsOf(suites, parents = []) {
  const out = [];
  for (const suite of Array.isArray(suites) ? suites : []) {
    const titles = suite.title && suite.title !== suite.file ? [...parents, suite.title] : parents;
    for (const spec of Array.isArray(suite.specs) ? suite.specs : []) {
      for (const t of Array.isArray(spec.tests) ? spec.tests : []) {
        const results = Array.isArray(t.results) ? t.results : [];
        out.push({
          title: oneLine([...titles, spec.title].join(' › ')),
          file: str(spec.file ?? suite.file),
          tags: (Array.isArray(spec.tags) ? spec.tags : []).filter((x) => typeof x === 'string').map(oneLine),
          project: str(t.projectName),
          status: str(t.status),
          attempts: results.length,
          durationMs: Math.round(results.reduce((sum, r) => sum + num(r?.duration), 0)),
        });
      }
    }
    out.push(...testsOf(suite.suites, titles));
  }
  return out;
}

export function summarize({ reportText, env, suiteExitCode }) {
  const summary = {
    schema: 1,
    run: runOf(env),
    ci: Boolean(env.CI),
    suiteExitCode,
    report: 'missing',
    playwright: null,
    forbidOnly: null,
    retries: null,
    stats: null,
    tests: [],
  };
  if (reportText == null) return summary;
  let doc;
  try {
    doc = JSON.parse(reportText);
  } catch {
    doc = null;
  }
  const config = doc?.config;
  if (!doc || typeof doc !== 'object' || Array.isArray(doc) || !config || !Array.isArray(config.projects) || !doc.stats || !Array.isArray(doc.suites)) {
    summary.report = 'unreadable';
    return summary;
  }
  summary.report = 'ok';
  summary.playwright = str(config.version);
  summary.forbidOnly = config.forbidOnly === true;
  summary.retries = Object.fromEntries(config.projects.map((p) => [oneLine(p?.name ?? ''), num(p?.retries)]));
  const s = doc.stats;
  summary.stats = {
    startTime: str(s.startTime),
    durationMs: Math.round(num(s.duration)),
    expected: num(s.expected),
    unexpected: num(s.unexpected),
    flaky: num(s.flaky),
    skipped: num(s.skipped),
  };
  summary.tests = testsOf(doc.suites);
  return summary;
}

function main(argv, env) {
  const usage = (msg) => {
    console.error(`e2e-summary: ${msg}\nUsage: node scripts/e2e-summary.mjs <e2e.json> <summary.json> [--suite-exit-code <n>]`);
    return 2;
  };
  const [reportPath, summaryPath, ...rest] = argv;
  if (!reportPath || !summaryPath) return usage('two paths are required.');
  let suiteExitCode = null;
  if (rest.length > 0) {
    if (rest.length !== 2 || rest[0] !== '--suite-exit-code') return usage(`unexpected arguments: ${rest.join(' ')}`);
    suiteExitCode = uint(rest[1]);
  }

  let reportText = null;
  try {
    reportText = readFileSync(reportPath, 'utf8');
  } catch (err) {
    if (err.code !== 'ENOENT') reportText = '';
  }
  const summary = summarize({ reportText, env, suiteExitCode });
  try {
    mkdirSync(path.dirname(summaryPath), { recursive: true });
    writeFileSync(summaryPath, `${JSON.stringify(summary, null, 2)}\n`);
  } catch (err) {
    console.error(annotation('error', TITLE, `could not write ${summaryPath}: ${err.message}`));
    return 2;
  }
  if (env.GITHUB_OUTPUT) {
    appendFileSync(env.GITHUB_OUTPUT, `flaky=${summary.stats?.flaky ?? 0}\nunexpected=${summary.stats?.unexpected ?? 0}\n`);
  }

  console.log(`summary: ${summaryPath}`);
  console.log(`report: ${summary.report}${summary.playwright ? ` (Playwright ${summary.playwright})` : ''}`);
  console.log(`CI: ${summary.ci ? 'set' : 'not set'}; suite exit code: ${summary.suiteExitCode ?? 'unknown'}`);
  if (summary.report !== 'ok') {
    const msg = `the Playwright JSON report ${reportPath} is ${summary.report}.`;
    if (summary.suiteExitCode === 0) {
      console.log(annotation('error', TITLE, `${msg} The suite exited 0 without a report: not a pass.`));
      return 1;
    }
    console.log(annotation('warning', TITLE, `${msg} The suite step already failed (or did not run).`));
    return 0;
  }
  const retries = Object.entries(summary.retries).map(([p, n]) => `${p}=${n}`).join(' ');
  console.log(`forbidOnly: ${summary.forbidOnly}, retries: ${retries}`);
  const { expected, unexpected, flaky, skipped, durationMs } = summary.stats;
  console.log(`tests: ${expected} passed, ${unexpected} failed, ${flaky} flaky, ${skipped} skipped, in ${(durationMs / 1000).toFixed(1)} s`);
  for (const t of summary.tests) console.log(`  ${t.status} (${t.attempts} attempt${t.attempts === 1 ? '' : 's'}, ${t.durationMs} ms) ${t.title}`);

  if (summary.ci) {
    const off = [];
    if (!summary.forbidOnly) off.push('forbidOnly is off');
    const noRetry = Object.entries(summary.retries).filter(([, n]) => n < 1).map(([p]) => p);
    if (noRetry.length > 0) off.push(`retries are 0 for ${noRetry.join(', ')}`);
    if (off.length > 0) {
      console.log(annotation('error', TITLE, `CI is set but ${off.join(' and ')} in the report: CI did not reach playwright.config.ts (check turbo's environment mode and scripts/e2e-exec.sh).`));
      return 1;
    }
  }
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2), process.env);
}
