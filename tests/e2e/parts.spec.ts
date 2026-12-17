// When a part of the page does not arrive. The old page was one file. The new one is a page,
// a stylesheet, a script and two workers, and a visitor can have some of them and not the
// others: the connection drops, or a release replaces a file while the page is open. These
// tests are about the script and the workers: the page must say that one is missing, and must
// never wait for it for ever. Two of these run in every browser (smoke.spec.ts).

import type { BrowserContext, Page } from '@playwright/test';
import { expect, lose, NEW, PARTS, reportDone, test, USERS } from './support/site.ts';

const MISSING = "Couldn't load games. Part of this page didn't download. Try again, or reload the page.";
const BROKEN = "This page didn't finish loading. Part of it didn't download. Reload the page to try again.";
const STOPPED = 'Stopped. Enter a username to start again.';
const user = USERS[300];

/**
 * Keep the app's script on its way until the test says what becomes of it: `arrive()` lets it
 * through, and `fail()` breaks the connection. Every later request for it is answered.
 */
async function late(context: BrowserContext): Promise<{ arrive: () => void; fail: () => void }> {
  let settle = (_arrives: boolean): void => undefined;
  const settled = new Promise<boolean>((r) => (settle = r));
  let asked = 0;
  await context.route(PARTS.script, async (route) => {
    if (asked++ || (await settled)) await route.fallback();
    else await route.abort('connectionreset');
  });
  return { arrive: () => settle(true), fail: () => settle(false) };
}

/** Open a page whose script is still on its way: the whole page has been read, and nothing runs it yet. */
async function openEarly(page: Page, url: string): Promise<void> {
  await page.goto(url, { waitUntil: 'commit' });
  await page.waitForFunction(() => document.readyState === 'interactive');
}

/** The page has finished loading: its script has run, or has failed to arrive. */
const loaded = (page: Page): Promise<unknown> =>
  page.waitForFunction(() => document.readyState === 'complete');

test('the connection drops as the worker that loads games is fetched', async ({ visitor }) => {
  const { page, context, net } = await visitor();
  const lost = await lose(context, PARTS.loader, 2, 'dropped');
  await page.goto(`${NEW}?u=${user}`);
  await expect(page.locator('#status .err')).toHaveText(MISSING);
  // "Try again" asks for the file again. It fails again, and the page says so again.
  await page.locator('#retry').click();
  await expect.poll(() => lost.asked).toBe(2);
  await expect(page.locator('#status .err')).toHaveText(MISSING);
  expect(net.api.log).toEqual([]);
  await page.locator('#retry').click();
  await reportDone(page, 120_000);
  await expect(page.locator('#who h2')).toHaveText(user);
  expect(lost.asked).toBe(3);
});

test('the worker that loads games is missing on the home page: nothing is said until a name is typed, and then the name is looked up', async ({
  visitor,
}) => {
  const { page, context } = await visitor();
  const lost = await lose(context, PARTS.loader, 1);
  await page.goto(NEW);
  await expect.poll(() => lost.asked).toBe(1);
  await expect(page.locator('#status')).toBeHidden();
  await page.locator('#user').fill(user);
  await page.locator('#go button').click();
  await reportDone(page, 120_000);
  expect(lost.asked).toBe(2);
});

test('the worker that writes the sample does not arrive', async ({ visitor }) => {
  const { page, context, net } = await visitor();
  const lost = await lose(context, PARTS.sample, 1);
  await page.goto(`${NEW}?sample`);
  await expect(page.locator('#status .err')).toHaveText(MISSING);
  await expect(page.locator('#sample-note')).toHaveCount(0);
  await page.locator('#retry').click();
  await reportDone(page, 120_000);
  await expect(page.locator('#who h2')).toHaveText('Sample Player');
  await expect(page.locator('#sample-note')).toBeVisible();
  expect(page.url()).toBe(`${NEW}?sample`);
  expect(lost.asked).toBe(2);
  expect(net.api.log).toEqual([]);
});

