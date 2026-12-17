// The old page and the new page, side by side: when loading goes wrong, and when the
// visitor stops it or starts another. See tests/support/twin.ts.
//
// Step 3 rebuilt loading, and on purpose some of these end differently on the new page: trouble
// that waiting cannot mend ends the download at once and is said in the line above the report,
// "Cancel" leaves the report of what had loaded, and what chess.com sends is read more
// forgivingly. Where a test meets one of those, it leaves that part out of the comparison with
// the reason, compares everything else, and checks what each page ends with.

import { describe, expect, it } from 'vitest';
import { account, API, download, json, standardPlayer, withAccounts } from '../support/archives.ts';
import {
  snapshot,
  statusOf,
  stripOf,
  textOf,
  Twin,
  ui,
  SITE,
  type LeaveOut,
  type Side,
  type Snapshot,
  type Visit,
} from '../support/twin.ts';

const U300 = 'synthetic-player-300-games';
const U3000 = 'synthetic-player-3000-games';
const AWKWARD = 'synthetic-awkward-archive-1';
const PLAYER = `/pub/player/${U300}`;
const COULD_NOT = "Couldn't load games. ";
const noPlayer = (name: string): string =>
  `There's no chess.com player called "${name}". Check the spelling and try again.`;
const NO_GAMES = `${U300} hasn't finished any games on chess.com yet.`;

/** What the line above the report says when trouble ended a download before anything loaded: title, line and note. */
const NOTHING = 'Nothing has loaded yet.';
const STOPPED_ANSWERING = `chess.com stopped answering · ${NOTHING} · Try again in a few minutes.`;
const ERROR_400 = `chess.com answered with an error · ${NOTHING} · It answered 400. Try again in a few minutes.`;
const SLOWED = `chess.com asked this browser to slow down · ${NOTHING} · It went on answering 429, too many requests, after every wait. Try again in about 10 minutes.`;
const BLOCKED = `chess.com has stopped serving this browser for now · ${NOTHING} · chess.com said the archive crawl was too heavy for its API, which is how it blocks a client for a while. Try again in about an hour.`;
const OFFLINE = `This browser seems to be offline · ${NOTHING} · Try again once it is back online.`;

/** Trouble that ends a download, said in the line above the report where the old page said it in the status area. */
const TROUBLE: LeaveOut = {
  status:
    'The old page says "Couldn\'t load games." in the status area, with the server\'s or the browser\'s words, once it has tried as often as it tries. The new page ends the download at once on trouble that waiting cannot mend, and on other trouble after its own waits, keeps the status area hidden, and says in the line above the report what the site did and when to try again, with "Try now" (tests/unit/worker/words.test.ts, "why an account stopped being asked, and when to try again"; tests/unit/ui/app-workers.test.ts, "the line above the report", \'says what went wrong and when to try again, with "Try now"\').',
};

/** A 404 or a 410 for the profile or the list, which the old page called "Not found". */
const NOT_FOUND: LeaveOut = {
  status:
    'The old page said "Not found" for a 410, and for a list of archives that is missing or gone. The new page reads a 404 or a 410 for the profile or the list as no such player, and says so as it does for a name chess.com does not know (tests/unit/data/client.test.ts, "a failure that trying again would not change", \'is "not-found" for a %d, at once\'; tests/unit/data/chesscom.test.ts, "when there is nothing to load", "stops at the profile or the list when chess.com cannot give them, and says why").',
};

/** "Cancel" before any month had loaded. */
const STOPPED: LeaveOut = {
  status:
    'The old page says "Stopped. Enter a username to start again." in the status area. The new page keeps the status area hidden and says "Stopped" in the line above the report, with "Resume" (tests/unit/ui/app-workers.test.ts, "the line above the report", \'says that loading stopped, with "Resume" in place of "Cancel"\').',
};

/** "Cancel" once some months had loaded. */
const STOPPED_WITH_GAMES: LeaveOut = {
  ...STOPPED,
  report:
    'The new page draws the report of the months that loaded before the stop, and says how many are missing, where the old page drew none (tests/unit/worker/host.test.ts, "stopping", "stops asking at once, and draws the report for what has loaded, saying what is missing").',
  engine: "The engine check's box is part of that report.",
  recent:
    'That report is final, so the new page remembers it, where the old page remembered nothing (tests/unit/ui/app-workers.test.ts, "the report as the worker writes it", "is remembered, and logged, only once it is final").',
  console: 'The new page logs that report.',
};

/** A name pressed in the recent list. */
const PRESSED: LeaveOut = {
  box: 'The old page put the name pressed into the username box. The new page leaves the box as it is, because a report on the list can be of several accounts (tests/unit/ui/first-paint.test.ts, "the page, until the app is there to take it", "keeps a report pressed in the recent list, as it keeps a name that is submitted").',
};

const load = async (user: string, visit: Visit = {}, leaveOut?: LeaveOut): Promise<Twin> => {
  const t = await Twin.open({ url: `${SITE}?u=${user}`, ...visit });
  await t.finish('once both have finished', leaveOut);
  return t;
};

/** Whether an element is there and not hidden, on one page. */
const shown = (s: Side, id: string): boolean => {
  const el = s.doc.getElementById(id);
  return !!el && !el.hidden;
};

/** When a page made its last request, in milliseconds since `from`. */
const lastAsked = (s: Side, from: number): number => s.net.log.at(-1)!.at - from;

/** The note above the report's cards, which says what was left out, as one line of the report. */
const isNote = (line: string): boolean => line.startsWith('<p class="warn">');

/** A snapshot with the note above the report's cards set aside, so that the rest can be compared. */
const butNote = (s: Snapshot): Snapshot => ({
  ...s,
  report: s.report.map((line) => (isNote(line) ? '<p class="warn">(the note)</p>' : line)),
});

