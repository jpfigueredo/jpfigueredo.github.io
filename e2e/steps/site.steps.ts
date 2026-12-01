import { expect } from '@playwright/test';
import { Given, Then } from './fixtures';

Given('the visitor is on the home page', async ({ page }) => {
  await page.goto('/');
});

// Plain substring checks, not a RegExp built from the step text: "C++" or
// "(beta)" in a scenario must mean those characters.
Then('the page title mentions {string}', async ({ page }, text: string) => {
  await expect.poll(() => page.title()).toContain(text);
});

Then('the main heading reads {string}', async ({ page }, text: string) => {
  await expect(page.getByRole('heading', { level: 1, name: text, exact: true })).toBeVisible();
});

Then('there is a link {string} to {string}', async ({ page }, name: string, path: string) => {
  const link = page.getByRole('link', { name, exact: true });
  await expect(link).toBeVisible();
  await expect(link).toHaveAttribute('href', path);
});

// A thumbnail is the embedded app itself, in an iframe inside the project's
// link. It loads only once the link is near the viewport, so the step scrolls
// to it, as a visitor would.
Then(
  'the thumbnail in the link {string} shows {string}',
  async ({ page }, name: string, text: string) => {
    const link = page.getByRole('link', { name, exact: true });
    await link.scrollIntoViewIfNeeded();
    const app = link.locator('iframe').contentFrame();
    await expect(app.getByText(text, { exact: true })).toBeVisible();
  },
);

Then('no script error was reported', async ({ scriptErrors }) => {
  expect(scriptErrors.list).toEqual([]);
});
