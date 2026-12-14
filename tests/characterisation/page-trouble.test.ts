// The old page and the new page, side by side: when loading goes wrong, and when the
// visitor stops it or starts another. See tests/support/twin.ts.

import { describe, expect, it } from 'vitest';
import { account, API, download, json, standardPlayer, withAccounts } from '../support/archives.ts';
import { Twin, ui, SITE, type Visit } from '../support/twin.ts';

const U300 = 'synthetic-player-300-games';
const PLAYER = `/pub/player/${U300}`;
const COULD_NOT = "Couldn't load games. ";

const load = async (user: string, visit: Visit = {}): Promise<Twin> => {
  const t = await Twin.open({ url: `${SITE}?u=${user}`, ...visit });
  await t.finish();
  return t;
};

describe('an account that cannot be loaded', () => {
  it('is not found: the page says so, and says so again on "Try again"', async () => {
    const t = await load('nobody-here');
    const message = `${COULD_NOT}There's no chess.com player called "nobody-here". Check the spelling and try again.Try again`;
    expect(t.status).toBe(message);
    expect(t.old.net.log).toHaveLength(1);
    await t.act('pressing "Try again"', (s) => ui.click(s, '#retry'));
    expect(t.status).toContain('Looking up nobody-here');
    await t.finish();
    expect(t.status).toBe(message);
    expect(t.old.net.log).toHaveLength(2);
    await t.act('typing a name that exists', (s) => ui.submit(s, U300));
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

  it.each([
    ['the server answers 500 for the profile every time', 500, 'HTTP 500', 7, 33_700],
    ['the server answers 429 for the profile every time', 429, 'HTTP 429', 7, 33_700],
    ['the profile is refused with 403', 'blocked' as const, 'HTTP 403', 1, 0],
    ['the profile is gone with 410', 410, 'Not found', 1, 0],
    ['the profile answers 400', 400, 'HTTP 400', 1, 0],
  ])('when %s', async (_what, fault, message, requests, waited) => {
    const t = await Twin.open({
      url: `${SITE}?u=synthetic-profile-trouble`,
      players: withAccounts(
        account('profile-trouble', { fault: (what) => (what === 'profile' ? fault : null) }),
      ),
      net: { latency: () => 40 },
    });
    const took = await t.finish();
    expect(t.status).toBe(`${COULD_NOT}${message}Try again`);
    expect(t.old.net.log).toHaveLength(requests);
    // The waits between attempts: 0.7 s, doubling, never more than 12 s.
    expect(took).toBe(waited + requests * 40);
    await t.close();
  });

  it.each([
    ['is missing', 404, 'Not found'],
    ['is gone', 410, 'Not found'],
    ['is refused', 'blocked' as const, 'HTTP 403'],
  ])('when the list of archives %s', async (_what, fault, message) => {
    const t = await load('synthetic-list-trouble', {
      players: withAccounts(
        account('list-trouble', { fault: (what) => (what === 'archives' ? fault : null) }),
      ),
    });
    expect(t.status).toBe(`${COULD_NOT}${message}Try again`);
    await t.close();
  });

  it('when there is no connection at all', async () => {
    const t = await Twin.open({
      url: `${SITE}?u=${U300}`,
      net: { respond: () => 'network', latency: () => 15 },
    });
    const took = await t.finish();
    expect(t.status).toBe(`${COULD_NOT}Network errorTry again`);
    expect(t.old.net.log).toHaveLength(5);
    expect(took).toBe(700 + 1400 + 2800 + 5600 + 5 * 15);
    await t.close();
  });

  // chess.com sends none of the answers below. They pin down what the old page did with an
  // answer it did not expect, so that the new page does the same. Where the text is the
  // JavaScript engine's own (V8 here), it names the old page's variables.
  it('when the profile is null', async () => {
    const t = await load(U300, { net: { respond: (path) => (path === PLAYER ? json(null) : undefined) } });
    expect(t.status).toBe(`${COULD_NOT}Cannot read properties of null (reading 'username')Try again`);
    await t.close();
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
    ['a list', [], `${U300} hasn't finished any games on chess.com yet.`],
    ['an object without the list', {}, `${U300} hasn't finished any games on chess.com yet.`],
    ['a list that is null', { archives: null }, "Cannot read properties of null (reading 'length')"],
    ['a list that is text', { archives: 'abc' }, 'archives.map is not a function'],
    ['a list of things that are not addresses', { archives: [1, null, {}] }, 'url.match is not a function'],
  ])('when the list of archives is %s', async (_what, body, message) => {
    const t = await load(U300, {
      net: { respond: (path) => (path === `${PLAYER}/games/archives` ? json(body) : undefined) },
    });
    expect(t.has('#report[hidden]')).toBe(true);
    expect(t.status).toBe(`${COULD_NOT}${message}Try again`);
    // Only the profile and the list were asked for.
    expect(t.old.net.log).toHaveLength(2);
    await t.close(true);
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
    const t = await load(U300, {
      net: { respond: (path) => (/2026\/0[2-7]$/.test(path) ? json({}, 403) : undefined) },
    });
    expect(t.text('.warn')).toContain(
      "Couldn't load 6 months (2026/02, 2026/03, 2026/04, 2026/05…), so those games are missing.",
    );
    await t.close();
  });

  it('leave nothing to show when every month is refused', async () => {
    const t = await load('synthetic-archives-refused');
    expect(t.status).toBe(
      `${COULD_NOT}No standard chess games found for synthetic-archives-refused.Try again`,
    );
    expect(t.old.net.log).toHaveLength(14);
    await t.close();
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
    ['an empty object', {}],
    ['null', null],
    ['a list', []],
    ['text', 'hello'],
    ['games that are null', { games: null }],
    ['games that are an object', { games: {} }],
    ['games that are text', { games: 'abc' }],
    ['a game that is null', { games: [null] }],
    ['a game that is a number', { games: [5] }],
    ['an empty game', { games: [{}] }],
    ['a game whose moves are a number', { games: [{ white: { username: U300 }, black: {}, pgn: 5 }] }],
    ['a game whose opening is a list', { games: [{ white: { username: U300 }, black: {}, eco: [] }] }],
    ['a game whose player is text', { games: [{ white: 'someone', black: U300 }] }],
  ])('when a month holds %s', async (_what, body) => {
    const t = await load(U300, {
      net: { respond: (path) => (path === `${PLAYER}/games/2026/05` ? json(body) : undefined) },
    });
    expect(t.text('#who p')).toMatch(/^2\d\d games from Jan 2026 to Dec 2026/);
    await t.close();
  });

  it('loses a whole month to one game in it that cannot be read, as it always has', async () => {
    // A defect kept on purpose, and listed in the roadmap. The month's other games are good,
    // and a page that left out only the one it could not read would show them.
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
    const t = await Twin.open(visit);
    await t.finish();
    expect(t.text('#who p')).toBe(`${300 - counted} games from Jan 2026 to Dec 2026 · member since 2026`);
    expect(t.text('.warn')).toContain(`Couldn't load 1 month (${MAY}), so those games are missing.`);
    // The month was asked for once. It was not asked for again, as a month is that fails to arrive.
    const asked = (twin: Twin): number =>
      twin.old.net.log.filter((r) => r.url.endsWith(`/games/${MAY}`)).length;
    expect(asked(t)).toBe(1);
    await t.close();

    // Nothing of it is kept, so the next visit asks for it again, and loses it again.
    const again = await Twin.open(visit, t.profiles);
    await again.finish();
    expect(asked(again)).toBe(1);
    // That month, and December, which is never kept while it is the month of the visit.
    expect(again.old.net.log).toHaveLength(2 + 2);
    expect(again.text('.warn')).toContain(`Couldn't load 1 month (${MAY}), so those games are missing.`);
    await again.close();
  });

  it('when the list of archives has addresses the page does not expect', async () => {
    const t = await load(U300, {
      net: {
        respond: (path) =>
          path === `${PLAYER}/games/archives`
            ? json({
                archives: [
                  `${API}/player/${U300}/games/2026/11`,
                  `${API}/player/${U300}/games/2026/12`,
                  // Not a month.
                  `${API}/player/${U300}/games/latest`,
                  // Another host: the request fails five times.
                  `https://example.com/pub/player/${U300}/games/2026/10`,
                  // The same month twice: its games must be counted once.
                  `${API}/player/${U300}/games/2026/11`,
                  // A month with no archive.
                  `${API}/player/${U300}/games/1999/01`,
                ],
              })
            : undefined,
      },
    });
    expect(t.text('.warn')).toContain("Couldn't load 2 months");
    expect(t.text('#who p')).toMatch(/games from Nov 2026 to Dec 2026/);
    await t.close();
  });
});

describe('stopping a load, and starting another', () => {
  const slow: Visit = { net: { latency: () => 50 } };

  it('stops before the profile has answered', async () => {
    const t = await Twin.open({ url: `${SITE}?u=${U300}`, ...slow });
    await t.wait(20);
    await t.act('pressing Cancel', (s) => ui.click(s, '#cancel'));
    expect(t.status).toBe('Stopped. Enter a username to start again.');
    await t.finish();
    expect(t.old.net.log).toHaveLength(1);
    expect(t.has('#hero.compact')).toBe(true);
    await t.close();
  });

  it('stops while the months are arriving, and asks for nothing more', async () => {
    const t = await Twin.open({ url: `${SITE}?u=${U300}`, ...slow });
    await t.wait(175);
    expect(t.status).toMatch(/games so far · \d+ of 12 months/);
    const asked = t.old.net.log.length;
    await t.act('pressing Cancel', (s) => ui.click(s, '#cancel'));
    expect(t.status).toBe('Stopped. Enter a username to start again.');
    await t.finish();
    expect(t.old.net.log).toHaveLength(asked);
    expect(t.old.window.localStorage.getItem('ci-users')).toBeNull();
    await t.act('typing the name again', (s) => ui.submit(s, U300));
    await t.finish();
    expect(t.text('#who h2')).toBe(U300);
    await t.close();
  });

  it('stops during the wait before another attempt', async () => {
    const t = await Twin.open({ url: `${SITE}?u=synthetic-rate-limited-once`, ...slow });
    // The first months have been refused once, and the page is waiting 0.7 s to ask again.
    await t.wait(100 + 50 + 300);
    await t.act('pressing Cancel', (s) => ui.click(s, '#cancel'));
    expect(t.status).toBe('Stopped. Enter a username to start again.');
    const asked = t.old.net.log.length;
    await t.finish();
    expect(t.old.net.log).toHaveLength(asked);
    await t.close();
  });

  it('says "Stopped" over the second name when one load is started during another, as it always has', async () => {
    const t = await Twin.open({ url: `${SITE}?u=${U300}`, ...slow });
    await t.wait(175);
    await t.act('typing a second name', (s) => ui.submit(s, 'synthetic-player-3000-games'));
    // The old page's first load reports that it was stopped after the second has put up its
    // own line. Odd, and recorded in the roadmap. Unchanged here.
    expect(t.status).toBe('Stopped. Enter a username to start again.');
    // The second name's profile and its list of archives take 50 ms each.
    await t.wait(110);
    expect(t.status).toMatch(/^Loading games for synthetic-player-3000-games/);
    await t.finish();
    expect(t.text('#who h2')).toBe('synthetic-player-3000-games');
    expect(JSON.parse(t.old.window.localStorage.getItem('ci-users')!)).toEqual([
      'synthetic-player-3000-games',
    ]);
    await t.close();
  });

  it('handles three names in a row, each started before the last has finished', async () => {
    const t = await Twin.open({ ...slow });
    await t.act('the first name', (s) => ui.submit(s, U300));
    await t.wait(30);
    await t.act('the second name', (s) => ui.submit(s, 'synthetic-two-months-fail'));
    await t.wait(120);
    await t.act('the third name', (s) => ui.submit(s, 'synthetic-awkward-archive-1'));
    await t.act('and the third again at once', (s) => ui.submit(s, 'synthetic-awkward-archive-1'));
    await t.finish();
    // The awkward account has a title, which the page puts in front of the name.
    expect(t.text('#who h2')).toBe('NMsynthetic-awkward-archive-1');
    await t.close();
  });

  it('replaces a finished report with another, and hides the first while the second loads', async () => {
    const t = await load(U300);
    await t.act('typing a second name', (s) => ui.submit(s, 'synthetic-awkward-archive-1'));
    expect(t.has('#report[hidden]')).toBe(true);
    expect(t.status).toContain('Looking up synthetic-awkward-archive-1');
    await t.finish();
    // The awkward account has a title, which the page puts in front of the name.
    expect(t.text('#who h2')).toBe('NMsynthetic-awkward-archive-1');
    expect(t.text('#recent')).toBe(`Recent: synthetic-awkward-archive-1${U300}`);
    await t.act('pressing the first name in the recent list', (s) =>
      ui.click(s, `#recent [data-u="${U300}"]`),
    );
    await t.finish();
    expect(t.text('#who h2')).toBe(U300);
    expect(t.text('#recent')).toBe(`Recent: ${U300}synthetic-awkward-archive-1`);
    await t.close();
  });

  it('keeps the old report and its filters hidden behind a name that is then refused', async () => {
    const t = await load(U300);
    await t.act('choosing rapid', (s) => ui.click(s, '[data-cls="rapid"]'));
    await t.act('typing a name that does not exist', (s) => ui.submit(s, 'nobody-here'));
    await t.finish();
    expect(t.status).toContain('no chess.com player called "nobody-here"');
    // "Try again" loads the last name that worked, not the one that just failed. Odd, recorded
    // in the roadmap, unchanged here.
    await t.act('pressing "Try again"', (s) => ui.click(s, '#retry'));
    expect(t.status).toContain(`Looking up ${U300}`);
    await t.finish();
    expect(t.text('#who h2')).toBe(U300);
    expect(t.old.doc.querySelector('[data-cls="all"]')!.getAttribute('aria-checked')).toBe('true');
    await t.close();
  });

  it('draws a replaced name after all when every month of it was in the cache, as it always has', async () => {
    // The old page stopped a load through its requests and in no other way. A name whose
    // months are all over and all in the cache asks for nothing once it has its list of
    // archives, so a second name typed while it reads the cache does not stop it: its report
    // is drawn, and it takes first place in the recent list. Odd, recorded in the roadmap,
    // unchanged here.
    const U3000 = 'synthetic-player-3000-games';
    const AWKWARD = 'synthetic-awkward-archive-1';
    const FEBRUARY = Date.UTC(2027, 1, 15, 12);
    const earlier = await Twin.open({ url: `${SITE}?u=${U300}`, now: FEBRUARY });
    await earlier.finish();
    await earlier.act('a second name', (s) => ui.submit(s, AWKWARD));
    await earlier.finish();
    expect(earlier.text('#recent')).toBe(`Recent: ${AWKWARD}${U300}`);
    await earlier.close();

    const t = await Twin.open({ now: FEBRUARY + 3_600_000, ...slow }, earlier.profiles);
    // Reading the cache takes no time on the test's clock. The second name is typed from
    // inside the read: as the page opens its database, which it does once, for the first name.
    const typed = { old: 0, new: 0 };
    for (const side of [t.old, t.neu])
      side.profile.onOpen = () => {
        typed[side.kind]++;
        ui.submit(side, U3000);
      };
    await t.act('pressing the name that is all in the cache', (s) =>
      ui.click(s, `#recent [data-u="${U300}"]`),
    );
    // Its profile and its list of archives take 50 ms each.
    await t.wait(99);
    expect(typed).toEqual({ old: 0, new: 0 });
    await t.wait(1);
    expect(typed).toEqual({ old: 1, new: 1 });
    // The first name asked for its profile and its list and nothing more. The second has asked for its profile.
    expect(t.old.net.log.map((r) => r.url.split('/pub/player/')[1])).toEqual([
      U300,
      `${U300}/games/archives`,
      U3000,
    ]);
    // The first name's report is on the page, with nothing to say that another is on its way.
    expect(t.text('#who h2')).toBe(U300);
    expect(t.has('#report[hidden]')).toBe(false);
    expect(t.status).toBe('');
    expect(t.text('#recent')).toBe(`Recent: ${U300}${AWKWARD}`);
    expect(t.old.doc.querySelector<HTMLInputElement>('#user')!.value).toBe(U3000);
    // Then the second name's progress shows above the first name's report.
    await t.wait(100);
    expect(t.status).toMatch(/^Loading games for synthetic-player-3000-games/);
    expect(t.text('#who h2')).toBe(U300);
    expect(t.has('#report[hidden]')).toBe(false);
    await t.finish();
    expect(t.text('#who h2')).toBe(U3000);
    expect(JSON.parse(t.old.window.localStorage.getItem('ci-users')!)).toEqual([U3000, U300, AWKWARD]);
    await t.close();
  });

  it('can be stopped and started over and over', async () => {
    const t = await Twin.open({ ...slow });
    for (let i = 0; i < 6; i++) {
      await t.act(`start ${i}`, (s) => ui.submit(s, U300));
      await t.wait(37 * (i + 1));
      if (t.has('#cancel')) await t.act(`stop ${i}`, (s) => ui.click(s, '#cancel'));
      await t.wait(5);
    }
    await t.act('the last start', (s) => ui.submit(s, U300));
    await t.finish();
    expect(t.text('#who h2')).toBe(U300);
    await t.close();
  });
});
