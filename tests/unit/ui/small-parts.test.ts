// The small pieces of markup: escaping, the status area, whose report it is, the filter row,
// the recent list, the sample's notes and the board in the hero.

import { describe, expect, it } from 'vitest';
import type { Account } from '../../../src/data/accounts.ts';
import type { GameRecord, Profile } from '../../../src/core/types.ts';
import { esc } from '../../../src/ui/esc.ts';
import { filtersView } from '../../../src/ui/filters-html.ts';
import { heroBoardHtml } from '../../../src/ui/hero-board.ts';
import {
  labelOf,
  OLD_RECENT_KEY,
  readRecent,
  RECENT_KEEP,
  RECENT_KEY,
  RECENT_SHOWN,
  recentHtml,
  remember,
  type Recent,
} from '../../../src/ui/recent.ts';
import { sampleBannerHtml, sampleLookupHtml } from '../../../src/ui/sample-html.ts';
import {
  badUsernameHtml,
  loadErrorHtml,
  lookingUpHtml,
  PART_MISSING,
  pageBrokenHtml,
  stoppedHtml,
} from '../../../src/ui/status-html.ts';
import { ADD_BUTTON, careerWhoHtml, whoHtml, type WhoAccount } from '../../../src/ui/who-html.ts';
import { record } from '../../support/records.ts';

const at = (y: number, m: number, d = 15): number => Date.UTC(y, m - 1, d, 12) / 1000;

describe('escaping', () => {
  it('makes the five characters that matter in HTML safe', () => {
    expect(esc(`<b a="1" c='2'>&`)).toBe('&lt;b a=&quot;1&quot; c=&#39;2&#39;&gt;&amp;');
  });

  it('leaves everything else as it is', () => {
    expect(esc('Clever Rook 3313 · Früh/São—中')).toBe('Clever Rook 3313 · Früh/São—中');
  });

  it('escapes again what was escaped already, because it cannot know', () => {
    expect(esc('&amp;')).toBe('&amp;amp;');
  });

  it.each([
    [5, '5'],
    [null, 'null'],
    [undefined, 'undefined'],
    [true, 'true'],
  ])('writes %s as text', (value, text) => {
    expect(esc(value)).toBe(text);
  });
});

describe('the status area', () => {
  it('says whose games are being looked up, with a way to cancel', () => {
    const h = lookingUpHtml('someone');
    expect(h).toContain('<h2>Looking up someone…</h2>');
    expect(h).toContain('<button class="btn" id="cancel" type="button">Cancel</button>');
  });

  it('escapes the name it is looking up', () => {
    expect(lookingUpHtml('<img src=x>')).toContain('Looking up &lt;img src=x&gt;…');
  });

  it('has a sentence for a stopped load, a failed load and a name that is not a username', () => {
    expect(stoppedHtml()).toBe('<p>Stopped. Enter a username to start again.</p>');
    expect(loadErrorHtml('Network error')).toBe(
      '<div class="err"><p><b>Couldn\'t load games.</b> Network error</p></div><p><button class="btn" type="button" id="retry">Try again</button></p>',
    );
    expect(badUsernameHtml()).toBe(
      '<div class="err"><p>That doesn\'t look like a chess.com username.</p></div>',
    );
  });

  it('names the site of a name that is not a username there, and says when an address names no file read here', () => {
    expect(badUsernameHtml('chess.com')).toBe(badUsernameHtml());
    expect(badUsernameHtml('lichess')).toBe(
      '<div class="err"><p>That doesn\'t look like a Lichess username.</p></div>',
    );
    expect(badUsernameHtml('file')).toBe(
      '<div class="err"><p>That address doesn\'t name a file this page has read.</p></div>',
    );
  });

  it('says that part of the page did not download, and what to do', () => {
    expect(PART_MISSING).toBe("Part of this page didn't download. Try again, or reload the page.");
    expect(loadErrorHtml(PART_MISSING)).toContain(
      "<b>Couldn't load games.</b> Part of this page didn&#39;t download. Try again, or reload the page.",
    );
  });

  it('offers to load the page again when its script never started, at the report that was asked for', () => {
    expect(pageBrokenHtml()).toBe(
      '<div class="err"><p><b>This page didn\'t finish loading.</b> Part of it didn\'t download. <a href="">Reload the page</a> to try again.</p></div>',
    );
    expect(pageBrokenHtml('u=anna&l=ben')).toContain('<a href="?u=anna&amp;l=ben">Reload the page</a>');
    expect(pageBrokenHtml('u="><b>')).toContain('<a href="?u=&quot;&gt;&lt;b&gt;">');
  });

  it('escapes the reason a load failed', () => {
    expect(loadErrorHtml('There\'s no chess.com player called "<b>".')).toContain(
      'There&#39;s no chess.com player called &quot;&lt;b&gt;&quot;.',
    );
  });
});

