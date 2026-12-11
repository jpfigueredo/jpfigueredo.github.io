#!/usr/bin/env node
// Fails CI when the test suite silently shrinks.
//
// `turbo run test` exits 0 with "No tasks were executed" when no package has a
// `test` script, and vitest and `node --test` exit 0 when tests are skipped
// (`describe.skip`, `it.skip`, `it.todo`, `test.skip`). All look green. This
// check reads three reports and fails if:
//   - a package listed in EXPECTED_TEST_TASKS has no real `test` task in the
//     turbo task graph (script removed or renamed);
//   - the ohara-front vitest run has fewer than MIN_OHARA_FRONT_TESTS passing
//     tests, any failed test, or more than MAX_OHARA_FRONT_SKIPPED
//     skipped/todo tests;
//   - the @jpfig/config vitest run has fewer than MIN_CONFIG_TESTS passing
//     tests, any failed test, or more than MAX_CONFIG_SKIPPED skipped/todo
//     tests;
//   - the edge-proxy `node --test` run (TAP) has fewer than
//     MIN_EDGE_PROXY_TESTS passing tests, any failed or cancelled test, or
//     more than MAX_EDGE_PROXY_SKIPPED skipped/todo tests.
//
// Skipped tests fail the check (MAX_OHARA_FRONT_SKIPPED = 0) on purpose: a
// skip hides a hole exactly like a deleted test does. If a skip is really
// needed, raise the limit in the same PR, so the reviewer sees it.
//
// Updating the numbers: when a PR adds tests, raise MIN_OHARA_FRONT_TESTS,
// MIN_CONFIG_TESTS or MIN_EDGE_PROXY_TESTS to the new "passed" count printed
// by this script (keep it equal to the real count, so a later deletion is
// caught). When a PR
// removes tests on purpose, lower it in the same PR. When a new package gets a
// `test` script, add it to EXPECTED_TEST_TASKS.
//
// Usage:
//   yarn -s turbo run test --filter='!rust-api' --dry=json > turbo-dry.json
//   yarn -s workspace @jpfig/ohara-front vitest run \
//     --reporter=json --outputFile="$PWD/vitest.json"
//   node --test --test-timeout=60000 --test-reporter=tap services/edge-proxy/test/*.test.mjs > edge-proxy.tap
//   yarn -s workspace @jpfig/config vitest run \
//     --reporter=json --outputFile="$PWD/config-vitest.json"
//   node scripts/check-test-suite.mjs turbo-dry.json vitest.json edge-proxy.tap config-vitest.json

import { readFileSync } from 'node:fs';

// Packages that must have a real `test` task in the turbo graph. web (site
// component tests) has no minimum count here: that needs its own vitest report
// in the CI step.
const EXPECTED_TEST_TASKS = ['@jpfig/config', '@jpfig/ohara-front', 'bff-api', 'edge-proxy', 'web'];

// @jpfig/ohara-front vitest suite (288 tests in 12 files on 2026-12-09: the
// trail as a list in lineage order, the next work, the source links and the
// dossier and progress seams added; the graph canvas tests removed).
const MIN_OHARA_FRONT_TESTS = 288;
const MAX_OHARA_FRONT_SKIPPED = 0;

// @jpfig/config vitest suite (8 tests in 1 file on 2026-11-28: iframe src by
// mode and the dev server ports).
const MIN_CONFIG_TESTS = 8;
const MAX_CONFIG_SKIPPED = 0;

// edge-proxy Worker tests, services/edge-proxy/test (196 tests on 2026-12-10:
// CORS origins and methods, the route and method allowlist, the response
// headers, what the BFF receives, `_method` in the query, the URL rewrite
// headers and HEAD with a body).
const MIN_EDGE_PROXY_TESTS = 196;
const MAX_EDGE_PROXY_SKIPPED = 0;

const [turboDryPath, vitestReportPath, edgeProxyTapPath, configVitestReportPath] = process.argv.slice(2);
if (!turboDryPath || !vitestReportPath || !edgeProxyTapPath || !configVitestReportPath) {
  console.error(
    'usage: node scripts/check-test-suite.mjs <turbo-dry.json> <ohara-front-vitest.json> <edge-proxy-tests.tap> <config-vitest.json>',
  );
  process.exit(2);
}

function readText(file, what) {
  try {
    return readFileSync(file, 'utf8');
  } catch (err) {
    console.error(`could not read ${what} from ${file}: ${err.message}`);
    process.exit(1);
  }
}

function readJson(file, what) {
  try {
    return JSON.parse(readText(file, what));
  } catch (err) {
    console.error(`could not read ${what} from ${file}: ${err.message}`);
    process.exit(1);
  }
}

const errors = [];

