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

Then('the page title does not mention {string}', async ({ page }, text: string) => {
  await expect.poll(() => page.title()).not.toContain(text);
});