test('a worker that arrives and cannot start is reported in the browser’s own words', async ({ visitor }) => {
  const { page, context } = await visitor();
  let asked = 0;
  await context.route(PARTS.loader, async (route) => {
    if (asked++) await route.fallback();
    else
      await route.fulfill({
        status: 200,
        contentType: 'text/javascript; charset=utf-8',
        body: 'throw new Error("This worker cannot start.");',
      });
  });
  await page.goto(`${NEW}?u=${user}`);
  await expect(page.locator('#status .err')).toHaveText(
    "Couldn't load games. Uncaught Error: This worker cannot start.",
  );
  await page.locator('#retry').click();
  await reportDone(page, 120_000);
  expect(asked).toBe(2);
});

test('a name submitted before the script has arrived is kept, and looked up when it arrives', async ({
  visitor,
}) => {
  const { page, context, net } = await visitor();
  const { arrive } = await late(context);
  await openEarly(page, NEW);
  await page.locator('#user').fill(`  ${user.toUpperCase()} `);
  await page.locator('#user').press('Enter');
  await expect(page.locator('#status h2')).toHaveText(`Looking up ${user}…`);
  await expect(page.locator('#hero')).toHaveClass(/compact/);
  // The browser did not send the form off: the address is the same, and nothing was asked for.
  expect(page.url()).toBe(NEW);
  expect(net.api.log).toEqual([]);

  arrive();
  await reportDone(page, 120_000);
  await expect(page.locator('#who h2')).toHaveText(user);
  expect(page.url()).toBe(`${NEW}?u=${user}`);
  // The profile, the list of months and twelve months, each asked for once.
  expect(net.api.log).toHaveLength(14);
  await expect(page.locator('#recent button')).toHaveText([user]);
});

test('a name pressed in the recent list before the script has arrived is looked up when it arrives', async ({
  visitor,
}) => {
  // The list as the page before step 3 kept it: the new page reads it while it has none of its own.
  const { page, context, net } = await visitor({
    stored: { 'ci-users': JSON.stringify(['someone-else', user]) },
  });
  const { arrive } = await late(context);
  await openEarly(page, NEW);
  await page.locator(`#recent [data-q="u=${user}"]`).click();
  await expect(page.locator('#status h2')).toHaveText(`Looking up ${user}…`);
  // The old page put the name into the username box. The new page leaves the box as it is,
  // because a report on the list can be of several accounts.
  await expect(page.locator('#user')).toHaveValue('');
  expect(net.api.log).toEqual([]);

  arrive();
  await reportDone(page, 120_000);
  await expect(page.locator('#who h2')).toHaveText(user);
  expect(page.url()).toBe(`${NEW}?u=${user}`);
  expect(net.api.log).toHaveLength(14);
});

for (const [what, search] of [
  ['a link to a report', `?u=${user}`],
  ['a link to the sample', '?sample'],
] as const)
  test(`"Cancel" pressed on ${what} before the script has arrived stops it, and nothing is asked for when the script arrives`, async ({
    visitor,
  }) => {
    const { page, context, net } = await visitor();
    const { arrive } = await late(context);
    await openEarly(page, NEW + search);
    await page.locator('#cancel').click();
    await expect(page.locator('#status')).toHaveText(STOPPED);

    arrive();
    await loaded(page);
    await expect(page.locator('#status')).toHaveText(STOPPED);
    await expect(page.locator('#report')).toBeHidden();
    expect(page.url()).toBe(NEW + search);
    expect(net.api.log).toEqual([]);
    // The app is there all the same: a name is looked up when it is asked for.
    await page.locator('#user').fill(user);
    await page.locator('#go button').click();
    await reportDone(page, 120_000);
    await expect(page.locator('#who h2')).toHaveText(user);
    expect(net.api.log).toHaveLength(14);
  });

test('a name was waiting when the script failed to arrive: the link loads the page again and opens that name', async ({
  visitor,
}) => {
  const { page, context, net } = await visitor();
  const { fail } = await late(context);
  await openEarly(page, NEW);
  await page.locator('#user').fill(user);
  await page.locator('#user').press('Enter');
  await expect(page.locator('#status h2')).toHaveText(`Looking up ${user}…`);

  fail();
  await expect(page.locator('#status')).toHaveText(BROKEN);
  await expect(page.locator('#status a')).toHaveAttribute('href', `?u=${user}`);
  expect(page.url()).toBe(NEW);
  expect(net.api.log).toEqual([]);
  await page.locator('#status a').click();
  await reportDone(page, 120_000);
  await expect(page.locator('#who h2')).toHaveText(user);
  expect(page.url()).toBe(`${NEW}?u=${user}`);
});

