import { defineConfig, devices } from '@playwright/test';
import { defineBddConfig } from 'playwright-bdd';

// The composed GitHub Pages site (.pages, from scripts/compose-pages.sh) as
// `vite preview` serves it. The network guard in steps/fixtures.ts allows
// this origin and nothing else.
const host = '127.0.0.1';
const port = 4173;
const baseURL = `http://${host}:${port}`;

// `bddgen` turns features/**/*.feature into Playwright tests in .features-gen/
// (not committed). Scenarios are written in English (the default language).
const testDir = defineBddConfig({
  features: 'features/**/*.feature',
  steps: 'steps/**/*.ts',
  outputDir: '.features-gen',
});

export default defineConfig({
  testDir,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  // Off whatever the environment says. On GitHub Actions the default is on:
  // the reports (public artifacts) would get the commit with its author's
  // e-mail and up to 100 KB of the pull request's diff, and Playwright would
  // run `git fetch` to get the base commit. scripts/e2e-exec.sh does not pass
  // GITHUB_* on today, which is the only reason that does not happen now.
  // This does not cover the pull request title and links Playwright also
  // records when GITHUB_ACTIONS is set: keep GITHUB_* out of its environment.
  captureGitInfo: { commit: false, diff: false },
  reporter: [
    ['list'],
    ['json', { outputFile: 'report/e2e.json' }],
    ['html', { open: 'never', outputFolder: 'report/html' }],
  ],
  use: {
    baseURL,
    locale: 'en-US',
    timezoneId: 'UTC',
    reducedMotion: 'reduce',
    // A request handled by a Service Worker does not go through route(), so
    // the network guard could not see it.
    serviceWorkers: 'block',
    // Evidence only when something failed: a trace on the retry, video and
    // screenshot of a failed test.
    trace: 'on-first-retry',
    video: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        // Without a `channel`, headless Chromium is the headless shell build.
        headless: true,
        launchOptions: {
          // Last layer of the network guard, below route(): every host name
          // resolves to "not found" except the local server.
          args: [`--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE ${host}`],
        },
      },
    },
  ],
  webServer: {
    // The composition the visitor gets, not one package on its own. `.pages`
    // is composed again by the `e2e` script before every run, and an
    // existing server is never reused: it could be serving an older one.
    command: `yarn workspace web vite preview --outDir ../.pages --host ${host} --port ${port} --strictPort`,
    url: baseURL,
    reuseExistingServer: false,
  },
});
