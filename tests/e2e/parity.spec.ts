// The page as it was and the page as it is, side by side in a real browser: the old page
// from tests/legacy, the new one from the build. After every step both must hold the same
// and look the same, to the pixel. The one thing left out is the line that offers the sample
// report, which is new in step 2 on purpose.
//
// The tests in tests/characterisation compare the two at every instant and in every corner.
// These compare fewer moments, but with a real browser's layout, fonts and network.

import type { Page } from '@playwright/test';
import { reading, test } from './support/compare.ts';
import {
  engineSearches,
  expect,
  LOOKS,
  note,
  runEngine,
  spoilCache,
  startEngine,
  storedFor,
  USERS,
  type Look,
} from './support/site.ts';

const looks = Object.keys(LOOKS) as Look[];
const reportShown = (page: Page): Promise<void> =>
  expect(page.locator('#report')).toBeVisible({ timeout: 180_000 });
const statusSays = (page: Page, text: string | RegExp): Promise<void> =>
  expect(page.locator('#status')).toContainText(text, { timeout: 90_000 });

for (const look of looks) {
  test(`the home page, ${look}`, async ({ pair }) => {
    const p = await pair(look, '');
    await p.same('the home page');
    // The explanation at the foot of the page opens the same way.
    await p.both((page) => page.locator('footer summary').click());
    await p.same('the home page with "How the numbers are worked out" open');
  });

  test(`the 3,000-game report, ${look}`, async ({ pair }) => {
    const p = await pair(look, `?u=${USERS[3000]}`);
    await p.both(reportShown);
    await p.same('the report');
  });
}

for (const size of [300, 20000] as const) {
  test(`the ${size}-game report, at every width and in the dark`, async ({ pair }) => {
    test.setTimeout(300_000);
    const p = await pair('desktop', `?u=${USERS[size]}`);
    await p.both(reportShown);
    await p.same('the report');
    for (const look of ['phone', 'dark', 'desktop'] as const) {
      await p.look(look);
      await p.same('the report after the window changed');
    }
  });
}

test('every filter gives the same report', async ({ pair }) => {
  test.setTimeout(300_000);
  const p = await pair('desktop', `?u=${USERS[3000]}`);
  await p.both(reportShown);
  for (const cls of ['blitz', 'rapid', 'bullet', 'daily', 'all']) {
    await p.both((page) => page.locator(`#filters [data-cls="${cls}"]`).click());
    await p.same(`game type ${cls}`);
  }
  // The second time control in the list, whichever it is.
  await p.both((page) => page.locator('#f-tc').selectOption({ index: 2 }));
  await p.same('one time control');
  for (const period of ['12m', '3m', '2024', 'all']) {
    await p.both((page) => page.locator('#f-per').selectOption(period));
    await p.same(`period ${period}`);
  }
  await p.both((page) => page.locator('#f-tc').selectOption('all'));
  await p.same('all time controls');
  // "Rated only" starts unticked. About one game in fifty of the fixture is unrated, so
  // ticking the box takes games away, and unticking it brings them back.
  const games = (page: Page): Promise<string> => page.locator('.kpi b').first().innerText();
  const counted = await games(p.old);
  await p.both((page) => expect(page.locator('#f-rated')).not.toBeChecked());
  await p.both((page) => page.locator('#f-rated').check());
  await p.same('rated games only');
  expect(await games(p.old)).not.toBe(counted);
  await p.both((page) => page.locator('#f-rated').uncheck());
  await p.same('unrated games counted again');
  expect(await games(p.old)).toBe(counted);
  // A selection with no games at all.
  await p.both((page) => page.locator('#filters [data-cls="daily"]').click());
  await p.both((page) => page.locator('#f-per').selectOption('3m'));
  await p.same('daily games in the last three months');
  await p.look('phone');
  await p.same('the same selection on a phone');
});

