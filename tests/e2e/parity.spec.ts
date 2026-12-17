// The page as it was and the page as it is, side by side in a real browser: the old page
// from tests/legacy, the new one from the build. After every step both must hold the same
// and look the same, to the pixel, but for what a step changed on purpose. Step 2 added the
// sample report. Step 3 rebuilt how games get in, and with it the parts and words that
// support/compare.ts lists, which every comparison here leaves out. Where a scenario ends
// differently on the two pages on purpose, the test leaves that part out too, with the reason,
// compares the rest, and checks what each page ends with.
//
// The tests in tests/characterisation compare the two at every instant and in every corner.
// These compare fewer moments, but with a real browser's layout, fonts and network.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import ts from 'typescript';
import {
  CHANGED_TITLE,
  CHANGED_WORDS,
  NEW_PARTS,
  reading,
  test,
  type LeaveOut,
  type Pair,
} from './support/compare.ts';
import {
  DB,
  engineSearches,
  expect,
  LOOKS,
  note,
  reportDone,
  runEngine,
  startEngine,
  storedFor,
  stripText,
  USERS,
  type Look,
} from './support/site.ts';

const looks = Object.keys(LOOKS) as Look[];
/** The report, once it has finished loading: on the new page, once every month is in. */
const reportShown = (page: Page): Promise<void> => reportDone(page, 180_000);
const statusSays = (page: Page, text: string | RegExp): Promise<void> =>
  expect(page.locator('#status')).toContainText(text, { timeout: 90_000 });

test('leaves out what the comparisons in Node leave out, and nothing else', () => {
  // tests/support/twin.ts compares the two pages in Node, and lists what step 3 changed on
  // purpose. support/compare.ts keeps its own copy of the lists, because twin.ts runs under
  // Vitest. Here the two are read side by side, so that the two levels cannot drift apart.
  const path = fileURLToPath(new URL('../support/twin.ts', import.meta.url));
  const file = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true);
  const declared = new Map<string, ts.Expression>();
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer)
      declared.set(node.name.text, node.initializer);
    ts.forEachChild(node, visit);
  };
  visit(file);
  /** The value of a string, or of a list of them, as written. */
  const value = (node: ts.Expression): unknown => {
    while (ts.isAsExpression(node) || ts.isParenthesizedExpression(node)) node = node.expression;
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
    if (ts.isArrayLiteralExpression(node)) return node.elements.map(value);
    throw new Error(`Not a plain value in twin.ts: ${node.getText()}`);
  };
  const of = (name: string): unknown[] => {
    const node = declared.get(name);
    if (!node) throw new Error(`twin.ts declares no ${name}`);
    return value(node) as unknown[];
  };
  expect((of('NEW_PARTS') as string[][]).map(([selector]) => selector)).toEqual([...NEW_PARTS]);
  expect(of('CHANGED_TITLE')).toEqual([...CHANGED_TITLE]);
  expect((of('CHANGED_WORDS') as string[][]).map(([now, before]) => [now, before])).toEqual(
    CHANGED_WORDS.map(([now, before]) => [now, before]),
  );
});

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

/**
 * A game type pressed. The old page drew the row of filters again and the button that had the
 * focus went with it, so the focus fell back to the page. The new page puts it back on the same
 * game type (see the keyboard test below). It stays there while the boxes change, because the
 * new page draws the row again with the report, and puts it back each time.
 */
const PRESSED_TYPE: LeaveOut = {
  focus:
    'The old page lost the focus when it drew the row of filters again. The new page keeps it on the game type that was pressed.',
};

/** Where the focus is after a game type was pressed: nowhere on the old page, on that button on the new. */
async function focusAfterPressing(p: Pair, cls: string): Promise<void> {
  expect((await reading(p.old, 'old')).focus).toBe('body');
  await expect(p.neu.locator(`#filters [data-cls="${cls}"]`)).toBeFocused();
}

