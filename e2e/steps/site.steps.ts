import { expect } from '@playwright/test';
import { Given, Then } from './fixtures';

Given('the visitor is on the home page', async ({ page }) => {
  await page.goto('/');
});

Then('the page title mentions {string}', async ({ page }, text: string) => {
  await expect(page).toHaveTitle(new RegExp(text));
});
