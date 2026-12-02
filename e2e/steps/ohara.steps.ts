import { expect, type FrameLocator, type Locator, type Page } from '@playwright/test';
import { Given, Then, When } from './fixtures';

// The project page embeds the Ohara build in an iframe with this title (its
// accessible name). The home page thumbnails are other iframes, with other
// titles.
const OHARA_FRAME_TITLE = 'Ohara – Trilhas de Leitura';

function embeddedOhara(page: Page): FrameLocator {
  return page.getByTitle(OHARA_FRAME_TITLE, { exact: true }).contentFrame();
}

// A work in the trail is a button named "<title> (<year>)". The year keeps
// "Domain-Driven Design" from also matching a longer title that contains it.
function work(ohara: FrameLocator, title: string, year: number): Locator {
  return ohara.getByRole('button', { name: `${title} (${year})`, exact: true });
}

// Found by its role only: the dialog's accessible name and how it is labelled
// are not part of what these steps check.
function dialog(page: Page): Locator {
  return embeddedOhara(page).getByRole('dialog');
}

Given('the visitor is on the Ohara project page', async ({ page }) => {
  await page.goto('/projects/ohara');
});

// The project card on the home page: a link whose name is given whole. Its
// thumbnail iframe does not take pointer events, so the click reaches the
// link, as a visitor's does.
When('they open the project link {string}', async ({ page }, name: string) => {
  await page.getByRole('link', { name, exact: true }).click();
});

Then('the address bar shows the path {string}', async ({ page }, path: string) => {
  // A string is resolved against baseURL and compared whole: no query, no hash.
  await expect(page).toHaveURL(path);
});

Then('the embedded Ohara shows the trail {string}', async ({ page }, trail: string) => {
  await expect(
    embeddedOhara(page).getByRole('heading', { level: 1, name: trail, exact: true }),
  ).toBeVisible();
});

Then(
  'the embedded Ohara shows the work {string} from {int}',
  async ({ page }, title: string, year: number) => {
    await expect(work(embeddedOhara(page), title, year)).toBeVisible();
  },
);

When(
  'they open the work {string} from {int} in the embedded Ohara',
  async ({ page }, title: string, year: number) => {
    await work(embeddedOhara(page), title, year).click();
  },
);

// Exactly one dialog. A heading inside dialog(page) matches in any of them,
// so without the count a second dialog stacked on the first, showing another
// work, would pass here.
Then('a dialog shows the work {string}', async ({ page }, title: string) => {
  await expect(dialog(page)).toHaveCount(1);
  await expect(dialog(page).getByRole('heading', { name: title, exact: true })).toBeVisible();
});

When(
  'they follow the related work {string} in the dialog',
  async ({ page }, title: string) => {
    await dialog(page).getByRole('button', { name: title, exact: true }).click();
  },
);

When('they close the dialog with {string}', async ({ page }, name: string) => {
  await dialog(page).getByRole('button', { name, exact: true }).click();
});

// Waits out the closing animation: the assertion retries until no dialog is
// left in the accessibility tree.
Then('no dialog is open in the embedded Ohara', async ({ page }) => {
  await expect(dialog(page)).toHaveCount(0);
});