test('choosing a game type from the keyboard takes the focus out of the row of filters, as it always has', async ({
  pair,
}) => {
  // A game type draws the whole row again, so the button that was pressed is gone and the
  // focus falls back to the page: a keyboard user starts again from the top. The two boxes
  // and the tick draw only the report, and keep the focus. The roadmap lists this for step 9b.
  const p = await pair('desktop', `?u=${USERS[300]}`);
  await p.both(reportShown);
  await p.both(async (page) => {
    await page.locator('#filters [data-cls="rapid"]').focus();
    await page.keyboard.press('Enter');
  });
  await p.same('rapid games, chosen from the keyboard');
  for (const page of [p.old, p.neu]) {
    await expect(page.locator('#filters [data-cls="rapid"]')).toHaveAttribute('aria-checked', 'true');
    expect((await reading(page)).focus).toBe('body');
  }
  await p.both(async (page) => {
    await page.locator('#f-rated').focus();
    await page.keyboard.press('Space');
  });
  await p.same('rated games only, chosen from the keyboard');
  for (const page of [p.old, p.neu]) {
    await expect(page.locator('#f-rated')).toBeChecked();
    expect((await reading(page)).focus).toMatch(/ input#f-rated\[0\]$/);
  }
});

test('the engine check gives the same result', async ({ pair }) => {
  const p = await pair('desktop', `?u=${USERS[300]}`, { engine: 'stand-in' });
  await p.both(reportShown);
  await p.both((page) => runEngine(page, 5));
  await p.same('five losses checked');
  await p.both((page) => runEngine(page, 10));
  await p.same('ten losses checked');
  // A change of filter draws the card afresh, and the check can run on the new selection.
  await p.both((page) => page.locator('#filters [data-cls="rapid"]').click());
  await p.same('the card after a change of filter');
  await p.both((page) => runEngine(page, 20));
  await p.same('twenty rapid losses checked');
  await p.look('phone');
  await p.same('the result on a phone');
  await p.look('dark');
  await p.same('the result in the dark');
});

test('Stockfish itself gives the same verdicts on the same five losses', async ({ pair }, info) => {
  test.setTimeout(300_000);
  const p = await pair('desktop', `?u=${USERS[300]}`);
  await p.both(reportShown);
  // One engine at a time, so that neither waits for the other's share of the processor.
  for (const page of [p.old, p.neu]) {
    await page.bringToFront();
    await runEngine(page, 5);
  }
  const [was, is] = await Promise.all([engineSearches(p.old), engineSearches(p.neu)]);
  note(info, 'engine', `old page ${was.searches} searches, slowest ${Math.round(was.slowest)} ms`);
  note(info, 'engine', `new page ${is.searches} searches, slowest ${Math.round(is.slowest)} ms`);
  // Both pages asked the engine about the same number of positions.
  expect(is.searches).toBe(was.searches);
  expect(was.searches).toBeGreaterThan(100);
  await expect(p.neu.locator('#eng .eg')).toHaveCount(5);
  // A search that ran out of its 400 ms gives whatever it had by then, which is not the same
  // twice. On a machine slow enough for that there is nothing to compare, and the run says so.
  test.skip(
    Math.max(was.slowest, is.slowest) >= 330,
    'A search ran out of time on this machine, so the two results cannot be compared.',
  );
  await p.same('five losses checked by Stockfish');
});

test('a second visit, a second player and the list of recent names', async ({ pair }) => {
  const p = await pair('desktop', `?u=${USERS[300]}`);
  await p.both(reportShown);
  await p.both((page) => storedFor(page, USERS[300], 11));
  const first = p.neuNet.api.log.length;
  // Back to the home page: the name is offered under the form.
  await p.both((page) => page.goto(new URL('.', page.url()).href));
  await expect(p.neu.locator('#recent')).toContainText(USERS[300]);
  await p.same('the home page with a recent name');
  // The name leads back to the report, and this time the finished months come from the browser.
  await p.both((page) => page.locator('#recent a, #recent button').first().click());
  await p.both(reportShown);
  await p.same('the report on a second visit');
  expect(p.neuNet.api.log.slice(first)).toEqual(p.oldNet.api.log.slice(first));
  // Another player, typed into the form over the report.
  await p.both(async (page) => {
    await page.locator('#user').fill(USERS[3000]);
    await page.locator('#go button').click();
  });
  await p.both((page) => expect(page.locator('#who h2')).toHaveText(USERS[3000], { timeout: 60_000 }));
  await p.same('the second player');
  // Back leaves the page for the address the visit began at, and the first report loads again.
  await p.both((page) => page.goBack());
  await p.both((page) => expect(page.locator('#who h2')).toHaveText(USERS[300], { timeout: 60_000 }));
  await p.same('after the Back button');
});

test('accounts that fail, fail the same way', async ({ pair }) => {
  test.setTimeout(300_000);
  const p = await pair('desktop', '?u=synthetic-nobody-by-this-name');
  await p.both((page) => statusSays(page, "Couldn't load games."));
  await p.same('a name chess.com does not know');

  const next = async (user: string): Promise<void> => {
    await p.both(async (page) => {
      await page.locator('#user').fill(user);
      await page.locator('#go button').click();
    });
  };
  await next('not a username!');
  await p.both((page) => statusSays(page, "That doesn't look like a chess.com username."));
  await p.same('a name that cannot be a username');

  await next('synthetic-no-games-yet');
  await p.both((page) => statusSays(page, "hasn't finished any games on chess.com yet."));
  await p.same('an account with no games');

  await next('synthetic-archives-refused');
  await p.both((page) => statusSays(page, "Couldn't load games."));
  await p.same('an account whose months are all refused');

  await next('synthetic-rate-limited-once');
  await p.both(reportShown);
  await p.same('months that are refused once and then arrive');

  await next('synthetic-connection-drops');
  await p.both((page) =>
    expect(page.locator('#who h2')).toHaveText('synthetic-connection-drops', { timeout: 90_000 }),
  );
  await p.same('months whose first request is cut off');
});

test('two months that never arrive leave the same gap in the report', async ({ pair }) => {
  // Each failing month is asked for seven times, with waits that add up to 34 seconds.
  test.setTimeout(300_000);
  const p = await pair('phone', '?u=synthetic-two-months-fail');
  await p.both(reportShown);
  await p.same('a report with two months missing');
});

test('the month that came in last is all that differs when the months arrive in another order', async ({
  pair,
}) => {
  // Four months are asked for at a time, and a real network answers them in an order of its
  // own. Here the order is chosen: each page's answer for one month is held back until the page
  // has read the other eleven. The old page waits for December, the new page for October.
  const p = await pair('desktop', '');
  const held = (ym: string): { wait: (path: string) => Promise<void> | undefined; release: () => void } => {
    let keep: () => void;
    const gate = new Promise<void>((kept) => (keep = kept));
    return { wait: (path) => (path.endsWith(`/games/${ym}`) ? gate : undefined), release: () => keep() };
  };
  const december = held('2026/12');
  const october = held('2026/10');
  p.oldNet.before = december.wait;
  p.neuNet.before = october.wait;
  try {
    await p.both(async (page) => {
      await page.locator('#user').fill(USERS[300]);
      await page.locator('#go button').click();
    });
    await p.both((page) => statusSays(page, '11 of 12 months'));
  } finally {
    december.release();
    october.release();
  }
  await p.both(reportShown);
  // The status is hidden now, and still holds its last line. The two differ in the month it names.
  const lastLine = (page: Page): Promise<string | null> => page.locator('#status .prog + p').textContent();
  expect(await lastLine(p.old)).toBe('300 games so far · 12 of 12 months · Dec 2026');
  expect(await lastLine(p.neu)).toBe('300 games so far · 12 of 12 months · Oct 2026');
  // Everything else is the same, the report included. See `reading` in support/compare.ts.
  await p.same('the report, whichever month came in last');
  expect(p.neuNet.api.log.slice().sort()).toEqual(p.oldNet.api.log.slice().sort());
});

test('a page draws its chart again when it is next drawn after a change of width, not at the change', async ({
  pair,
}) => {
  // Both pages watch their own width and draw the rating chart again when it changes. The
  // browser tells them as part of drawing the next frame, so for a moment a page knows its new
  // width and still holds the chart of the old one. This is why `same` lets both pages be drawn
  // before it reads them: read in that moment, the two pages can differ by a chart.
  const p = await pair('desktop', `?u=${USERS[300]}`);
  await p.both(reportShown);
  await p.same('the report');
  const seen: [string, string, string][] = [];
  for (const page of [p.old, p.neu]) {
    // In the page: note the chart as it is when the window says it has changed size, and again
    // two frames later.
    const before = await page.evaluate(() => {
      const chart = (): string => document.querySelector('#rchart svg')?.getAttribute('viewBox') ?? 'none';
      (window as unknown as { __resized: Promise<[string, string]> }).__resized = new Promise((resolve) => {
        addEventListener(
          'resize',
          () => {
            const atTheChange = chart();
            requestAnimationFrame(() => requestAnimationFrame(() => resolve([atTheChange, chart()])));
          },
          { once: true },
        );
      });
      return chart();
    });
    await page.setViewportSize(LOOKS.phone.viewport);
    const [atTheChange, onceDrawn] = await page.evaluate(
      () => (window as unknown as { __resized: Promise<[string, string]> }).__resized,
    );
    seen.push([before, atTheChange, onceDrawn]);
    // Still the chart of the wide window at the moment of the change, and a narrower one after.
    expect(atTheChange).toBe(before);
    expect(onceDrawn).not.toBe(before);
    expect(Number(onceDrawn.split(' ')[2])).toBeLessThan(390);
  }
  expect(seen[1]).toEqual(seen[0]);
  await p.look('phone');
  await p.same('the report on a phone');
});

test('an archive full of games that are hard to read', async ({ pair }) => {
  const p = await pair('desktop', '?u=synthetic-awkward-archive-1', { engine: 'stand-in' });
  await p.both(reportShown);
  await p.same('the report');
  // One of its losses names no opponent. The check stops on it, in the browser's own words.
  await p.both((page) => startEngine(page, 20));
  await p.both((page) =>
    expect(page.locator('#eng')).toHaveText(
      "Engine check stopped. Cannot read properties of undefined (reading 'username')Try again",
    ),
  );
  await p.same('the check stopped by a game with no opponent');
  // Its daily losses can be checked.
  await p.both((page) => page.locator('#filters [data-cls="daily"]').click());
  await p.both((page) => runEngine(page, 5));
  await p.same('its daily losses checked');
  await p.look('phone');
  await p.same('on a phone');
});

// chess.com sends none of the answers below, and no release of the site stored any of these
// things. The old page showed the browser's own error text for each, and that text names
// the old page's variables. The build keeps those names (vite.config.ts), so the new page
// shows the same words. These tests are where that is checked on the build itself.
test.describe('answers nobody sends', () => {
  const U = USERS[300];
  const PLAYER = `/pub/player/${U}`;
  const COULD_NOT = "Couldn't load games. ";

  for (const [what, path, body, message] of [
    ['the profile is null', PLAYER, null, "Cannot read properties of null (reading 'username')"],
    [
      'the list of months is null',
      `${PLAYER}/games/archives`,
      null,
      "Cannot read properties of null (reading 'archives')",
    ],
    [
      'the list of months is text',
      `${PLAYER}/games/archives`,
      { archives: 'abc' },
      'archives.map is not a function',
    ],
    [
      'the list of months holds things that are not addresses',
      `${PLAYER}/games/archives`,
      { archives: [1, null, {}] },
      'url.match is not a function',
    ],
  ] as const) {
    test(`when ${what}`, async ({ pair }) => {
      const p = await pair('desktop', `?u=${U}`, { instead: (asked) => (asked === path ? body : undefined) });
      await p.both((page) => expect(page.locator('#status')).toHaveText(`${COULD_NOT}${message}Try again`));
      await p.same('the failure');
    });
  }

  for (const [what, body, message] of [
    ['is null', null, "Cannot read properties of null (reading 'games')"],
    ['holds games that are not a list', { games: 5 }, '(j.games || []).map is not a function'],
  ] as const) {
    test(`when a month the engine asks for again ${what}`, async ({ pair }) => {
      const p = await pair('desktop', `?u=${U}`, { engine: 'stand-in' });
      await p.both(reportShown);
      // From here on, any month that is asked for gets the odd answer.
      p.oldNet.instead = p.neuNet.instead = (asked) =>
        /\/games\/\d{4}\/\d\d$/.test(asked) ? body : undefined;
      await p.both((page) => startEngine(page, 5));
      await p.both((page) =>
        expect(page.locator('#eng')).toHaveText(`Engine check stopped. ${message}Try again`),
      );
      await p.same('the check stopped');
    });
  }

  test('when the list of recent names is not a list', async ({ pair }) => {
    const p = await pair('desktop', `?u=${U}`, { stored: { 'ci-users': '{"a":1}' } });
    const NOT_A_LIST = 'list.filter is not a function or its return value is not iterable';
    await p.both((page) => expect(page.locator('#status')).toHaveText(`${COULD_NOT}${NOT_A_LIST}Try again`));
    await p.same('the failure');
  });

  test('when the list of recent names is null, the page stops as it starts', async ({ pair }) => {
    const p = await pair('desktop', `?u=${U}`, { stored: { 'ci-users': 'null' } });
    p.oldNet.throws = p.neuNet.throws = true;
    // The link is not followed and nothing is asked for.
    await p.same('the page that stopped');
    expect(p.oldNet.api.log).toEqual([]);
    expect(p.neuNet.api.log).toEqual([]);
    await p.both(async (page) => {
      await page.locator('#user').fill(U);
      await page.locator('#go button').click();
    });
    await p.both((page) =>
      expect(page.locator('#status')).toHaveText(
        `${COULD_NOT}Cannot read properties of null (reading 'filter')Try again`,
      ),
    );
    await p.same('the failure');
    // The old page stopped once. The new one draws the top of the page twice as it opens, from
    // the few lines in the page itself and then from the app, and each of them stops on it.
    const STOPPED = "TypeError: Cannot read properties of null (reading 'length')";
    expect(p.oldNet.uncaught).toEqual([STOPPED]);
    expect(p.neuNet.uncaught).toEqual([STOPPED, STOPPED]);
  });

  for (const [what, value, message] of [
    ['has no games in it at all', { s: 3 }, "Cannot read properties of undefined (reading 'length')"],
    ['holds text for games', { s: 3, g: 'abc', v: 0 }, "Cannot create property 'sn' on string 'a'"],
  ] as const) {
    test(`when a month in the browser's cache ${what}`, async ({ pair }) => {
      const p = await pair('desktop', `?u=${U}`);
      await p.both(reportShown);
      await p.both((page) => spoilCache(page, `${U}|2026/05`, value));
      await p.both((page) => page.reload());
      await p.both((page) => expect(page.locator('#status')).toHaveText(`${COULD_NOT}${message}Try again`));
      await p.same('the failure');
    });
  }
});
