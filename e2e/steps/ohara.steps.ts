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

// history.back() run in the top page: it walks the tab's joint history, so an
// entry the embedded app wrote is undone inside the iframe and the page's own
// address does not change. page.goBack() would wait for the top page to
// navigate, which a step inside the iframe never does.
When("they go back one step in the tab's history", async ({ page }) => {
  await page.evaluate(() => window.history.back());
});

// The dialog of a work reached by a link shows on the first render, before the
// app has put the trail under it (an effect, right after). Going back before
// that would leave the page; this waits until the work's entry is marked as a
// layer the app wrote.
Then('the embedded Ohara has put the trail under the work', async ({ page }) => {
  await expect
    .poll(async () => {
      const frame = page.frames().find((f) => f.url().includes('/apps/ohara/front/'));
      return frame?.evaluate(() => (window.history.state as { ohara?: string } | null)?.ohara ?? null);
    })
    .toBe('layer');
});

Then('the embedded Ohara shows the heading {string}', async ({ page }, text: string) => {
  await expect(
    embeddedOhara(page).getByRole('heading', { level: 1, name: text, exact: true }),
  ).toBeVisible();
});

When('they follow the link {string} in the embedded Ohara', async ({ page }, name: string) => {
  await embeddedOhara(page).getByRole('link', { name, exact: true }).click();
});

// The trail is an ordered list named "Obras em ordem de linhagem"; each item
// holds the work's button and, next to it, its marks and links.
function trailList(ohara: FrameLocator): Locator {
  return ohara.getByRole('list', { name: 'Obras em ordem de linhagem', exact: true });
}

function trailItem(ohara: FrameLocator, title: string, year: number): Locator {
  return trailList(ohara).getByRole('listitem').filter({ has: work(ohara, title, year) });
}

Then(
  'the first work of the embedded trail is {string} from {int}',
  async ({ page }, title: string, year: number) => {
    const first = trailList(embeddedOhara(page)).getByRole('listitem').first();
    await expect(first.getByRole('button', { name: `${title} (${year})`, exact: true })).toBeVisible();
  },
);

Then(
  'exactly one work of the embedded trail is marked {string}',
  async ({ page }, mark: string) => {
    await expect(trailList(embeddedOhara(page)).getByText(mark, { exact: true })).toHaveCount(1);
  },
);

Then(
  'the work {string} from {int} is marked {string}',
  async ({ page }, title: string, year: number, mark: string) => {
    await expect(trailItem(embeddedOhara(page), title, year).getByText(mark, { exact: true })).toBeVisible();
  },
);

// Checked, not followed: the network guard fails any request outside the
// local server, and the source is on another site.
Then(
  'the work {string} from {int} links to its source over https in a new tab',
  async ({ page }, title: string, year: number) => {
    const link = trailItem(embeddedOhara(page), title, year).getByRole('link');
    await expect(link).toHaveCount(1);
    await expect(link).toHaveAttribute('href', /^https:\/\//);
    await expect(link).toHaveAttribute('target', '_blank');
    await expect(link).toHaveAttribute('rel', /\bnoopener\b/);
    await expect(link).toHaveAttribute('rel', /\bnoreferrer\b/);
  },
);