describe('whose report it is', () => {
  const games = [record({ t: at(2022, 5) }), record({ t: at(2024, 1) }), record({ t: at(2026, 12) })];
  const who = (profile: Profile | null, user = 'someone', g: readonly GameRecord[] = games): string =>
    whoHtml(profile, user, g);

  it("gives the profile's spelling of the name, the games and the months they span", () => {
    const h = who({ username: 'SomeOne' });
    expect(h).toContain('<h2>SomeOne</h2>');
    expect(h).toContain('<p>3 games from May 2022 to Dec 2026</p>');
  });

  it('falls back to the username that was asked for when the profile has no name or is missing', () => {
    expect(who({})).toContain('<h2>someone</h2>');
    expect(who(null)).toContain('<h2>someone</h2>');
  });

  it('adds the real name, the title and the year the account was opened, when the profile has them', () => {
    const h = who({ username: 'SomeOne', name: 'Some One', title: 'FM', joined: at(2019, 3) });
    expect(h).toContain('<h2><span class="tt">FM</span>SomeOne</h2>');
    expect(h).toContain('<p>Some One · 3 games from May 2022 to Dec 2026 · member since 2019</p>');
  });

  it('writes large counts with a comma', () => {
    const many = Array.from({ length: 1200 }, () => games[0]);
    expect(who({ username: 'SomeOne' }, 'someone', many)).toContain('1,200 games from May 2022 to May 2022');
  });

  it("shows the picture only from chess.com's image host, and sends no referrer with it", () => {
    expect(who({ username: 'A', avatar: 'https://images.chesscomfiles.com/a.png' })).toContain(
      '<img src="https://images.chesscomfiles.com/a.png" alt="" referrerpolicy="no-referrer">',
    );
    for (const avatar of [
      'http://images.example/a.png',
      'https://images.example/a.png',
      'https://images.chesscomfiles.com.example/a.png',
      'https://example.com/?https://images.chesscomfiles.com/a.png',
      'http://images.chesscomfiles.com/a.png',
      'javascript:alert(1)',
      'data:image/png;base64,AAAA',
      '',
    ]) {
      const h = who({ username: 'abc', avatar });
      expect(h).not.toContain('<img');
      expect(h).toContain('<div class="ph" aria-hidden="true">A</div>');
    }
  });

  it('links to the profile only when the address is on www.chess.com or lichess.org, and names the site', () => {
    expect(who({ username: 'A', url: 'https://www.chess.com/member/a' })).toContain(
      '<a class="btn" style="display:inline-flex;align-items:center;text-decoration:none" href="https://www.chess.com/member/a" rel="noopener" target="_blank">Profile on chess.com</a>',
    );
    expect(who({ username: 'A', url: 'https://lichess.org/@/a' })).toContain(
      'href="https://lichess.org/@/a" rel="noopener" target="_blank">Profile on Lichess</a>',
    );
    for (const url of [
      'https://www.chess.com.evil.example/a',
      'http://www.chess.com/member/a',
      'https://lichess.org.evil.example/@/a',
      'http://lichess.org/@/a',
      'javascript:alert(1)',
    ])
      expect(who({ username: 'A', url })).not.toContain('<a ');
  });

  it('always offers to copy a link to the report', () => {
    expect(who(null)).toContain(
      '<button class="btn" type="button" id="copy">Copy link to this report</button>',
    );
  });

  it('escapes everything the profile says', () => {
    const h = who({
      username: '<u>',
      name: '<i>x</i>',
      title: '"GM"',
      avatar: 'https://images.chesscomfiles.com/"><script>',
      url: 'https://www.chess.com/member/"><script>',
    });
    expect(h).not.toContain('<script>');
    expect(h).not.toContain('<u>');
    expect(h).not.toContain('<i>x</i>');
    expect(h).toContain('<h2><span class="tt">&quot;GM&quot;</span>&lt;u&gt;</h2>');
    expect(h).toContain('src="https://images.chesscomfiles.com/&quot;&gt;&lt;script&gt;"');
    expect(h).toContain('href="https://www.chess.com/member/&quot;&gt;&lt;script&gt;"');
  });
});