test('every filter gives the same report', async ({ pair }) => {
  test.setTimeout(300_000);
  const p = await pair('desktop', `?u=${USERS[3000]}`);
  await p.both(reportShown);
  for (const cls of ['blitz', 'rapid', 'bullet', 'daily', 'all']) {
    await p.both((page) => page.locator(`#filters [data-cls="${cls}"]`).click());
    await focusAfterPressing(p, cls);
    await p.same(`game type ${cls}`, PRESSED_TYPE);
  }
  // The second time control in the list, whichever it is.
  await p.both((page) => page.locator('#f-tc').selectOption({ index: 2 }));
  await focusAfterPressing(p, 'all');
  await p.same('one time control', PRESSED_TYPE);
  for (const period of ['12m', '3m', '2024', 'all']) {
    await p.both((page) => page.locator('#f-per').selectOption(period));
    await p.same(`period ${period}`, PRESSED_TYPE);
  }
  await p.both((page) => page.locator('#f-tc').selectOption('all'));
  await focusAfterPressing(p, 'all');
  await p.same('all time controls', PRESSED_TYPE);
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
  await focusAfterPressing(p, 'daily');
  await p.same('daily games in the last three months', PRESSED_TYPE);
  await p.look('phone');
  await p.same('the same selection on a phone', PRESSED_TYPE);
});

