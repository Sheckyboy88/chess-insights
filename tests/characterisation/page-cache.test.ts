// The old page and the new page, side by side: what each keeps in the browser between
// visits. The cached months, the list of recent names, and what happens when the browser
// will not store anything, or holds something that neither page wrote.
// See tests/support/twin.ts.

import { describe, expect, it } from 'vitest';
import { account, API, json, withAccounts } from '../support/archives.ts';
import { dumpCache, newProfile, seedCache, type Profile, type Trouble } from '../support/browser.ts';
import { leaveOut, snapshot, Twin, ui, SITE, type Side, type Visit } from '../support/twin.ts';

const U300 = 'synthetic-player-300-games';
const LINK = `${SITE}?u=${U300}`;
const COULD_NOT = "Couldn't load games. ";
/** The finished months of the 300-game fixture on the day the fixtures are written for: January to November. */
const FINISHED = Array.from({ length: 11 }, (_, i) => `${U300}|2026/${String(i + 1).padStart(2, '0')}`);

type Profiles = Twin['profiles'];

const keys = async (p: Profile): Promise<string[]> => (await dumpCache(p)).map(([k]) => k);
/** The addresses a page asked for, without the API's own address. */
const asked = (t: Twin): string[] => t.old.net.log.map((r) => r.url.replace(`${API}/player/${U300}`, ''));
/** Whether the page said, while loading, that this many months came from the cache. */
const saidFromCache = (t: Twin, months: number): boolean =>
  t.old.writes.some(
    (w) => w.where === 'status' && w.html.includes(`${months} months came from this browser's cache.`),
  );
const day = (d: number, h = 12, m = 0, s = 0, ms = 0): number => Date.UTC(2026, 11, d, h, m, s, ms);

/**
 * The report a page is showing, as HTML. The career section is left out: only the new page has
 * it, and a page started without its code, as these are, leaves it hidden and empty.
 */
const reportOf = (s: Side): string =>
  leaveOut(s.doc.querySelector('#report')!.innerHTML, s.doc.getElementById('career'));

const visit = async (v: Visit, profiles?: Profiles): Promise<Twin> => {
  const t = await Twin.open(v, profiles);
  await t.finish();
  return t;
};