describe('whose report it is, when it is a career', () => {
  const games = [record({ t: at(2022, 5) }), record({ t: at(2024, 1) }), record({ t: at(2026, 12) })];
  const account = (site: Account['site'], name: string, over: Partial<WhoAccount> = {}): WhoAccount => ({
    key: `${site}:${name}`,
    site,
    name,
    profile: null,
    ...over,
  });
  const anna = account('chess.com', 'anna', { profile: { username: 'Anna', title: 'FM' } });
  const ben = account('lichess', 'ben', { profile: { username: 'Ben' } });
  const pgn = account('file', '0123456789abcdef', { profile: { username: 'Cara' }, file: 'cara.pgn' });

  it('is one account’s report when it has one account, with the button that adds another', () => {
    expect(careerWhoHtml([anna], games, true)).toBe(whoHtml(anna.profile, 'anna', games, ADD_BUTTON));
    expect(ADD_BUTTON).toBe(
      '<button class="btn" type="button" id="add-open" aria-expanded="false">Add an account</button>',
    );
  });

  it('offers no account to add to the sample, which is no one’s career', () => {
    expect(careerWhoHtml([anna], games, false)).toBe(whoHtml(anna.profile, 'anna', games));
    expect(careerWhoHtml([anna, ben], games, false)).not.toContain('add-open');
  });

  it('says which file the games of a file came from, in place of the real name', () => {
    const h = careerWhoHtml([pgn], games, true);
    expect(h).toContain('<h2>Cara</h2>');
    expect(h).toContain('<p>From cara.pgn · 3 games from May 2022 to Dec 2026</p>');
    expect(careerWhoHtml([{ ...pgn, file: undefined }], games, true)).toContain(
      '<p>From a PGN file · 3 games',
    );
  });

  it('names the first account that is on a site, lists every account with a button that takes it out, and counts them', () => {
    const h = careerWhoHtml([pgn, anna, ben], games, true);
    expect(h).toContain('<h2><span class="tt">FM</span>Anna</h2>');
    expect(h).toContain('<p>3 games from May 2022 to Dec 2026, from 3 accounts</p>');
    expect(
      [
        ...h.matchAll(
          /<li>(.*?) <button type="button" class="drop" data-drop="([^"]+)" aria-label="([^"]+)">Remove<\/button><\/li>/g,
        ),
      ].map((m) => m.slice(1)),
    ).toEqual([
      ['Cara in cara.pgn', 'file:0123456789abcdef', 'Remove Cara in cara.pgn from this report'],
      ['Anna on chess.com', 'chess.com:anna', 'Remove Anna on chess.com from this report'],
      ['Ben on Lichess', 'lichess:ben', 'Remove Ben on Lichess from this report'],
    ]);
    expect(h).toContain('id="copy"');
    expect(h).toContain(ADD_BUTTON);
  });

  it('offers no fifth account', () => {
    const four = [anna, ben, pgn, account('lichess', 'dan')];
    expect(careerWhoHtml(four, games, true)).not.toContain('add-open');
    expect(careerWhoHtml(four.slice(0, 3), games, true)).toContain('add-open');
  });

  it('gives each "Remove" a name that holds the word it shows, so that speech input can press it (WCAG 2.5.3, label in name)', () => {
    const h = careerWhoHtml([account('chess.com', 'anna'), account('lichess', 'ben')], games, true);
    const buttons = [...h.matchAll(/<button type="button" class="drop"[^>]* aria-label="([^"]+)">([^<]+)</g)];
    expect(buttons).toHaveLength(2);
    for (const [, name, shown] of buttons) expect(name.startsWith(shown)).toBe(true);
  });

  it('lists an account that has nothing in the report, with its "Remove", and counts it, but is not named after it', () => {
    const nobody = account('chess.com', 'nobody-here', { noGames: true });
    const h = careerWhoHtml([nobody, ben], games, true);
    expect(h).toContain('<h2>Ben</h2>');
    expect(h).toContain('<p>3 games from May 2022 to Dec 2026, from 2 accounts</p>');
    expect(h).toContain(
      '<li>nobody-here on chess.com <button type="button" class="drop" data-drop="chess.com:nobody-here" aria-label="Remove nobody-here on chess.com from this report">Remove</button></li>',
    );
    // A file with games comes before an account on a site that has none.
    expect(careerWhoHtml([nobody, pgn], games, true)).toContain('<h2>Cara</h2>');
    // With nothing but accounts that have none, the first is named, as before.
    expect(careerWhoHtml([nobody, { ...ben, noGames: true }], games, true)).toContain('<h2>nobody-here</h2>');
    // Four accounts are four, whatever became of them: no fifth is offered.
    const four = [nobody, ben, pgn, account('lichess', 'dan', { noGames: true })];
    expect(careerWhoHtml(four, games, true)).not.toContain('add-open');
  });

  it('falls back to the name asked for when an account has no profile', () => {
    const h = careerWhoHtml([account('chess.com', 'anna'), account('lichess', 'ben')], games, true);
    expect(h).toContain('<h2>anna</h2>');
    expect(h).toContain('<div class="ph" aria-hidden="true">A</div>');
    expect(h).toContain('<li>ben on Lichess <button');
  });

  it('escapes every name, file name and key it is given', () => {
    const odd = account('file', '"><x>', { profile: { username: '<u>' }, file: '<i>.pgn' });
    const h = careerWhoHtml([odd, account('lichess', '<b>')], games, true);
    expect(h).not.toMatch(/<(u|i|b|x)>/);
    expect(h).toContain('data-drop="file:&quot;&gt;&lt;x&gt;"');
    expect(h).toContain('&lt;u&gt; in &lt;i&gt;.pgn');
  });
});

