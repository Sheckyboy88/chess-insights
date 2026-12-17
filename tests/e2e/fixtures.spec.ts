// Each fixture, in the build, in a real browser: the report arrives, one request at a time,
// and Stockfish itself checks five losses from the moves the browser keeps.

import { expect, HOSTS, NEW, note, reportDone, runEngine, test, USERS } from './support/site.ts';

const SIZES = [
  { size: 300, months: 12, title: '300 games from Jan 2026 to Dec 2026' },
  { size: 3000, months: 51, title: 'Synthetic Player · 3,000 games from May 2022 to Dec 2026' },
  { size: 20000, months: 194, title: '20,000 games from Nov 2010 to Dec 2026' },
] as const;

for (const { size, months, title } of SIZES) {
  test(`the ${size}-game fixture: the report arrives and the engine checks five losses`, async ({
    visitor,
  }, info) => {
    test.setTimeout(420_000);
    const { page, net } = await visitor();
    // Every answer takes a little while, so that two requests sent together would be seen together.
    net.latency = 10;
    const user = USERS[size];
    const started = Date.now();
    await page.goto(`${NEW}?u=${user}`);
    await expect(page.locator('#report')).toBeVisible({ timeout: 60_000 });
    note(info, 'report', `first drawn after ${Date.now() - started} ms`);
    await reportDone(page, 180_000);
    note(info, 'report', `every game in after ${Date.now() - started} ms`);

    await expect(page.locator('#who h2')).toHaveText(user);
    await expect(page.locator('#who p')).toContainText(title);
    await expect(page).toHaveTitle('Chess Insights · analyze any chess.com or Lichess player');
    // One request for the profile, one for the list of months, and one for each month, newest
    // first, and never two at once.
    const asked = net.api.log.map((p) => p.replace(`/pub/player/${user}`, ''));
    expect(asked.slice(0, 2)).toEqual(['', '/games/archives']);
    expect(new Set(asked.slice(2)).size).toBe(months);
    expect(asked).toHaveLength(2 + months);
    expect(asked.slice(2)).toEqual([...asked.slice(2)].sort().reverse());
    expect(net.most[HOSTS.chessCom]).toBe(1);
    // The headline, the tiles and every card are there.
    await expect(page.locator('#body .card')).toHaveCount(8);
    await expect(page.locator('#status')).toBeHidden();

    const before = net.api.log.length;
    const engineStarted = Date.now();
    await runEngine(page, 5);
    note(info, 'engine', `five losses checked in ${Date.now() - engineStarted} ms`);
    await expect(page.locator('#eng .eg')).toHaveCount(5);
    await expect(page.locator('#eng .facts li').first()).toHaveText(
      /^\d+\.\d\s*blunders per game \(\d+ in 5 losses\)$/,
    );
    for (const row of await page.locator('#eng .eg .top b').allTextContents())
      expect(row).toMatch(/^vs \S.*$/);
    for (const line of await page.locator('#eng .eg .bl').allTextContents())
      expect(line).toMatch(/No blunders found|\d+(\.|…)\S+ \S+ → \S+, \S+ left/);
    // The engine came from the site's own folder, and the moves from what the browser keeps:
    // nothing was asked of chess.com.
    expect(net.api.log.slice(before)).toEqual([]);
    note(info, 'result', (await page.locator('#eng .facts').innerText()).replace(/\s+/g, ' '));
  });
}
