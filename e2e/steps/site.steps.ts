import { expect, type FrameLocator, type Page } from '@playwright/test';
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
async function thumbnailIn(page: Page, link: string): Promise<FrameLocator> {
  const card = page.getByRole('link', { name: link, exact: true });
  await card.scrollIntoViewIfNeeded();
  return card.locator('iframe').contentFrame();
}

Then(
  'the thumbnail in the link {string} shows the heading {string}',
  async ({ page }, link: string, heading: string) => {
    const app = await thumbnailIn(page, link);
    await expect(app.getByRole('heading', { name: heading, exact: true })).toBeVisible();
  },
);

// For an app whose title is not a heading element (Kafka Viz renders it in a
// <div>), the text itself.
Then(
  'the thumbnail in the link {string} shows the text {string}',
  async ({ page }, link: string, text: string) => {
    const app = await thumbnailIn(page, link);
    await expect(app.getByText(text, { exact: true })).toBeVisible();
  },
);

Then('no script error was reported', async ({ scriptErrors }) => {
  expect(scriptErrors.list).toEqual([]);
});