describe('the filter row', () => {
  const G = [
    ...Array.from({ length: 5 }, () => record({ k: 'blitz', tc: '300', t: at(2026, 6) })),
    ...Array.from({ length: 3 }, () => record({ k: 'blitz', tc: '180+2', t: at(2025, 6) })),
    ...Array.from({ length: 2 }, () => record({ k: 'rapid', tc: '600', t: at(2024, 6) })),
    record({ k: 'daily', tc: '1/86400', t: at(2024, 7) }),
  ];
  const all = { cls: 'all', tc: 'all', per: 'all', rated: false };
  const options = (html: string, id: string): string[] =>
    [
      ...new RegExp(`<select id="${id}">(.*?)</select>`)
        .exec(html)![1]
        .matchAll(/<option[^>]*>(.*?)<\/option>/g),
    ].map((m) => m[1]);
  const chips = (html: string): string[] =>
    [
      ...html.matchAll(
        /<button type="button" role="radio" data-cls="(\w+)" aria-checked="(\w+)">(\w+)<span>([\d,]+)<\/span>/g,
      ),
    ].map((m) => `${m[1]} ${m[3]} ${m[4]}${m[2] === 'true' ? ' checked' : ''}`);

  it('offers "All" and the kinds of game the player has, fastest first, each with its count', () => {
    expect(chips(filtersView(G, all).html)).toEqual([
      'all All 11 checked',
      'blitz Blitz 8',
      'rapid Rapid 2',
      'daily Daily 1',
    ]);
  });

  it('offers the kinds Lichess adds in their place among the rest: ultrabullet first, classical before daily', () => {
    const mixed = [
      record({ k: 'daily', tc: '1/86400' }),
      record({ k: 'classical', tc: '1800+20' }),
      record({ k: 'rapid', tc: '600' }),
      record({ k: 'blitz', tc: '300' }),
      record({ k: 'bullet', tc: '60' }),
      record({ k: 'ultrabullet', tc: '15' }),
      record({ k: 'ultrabullet', tc: '15' }),
    ];
    expect(chips(filtersView(mixed, all).html)).toEqual([
      'all All 7 checked',
      'ultrabullet Ultrabullet 2',
      'bullet Bullet 1',
      'blitz Blitz 1',
      'rapid Rapid 1',
      'classical Classical 1',
      'daily Daily 1',
    ]);
  });

  it('offers no chip for a kind of game it does not know', () => {
    expect(chips(filtersView([record({ k: 'correspondence' }), record({ k: 'blitz' })], all).html)).toEqual([
      'all All 2 checked',
      'blitz Blitz 1',
    ]);
  });

  it('marks the kind that is chosen', () => {
    expect(chips(filtersView(G, { ...all, cls: 'rapid' }).html)).toEqual([
      'all All 11',
      'blitz Blitz 8',
      'rapid Rapid 2 checked',
      'daily Daily 1',
    ]);
  });

  it('lists the time controls most played first, written as minutes and increment', () => {
    expect(options(filtersView(G, all).html, 'f-tc')).toEqual([
      'All',
      '5|0 (5)',
      '3|2 (3)',
      '10|0 (2)',
      '1 day/move (1)',
    ]);
  });

  it('lists only the time controls of the kind that is chosen', () => {
    expect(options(filtersView(G, { ...all, cls: 'blitz' }).html, 'f-tc')).toEqual([
      'All',
      '5|0 (5)',
      '3|2 (3)',
    ]);
  });

  it('lists 14 time controls at most', () => {
    const many = Array.from({ length: 20 }, (_, i) => record({ tc: String(60 * (i + 1)) }));
    expect(options(filtersView(many, all).html, 'f-tc')).toHaveLength(15);
  });

  it('keeps time controls that tie in the order JavaScript lists keys: whole numbers first, ascending', () => {
    const tie = [record({ tc: '180+2' }), record({ tc: '600' }), record({ tc: '300' })];
    expect(options(filtersView(tie, all).html, 'f-tc')).toEqual(['All', '5|0 (1)', '10|0 (1)', '3|2 (1)']);
  });

  it('marks the time control that is chosen and holds on to it', () => {
    const v = filtersView(G, { ...all, tc: '180+2' });
    expect(v.html).toContain('<option value="180+2" selected>3|2 (3)</option>');
    expect(v.tc).toBe('180+2');
  });

  it('lets go of a time control that the chosen kind of game does not have', () => {
    const v = filtersView(G, { ...all, cls: 'rapid', tc: '300' });
    expect(v.tc).toBe('all');
    expect(v.html).not.toContain(' selected>5|0');
  });

  it('offers all time, the last 12 and 3 months, and each year with games, newest first', () => {
    expect(options(filtersView(G, all).html, 'f-per')).toEqual([
      'All time',
      'Last 12 months',
      'Last 3 months',
      '2026',
      '2025',
      '2024',
    ]);
    expect(filtersView(G, { ...all, per: '2025' }).html).toContain(
      '<option value="2025" selected>2025</option>',
    );
    expect(filtersView(G, { ...all, per: '12m' }).html).toContain(
      '<option value="12m" selected>Last 12 months</option>',
    );
  });

  it('ticks "Rated only" when it is on', () => {
    expect(filtersView(G, all).html).toContain('<input type="checkbox" id="f-rated"> Rated only');
    expect(filtersView(G, { ...all, rated: true }).html).toContain(
      '<input type="checkbox" id="f-rated" checked> Rated only',
    );
  });

  it('escapes a time control it has never seen the like of', () => {
    const odd = [record({ tc: '"><b>' })];
    const h = filtersView(odd, all).html;
    expect(h).not.toContain('<b>');
    expect(h).toContain('value="&quot;&gt;&lt;b&gt;"');
  });
});

