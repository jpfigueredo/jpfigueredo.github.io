import { expect, type Frame, type Locator, type Page } from '@playwright/test';
import { Then, When } from './fixtures';

// Steps for the Ohara app outside the portfolio (opened in a tab of its own,
// or in the new tab its "abrir fora do portfólio" link opens), and for the
// history of its iframe. The other steps for the app inside the portfolio are
// in ohara.steps.ts.

const OHARA_PATH = '/apps/ohara/front/';
// Same title as in ohara.steps.ts: the accessible name of the project page's
// Ohara iframe.
const OHARA_FRAME_TITLE = 'Ohara – Trilhas de Leitura';

function pathOf(url: string): string {
  const { pathname, search, hash } = new URL(url);
  return `${pathname}${search}${hash}`;
}

// The Ohara iframe of the project page. The home page thumbnails load the same
// address in other iframes: these steps run on the project page only.
function oharaFrame(page: Page): Frame | undefined {
  return page.frames().find((f) => f !== page.mainFrame() && f.url().includes(OHARA_PATH));
}

// The one tab the visitor's tab opened. Polled: the click that opens it does
// not wait for it.
async function newTab(page: Page): Promise<Page> {
  await expect.poll(() => page.context().pages().filter((p) => p !== page).length).toBe(1);
  const tab = page.context().pages().find((p) => p !== page);
  if (!tab) throw new Error('no new tab was opened');
  return tab;
}

// The app on its own in `tab`: its trail heading is the top page's heading
// and there is no iframe at all, so this is not the portfolio page with the
// app embedded in it.
async function showsTrailOnItsOwn(tab: Page, trail: string) {
  await expect(tab.getByRole('heading', { level: 1, name: trail, exact: true })).toBeVisible();
  await expect(tab.locator('iframe')).toHaveCount(0);
}

// Exactly one dialog, with the work's title as a heading.
async function showsWork(tab: Page, title: string) {
  const dialog: Locator = tab.getByRole('dialog');
  await expect(dialog).toHaveCount(1);
  await expect(dialog.getByRole('heading', { name: title, exact: true })).toBeVisible();
}

Then(
  'the page shows the Ohara trail {string} on its own, not the portfolio',
  async ({ page }, trail: string) => {
    await showsTrailOnItsOwn(page, trail);
  },
);

Then('the page shows a dialog with the work {string}', async ({ page }, title: string) => {
  await showsWork(page, title);
});

Then('the page has no link {string}', async ({ page }, name: string) => {
  await expect(page.getByRole('link', { name, exact: true })).toHaveCount(0);
});

// The link sits at the top right of the app, and the project page puts its
// "Fullscreen" button over the iframe's top right corner: at the default
// viewport the button covers the middle and the right end of the link (a
// click at its centre lands on the button). A visitor clicks what they can
// see, the left end, so this does too; Playwright still fails the click if
// something else is on top at that point.
When(
  'they click the uncovered end of the link {string} in the embedded Ohara',
  async ({ page }, name: string) => {
    await page
      .getByTitle(OHARA_FRAME_TITLE, { exact: true })
      .contentFrame()
      .getByRole('link', { name, exact: true })
      .click({ position: { x: 4, y: 4 } });
  },
);

// Closing a work from the trail goes back in history; the dialog is gone as
// soon as the app starts closing, before that back() lands. This waits until
// it did: the iframe's entry is no longer the work's layer. No iframe found
// polls as undefined, which never matches.
Then('the embedded Ohara has left the entry of the work', async ({ page }) => {
  await expect
    .poll(() =>
      oharaFrame(page)?.evaluate(
        () => (window.history.state as { ohara?: string } | null)?.ohara ?? 'none',
      ),
    )
    .toMatch(/^(base|none)$/);
});

// The new tab is at the address the iframe is at now, compared whole (path,
// query, fragment), and that address is `address`.
Then(
  'a new tab opens at {string}, the address of the embedded Ohara',
  async ({ page }, address: string) => {
    const frame = oharaFrame(page);
    if (!frame) throw new Error('the project page has no Ohara iframe');
    expect(pathOf(frame.url())).toBe(address);
    const tab = await newTab(page);
    await expect.poll(() => pathOf(tab.url())).toBe(address);
  },
);

Then(
  'the new tab shows the Ohara trail {string} on its own, not the portfolio',
  async ({ page }, trail: string) => {
    await showsTrailOnItsOwn(await newTab(page), trail);
  },
);

Then('the new tab shows a dialog with the work {string}', async ({ page }, title: string) => {
  await showsWork(await newTab(page), title);
});

Then('the new tab shows no dialog', async ({ page }) => {
  const tab = await newTab(page);
  await expect(tab.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(tab.getByRole('dialog')).toHaveCount(0);
});

Then('the new tab has no link {string}', async ({ page }, name: string) => {
  await expect((await newTab(page)).getByRole('link', { name, exact: true })).toHaveCount(0);
});
