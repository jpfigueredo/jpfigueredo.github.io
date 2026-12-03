import { expect } from '@playwright/test';
import { Given, Then, When } from './fixtures';

// Set on the window right after the first load. A full page load (a link that
// is not handled by the router, a reload) starts a new window without it.
const SAME_DOCUMENT_MARK = '__e2eSameDocument';

Given('the visitor opens the address {string}', async ({ page }, address: string) => {
  await page.goto(address);
  await page.evaluate((mark) => {
    (window as unknown as Record<string, unknown>)[mark] = true;
  }, SAME_DOCUMENT_MARK);
});

When('they follow the link {string}', async ({ page }, name: string) => {
  await page.getByRole('link', { name, exact: true }).click();
});

When('they press the button {string}', async ({ page }, name: string) => {
  await page.getByRole('button', { name, exact: true }).click();
});

When('they go back in the browser history', async ({ page }) => {
  await page.goBack();
});

Then('the document was not loaded again since the visitor opened it', async ({ page }) => {
  const mark = await page.evaluate(
    (name) => (window as unknown as Record<string, unknown>)[name],
    SAME_DOCUMENT_MARK,
  );
  expect(mark, 'the page was loaded again: the navigation left the single page app').toBe(true);
});

Then('the address is now {string}', async ({ page }, address: string) => {
  await expect
    .poll(() => {
      const url = new URL(page.url());
      return `${url.pathname}${url.search}${url.hash}`;
    })
    .toBe(address);
});

// Plain substring check, like the other text steps.
Then('the page does not show the text {string}', async ({ page }, text: string) => {
  await expect(page.locator('body')).not.toContainText(text);
});

// A render error on demand, from outside the site's code: the browser's
// IntersectionObserver (the home page uses it for the live thumbnails)
// throws `message` when constructed, in every frame.
//
// React and React Router report an error they catch with console.error,
// which the script error guard (fixtures.ts) would count. This step expects
// that error, so it takes out of console.error only the calls that carry
// `message`, counts them for the step below, and passes every other call
// through to the guard unchanged.
Given(
  'the browser fails with {string} when the site observes element visibility',
  async ({ page }, message: string) => {
    await page.addInitScript((injected) => {
      const counter = '__e2eInjectedFailureLogs';
      const w = window as unknown as Record<string, unknown>;
      w[counter] = 0;
      window.IntersectionObserver = class {
        constructor() {
          throw new Error(injected);
        }
      } as unknown as typeof IntersectionObserver;
      const original = console.error.bind(console);
      const carries = (arg: unknown) =>
        (arg instanceof Error && arg.message.includes(injected)) ||
        (typeof arg === 'string' && arg.includes(injected));
      console.error = (...args: unknown[]) => {
        if (args.some(carries)) {
          w[counter] = (w[counter] as number) + 1;
          return;
        }
        original(...args);
      };
    }, message);
  },
);

// Proves the scenario above really failed a render: without this, a site that
// stopped using IntersectionObserver would pass without exercising the error
// page.
Then('the injected failure {string} was logged by the site', async ({ page }, _message: string) => {
  const logged = await page.evaluate(
    () => (window as unknown as Record<string, unknown>).__e2eInjectedFailureLogs,
  );
  expect(logged, 'the injected failure never reached console.error').toBeGreaterThan(0);
});