describe('the recent list', () => {
  const store = (
    held: Record<string, string> = {},
  ): {
    getItem: (k: string) => string | null;
    setItem: (k: string, v: string) => void;
    kept: Map<string, string>;
  } => {
    const kept = new Map<string, string>(Object.entries(held));
    return { kept, getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v) };
  };
  const chess = (name: string): Account => ({ site: 'chess.com', name });
  const lichess = (name: string): Account => ({ site: 'lichess', name });
  /** A list of reports of one chess.com account each. */
  const singles = (...names: string[]): Recent[] => names.map((n) => ({ q: `u=${n}`, label: n }));
  const holding = (list: unknown): Record<string, string> => ({ [RECENT_KEY]: JSON.stringify(list) });
  const kept = (s: ReturnType<typeof store>): Recent[] => JSON.parse(s.kept.get(RECENT_KEY)!) as Recent[];

  it('is kept under "ci-careers", eight reports long, five of them shown', () => {
    expect([RECENT_KEY, RECENT_KEEP, RECENT_SHOWN]).toEqual(['ci-careers', 8, 5]);
  });

  it('is empty when nothing is stored', () => {
    expect(readRecent(store())).toEqual([]);
    expect(readRecent(store({ [RECENT_KEY]: '' }))).toEqual([]);
  });

  it('is what is stored', () => {
    const list = [{ q: 'u=anna&l=ben', label: 'anna + ben' }, ...singles('cara')];
    expect(readRecent(store(holding(list)))).toEqual(list);
  });

  it('leaves out what is stored that is not a report', () => {
    const list = [null, 'u=anna', { q: 'u=ben' }, { q: 1, label: 'x' }, { q: 'u=cara', label: 'cara' }];
    expect(readRecent(store(holding(list)))).toEqual(singles('cara'));
  });

  it('is empty when what is stored cannot be read, or storage is blocked', () => {
    expect(readRecent(store({ [RECENT_KEY]: 'not json' }))).toEqual([]);
    expect(
      readRecent({
        getItem: () => {
          throw new DOMException('The operation is insecure.', 'SecurityError');
        },
      }),
    ).toEqual([]);
  });

  it('is empty when what is stored is not a list', () => {
    // Before step 3 it was handed on as it was, and the page then failed. The roadmap listed it.
    for (const held of ['null', '{"a":1}', '"anna"', '5']) {
      expect(readRecent(store({ [RECENT_KEY]: held }))).toEqual([]);
      expect(readRecent(store({ [OLD_RECENT_KEY]: held }))).toEqual([]);
    }
    const s = store({ [RECENT_KEY]: '{"a":1}' });
    expect(remember(s, [chess('anna')])).toEqual([]);
    expect(kept(s)).toEqual(singles('anna'));
  });

  it('is read from the names the page kept under "ci-users" before step 3, while there is no list of its own', () => {
    const old = { [OLD_RECENT_KEY]: '["anna","ben",3,"cara"]' };
    expect(readRecent(store(old))).toEqual(singles('anna', 'ben', 'cara'));
    expect(readRecent(store({ ...old, ...holding(singles('dan')) }))).toEqual(singles('dan'));
    expect(OLD_RECENT_KEY).toBe('ci-users');
  });

  it('leaves the old list as it is when it writes its own', () => {
    const s = store({ [OLD_RECENT_KEY]: '["anna","ben"]' });
    remember(s, [lichess('cara')]);
    expect(s.kept.get(OLD_RECENT_KEY)).toBe('["anna","ben"]');
    expect(kept(s)).toEqual([{ q: 'l=cara', label: 'cara' }, ...singles('anna', 'ben')]);
  });

  it('puts a new report at the front, by the query that opens it and the names in it', () => {
    const s = store(holding(singles('anna', 'ben')));
    expect(remember(s, [chess('cara'), lichess('dan'), { site: 'file', name: '0123456789abcdef' }])).toEqual(
      [],
    );
    expect(kept(s)).toEqual([
      { q: 'u=cara&l=dan&p=0123456789abcdef', label: 'cara + dan + PGN file' },
      ...singles('anna', 'ben'),
    ]);
  });

  it('moves a report that is already there to the front, once', () => {
    const s = store(holding(singles('anna', 'ben', 'cara')));
    expect(remember(s, [chess('ben')])).toEqual([]);
    expect(kept(s)).toEqual(singles('ben', 'anna', 'cara'));
  });

  it('counts the same accounts in another order as another report', () => {
    const s = store(holding([{ q: 'u=anna&l=ben', label: 'anna + ben' }]));
    remember(s, [lichess('ben'), chess('anna')]);
    expect(kept(s).map((r) => r.q)).toEqual(['l=ben&u=anna', 'u=anna&l=ben']);
  });

  it('keeps eight reports and says which accounts no report on it uses any more', () => {
    const eight = singles('a1', 'b2', 'c3', 'd4', 'e5', 'f6', 'g7', 'h8');
    const s = store(holding(eight));
    expect(remember(s, [chess('new')])).toEqual(['chess.com:h8']);
    expect(kept(s)).toEqual([...singles('new'), ...eight.slice(0, 7)]);
    // Looking up one of the eight again pushes nobody off.
    expect(remember(s, [chess('d4')])).toEqual([]);
  });

  it('keeps the games of an account that fell off with one report while another report still uses it', () => {
    const eight = [
      ...singles('a1', 'b2', 'c3', 'd4', 'e5', 'f6', 'g7'),
      { q: 'u=a1&l=h8', label: 'a1 + h8' },
    ];
    const s = store(holding(eight));
    expect(remember(s, [chess('new')])).toEqual(['lichess:h8']);
  });

  it('says every account beyond the eighth report fell off, when more than eight were stored', () => {
    const ten = singles(...Array.from({ length: 10 }, (_, i) => `player-${i}`));
    expect(remember(store(holding(ten)), [chess('new')])).toEqual([
      'chess.com:player-7',
      'chess.com:player-8',
      'chess.com:player-9',
    ]);
  });

  it('carries on when storage will not take the list', () => {
    const s = store(holding(singles('anna')));
    s.setItem = () => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    };
    expect(remember(s, [chess('ben')])).toEqual([]);
  });

  it('names a report by its usernames joined with "+", and a file as "PGN file"', () => {
    expect(labelOf([chess('anna')])).toBe('anna');
    expect(labelOf([chess('anna'), lichess('ben'), { site: 'file', name: '0123456789abcdef' }])).toBe(
      'anna + ben + PGN file',
    );
  });

  it('is shown as buttons, five at most, and as nothing when it is empty', () => {
    expect(recentHtml([])).toBe('');
    expect(recentHtml([{ q: 'u=anna&l=ben', label: 'anna + ben' }, ...singles('cara')])).toBe(
      'Recent: <button type="button" data-q="u=anna&amp;l=ben">anna + ben</button><button type="button" data-q="u=cara">cara</button>',
    );
    expect(recentHtml(singles('a1', 'b2', 'c3', 'd4', 'e5', 'f6', 'g7')).match(/<button/g)).toHaveLength(5);
  });

  it('escapes a stored report, which anything on this origin could have written', () => {
    expect(recentHtml([{ q: '"><img src=x onerror=1>', label: '<b>' }])).toBe(
      'Recent: <button type="button" data-q="&quot;&gt;&lt;img src=x onerror=1&gt;">&lt;b&gt;</button>',
    );
  });
});