/** Check that the two pages' reports are the same line for line but for the note above the cards, and give the two notes. */
function notes(t: Twin): { old: string; neu: string } {
  const [o, n] = [snapshot(t.old), snapshot(t.neu)];
  expect(butNote(n).report, 'the reports but for their notes').toEqual(butNote(o).report);
  return { old: o.report.find(isNote) ?? '', neu: n.report.find(isNote) ?? '' };
}

describe('an account that cannot be loaded', () => {
  it('is not found: the page says so, and says so again on "Try again"', async () => {
    const t = await load('nobody-here');
    const message = `${COULD_NOT}${noPlayer('nobody-here')}Try again`;
    expect(t.status).toBe(message);
    expect(t.old.net.log).toHaveLength(1);
    await t.both('pressing "Try again"', (s) => ui.click(s, '#retry'));
    expect(t.status).toContain('Looking up nobody-here');
    await t.finish();
    expect(t.status).toBe(message);
    expect(t.old.net.log).toHaveLength(2);
    await t.both('typing a name that exists', (s) => ui.submit(s, U300));
    await t.finish();
    expect(t.text('#who h2')).toBe(U300);
    await t.close();
  });

  it('has no games yet', async () => {
    const t = await load('synthetic-no-games-yet');
    expect(t.status).toBe(
      `${COULD_NOT}synthetic-no-games-yet hasn't finished any games on chess.com yet.Try again`,
    );
    expect(t.old.net.log).toHaveLength(2);
    await t.close();
  });

  it('has only games that do not count', async () => {
    const t = await load('synthetic-only-variants', {
      players: withAccounts({
        user: 'synthetic-only-variants',
        username: 'Synthetic-Only-Variants',
        naming: 'fixture',
        written: {
          profile: {},
          months: new Map([
            [
              '2026/11',
              [
                { rules: 'chess960', white: { username: 'synthetic-only-variants' }, black: {} },
                { white: { username: 'x' }, black: { username: 'y' } },
                { white: { username: 'Synthetic-Only-Variants', result: 'aborted' }, black: {} },
              ],
            ],
          ]),
        },
      }),
    });
    // The profile has no name of its own, so the page falls back on what was typed.
    expect(t.status).toBe(`${COULD_NOT}No standard chess games found for synthetic-only-variants.Try again`);
    await t.close();
  });

  // Each row: what goes wrong; the fault; the old page's words, its requests and its waits; then
  // the new page's: what it says in the status area or the line above the report, its requests
  // and its waits. Every request takes 40 ms.
  it.each([
    [
      'the server answers 500 for the profile every time',
      500,
      ['HTTP 500', 7, 33_700],
      [{ strip: STOPPED_ANSWERING }, 4, 7_000],
      TROUBLE,
    ],
    [
      'the server answers 429 for the profile every time',
      429,
      ['HTTP 429', 7, 33_700],
      [{ strip: SLOWED }, 5, 30_000],
      TROUBLE,
    ],
    [
      'the profile is refused with 403',
      'blocked' as const,
      ['HTTP 403', 1, 0],
      [{ strip: BLOCKED }, 1, 0],
      TROUBLE,
    ],
    [
      'the profile is gone with 410',
      410,
      ['Not found', 1, 0],
      [{ status: `${COULD_NOT}${noPlayer('synthetic-profile-trouble')}Try again` }, 1, 0],
      NOT_FOUND,
    ],
    ['the profile answers 400', 400, ['HTTP 400', 1, 0], [{ strip: ERROR_400 }, 1, 0], TROUBLE],
  ] as const)(
    'when %s',
    async (_what, fault, [message, requests, waited], [said, asked, waits], leaveOut) => {
      const t = await Twin.open({
        url: `${SITE}?u=synthetic-profile-trouble`,
        players: withAccounts(
          account('profile-trouble', { fault: (what) => (what === 'profile' ? fault : null) }),
        ),
        net: { latency: () => 40 },
      });
      const from = t.old.clock.time;
      await t.finish('once both have finished', leaveOut);
      expect(t.status).toBe(`${COULD_NOT}${message}Try again`);
      expect(t.old.net.log).toHaveLength(requests);
      // The old page's waits between attempts: 0.7 s, doubling, never more than 12 s.
      expect(lastAsked(t.old, from)).toBe(waited + (requests - 1) * 40);
      // The new page's: 1, 2 and 4 s while the server is in trouble, and 2, 4, 8 and 16 s while it
      // says to slow down (tests/unit/data/client.test.ts, "the waits").
      const now = { status: '', strip: '', ...said };
      expect(statusOf(t.neu)).toBe(now.status);
      expect(stripOf(t.neu)).toBe(now.strip);
      expect(shown(t.neu, 'strip-try')).toBe(!!now.strip);
      expect(t.neu.net.log).toHaveLength(asked);
      expect(lastAsked(t.neu, from)).toBe(waits + (asked - 1) * 40);
      await t.close({ leaveOut });
    },
  );

  it.each([
    [
      'is missing',
      404,
      'Not found',
      { status: `${COULD_NOT}${noPlayer('synthetic-list-trouble')}Try again` },
      NOT_FOUND,
    ],
    [
      'is gone',
      410,
      'Not found',
      { status: `${COULD_NOT}${noPlayer('synthetic-list-trouble')}Try again` },
      NOT_FOUND,
    ],
    ['is refused', 'blocked' as const, 'HTTP 403', { strip: BLOCKED }, TROUBLE],
  ] as const)('when the list of archives %s', async (_what, fault, message, said, leaveOut) => {
    const t = await load(
      'synthetic-list-trouble',
      {
        players: withAccounts(
          account('list-trouble', { fault: (what) => (what === 'archives' ? fault : null) }),
        ),
      },
      leaveOut,
    );
    expect(t.status).toBe(`${COULD_NOT}${message}Try again`);
    const now = { status: '', strip: '', ...said };
    expect(statusOf(t.neu)).toBe(now.status);
    expect(stripOf(t.neu)).toBe(now.strip);
    // Both asked for the profile and the list, once each.
    expect(t.old.net.log).toHaveLength(2);
    expect(t.neu.net.log).toHaveLength(2);
    await t.close({ leaveOut });
  });

  it('when there is no connection at all', async () => {
    const t = await Twin.open({
      url: `${SITE}?u=${U300}`,
      net: { respond: () => 'network', latency: () => 15 },
    });
    const from = t.old.clock.time;
    const took = await t.finish('once both have finished', TROUBLE);
    expect(t.status).toBe(`${COULD_NOT}Network errorTry again`);
    expect(t.old.net.log).toHaveLength(5);
    expect(took).toBe(700 + 1400 + 2800 + 5600 + 5 * 15);
    // The new page asks four times, then asks its own server whether the connection works, and
    // nothing answers there either (tests/unit/worker/host.test.ts, "months that fail", "because
    // nothing answers, not even the page's own server, say this browser seems to be offline, and
    // pause no site").
    expect(stripOf(t.neu)).toBe(OFFLINE);
    expect(t.neu.net.log.map((r) => r.url)).toEqual([
      ...Array<string>(4).fill(`${API}/player/${U300}`),
      `${SITE}assets/loader.worker.js`,
    ]);
    expect(lastAsked(t.neu, from)).toBe(1000 + 2000 + 4000 + 4 * 15);
    await t.close({ leaveOut: TROUBLE });
  });

  // chess.com sends none of the answers below. They pin down what the old page did with an
  // answer it did not expect, so that the new page does the same. Where the text is the
  // JavaScript engine's own (V8 here), it names the old page's variables.
  it("when the profile is null, the old page stops with its JavaScript engine's words, and the new page opens the report under the name that was typed", async () => {
    const opened: LeaveOut = {
      status:
        'The old page stopped on the null with its JavaScript engine\'s words. The new page reads a profile that is not an object as a profile with nothing in it, as it reads a list, a number or text, and opens the report under the name that was typed (tests/unit/data/source.test.ts, "a profile, as the report shows it", "is empty when what came is no profile at all").',
      report: 'The new page draws a report, and the old page none.',
      engine: "The engine check's box is part of that report.",
      recent: 'The new page remembers that report.',
      console: 'The new page logs that report.',
    };
    const t = await load(
      U300,
      { net: { respond: (path) => (path === PLAYER ? json(null) : undefined) } },
      opened,
    );
    expect(t.status).toBe(`${COULD_NOT}Cannot read properties of null (reading 'username')Try again`);
    expect(t.has('#report[hidden]')).toBe(true);
    expect(statusOf(t.neu)).toBe('');
    expect(textOf(t.neu, '#who h2')).toBe(U300);
    // The new page shows what both pages show when the profile is a list, below.
    const list = await load(U300, { net: { respond: (path) => (path === PLAYER ? json([]) : undefined) } });
    expect(snapshot(t.neu)).toEqual(snapshot(list.neu));
    await list.close();
    await t.close({ leaveOut: opened });
  });

  it.each([
    ['a list', []],
    ['a number', 7],
    ['text', 'hello'],
    ['an object with nothing the page knows', { status: 'ok' }],
  ])('when the profile is %s, the report opens under the name that was typed', async (_what, body) => {
    const t = await load(U300, { net: { respond: (path) => (path === PLAYER ? json(body) : undefined) } });
    expect(t.status).toBe('');
    expect(t.text('#who h2')).toBe(U300);
    await t.close();
  });

  it.each([
    ['null', null, "Cannot read properties of null (reading 'archives')"],
    ['a list', [], NO_GAMES],
    ['an object without the list', {}, NO_GAMES],
    ['a list that is null', { archives: null }, "Cannot read properties of null (reading 'length')"],
    ['a list that is text', { archives: 'abc' }, 'archives.map is not a function'],
    ['a list of things that are not addresses', { archives: [1, null, {}] }, 'url.match is not a function'],
  ])('when the list of archives is %s', async (_what, body, message) => {
    // Where the old page stopped with its JavaScript engine's words, the two say different things.
    const leaveOut: LeaveOut | undefined =
      message === NO_GAMES
        ? undefined
        : {
            status:
              'The old page stopped on a list it could not read, with its JavaScript engine\'s words. The new page reads a list of archives that names no month as no months, as it reads an empty one, and says the account has no games yet (tests/unit/data/chesscom.test.ts, "the list of months", "is no months when it is not a list" and "is read for the months it names, each asked for at the address the account itself gives").',
          };
    const t = await load(
      U300,
      { net: { respond: (path) => (path === `${PLAYER}/games/archives` ? json(body) : undefined) } },
      leaveOut,
    );
    expect(t.has('#report[hidden]')).toBe(true);
    expect(t.status).toBe(`${COULD_NOT}${message}Try again`);
    expect(statusOf(t.neu)).toBe(`${COULD_NOT}${NO_GAMES}Try again`);
    // Only the profile and the list were asked for.
    expect(t.old.net.log).toHaveLength(2);
    expect(t.neu.net.log).toHaveLength(2);
    await t.close({ leaveOut, errors: true });
  });
});

