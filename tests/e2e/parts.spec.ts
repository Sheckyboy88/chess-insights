// When a part of the page does not arrive. The old page was one file. The new one is a page,
// a script and two workers, and a visitor can have some of them and not the others: the
// connection drops, or a release replaces a file while the page is open. The page must say
// so, and must never wait for ever. Two of these run in every browser (smoke.spec.ts).

import { expect, lose, NEW, PARTS, test, USERS } from './support/site.ts';

const MISSING = "Couldn't load games. Part of this page didn't download. Try again, or reload the page.";
const BROKEN = "This page didn't finish loading. Part of it didn't download. Reload the page to try again.";
const user = USERS[300];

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
  await expect(page.locator('#report')).toBeVisible({ timeout: 120_000 });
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
  await expect(page.locator('#report')).toBeVisible({ timeout: 120_000 });
  expect(lost.asked).toBe(2);
});

test('the worker that writes the sample does not arrive', async ({ visitor }) => {
  const { page, context, net } = await visitor();
  const lost = await lose(context, PARTS.sample, 1);
  await page.goto(`${NEW}?sample`);
  await expect(page.locator('#status .err')).toHaveText(MISSING);
  await expect(page.locator('#sample-note')).toHaveCount(0);
  await page.locator('#retry').click();
  await expect(page.locator('#report')).toBeVisible({ timeout: 120_000 });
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
  await expect(page.locator('#report')).toBeVisible({ timeout: 120_000 });
  expect(asked).toBe(2);
});

test('a name submitted before the script has arrived is kept, and looked up when it arrives', async ({
  visitor,
}) => {
  const { page, context, net } = await visitor();
  let arrive = (): void => undefined;
  const held = new Promise<void>((r) => (arrive = r));
  await context.route(PARTS.script, async (route) => {
    await held;
    await route.fallback();
  });
  await page.goto(NEW, { waitUntil: 'commit' });
  // The whole page has been read, and its script is still on its way.
  await page.waitForFunction(() => document.readyState === 'interactive');
  await page.locator('#user').fill(`  ${user.toUpperCase()} `);
  await page.locator('#user').press('Enter');
  await expect(page.locator('#status h2')).toHaveText(`Looking up ${user}…`);
  await expect(page.locator('#hero')).toHaveClass(/compact/);
  // The browser did not send the form off: the address is the same, and nothing was asked for.
  expect(page.url()).toBe(NEW);
  expect(net.api.log).toEqual([]);

  arrive();
  await expect(page.locator('#report')).toBeVisible({ timeout: 120_000 });
  await expect(page.locator('#who h2')).toHaveText(user);
  expect(page.url()).toBe(`${NEW}?u=${user}`);
  // The profile, the list of months and twelve months, each asked for once.
  expect(net.api.log).toHaveLength(14);
  await expect(page.locator('#recent button')).toHaveText([user]);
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
  await expect(page.locator('.note.legal')).toContainText('Not affiliated with Chess.com.');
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
});

test('the script never arrives on a link to the sample', async ({ visitor }) => {
  const { page, context } = await visitor();
  await lose(context, PARTS.script, 9);
  await page.goto(`${NEW}?sample`);
  await expect(page.locator('#status')).toHaveText(BROKEN);
  await expect(page.locator('#status a')).toHaveAttribute('href', '');
});