describe("the sample report's notes", () => {
  it('say a sample is being built, not that anyone is being looked up', () => {
    expect(sampleLookupHtml()).toContain('<h2>Building the sample report…</h2>');
    expect(sampleLookupHtml()).toContain('id="cancel"');
    expect(sampleLookupHtml()).not.toContain('Looking up');
  });

  it('say above the report that it is a sample, with the number of games', () => {
    expect(sampleBannerHtml(3000)).toBe(
      '<p class="warn sample-note" id="sample-note"><b>This is a sample report.</b> Its 3,000 games are synthetic: a generator wrote them, and there is no real player or opponent behind any of them. They are analyzed exactly as a real account\'s games would be. Enter a chess.com or Lichess username above to see your own.</p>',
    );
  });
});

describe('the board in the hero', () => {
  const html = heroBoardHtml();
  const squares = [...html.matchAll(/<i class="([^"]+)">(?:<span class="(pw|pb)">([^<]+)<\/span>)?<\/i>/g)];
  const square = (name: string): RegExpMatchArray =>
    squares[(8 - +name[1]) * 8 + 'abcdefgh'.indexOf(name[0])];

  it('has 64 squares and nothing else', () => {
    expect(squares).toHaveLength(64);
    expect(squares.map((m) => m[0]).join('')).toBe(html);
  });

  it('starts at a8 and colours the squares as a board is coloured', () => {
    expect(square('a8')[1]).toBe('l');
    expect(square('h8')[1]).toBe('d');
    expect(square('a1')[1]).toBe('d');
    expect(square('h1')[1]).toBe('l');
    expect(squares.filter((m) => m[1].startsWith('l'))).toHaveLength(32);
  });

  it('shows 16 pieces a side, in a position from the Italian Game', () => {
    expect(squares.filter((m) => m[2] === 'pw')).toHaveLength(16);
    expect(squares.filter((m) => m[2] === 'pb')).toHaveLength(16);
    expect([square('g8')[2], square('g8')[3]]).toEqual(['pb', '♚']);
    expect([square('g1')[2], square('g1')[3]]).toEqual(['pw', '♚']);
    expect([square('c4')[2], square('c4')[3]]).toEqual(['pw', '♝']);
    expect([square('c5')[2], square('c5')[3]]).toEqual(['pb', '♝']);
    expect(square('e4')[3]).toBe('♟︎');
    expect(square('e1')[2]).toBeUndefined();
  });

  it("marks Black's castling as the last move: e8 and g8", () => {
    expect(squares.filter((m) => m[1].endsWith(' h'))).toHaveLength(2);
    expect(square('e8')[1]).toBe('l h');
    expect(square('g8')[1]).toBe('l h');
  });
});