describe('a second visit', () => {
  it('takes the finished months from the cache and asks only for the month in progress', async () => {
    const first = await visit({ url: LINK });
    expect(first.old.net.log).toHaveLength(14);
    expect(saidFromCache(first, 0)).toBe(false);
    const report = reportOf(first.old);
    await first.close();
    expect(await keys(first.profiles.old)).toEqual(FINISHED);

    const second = await visit({ url: LINK }, first.profiles);
    expect(asked(second)).toEqual(['', '/games/archives', '/games/2026/12']);
    expect(saidFromCache(second, 11)).toBe(true);
    // The report made from the cache is the report made from the network.
    expect(reportOf(second.old)).toEqual(report);
    await second.close();
    expect(await keys(second.profiles.old)).toEqual(FINISHED);
  });

  it('reads what the other page stored: the new page after the old one, and the old after the new', async () => {
    const first = await visit({ url: LINK });
    const report = reportOf(first.old);
    await first.close();
    const { old, neu } = first.profiles;
    // Each page now opens the browser the other one used.
    const second = await visit({ url: LINK }, { old: neu, neu: old });
    expect(asked(second)).toEqual(['', '/games/archives', '/games/2026/12']);
    expect(second.neu.net.log).toHaveLength(3);
    expect(saidFromCache(second, 11)).toBe(true);
    expect(reportOf(second.old)).toEqual(report);
    expect(reportOf(second.neu)).toEqual(report);
    await second.close();
  });

  it('asks again for the month before this one during the first two days of a month', async () => {
    const first = await visit({ url: LINK, now: day(2, 10) });
    await first.close();
    expect(await keys(first.profiles.old)).toEqual(FINISHED.slice(0, 10));

    const later = await visit({ url: LINK, now: day(2, 23, 59, 30) }, first.profiles);
    expect(asked(later)).toEqual(['', '/games/archives', '/games/2026/12', '/games/2026/11']);
    await later.close();
    expect(await keys(later.profiles.old)).toEqual(FINISHED.slice(0, 10));

    const third = await visit({ url: LINK, now: day(3, 0, 0, 1) }, later.profiles);
    expect(asked(third)).toEqual(['', '/games/archives', '/games/2026/12', '/games/2026/11']);
    await third.close();
    expect(await keys(third.profiles.old)).toEqual(FINISHED);
  });

  it.each([
    ['before midnight, and November is not kept', 20, 10],
    ['after midnight, and November is kept', 40, 11],
  ])(
    'decides which months are finished when the list of archives arrives: %s',
    async (_what, latency, kept) => {
      // The visitor presses the button 50 ms before the third day of the month begins.
      const t = await visit({ url: LINK, now: day(2, 23, 59, 59, 950), net: { latency: () => latency } });
      await t.close();
      expect(await keys(t.profiles.old)).toEqual(FINISHED.slice(0, kept));
    },
  );

  it.each([
    ['years behind, and nothing is kept', Date.UTC(2020, 5, 15), 0],
    ['years ahead, and every month is kept', Date.UTC(2031, 0, 15), 12],
  ])('when the clock is wrong: %s', async (_what, now, kept) => {
    const t = await visit({ url: LINK, now });
    expect(t.text('#who h2')).toBe(U300);
    await t.close();
    expect(await keys(t.profiles.old)).toHaveLength(kept);
  });

  it('asks again for a month that could not be loaded', async () => {
    const first = await visit({
      url: LINK,
      net: { respond: (path) => (path.endsWith('/games/2026/05') ? json({}, 404) : undefined) },
    });
    expect(first.text('.warn')).toContain('2026/05');
    await first.close();
    expect(await keys(first.profiles.old)).toEqual(FINISHED.filter((k) => !k.endsWith('/05')));

    const second = await visit({ url: LINK }, first.profiles);
    expect(asked(second)).toEqual(['', '/games/archives', '/games/2026/12', '/games/2026/05']);
    expect(saidFromCache(second, 10)).toBe(true);
    expect(second.text('.warn')).not.toContain("Couldn't load");
    await second.close();
    expect(await keys(second.profiles.old)).toEqual(FINISHED);
  });

  it('keeps each name apart, whatever its spelling in the link', async () => {
    const first = await visit({ url: `${SITE}?u=Synthetic-Player-300-GAMES` });
    await first.close();
    expect(await keys(first.profiles.old)).toEqual(FINISHED);
    const second = await visit({ url: `${SITE}?u=synthetic-player-3000-games` }, first.profiles);
    // Nothing of the first name's is used for the second: 51 months, the profile and the list.
    expect(second.old.net.log).toHaveLength(53);
    await second.close();
    expect(await keys(second.profiles.old)).toHaveLength(11 + 50);
  });
});

