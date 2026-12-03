import { expect, type Locator, type Page } from '@playwright/test';
import { Then, When } from './fixtures';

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