test('the lines in the page read a stored list that is not a list as no list, and hold the page', async ({
  visitor,
}) => {
  // What is stored under "ci-users" is not a list. Before step 3, painting the recent list
  // stopped on it with a TypeError, a defect the roadmap listed, and the page was held only
  // because it was held first. The new page reads it as an empty list. The page is still held
  // first: were it not, the browser would send the form off to an address the site does not
  // read, and a script that never came would never be said.
  const { page, context, net } = await visitor({ stored: { 'ci-users': 'null' } });
  await lose(context, PARTS.script, 9);
  await page.goto(NEW);
  await expect(page.locator('#status')).toHaveText(BROKEN);
  await expect(page.locator('#recent')).toBeEmpty();
  await page.locator('#user').fill(user);
  await page.locator('#user').press('Enter');
  await expect(page.locator('#hero')).toHaveClass(/compact/);
  await expect(page.locator('#status a')).toHaveAttribute('href', `?u=${user}`);
  expect(page.url()).toBe(NEW);
  expect(net.uncaught).toEqual([]);
  // The old list is left as it was found.
  expect(await page.evaluate(() => localStorage.getItem('ci-users'))).toBe('null');
});

test('the script never arrives on the home page: the page says so, and says so under the form when a name is typed', async ({
  visitor,
}) => {
  const { page, context, net } = await visitor();
  await lose(context, PARTS.script, 9, 'dropped');
  await page.goto(NEW);
  await expect(page.locator('#status')).toHaveText(BROKEN);
  // The rest of the home page is there to read.
  await expect(page.locator('h1')).toBeVisible();
  await expect(page.locator('.note.legal')).toContainText('Not affiliated with Chess.com or Lichess.');
  // On the home page the sentence is below everything else. A name that is submitted folds
  // the page away as a lookup does, and the sentence is then under the form, in sight.
  await expect(page.locator('#status')).not.toBeInViewport();
  await page.locator('#user').fill(user);
  await page.locator('#user').press('Enter');
  await expect(page.locator('#hero')).toHaveClass(/compact/);
  await expect(page.locator('#status')).toHaveText(BROKEN);
  await expect(page.locator('#status')).toBeInViewport();
  expect(page.url()).toBe(NEW);
  expect(net.api.log).toEqual([]);
  // The link opens the name that was typed, so that it is not typed twice. This time the
  // script does not arrive either, and the page says so on the link's address.
  await page.locator('#status a').click();
  await expect(page).toHaveURL(`${NEW}?u=${user}`);
  await expect(page.locator('#status')).toHaveText(BROKEN);
  await expect(page.locator('#user')).toHaveValue(user);
  expect(net.api.log).toEqual([]);
});

test('a browser that will not start a worker: the page says that it did not finish loading', async ({
  visitor,
}) => {
  // The app stops as it starts, where nothing on the old page could fail. It has not taken the
  // page by then, so the lines in the page still hold it and say what has happened.
  const { page, context, net } = await visitor();
  net.throws = true;
  await context.addInitScript(() => {
    window.Worker = class {
      constructor() {
        throw new Error('Workers are refused here.');
      }
    } as unknown as typeof Worker;
  });
  await page.goto(`${NEW}?u=${user}`);
  await expect(page.locator('#status')).toHaveText(BROKEN);
  await expect(page.locator('#report')).toBeHidden();
  expect(net.api.log).toEqual([]);
  expect(net.uncaught).toHaveLength(1);
  expect(net.uncaught[0]).toContain('Workers are refused here.');
});

test('the script never arrives on a link to the sample', async ({ visitor }) => {
  const { page, context } = await visitor();
  await lose(context, PARTS.script, 9);
  await page.goto(`${NEW}?sample`);
  await expect(page.locator('#status')).toHaveText(BROKEN);
  await expect(page.locator('#status a')).toHaveAttribute('href', '');
});