test('choosing a game type from the keyboard keeps the focus on it on the new page, where the old page took it out of the row of filters', async ({
  pair,
}) => {
  // A game type draws the whole row again. On the old page the button that was pressed went
  // with it, and the focus fell back to the page: a keyboard user started again from the top,
  // a defect the roadmap listed. The new page puts the focus back on the button for the same
  // game type in the row it draws (step 3, `write` in src/ui/app.ts). The two boxes and the
  // tick draw only the report, and keep the focus on both pages.
  const p = await pair('desktop', `?u=${USERS[300]}`);
  await p.both(reportShown);
  await p.both(async (page) => {
    await page.locator('#filters [data-cls="rapid"]').focus();
    await page.keyboard.press('Enter');
  });
  for (const page of [p.old, p.neu])
    await expect(page.locator('#filters [data-cls="rapid"]')).toHaveAttribute('aria-checked', 'true');
  expect((await reading(p.old, 'old')).focus).toBe('body');
  await expect(p.neu.locator('#filters [data-cls="rapid"]')).toBeFocused();
  await p.same('rapid games, chosen from the keyboard', {
    focus:
      'The old page lost the focus when it drew the row of filters again. The new page keeps it on the game type that was chosen.',
  });
  await p.both(async (page) => {
    await page.locator('#f-rated').focus();
    await page.keyboard.press('Space');
  });
  await p.same('rated games only, chosen from the keyboard');
  for (const [page, side] of [
    [p.old, 'old'],
    [p.neu, 'new'],
  ] as const) {
    await expect(page.locator('#f-rated')).toBeChecked();
    expect((await reading(page, side)).focus).toMatch(/ input#f-rated\[0\]$/);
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
  await focusAfterPressing(p, 'rapid');
  await p.same('the card after a change of filter', PRESSED_TYPE);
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
  // The old page kept the eleven finished months. The new page keeps the month in progress as
  // well, marked as not finished, in a database of its own (docs/DATA.md, "The database").
  await storedFor(p.old, USERS[300], 11, DB.before);
  await storedFor(p.neu, `chess.com:${USERS[300]}`, 12);
  const first = { old: p.oldNet.api.log.length, neu: p.neuNet.api.log.length };
  expect(first).toEqual({ old: 14, neu: 14 });
  // Back to the home page: the name is offered under the form.
  await p.both((page) => page.goto(new URL('.', page.url()).href));
  await expect(p.neu.locator('#recent')).toContainText(USERS[300]);
  await p.same('the home page with a recent name');
  // The name leads back to the report, and this time the finished months come from the browser.
  await p.both((page) => page.locator('#recent button').first().click());
  await p.both(reportShown);
  // The old page put the name pressed into the username box. The new page leaves the box as it
  // is, because a report on the list can be of several accounts (as PRESSED in
  // tests/characterisation/page-trouble.test.ts).
  await expect(p.old.locator('#user')).toHaveValue(USERS[300]);
  await expect(p.neu.locator('#user')).toHaveValue('');
  await p.same('the report on a second visit', {
    box: 'The old page put the name pressed in the recent list into the username box. The new page leaves the box as it is.',
  });
  // Each asked for the profile, the list of months and the month in progress, and nothing else.
  const player = `/pub/player/${USERS[300]}`;
  expect(p.oldNet.api.log.slice(first.old)).toEqual([
    player,
    `${player}/games/archives`,
    `${player}/games/2026/12`,
  ]);
  expect(p.neuNet.api.log.slice(first.neu)).toEqual(p.oldNet.api.log.slice(first.old));
  // Another player, typed into the form over the report.
  await p.both(async (page) => {
    await page.locator('#user').fill(USERS[3000]);
    await page.locator('#go button').click();
  });
  await p.both((page) => expect(page.locator('#who h2')).toHaveText(USERS[3000], { timeout: 60_000 }));
  await p.both(reportShown);
  await p.same('the second player');
  // Back leaves the page for the address the visit began at, and the first report loads again.
  await p.both((page) => page.goBack());
  await p.both((page) => expect(page.locator('#who h2')).toHaveText(USERS[300], { timeout: 60_000 }));
  await p.both(reportShown);
  await p.same('after the Back button');
});

/**
 * Trouble that ends a download: the old page said it in the status area, and the new page says
 * it in the line above the report. As TROUBLE in tests/characterisation/page-trouble.test.ts.
 */
const TROUBLE: LeaveOut = {
  status:
    'The old page says "Couldn\'t load games." in the status area once it has tried as often as it tries. The new page ends the download at once on trouble that waiting cannot mend, keeps the status area hidden, and says in the line above the report what the site did and when to try again, with "Try now".',
};

test('accounts that fail, fail the same way, but for a block, which the new page says above the report', async ({
  pair,
}) => {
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

  await next('synthetic-rate-limited-once');
  await p.both(reportShown);
  await p.same('months that are refused once and then arrive');

  await next('synthetic-connection-drops');
  await p.both((page) =>
    expect(page.locator('#who h2')).toHaveText('synthetic-connection-drops', { timeout: 90_000 }),
  );
  await p.both(reportShown);
  await p.same('months whose first request is cut off');

  // Every month is refused with chess.com's block. The old page asked for each and found no
  // games. The new page stopped at the first, and says why and when to try again. It comes last,
  // because the new page then asks chess.com nothing more for an hour, for any account, unless
  // the visitor presses "Try now" (tests/e2e/loading.spec.ts).
  await next('synthetic-archives-refused');
  await statusSays(
    p.old,
    "Couldn't load games. No standard chess games found for synthetic-archives-refused.",
  );
  await expect
    .poll(() => stripText(p.neu), { timeout: 90_000 })
    .toBe(
      'chess.com has stopped serving this browser for now · Nothing has loaded yet. · chess.com said the archive crawl was too heavy for its API, which is how it blocks a client for a while. Try again in about an hour.',
    );
  // The line above the report is kept out of the layout here, so it is read, not looked at.
  await expect(p.neu.locator('#strip-try')).toHaveJSProperty('hidden', false);
  await p.same('an account whose months are all refused', TROUBLE);
});

test('two months that never arrive leave the same gap in the report', async ({ pair }) => {
  // The old page asked for each failing month seven times, with waits that add up to 34
  // seconds. The new page asks four times, with waits of 7 seconds in all.
  test.setTimeout(300_000);
  const p = await pair('phone', '?u=synthetic-two-months-fail');
  await p.both(reportShown);
  await expect(p.neu.locator('.warn')).toContainText(
    "Couldn't load 2 months (2026/06, 2026/09), so those games are missing.",
  );
  await p.same('a report with two months missing');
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

test('an archive full of games that are hard to read: the same report, and the new page checks the loss with no opponent', async ({
  pair,
}) => {
  const p = await pair('desktop', '?u=synthetic-awkward-archive-1', { engine: 'stand-in' });
  await p.both(reportShown);
  await p.same('the report');
  // One of its losses names no opponent. The old page asked for its month again and stopped the
  // whole check on it, in the browser's own words, a defect the roadmap listed. The new page
  // keeps the opponent with the game when it loads it, and checks that loss with the rest, as
  // tests/characterisation/page-engine.test.ts has it.
  await p.both((page) => startEngine(page, 20));
  await expect(p.old.locator('#eng')).toHaveText(
    "Engine check stopped. Cannot read properties of undefined (reading 'username')Try again",
  );
  await expect(p.neu.locator('#eng .eng-games')).toBeVisible({ timeout: 60_000 });
  await expect(p.neu.locator('#eng .facts li').first()).toHaveText(/in 20 losses\)$/);
  await expect(p.neu.locator('#eng')).toContainText('vs  (?) · Nov 17, 2026 · White');
  await p.same('the check of twenty losses', {
    engine:
      'The old page stopped the check on a loss with no opponent. The new page checks that loss with the rest.',
  });
  // Its daily losses can be checked.
  await p.both((page) => page.locator('#filters [data-cls="daily"]').click());
  await p.both((page) => runEngine(page, 5));
  await p.same('its daily losses checked');
  await p.look('phone');
  await p.same('on a phone');
});

// chess.com sends none of the answers below, and no release of the site stored any of these
// things. The old page showed the browser's own error text for each, and that text names the
// old page's variables. Step 3 reads them with code of its own, as the comparisons in Node say
// (tests/characterisation/page-trouble.test.ts and page-cache.test.ts): what each page says is
// checked on its own, and everything else is still compared.
test.describe('answers nobody sends', () => {
  const U = USERS[300];
  const PLAYER = `/pub/player/${U}`;
  const COULD_NOT = "Couldn't load games. ";
  const NO_GAMES = `${U} hasn't finished any games on chess.com yet.`;

  test('when the profile is null, the old page stops in its own words and the new page opens the report', async ({
    pair,
  }) => {
    const p = await pair('desktop', `?u=${U}`, { instead: (asked) => (asked === PLAYER ? null : undefined) });
    await expect(p.old.locator('#status')).toHaveText(
      `${COULD_NOT}Cannot read properties of null (reading 'username')Try again`,
    );
    await reportShown(p.neu);
    await expect(p.neu.locator('#who h2')).toHaveText(U);
    await p.same('the failure, and the report', {
      status:
        "The old page stopped on the null with its JavaScript engine's words. The new page reads a profile that is not an object as a profile with nothing in it.",
      report: 'The new page draws a report under the name that was typed, and the old page none.',
      recent: 'The new page remembers that report.',
    });
  });

  for (const [what, body, message] of [
    ['is null', null, "Cannot read properties of null (reading 'archives')"],
    ['is text', { archives: 'abc' }, 'archives.map is not a function'],
    ['holds things that are not addresses', { archives: [1, null, {}] }, 'url.match is not a function'],
  ] as const) {
    test(`when the list of months ${what}, the old page stops in its own words and the new page finds no months`, async ({
      pair,
    }) => {
      const p = await pair('desktop', `?u=${U}`, {
        instead: (asked) => (asked === `${PLAYER}/games/archives` ? body : undefined),
      });
      await expect(p.old.locator('#status')).toHaveText(`${COULD_NOT}${message}Try again`);
      await expect(p.neu.locator('#status')).toHaveText(`${COULD_NOT}${NO_GAMES}Try again`);
      await p.same('the failure', {
        status:
          "The old page stopped on a list it could not read, with its JavaScript engine's words. The new page reads a list of archives that names no month as no months, and says the account has no games yet.",
      });
    });
  }

  for (const [what, body, message] of [
    ['is null', null, "Cannot read properties of null (reading 'games')"],
    ['holds games that are not a list', { games: 5 }, '(j.games || []).map is not a function'],
  ] as const) {
    test(`when a month the old page asks for again for the engine ${what}, the new page asks for nothing and checks the losses`, async ({
      pair,
    }) => {
      const p = await pair('desktop', `?u=${U}`, { engine: 'stand-in' });
      await p.both(reportShown);
      const asked = p.neuNet.api.log.length;
      // From here on, any month that is asked for gets the odd answer.
      p.oldNet.instead = p.neuNet.instead = (path) => (/\/games\/\d{4}\/\d\d$/.test(path) ? body : undefined);
      await p.both((page) => startEngine(page, 5));
      await expect(p.old.locator('#eng')).toHaveText(`Engine check stopped. ${message}Try again`);
      await expect(p.neu.locator('#eng .eng-games')).toBeVisible({ timeout: 60_000 });
      expect(p.neuNet.api.log).toHaveLength(asked);
      await p.same('the check', {
        engine:
          'The old page asked chess.com again for the months of the losses, and stopped on what came. The new page reads their moves from what it keeps, asks for nothing, and checks them.',
      });
    });
  }

  /** As tests/characterisation/page-cache.test.ts has it, for a list of recent names that is not a list. */
  const FIXED: LeaveOut = {
    status: 'The old page could finish no load. The new page loads the report.',
    report: 'The same: the new page shows the report.',
    recent: 'The new page keeps the report in a list of its own.',
  };

  test('when the list of recent names is not a list, the old page can finish no load and the new page loads the report', async ({
    pair,
  }) => {
    const stored = '{"a":1}';
    const p = await pair('desktop', `?u=${U}`, { stored: { 'ci-users': stored } });
    await expect(p.old.locator('#status')).toHaveText(
      `${COULD_NOT}list.filter is not a function or its return value is not iterableTry again`,
    );
    await reportShown(p.neu);
    await p.same('the failure, and the report', FIXED);
    // The new page left the old list as it found it, and keeps its own.
    expect(await p.neu.evaluate(() => localStorage.getItem('ci-users'))).toBe(stored);
    expect((await reading(p.neu, 'new')).recent).toEqual([U]);
  });

  test('when the list of recent names is null, the old page stops as it starts and the new page loads the report', async ({
    pair,
  }) => {
    const p = await pair('desktop', `?u=${U}`, { stored: { 'ci-users': 'null' } });
    p.oldNet.throws = true;
    // The old page did not follow the link and asked for nothing: it is the home page, where the
    // new page is a report, so there is nothing to compare yet.
    await reportShown(p.neu);
    expect(p.oldNet.api.log).toEqual([]);
    await expect(p.old.locator('#hero')).not.toHaveClass(/compact/);
    // The old page stopped once, as it started. The new page did not stop.
    expect(p.oldNet.uncaught).toEqual(["TypeError: Cannot read properties of null (reading 'length')"]);
    expect(p.neuNet.uncaught).toEqual([]);
    await p.both(async (page) => {
      await page.locator('#user').fill(U);
      await page.locator('#go button').click();
    });
    await expect(p.old.locator('#status')).toHaveText(
      `${COULD_NOT}Cannot read properties of null (reading 'filter')Try again`,
    );
    await reportShown(p.neu);
    // The button was pressed on the old page's home page, whose hero folded away under the mouse,
    // and on the new page's report, where the button stayed under it and is drawn as such.
    await p.both((page) => page.mouse.move(0, 0));
    await p.same('the old page failed, and the new page with its report', FIXED);
  });
});
