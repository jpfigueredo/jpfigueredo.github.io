import { expect, type Locator, type Page } from '@playwright/test';
import { Given, Then, When } from './fixtures';

// The site header of the pages inside the site layout: a <header> outside
// any sectioning element, so its role is "banner". The home page has none.
function siteHeader(page: Page): Locator {
  return page.getByRole('banner');
}

// The language buttons are found by their accessible name. The header has a
// second set for small screens; it is not displayed at the desktop size the
// suite runs at, so it is not in the accessibility tree and not matched here.
When('they switch the language with the button {string}', async ({ page }, name: string) => {
  await page.getByRole('button', { name, exact: true }).click();
});

// Exact text of one element, not a substring: "Contact" must not match
// "Contato" or a longer sentence that contains it.
Then('the site header shows the text {string}', async ({ page }, text: string) => {
  await expect(siteHeader(page).getByText(text, { exact: true })).toBeVisible();
});

Then('the site header does not show the text {string}', async ({ page }, text: string) => {
  await expect(siteHeader(page).getByText(text, { exact: true })).toBeHidden();
});

// The site keeps the visitor's choice in localStorage under this key (the
// default of i18next-browser-languagedetector, set in web/src/i18n/config.ts).
const SAVED_LANGUAGE_KEY = 'i18nextLng';

// Written from the page, so it lands in the storage of the site's origin; the
// page must already be open.
Given('the browser has the language {string} saved', async ({ page }, value: string) => {
  await page.evaluate(([key, saved]) => localStorage.setItem(key, saved), [SAVED_LANGUAGE_KEY, value]);
});

When('they reload the page', async ({ page }) => {
  await page.reload();
});

Then('the saved language is {string}', async ({ page }, value: string) => {
  await expect.poll(() => page.evaluate((key) => localStorage.getItem(key), SAVED_LANGUAGE_KEY)).toBe(value);
});