describe('a cache that neither page wrote', () => {
  const MAY = `${U300}|2026/05`;
  const seeded = async (value: unknown, how?: { version?: number; store?: string }): Promise<Profiles> => {
    const profiles = { old: newProfile(), neu: newProfile() };
    for (const p of [profiles.old, profiles.neu]) await seedCache(p, [[MAY, value]], how);
    return profiles;
  };
  const stored = async (p: Profile): Promise<unknown> => new Map(await dumpCache(p)).get(MAY);

  it.each([
    ['an older format', { s: 2, g: [], v: 0 }],
    ['a format number that is text', { s: '3', g: [], v: 0 }],
    ['no format number', { g: [], v: 0 }],
    ['text', 'May'],
    ['a number', 7],
    ['a list', [1, 2, 3]],
    ['nothing at all', null],
  ])('ignores a month stored as %s, asks for it, and stores it again', async (_what, value) => {
    const t = await visit({ url: LINK }, await seeded(value));
    expect(t.old.net.log).toHaveLength(14);
    expect(t.text('#who p')).toMatch(/^300 games from Jan 2026 to Dec 2026/);
    await t.close();
    expect(await stored(t.profiles.old)).toMatchObject({ s: 3, v: expect.any(Number) as number });
    expect(await keys(t.profiles.old)).toEqual(FINISHED);
  });

  it("believes a month stored in today's format, whatever the API would have said", async () => {
    const t = await visit({ url: LINK }, await seeded({ s: 3, g: [], v: 40 }));
    expect(asked(t)).not.toContain('/games/2026/05');
    expect(t.old.net.log).toHaveLength(13);
    expect(saidFromCache(t, 1)).toBe(true);
    // May's games are missing, and its count of variant games is the stored one.
    expect(t.text('#who p')).toMatch(/^2\d\d games from Jan 2026 to Dec 2026/);
    expect(t.text('.warn')).toMatch(/^4\d variant games/);
    await t.close();
    expect(await stored(t.profiles.old)).toEqual({ s: 3, g: [], v: 40 });
  });

  it('counts no variant games for a stored month that does not say how many', async () => {
    const t = await visit({ url: LINK }, await seeded({ s: 3, g: [] }));
    expect(t.text('.warn')).toMatch(/^\d variant games/);
    await t.close();
  });

  it('fails the whole load on a stored month with no games in it at all, as it always has', async () => {
    const t = await visit({ url: LINK }, await seeded({ s: 3 }));
    expect(t.status).toBe(`${COULD_NOT}Cannot read properties of undefined (reading 'length')Try again`);
    expect(t.old.net.log).toHaveLength(2);
    await t.close();
  });

  // Whatever the old page made of these, the new page makes the same. Nothing the site has
  // ever written looks like them.
  it.each([
    ['a game with nothing in it', { s: 3, g: [{}], v: 0 }],
    ['a game that is null', { s: 3, g: [null], v: 0 }],
    ['games that are text', { s: 3, g: 'abc', v: 'x' }],
    ['games that are a number', { s: 3, g: 5, v: 0 }],
    ['a count that is text', { s: 3, g: [], v: 'many' }],
  ])('does the same with a stored month that holds %s', async (_what, value) => {
    const t = await visit({ url: LINK }, await seeded(value));
    expect(asked(t)).not.toContain('/games/2026/05');
    await t.close();
    expect(await stored(t.profiles.old)).toEqual(value);
  });

  it('carries on without a cache when the database is from a later version of the site', async () => {
    const profiles = await seeded({ s: 3, g: [], v: 0 }, { version: 2 });
    const t = await visit({ url: LINK }, profiles);
    expect(t.old.net.log).toHaveLength(14);
    expect(t.text('#who p')).toMatch(/^300 games/);
    await t.close();
    // Nothing was read and nothing was written.
    expect(await keys(t.profiles.old)).toEqual([MAY]);
    const again = await visit({ url: LINK }, t.profiles);
    expect(again.old.net.log).toHaveLength(14);
    await again.close();
  });

  it('carries on without a cache when the database has no store for months', async () => {
    const t = await visit({ url: LINK }, await seeded({ s: 3, g: [], v: 0 }, { store: 'something-else' }));
    expect(t.old.net.log).toHaveLength(14);
    expect(t.text('#who p')).toMatch(/^300 games/);
    await t.close();
    expect(await keys(t.profiles.old)).toEqual([]);
  });
});

describe('a browser that will not store', () => {
  const troubled = (trouble: Trouble, storage: Record<string, string> = {}): Profiles => ({
    old: newProfile(storage, trouble),
    neu: newProfile(storage, trouble),
  });

  it.each([['missing' as const], ['throws' as const], ['fails' as const]])(
    'loads the report on every visit when IndexedDB is %s',
    async (indexedDB) => {
      const first = await visit({ url: LINK }, troubled({ indexedDB }));
      expect(first.old.net.log).toHaveLength(14);
      expect(first.text('#who p')).toMatch(/^300 games/);
      await first.close();
      const second = await visit({ url: LINK }, first.profiles);
      expect(second.old.net.log).toHaveLength(14);
      expect(saidFromCache(second, 11)).toBe(false);
      await second.close();
    },
  );

  it('loads the report and keeps no list of names when localStorage may not be touched', async () => {
    const t = await visit({ url: LINK }, troubled({ localStorage: 'blocked' }));
    expect(t.text('#who h2')).toBe(U300);
    expect(t.text('#recent')).toBe('');
    expect(snapshot(t.old).storage).toBe('blocked');
    await t.act('typing another name', (s) => ui.submit(s, 'synthetic-awkward-archive-1'));
    await t.finish();
    expect(t.text('#recent')).toBe('');
    await t.close();
    // The months are still cached: that is another store.
    expect(await keys(t.profiles.old)).toHaveLength(11 + 2);
  });

  it('loads the report and leaves the list of names as it was when localStorage is full', async () => {
    const t = await visit(
      { url: LINK },
      troubled({ localStorage: 'full' }, { 'ci-users': '["someone-else"]' }),
    );
    expect(t.text('#who h2')).toBe(U300);
    expect(t.text('#recent')).toBe('Recent: someone-else');
    expect(snapshot(t.old).storage).toEqual([['ci-users', '["someone-else"]']]);
    await t.close();
  });
});