describe('months that cannot be loaded', () => {
  it('are left out, and the report says which', async () => {
    const t = await Twin.open({ url: `${SITE}?u=synthetic-two-months-fail`, net: { latency: () => 25 } });
    const took = await t.finish();
    expect(t.text('.warn')).toBe(
      // The 300-game fixture has nine variant games. One of them is in a month that failed.
      "8 variant games (like Chess960) are left out. Couldn't load 2 months (2026/06, 2026/09), so those games are missing.",
    );
    // Each of the two months is tried seven times, with the waits between.
    expect(t.old.net.log).toHaveLength(2 + 10 + 2 * 7);
    expect(took).toBeGreaterThan(33_700);
    expect(t.text('#who p')).toMatch(/^2\d\d games from Jan 2026 to Dec 2026/);
    await t.close();
  });

  it('are named up to four, and then counted', async () => {
    // Six months that the server cannot give, every time, one month in two. Neither page stops
    // for a month that fails now and then: the new page stops when two in a row fail, and at
    // once when a month is refused (see below).
    const t = await Twin.open({
      url: `${SITE}?u=${U300}`,
      net: {
        respond: (path) => (/2026\/(01|03|05|07|09|11)$/.test(path) ? json({}, 500) : undefined),
        latency: () => 30,
      },
    });
    await t.finish();
    expect(t.text('.warn')).toContain(
      "Couldn't load 6 months (2026/01, 2026/03, 2026/05, 2026/07…), so those games are missing.",
    );
    expect(t.text('#who p')).toMatch(/^132 games from Feb 2026 to Dec 2026/);
    await t.close();
  });

  it('end the download at the first that is refused on the new page, which draws the months that loaded, where the old page went on without them', async () => {
    const refused: LeaveOut = {
      report:
        'The old page went on past each refused month and named them in its report. The new page ends the download at the first refusal, and draws the report of the months that loaded before it (tests/unit/data/chesscom.test.ts, "when chess.com says no", "ends the download at once on any other refusal"; tests/unit/worker/host.test.ts, "chess.com blocking this browser", "is a refusal, with words of its own, when a 403 does not carry chess.com\'s words").',
      console: 'The console line counts the games of that report.',
    };
    const t = await load(
      U300,
      { net: { respond: (path) => (/2026\/0[2-7]$/.test(path) ? json({}, 403) : undefined) } },
      refused,
    );
    expect(t.text('#who p')).toBe('89 games from Jan 2026 to Dec 2026 · member since 2026');
    expect(t.text('.warn')).toContain(
      "Couldn't load 6 months (2026/02, 2026/03, 2026/04, 2026/05…), so those games are missing.",
    );
    expect(t.old.net.log).toHaveLength(14);
    // The new page asked for December to July, newest first, and July was refused.
    expect(t.neu.net.log.at(-1)!.url).toBe(`${API}/player/${U300}/games/2026/07`);
    expect(t.neu.net.log).toHaveLength(2 + 6);
    expect(textOf(t.neu, '#who p')).toBe('74 games from Aug 2026 to Dec 2026 · member since 2026');
    expect(textOf(t.neu, '.warn')).toBe(
      `4 variant games (like Chess960) are left out. 7 months of ${U300} on chess.com haven't loaded, so their games are missing.`,
    );
    expect(stripOf(t.neu)).toBe(
      "chess.com refused this browser's requests · 5 of 12 months are in: the report covers 2026. · It answered 403, which means no. Try again in about an hour.",
    );
    expect(shown(t.neu, 'strip-try')).toBe(true);
    await t.close({ leaveOut: refused });
  });

  it('leave nothing to show when every month is refused', async () => {
    const t = await load('synthetic-archives-refused', {}, TROUBLE);
    expect(t.status).toBe(
      `${COULD_NOT}No standard chess games found for synthetic-archives-refused.Try again`,
    );
    expect(t.old.net.log).toHaveLength(14);
    // The new page stopped at the first month, which said chess.com blocks this browser
    // (tests/unit/worker/host.test.ts, "chess.com blocking this browser", "with nothing loaded yet
    // says so above no report, and ends in no error").
    expect(stripOf(t.neu)).toBe(BLOCKED);
    expect(t.neu.net.log).toHaveLength(2 + 1);
    await t.close({ leaveOut: TROUBLE });
  });

  it('are loaded after all when the trouble passes: one 429, then an answer', async () => {
    const t = await Twin.open({ url: `${SITE}?u=synthetic-rate-limited-once`, net: { latency: () => 30 } });
    const took = await t.finish();
    expect(t.has('.warn')).toBe(true);
    expect(t.text('.warn')).not.toContain("Couldn't load");
    expect(t.old.net.log).toHaveLength(2 + 24);
    expect(took).toBeGreaterThanOrEqual(2 * 30 + 3 * (30 + 700 + 30));
    await t.close();
  });

  it('are loaded after all when the connection drops once', async () => {
    const t = await load('synthetic-connection-drops');
    expect(t.text('.warn')).not.toContain("Couldn't load");
    expect(t.old.net.log).toHaveLength(2 + 24);
    await t.close();
  });

  it.each([
    ['a game that is a number', { games: [5] }],
    ['an empty game', { games: [{}] }],
    ['a game whose player is text', { games: [{ white: 'someone', black: U300 }] }],
  ])('when a month holds %s', async (_what, body) => {
    const t = await load(U300, {
      net: { respond: (path) => (path === `${PLAYER}/games/2026/05` ? json(body) : undefined) },
    });
    expect(t.text('#who p')).toMatch(/^2\d\d games from Jan 2026 to Dec 2026/);
    await t.close();
  });

  it.each([
    ['null', null],
    ['games that are an object', { games: {} }],
  ])('when a month holds %s, both pages leave the month out and say so', async (_what, body) => {
    const t = await load(U300, {
      net: { respond: (path) => (path === `${PLAYER}/games/2026/05` ? json(body) : undefined) },
    });
    expect(t.text('#who p')).toBe('267 games from Jan 2026 to Dec 2026 · member since 2026');
    expect(t.text('.warn')).toBe(
      "7 variant games (like Chess960) are left out. Couldn't load 1 month (2026/05), so those games are missing.",
    );
    await t.close();
  });

  it.each([
    ['an empty object', {}],
    ['a list', []],
    ['text', 'hello'],
    ['games that are null', { games: null }],
    ['games that are text', { games: 'abc' }],
  ])(
    'when a month holds %s, the old page reads it as a month with no games, and the new page as a month that did not load',
    async (_what, body) => {
      const failed: LeaveOut = {
        report:
          'The note above the cards. The old page read a body with no list of games as a month with none, and kept it for good. The new page counts it as a month that did not load, says so, and asks for it again on the next visit (tests/unit/data/chesscom.test.ts, "a month that cannot be loaded", "is counted as failed when it is answered with no list of games, and kept as nothing, so that the next visit asks for it again", and the rows beside it). Either way the month adds no game, and the rest of the report is compared below, line for line.',
      };
      const t = await load(
        U300,
        { net: { respond: (path) => (path === `${PLAYER}/games/2026/05` ? json(body) : undefined) } },
        failed,
      );
      expect(t.text('#who p')).toBe('267 games from Jan 2026 to Dec 2026 · member since 2026');
      expect(notes(t)).toEqual({
        old: '<p class="warn">7 variant games (like Chess960) are left out. </p>',
        neu: `<p class="warn">7 variant games (like Chess960) are left out. Couldn't load 1 month (2026/05), so those games are missing.</p>`,
      });
      await t.close({ leaveOut: failed });
    },
  );

  it.each([
    ['a game that is null', { games: [null] }, "1 game couldn't be read, so it is left out. "],
    [
      'a game whose moves are a number',
      { games: [{ white: { username: U300 }, black: {}, pgn: 5 }] },
      "1 game couldn't be read, so it is left out. ",
    ],
    [
      'a game whose opening is a list',
      { games: [{ white: { username: U300 }, black: {}, eco: [] }] },
      "1 game couldn't be read, so it is left out. ",
    ],
  ])(
    'when a month holds %s, the old page loses the month, and the new page keeps what it can read of it',
    async (_what, body, note) => {
      const read: LeaveOut = {
        report:
          'The note above the cards. The old page lost the month to a game it could not read, and said so. The new page leaves out the game it cannot read, saying how many (tests/unit/data/chesscom.test.ts, "a month as chess.com sends it", "counts variants and games it cannot read, and leaves out games that are not the player\'s or were aborted"). Either way the month adds no game, and the rest of the report is compared below, line for line.',
      };
      const t = await load(
        U300,
        { net: { respond: (path) => (path === `${PLAYER}/games/2026/05` ? json(body) : undefined) } },
        read,
      );
      expect(t.text('#who p')).toBe('267 games from Jan 2026 to Dec 2026 · member since 2026');
      expect(notes(t)).toEqual({
        old: `<p class="warn">7 variant games (like Chess960) are left out. Couldn't load 1 month (2026/05), so those games are missing.</p>`,
        neu: `<p class="warn">7 variant games (like Chess960) are left out. ${note}</p>`,
      });
      await t.close({ leaveOut: read });
    },
  );

  it('keeps the rest of a month in which one game cannot be read, where the old page lost the whole month', async () => {
    // A defect of the old page, which the new page fixed (tests/unit/data/chesscom.test.ts, "a
    // month as chess.com sends it", "keeps the rest of a month in which one game cannot be read,
    // where the page before step 3 lost the whole month").
    const MAY = '2026/05';
    const month = download(standardPlayer(300)).months.find((m) => m.ym === MAY)!;
    // The month's games that the report counts: the archive holds a few variant games as well.
    const counted = month.games.filter((g) => g.rules === 'chess').length;
    expect(counted).toBeGreaterThan(20);
    const body = { games: [...month.games, { white: { username: U300 }, black: {}, pgn: 5 }] };
    const visit: Visit = {
      url: `${SITE}?u=${U300}`,
      net: { respond: (path) => (path === `${PLAYER}/games/${MAY}` ? json(body) : undefined) },
    };
    const kept: LeaveOut = {
      report:
        'The old page lost the month, and its report has the games of the other eleven. The new page keeps every game of the month but the one, and its report is the one both pages draw of the whole fixture, but for its note (checked below).',
      console: 'The console line counts the games of the report.',
    };
    // The report both pages draw of the fixture as it is.
    const whole = await load(U300);
    const fixture = snapshot(whole.old);
    await whole.close();

    const t = await Twin.open(visit);
    await t.finish('once both have finished', kept);
    expect(t.text('#who p')).toBe(`${300 - counted} games from Jan 2026 to Dec 2026 · member since 2026`);
    expect(t.text('.warn')).toContain(`Couldn't load 1 month (${MAY}), so those games are missing.`);
    const first = snapshot(t.neu);
    expect(butNote(first)).toEqual(butNote(fixture));
    expect(textOf(t.neu, '.warn')).toBe(
      "9 variant games (like Chess960) are left out. 1 game couldn't be read, so it is left out. ",
    );
    // The month was asked for once. It was not asked for again, as a month is that fails to arrive.
    const asked = (s: Side): number => s.net.log.filter((r) => r.url.endsWith(`/games/${MAY}`)).length;
    expect(asked(t.old)).toBe(1);
    expect(asked(t.neu)).toBe(1);
    await t.close({ leaveOut: kept });

    // The old page kept nothing of the month, so the next visit asks for it again, and loses it
    // again. The new page kept what it could read, and does not ask for it again.
    const again = await Twin.open(visit, t.profiles);
    await again.finish('once both have finished', kept);
    expect(asked(again.old)).toBe(1);
    // That month, and December, which is never kept while it is the month of the visit.
    expect(again.old.net.log).toHaveLength(2 + 2);
    expect(again.text('.warn')).toContain(`Couldn't load 1 month (${MAY}), so those games are missing.`);
    expect(asked(again.neu)).toBe(0);
    expect(again.neu.net.log).toHaveLength(2 + 1);
    expect(snapshot(again.neu)).toEqual(first);
    await again.close({ leaveOut: kept });
  });

  it('when the list of archives has addresses the page does not expect', async () => {
    const odd: LeaveOut = {
      report:
        'The old page asked for every address in the list as it stood, lost "latest" and the month on another host, and drew November and December. The new page reads the months the list names and asks for each once, at the account\'s own address, so it draws October too (tests/unit/data/chesscom.test.ts, "the list of months", "is read for the months it names, each asked for at the address the account itself gives").',
      engine:
        "The engine check's box is part of that report, and offers as many losses as it has: five on the old page, and five or ten on the new.",
      console: 'The console line counts the games of the report.',
    };
    const t = await load(
      U300,
      {
        net: {
          respond: (path) =>
            path === `${PLAYER}/games/archives`
              ? json({
                  archives: [
                    `${API}/player/${U300}/games/2026/11`,
                    `${API}/player/${U300}/games/2026/12`,
                    // Not a month.
                    `${API}/player/${U300}/games/latest`,
                    // Another host: the old page's request fails five times.
                    `https://example.com/pub/player/${U300}/games/2026/10`,
                    // The same month twice: its games must be counted once.
                    `${API}/player/${U300}/games/2026/11`,
                    // A month with no archive.
                    `${API}/player/${U300}/games/1999/01`,
                  ],
                })
              : undefined,
        },
      },
      odd,
    );
    expect(t.text('.warn')).toContain("Couldn't load 2 months");
    expect(t.text('#who p')).toMatch(/^13 games from Nov 2026 to Dec 2026/);
    expect(t.old.net.log.filter((r) => r.url.startsWith('https://example.com/'))).toHaveLength(5);
    // The new page asked nothing of another host, and nothing for "latest".
    expect(t.neu.net.log.map((r) => r.url)).toEqual(
      ['', '/games/archives', '/games/2026/12', '/games/2026/11', '/games/2026/10', '/games/1999/01'].map(
        (p) => `${API}/player/${U300}${p}`,
      ),
    );
    expect(textOf(t.neu, '#who p')).toMatch(/^26 games from Oct 2026 to Dec 2026/);
    expect(textOf(t.neu, '.warn')).not.toContain("Couldn't load");
    await t.close({ leaveOut: odd });
  });
});

