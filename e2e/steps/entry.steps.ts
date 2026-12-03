import { expect } from '@playwright/test';
import { Given, Then } from './fixtures';

// A full page load of the address, as from a bookmark, a link from another
// site or a reload: the server answers it, then the router renders it. Not a
// click inside the site, which the router handles without a request.
Given('the visitor opens {string} directly', async ({ page }, address: string) => {
  await page.goto(address);
});

// Path, query and fragment of the current address, compared whole. Polled: a
// redirect inside the page changes the address after the load has finished.
Then('the address is {string}', async ({ page }, address: string) => {
  await expect
    .poll(() => {
      const { pathname, search, hash } = new URL(page.url());
      return `${pathname}${search}${hash}`;
    })
    .toBe(address);
});