describe('the list of recent names', () => {
  const names = Array.from({ length: 10 }, (_, i) => `synthetic-n${i + 1}`);
  const players = withAccounts(...names.map((n) => account(n.replace('synthetic-', ''))));
  const list = (t: Twin): unknown => JSON.parse(t.old.window.localStorage.getItem('ci-users') ?? 'null');
  const chips = (t: Twin): string[] =>
    [...t.old.doc.querySelectorAll<HTMLElement>('#recent button')].map((b) => b.dataset.u ?? '');

  it('puts the newest first, shows five, keeps eight, and forgets the months of the ninth', async () => {
    const t = await Twin.open({ players });
    expect(chips(t)).toEqual([]);
    for (const n of names.slice(0, 8)) {
      await t.act(`typing ${n}`, (s) => ui.submit(s, n));
      await t.finish();
    }
    expect(list(t)).toEqual(names.slice(0, 8).reverse());
    expect(chips(t)).toEqual(names.slice(3, 8).reverse());
    const before = await keys(t.profiles.old);
    expect(before).toHaveLength(8 * 11);
    expect(before.filter((k) => k.startsWith('synthetic-n1|'))).toHaveLength(11);

    await t.act('typing a ninth name', (s) => ui.submit(s, names[8]));
    await t.finish();
    expect(list(t)).toEqual(names.slice(1, 9).reverse());
    const after = await keys(t.profiles.old);
    expect(after).toHaveLength(8 * 11);
    expect(after.filter((k) => k.startsWith('synthetic-n1|'))).toEqual([]);

    // A name already in the list moves to the front, and nobody is forgotten.
    await t.act('typing the third name again', (s) => ui.submit(s, names[2]));
    await t.finish();
    expect(list(t)).toEqual([
      names[2],
      ...names
        .slice(1, 9)
        .reverse()
        .filter((n) => n !== names[2]),
    ]);
    expect(t.old.net.log.slice(-3).map((r) => r.url.replace(API, ''))).toEqual([
      `/player/${names[2]}`,
      `/player/${names[2]}/games/archives`,
      `/player/${names[2]}/games/2026/12`,
    ]);
    expect(await keys(t.profiles.old)).toHaveLength(8 * 11);

    // The first name was forgotten, so loading it again downloads every month.
    const requests = t.old.net.log.length;
    await t.act('pressing nothing: typing the first name again', (s) => ui.submit(s, names[0]));
    await t.finish();
    expect(t.old.net.log.length - requests).toBe(14);
    await t.close();
  });

  it('cuts down a list that is too long, and every name that falls off loses its months and no other', async () => {
    const long = Array.from({ length: 12 }, (_, i) => `zed-${i + 1}`);
    const month = { s: 3, g: [], v: 0 };
    const profiles = {
      old: newProfile({ 'ci-users': JSON.stringify(long) }),
      neu: newProfile({ 'ci-users': JSON.stringify(long) }),
    };
    for (const p of [profiles.old, profiles.neu])
      await seedCache(p, [
        ['zed-1|2026/01', month],
        ['zed-10|2025/12', month],
        ['zed-10|2026/01', month],
        ['zed-12|2026/01', month],
        ['zed-7|2026/01', month],
        ['zed-8|2026/01', month],
        ['zed-9|2026/01', month],
        // Not a month of anyone's, and not to be touched.
        ['zed-100|2026/01', month],
        ['zed-9', month],
      ]);
    const t = await visit({ url: LINK }, profiles);
    expect(list(t)).toEqual([U300, ...long.slice(0, 7)]);
    await t.close();
    expect((await keys(t.profiles.old)).filter((k) => k.startsWith('zed'))).toEqual([
      'zed-100|2026/01',
      'zed-1|2026/01',
      'zed-7|2026/01',
      'zed-9',
    ]);
  });

  it('loads a name when it is pressed in the list', async () => {
    const t = await visit(
      { players },
      {
        old: newProfile({ 'ci-users': JSON.stringify(names.slice(0, 3)) }),
        neu: newProfile({ 'ci-users': JSON.stringify(names.slice(0, 3)) }),
      },
    );
    expect(chips(t)).toEqual(names.slice(0, 3));
    await t.act('pressing the second name', (s) => ui.click(s, `#recent [data-u="${names[1]}"]`));
    expect(t.old.window.location.search).toBe(`?u=${names[1]}`);
    await t.finish();
    expect(t.text('#who h2')).toBe(names[1]);
    expect(list(t)).toEqual([names[1], names[0], names[2]]);
    await t.close();
  });

  describe('when what is stored under its name is not a list of names', () => {
    /** V8's own words. They name the old page's variable. */
    const NOT_A_LIST = 'list.filter is not a function or its return value is not iterable';
    const holding = (stored: string): Profiles => ({
      old: newProfile({ 'ci-users': stored }),
      neu: newProfile({ 'ci-users': stored }),
    });

    it('starts again from nothing when it cannot be read at all', async () => {
      const t = await visit({ url: LINK }, holding('not json'));
      expect(t.text('#who h2')).toBe(U300);
      expect(list(t)).toEqual([U300]);
      await t.close();
    });

    it.each([
      ['an object', '{"a":1}'],
      ['a number', '5'],
      ['true', 'true'],
    ])('cannot finish any load when it is %s, as it never could', async (_what, stored) => {
      const t = await visit({ url: LINK }, holding(stored));
      expect(t.status).toBe(`${COULD_NOT}${NOT_A_LIST}Try again`);
      expect(t.has('#report[hidden]')).toBe(true);
      expect(t.old.window.localStorage.getItem('ci-users')).toBe(stored);
      await t.act('pressing "Try again"', (s) => ui.click(s, '#retry'));
      await t.finish();
      expect(t.status).toBe(`${COULD_NOT}${NOT_A_LIST}Try again`);
      await t.close();
    });

    it.each([
      ['text', '"some text"', NOT_A_LIST],
      ['null', 'null', "Cannot read properties of null (reading 'filter')"],
    ])(
      'does not follow a link when it is %s, and cannot finish a load, as it never could',
      async (_what, stored, message) => {
        const t = await visit({ url: LINK }, holding(stored));
        // The page stopped while starting: the link was not followed and nothing was asked for.
        expect(t.old.errors).toEqual(['TypeError']);
        expect(t.status).toBe('');
        expect(t.old.net.log).toEqual([]);
        await t.act('typing the name', (s) => ui.submit(s, U300));
        await t.finish();
        expect(t.status).toBe(`${COULD_NOT}${message}Try again`);
        await t.close(true);
      },
    );

    it('shows whatever a list holds, and refuses what is not a username when it is pressed', async () => {
      const t = await visit({}, holding('[1,null,{"a":1},"<b>x</b>","ok-name","sixth"]'));
      expect(chips(t)).toEqual(['1', 'null', '[object Object]', '<b>x</b>', 'ok-name']);
      await t.act('pressing "1"', (s) => ui.click(s, '#recent [data-u="1"]'));
      expect(t.status).toBe("That doesn't look like a chess.com username.");
      await t.act('pressing "<b>x</b>"', (s) => ui.click(s, '#recent button:nth-of-type(4)'));
      expect(t.status).toBe("That doesn't look like a chess.com username.");
      await t.act('pressing "null"', (s) => ui.click(s, '#recent [data-u="null"]'));
      await t.finish();
      expect(t.status).toContain('There\'s no chess.com player called "null".');
      await t.act('typing a name that exists', (s) => ui.submit(s, U300));
      await t.finish();
      expect(list(t)).toEqual([U300, 1, null, { a: 1 }, '<b>x</b>', 'ok-name', 'sixth']);
      await t.close();
    });
  });
});