describe('stopping a load, and starting another', () => {
  const slow: Visit = { net: { latency: () => 50 } };

  it('stops before the profile has answered', async () => {
    const t = await Twin.open({ url: `${SITE}?u=${U300}`, ...slow });
    await t.wait(20);
    await t.both('pressing Cancel', (s) => ui.cancel(s));
    expect(t.status).toBe('Stopped. Enter a username to start again.');
    expect(stripOf(t.neu)).toBe(`Stopped · ${NOTHING}`);
    expect(shown(t.neu, 'strip-resume')).toBe(true);
    await t.finish('once both have finished', STOPPED);
    expect(t.old.net.log).toHaveLength(1);
    expect(t.neu.net.log).toHaveLength(1);
    expect(t.has('#hero.compact')).toBe(true);
    await t.close({ leaveOut: STOPPED });
  });

  it('stops while the months are arriving, and asks for nothing more', async () => {
    const t = await Twin.open({ url: `${SITE}?u=${U300}`, ...slow });
    await t.wait(175);
    expect(t.status).toMatch(/games so far · \d+ of 12 months/);
    // The new page asks one month at a time, and has drawn the report of December.
    expect(stripOf(t.neu)).toBe(`Loading games for ${U300} · 1 of 12 months: covers 2026 so far · 4 games`);
    const asked = { old: t.old.net.log.length, neu: t.neu.net.log.length };
    await t.both('pressing Cancel', (s) => ui.cancel(s));
    expect(t.status).toBe('Stopped. Enter a username to start again.');
    expect(stripOf(t.neu)).toBe('Stopped · 1 of 12 months is in: the report covers 2026.');
    await t.finish('once both have finished', STOPPED_WITH_GAMES);
    expect(t.old.net.log).toHaveLength(asked.old);
    expect(t.neu.net.log).toHaveLength(asked.neu);
    expect(t.old.window.localStorage.getItem('ci-users')).toBeNull();
    expect(t.has('#report[hidden]')).toBe(true);
    expect(textOf(t.neu, '#who p')).toBe('4 games from Dec 2026 to Dec 2026 · member since 2026');
    expect(textOf(t.neu, '.warn')).toBe(
      `11 months of ${U300} on chess.com haven't loaded, so their games are missing.`,
    );
    expect(snapshot(t.neu).recent.kept).toEqual([U300]);
    await t.both('typing the name again', (s) => ui.submit(s, U300));
    await t.finish();
    expect(t.text('#who h2')).toBe(U300);
    await t.close();
  });

  it('stops during the wait before another attempt', async () => {
    const t = await Twin.open({ url: `${SITE}?u=synthetic-rate-limited-once`, ...slow });
    // The first months have been refused once, and the page is waiting 0.7 s to ask again. The
    // new page asks one month at a time: December has been refused once, and it waits 2 s.
    await t.wait(100 + 50 + 300);
    expect(stripOf(t.neu)).toBe(
      'Loading games for synthetic-rate-limited-once · 0 of 12 months · chess.com asked this browser to slow down. Asking again in 2 seconds.',
    );
    await t.both('pressing Cancel', (s) => ui.cancel(s));
    expect(t.status).toBe('Stopped. Enter a username to start again.');
    expect(stripOf(t.neu)).toBe(`Stopped · ${NOTHING}`);
    const asked = { old: t.old.net.log.length, neu: t.neu.net.log.length };
    await t.finish('once both have finished', STOPPED);
    expect(t.old.net.log).toHaveLength(asked.old);
    expect(t.neu.net.log).toHaveLength(asked.neu);
    await t.close({ leaveOut: STOPPED });
  });

  it('says nothing more of the first name once a second is typed during its load, where the old page said "Stopped" over the second name', async () => {
    // The old page's first load reported that it was stopped after the second had put up its own
    // line. A defect of the old page, which the new page fixed (tests/unit/ui/app-workers.test.ts,
    // "an answer about a lookup that another has replaced, from the worker that has both", "is
    // dropped: the replaced lookup’s line, its stop and its error write nothing").
    const t = await Twin.open({ url: `${SITE}?u=${U300}`, ...slow });
    await t.wait(175);
    await t.both('typing a second name', (s) => ui.submit(s, U3000));
    expect(t.status).toBe('Stopped. Enter a username to start again.');
    expect(statusOf(t.neu)).toBe('');
    expect(stripOf(t.neu)).toBe(`Loading games for ${U3000} · Looking in this browser first…`);
    // The second name's profile and its list of archives take 50 ms each.
    await t.wait(110);
    expect(t.status).toMatch(/^Loading games for synthetic-player-3000-games/);
    expect(stripOf(t.neu)).toMatch(/^Loading games for synthetic-player-3000-games · /);
    await t.finish();
    expect(t.text('#who h2')).toBe(U3000);
    expect(JSON.parse(t.old.window.localStorage.getItem('ci-users')!)).toEqual([U3000]);
    await t.close();
  });

  it('handles three names in a row, each started before the last has finished', async () => {
    const t = await Twin.open({ ...slow });
    await t.both('the first name', (s) => ui.submit(s, U300));
    await t.wait(30);
    await t.both('the second name', (s) => ui.submit(s, 'synthetic-two-months-fail'));
    await t.wait(120);
    await t.both('the third name', (s) => ui.submit(s, AWKWARD));
    await t.both('and the third again at once', (s) => ui.submit(s, AWKWARD));
    await t.finish();
    // The awkward account has a title, which the page puts in front of the name.
    expect(t.text('#who h2')).toBe(`NM${AWKWARD}`);
    await t.close();
  });

  it('replaces a finished report with another, and hides the first while the second loads', async () => {
    const t = await load(U300);
    await t.both('typing a second name', (s) => ui.submit(s, AWKWARD));
    expect(t.has('#report[hidden]')).toBe(true);
    expect(t.status).toContain(`Looking up ${AWKWARD}`);
    expect(t.neu.doc.getElementById('report')!.hidden).toBe(true);
    // The new page looks in what this browser kept before it asks chess.com anything.
    expect(stripOf(t.neu)).toBe(`Loading games for ${AWKWARD} · Looking in this browser first…`);
    await t.finish();
    // The awkward account has a title, which the page puts in front of the name.
    expect(t.text('#who h2')).toBe(`NM${AWKWARD}`);
    expect(t.text('#recent')).toBe(`Recent: ${AWKWARD}${U300}`);
    const asked = { old: t.old.net.log.length, neu: t.neu.net.log.length };
    await t.both('pressing the first name in the recent list', (s) => ui.recent(s, U300));
    await t.finish('once both have finished', PRESSED);
    expect(t.text('#who h2')).toBe(U300);
    expect(t.text('#recent')).toBe(`Recent: ${U300}${AWKWARD}`);
    // The old page put the name into the box, and asked for the profile, the list and December.
    expect(t.old.doc.querySelector<HTMLInputElement>('#user')!.value).toBe(U300);
    expect(t.old.net.log).toHaveLength(asked.old + 3);
    // The new page left the box as it was, and asked nothing: it had brought that report up to
    // date less than five minutes before (tests/unit/worker/host.test.ts, "resuming", "of a career
    // brought up to date in the last five minutes asks nothing, unless the visitor asks").
    expect(t.neu.doc.querySelector<HTMLInputElement>('#user')!.value).toBe(AWKWARD);
    expect(t.neu.net.log).toHaveLength(asked.neu);
    await t.close({ leaveOut: PRESSED });
  });

  it('keeps the old report and its filters hidden behind a name that is then refused, and "Try again" tries that name again, where the old page loaded the last name that worked', async () => {
    const t = await load(U300);
    await t.act('choosing rapid', (s) => ui.click(s, '[data-cls="rapid"]'));
    await t.both('typing a name that does not exist', (s) => ui.submit(s, 'nobody-here'));
    await t.finish();
    expect(t.status).toContain('no chess.com player called "nobody-here"');
    expect(t.has('#report[hidden]')).toBe(true);
    // The old page's "Try again" loaded the last name that worked, not the one that had just
    // failed. A defect of the old page, which the new page fixed: it asks for the name that failed
    // (tests/unit/ui/app-workers.test.ts, "an answer about a lookup that another has replaced,
    // from the worker that has both", 'leaves "Try again" about the lookup that failed, and not
    // about the report that was showing').
    const retried: LeaveOut = {
      address:
        'The old page put the last name that worked in the address. The new page leaves the name that failed there.',
      box: 'The same, in the username box.',
      status: 'The old page drew a report. The new page says again that there is no such player.',
      report: 'The old page drew the report of the last name that worked. The new page keeps it hidden.',
      console: 'The old page logged that report.',
    };
    const asked = t.neu.net.log.length;
    await t.both('pressing "Try again"', (s) => ui.click(s, '#retry'));
    expect(t.status).toContain(`Looking up ${U300}`);
    await t.finish('once both have finished', retried);
    expect(t.text('#who h2')).toBe(U300);
    expect(t.has('#report[hidden]')).toBe(false);
    expect(t.old.doc.querySelector('[data-cls="all"]')!.getAttribute('aria-checked')).toBe('true');
    expect(statusOf(t.neu)).toBe(`${COULD_NOT}${noPlayer('nobody-here')}Try again`);
    expect(t.neu.doc.getElementById('report')!.hidden).toBe(true);
    expect(t.neu.window.location.search).toBe('?u=nobody-here');
    expect(t.neu.net.log.slice(asked).map((r) => r.url)).toEqual([`${API}/player/nobody-here`]);
    // Typed again, the name that worked has its report back on both, with every kind of game chosen.
    await t.both('typing the name that worked', (s) => ui.submit(s, U300));
    await t.finish();
    expect(t.text('#who h2')).toBe(U300);
    expect(t.neu.doc.querySelector('[data-cls="all"]')!.getAttribute('aria-checked')).toBe('true');
    await t.close();
  });

  it('draws a replaced name no more when every month of it was kept, where the old page drew it after all', async () => {
    // The old page stopped a load through its requests and in no other way. A name whose months
    // are all over and all in the cache asks for nothing once it has its list of archives, so a
    // second name typed while it reads the cache did not stop it: its report was drawn, and it
    // took first place in the recent list. A defect of the old page, which the new page fixed
    // (tests/unit/ui/app-workers.test.ts, "an answer about a lookup that another has replaced,
    // from the worker that has both", "is dropped when it is a report: the replaced name is
    // neither drawn nor remembered").
    const FEBRUARY = Date.UTC(2027, 1, 15, 12);
    const earlier = await Twin.open({ url: `${SITE}?u=${U300}`, now: FEBRUARY });
    await earlier.finish();
    await earlier.both('a second name', (s) => ui.submit(s, AWKWARD));
    await earlier.finish();
    expect(earlier.text('#recent')).toBe(`Recent: ${AWKWARD}${U300}`);
    await earlier.close();

    const t = await Twin.open({ now: FEBRUARY + 3_600_000, ...slow }, earlier.profiles);
    // Reading the cache takes no time on the test's clock. On the old page the second name is
    // typed from inside the read: as the page opens its database, which it does once, for the
    // first name.
    let typed = 0;
    t.old.profile.onOpen = () => {
      typed++;
      ui.submit(t.old, U3000);
    };
    await t.both('pressing the name that is all in the cache', (s) => ui.recent(s, U300));
    // The new page draws the report from what it kept at once, and then asks chess.com for more.
    expect(stripOf(t.neu)).toBe(
      `Loading games for ${U300} · 12 of 12 months: covers 2026 so far · 300 games · 12 months were already in this browser.`,
    );
    // Its profile and its list of archives take 50 ms each.
    await t.wait(99);
    expect(typed).toBe(0);
    // On the new page the second name is typed at the same moment: once the list has arrived,
    // and before the page has heard how the first name ended.
    while (t.neu.net.inFlight > 0) await t.neu.clock.step();
    expect(t.neu.clock.time - t.old.clock.time).toBe(1);
    ui.submit(t.neu, U3000);
    await t.neu.clock.advanceTo(t.neu.clock.time);
    await t.old.clock.advanceTo(t.neu.clock.time);
    expect(typed).toBe(1);
    // Each page asked for the first name's profile and its list, and nothing more. The second has
    // asked for its profile.
    for (const side of [t.old, t.neu])
      expect(side.net.log.map((r) => r.url.split('/pub/player/')[1])).toEqual([
        U300,
        `${U300}/games/archives`,
        U3000,
      ]);
    // The old page has the first name's report on it, with nothing to say that another is on its way.
    expect(t.text('#who h2')).toBe(U300);
    expect(t.has('#report[hidden]')).toBe(false);
    expect(t.status).toBe('');
    expect(t.text('#recent')).toBe(`Recent: ${U300}${AWKWARD}`);
    expect(t.old.doc.querySelector<HTMLInputElement>('#user')!.value).toBe(U3000);
    // The new page has put the first name's report away, says what it is loading, and has not
    // moved the first name in the recent list.
    expect(t.neu.doc.getElementById('report')!.hidden).toBe(true);
    expect(stripOf(t.neu)).toBe(`Loading games for ${U3000} · Looking in this browser first…`);
    expect(textOf(t.neu, '#recent')).toBe(`Recent: ${AWKWARD}${U300}`);
    // Then the second name's progress shows above the first name's report on the old page.
    await t.wait(100);
    expect(t.status).toMatch(/^Loading games for synthetic-player-3000-games/);
    expect(t.text('#who h2')).toBe(U300);
    expect(t.has('#report[hidden]')).toBe(false);
    const replaced: LeaveOut = {
      recent:
        'The old page put the replaced name first in the recent list, under the second. The new page remembers only the report it drew, the second name’s.',
      console: 'The old page logged the report of the replaced name too.',
    };
    await t.finish('once both have finished', replaced);
    expect(t.text('#who h2')).toBe(U3000);
    expect(JSON.parse(t.old.window.localStorage.getItem('ci-users')!)).toEqual([U3000, U300, AWKWARD]);
    expect(snapshot(t.neu).recent.kept).toEqual([U3000, AWKWARD, U300]);
    const games = (s: Side): string[] => s.logs.map((l) => l.replace(/ in \d+\.\ds$/, ''));
    expect(games(t.old)).toEqual(['info: [CI] 300 games', 'info: [CI] 3000 games']);
    expect(games(t.neu)).toEqual(['info: [CI] 3000 games']);
    await t.close({ leaveOut: replaced });
  });

  it('can be stopped and started over and over', async () => {
    const t = await Twin.open({ ...slow });
    const stops: string[] = [];
    for (let i = 0; i < 6; i++) {
      await t.both(`start ${i}`, (s) => ui.submit(s, U300));
      await t.wait(37 * (i + 1));
      if (t.has('#cancel')) {
        await t.both(`stop ${i}`, (s) => ui.cancel(s));
        stops.push(stripOf(t.neu));
        // Once some months are in, the new page draws their report when it stops.
        const leaveOut = stripOf(t.neu).endsWith(NOTHING) ? STOPPED : STOPPED_WITH_GAMES;
        t.compare(`stop ${i}`, leaveOut);
        await t.wait(5, `after stop ${i}`, leaveOut);
      } else await t.wait(5);
    }
    expect(stops).toEqual([
      ...Array<string>(4).fill(`Stopped · ${NOTHING}`),
      'Stopped · 1 of 12 months is in: the report covers 2026.',
      'Stopped · 2 of 12 months are in: the report covers 2026.',
    ]);
    await t.both('the last start', (s) => ui.submit(s, U300));
    await t.finish();
    expect(t.text('#who h2')).toBe(U300);
    await t.close();
  });
});