// 1. turbo task graph: which packages run a real `test` command.
const dry = readJson(turboDryPath, 'turbo --dry=json output');
const testTasks = (dry.tasks ?? [])
  .filter((t) => t.task === 'test' && t.command && t.command !== '<NONEXISTENT>')
  .map((t) => t.package);
console.log(`turbo test tasks with a command: ${testTasks.length} (${testTasks.join(', ') || 'none'})`);
for (const pkg of EXPECTED_TEST_TASKS) {
  if (!testTasks.includes(pkg)) {
    errors.push(`${pkg} has no \`test\` task (missing or empty "test" script in its package.json)`);
  }
}

// 2. vitest reports (ohara-front, config). Counted from the per-test statuses,
// not from the summary fields: vitest 1.6 counts the tests inside a
// `describe.skip` as passed in numPassedTests (numPendingTests stays 0).
function checkVitest(pkg, reportPath, minPassed, maxSkipped) {
  const report = readJson(reportPath, `${pkg} vitest JSON report`);
  const tests = (report.testResults ?? []).flatMap((file) => file.assertionResults ?? []);
  const passed = tests.filter((t) => t.status === 'passed');
  const failed = tests.filter((t) => t.status === 'failed');
  // Anything else (skipped, pending, todo, disabled) did not run.
  const notRun = tests.filter((t) => t.status !== 'passed' && t.status !== 'failed');
  console.log(
    `${pkg} vitest: total=${tests.length} passed=${passed.length} failed=${failed.length} ` +
      `skipped/todo=${notRun.length} (min passed ${minPassed}, max skipped ${maxSkipped})`,
  );
  if (passed.length < minPassed) {
    errors.push(`${pkg} ran ${passed.length} passing tests, expected at least ${minPassed}`);
  }
  if (failed.length > 0) {
    errors.push(`${pkg} has ${failed.length} failed tests`);
  }
  if (notRun.length > maxSkipped) {
    const names = notRun.map((t) => `  - [${t.status}] ${t.fullName ?? t.title}`);
    errors.push(`${pkg} has ${notRun.length} skipped/todo tests, at most ${maxSkipped} allowed:\n${names.join('\n')}`);
  }
}
checkVitest('@jpfig/ohara-front', vitestReportPath, MIN_OHARA_FRONT_TESTS, MAX_OHARA_FRONT_SKIPPED);
checkVitest('@jpfig/config', configVitestReportPath, MIN_CONFIG_TESTS, MAX_CONFIG_SKIPPED);

// 3. edge-proxy `node --test` TAP report. Each summary line (`# pass N`, ...)
// must appear exactly once at the start of a line, so a test that prints one
// cannot fake the count (same rule as the script self-tests in ci.yml).
const tap = readText(edgeProxyTapPath, 'edge-proxy TAP report');
const tapCount = (key) => {
  const found = [...tap.matchAll(new RegExp(`^# ${key} (\\d+)$`, 'gm'))];
  if (found.length !== 1) {
    errors.push(`edge-proxy TAP report: the summary line '# ${key} N' appears ${found.length} times, expected once`);
    return undefined;
  }
  return Number(found[0][1]);
};
const ep = Object.fromEntries(['pass', 'fail', 'cancelled', 'skipped', 'todo'].map((k) => [k, tapCount(k)]));
console.log(
  `edge-proxy node --test: passed=${ep.pass} failed=${ep.fail} cancelled=${ep.cancelled} ` +
    `skipped=${ep.skipped} todo=${ep.todo} (min passed ${MIN_EDGE_PROXY_TESTS}, max skipped ${MAX_EDGE_PROXY_SKIPPED})`,
);
if (Object.values(ep).every((n) => n !== undefined)) {
  if (ep.pass < MIN_EDGE_PROXY_TESTS) {
    errors.push(`edge-proxy ran ${ep.pass} passing tests, expected at least ${MIN_EDGE_PROXY_TESTS}`);
  }
  if (ep.fail + ep.cancelled > 0) {
    errors.push(`edge-proxy has ${ep.fail} failed and ${ep.cancelled} cancelled tests`);
  }
  if (ep.skipped + ep.todo > MAX_EDGE_PROXY_SKIPPED) {
    errors.push(
      `edge-proxy has ${ep.skipped + ep.todo} skipped/todo tests, at most ${MAX_EDGE_PROXY_SKIPPED} allowed`,
    );
  }
}

if (errors.length > 0) {
  for (const e of errors) console.error(`::error title=test suite guard::${e.replaceAll('\n', '%0A')}`);
  console.error('See scripts/check-test-suite.mjs for how to update the expected numbers.');
  process.exit(1);
}
console.log('test suite guard: ok');
