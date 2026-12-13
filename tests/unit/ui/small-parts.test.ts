// The small pieces of markup: escaping, the status area, whose report it is, the filter row,
// the recent list, the sample's notes and the board in the hero.

import { describe, expect, it } from 'vitest';
import type { GameRecord, Profile } from '../../../src/core/types.ts';
import { esc } from '../../../src/ui/esc.ts';
import { filtersView } from '../../../src/ui/filters-html.ts';
import { heroBoardHtml } from '../../../src/ui/hero-board.ts';
import {
  readRecent,
  RECENT_KEEP,
  RECENT_KEY,
  RECENT_SHOWN,
  recentHtml,
  rememberUser,
} from '../../../src/ui/recent.ts';
import { sampleBannerHtml, sampleLoadingHtml, sampleLookupHtml } from '../../../src/ui/sample-html.ts';
import {
  badUsernameHtml,
  loadErrorHtml,
  loadingHtml,
  lookingUpHtml,
  stoppedHtml,
} from '../../../src/ui/status-html.ts';
import { whoHtml } from '../../../src/ui/who-html.ts';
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

  it('says how far the load has come, in games and in months', () => {
    const h = loadingHtml({ name: 'Someone', games: 1234, done: 3, total: 12, label: 'Mar 2024', cached: 0 });
    expect(h).toContain('<h2>Loading games for Someone</h2>');
    expect(h).toContain('<p><b>1,234</b> games so far · 3 of 12 months · Mar 2024</p>');
    expect(h).toContain('aria-valuemin="0" aria-valuemax="100" aria-valuenow="25"');
    expect(h).toContain('<i style="width:25%"></i>');
    expect(h).toContain('<p>Big histories take a minute; chess.com serves one month per request.</p>');
    expect(h).toContain('id="cancel"');
  });

  it('leaves the month out before the first one has arrived', () => {
    const h = loadingHtml({ name: 'Someone', games: 0, done: 0, total: 12, cached: 0 });
    expect(h).toContain('<p><b>0</b> games so far · 0 of 12 months</p>');
    expect(h).toContain('aria-valuenow="0"');
  });

  it('gives screen readers a whole number and the bar its exact width', () => {
    const h = loadingHtml({ name: 'Someone', games: 10, done: 1, total: 3, cached: 0 });
    expect(h).toContain('aria-valuenow="33"');
    expect(h).toContain(`style="width:${(1 / 3) * 100}%"`);
  });

  it("says how many months came from the browser's cache, when any did", () => {
    const h = loadingHtml({
      name: 'Someone',
      games: 500,
      done: 11,
      total: 12,
      label: 'Dec 2026',
      cached: 11,
    });
    expect(h).toContain("<p>11 months came from this browser's cache. Big histories take a minute;");
  });

  it('says "1 months" for a single cached month, as the page always has', () => {
    // A defect kept on purpose in this step, and listed in the roadmap.
    const h = loadingHtml({ name: 'Someone', games: 40, done: 1, total: 2, cached: 1 });
    expect(h).toContain("1 months came from this browser's cache.");
  });

  it('escapes the name and the month', () => {
    const h = loadingHtml({ name: 'A&B', games: 1, done: 1, total: 2, label: '<Mar>', cached: 0 });
    expect(h).toContain('Loading games for A&amp;B');
    expect(h).toContain(' · &lt;Mar&gt;</p>');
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

  it('shows the picture only from an https address, and sends no referrer with it', () => {
    expect(who({ username: 'A', avatar: 'https://images.chesscomfiles.com/a.png' })).toContain(
      '<img src="https://images.chesscomfiles.com/a.png" alt="" referrerpolicy="no-referrer">',
    );
    for (const avatar of [
      'http://images.example/a.png',
      'javascript:alert(1)',
      'data:image/png;base64,AAAA',
      '',
    ]) {
      const h = who({ username: 'abc', avatar });
      expect(h).not.toContain('<img');
      expect(h).toContain('<div class="ph" aria-hidden="true">A</div>');
    }
  });

  it('links to the profile only when the address is on www.chess.com', () => {
    expect(who({ username: 'A', url: 'https://www.chess.com/member/a' })).toContain(
      '<a class="btn" style="display:inline-flex;align-items:center;text-decoration:none" href="https://www.chess.com/member/a" rel="noopener" target="_blank">Profile on chess.com</a>',
    );
    for (const url of [
      'https://www.chess.com.evil.example/a',
      'http://www.chess.com/member/a',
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
      avatar: 'https://x.example/"><script>',
      url: 'https://www.chess.com/member/"><script>',
    });
    expect(h).not.toContain('<script>');
    expect(h).not.toContain('<u>');
    expect(h).not.toContain('<i>x</i>');
    expect(h).toContain('<h2><span class="tt">&quot;GM&quot;</span>&lt;u&gt;</h2>');
    expect(h).toContain('src="https://x.example/&quot;&gt;&lt;script&gt;"');
    expect(h).toContain('href="https://www.chess.com/member/&quot;&gt;&lt;script&gt;"');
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
    held?: string,
  ): {
    getItem: (k: string) => string | null;
    setItem: (k: string, v: string) => void;
    kept: Map<string, string>;
  } => {
    const kept = new Map<string, string>(held === undefined ? [] : [[RECENT_KEY, held]]);
    return { kept, getItem: (k) => kept.get(k) ?? null, setItem: (k, v) => void kept.set(k, v) };
  };

  it('is kept under "ci-users", eight names long, five of them shown', () => {
    expect([RECENT_KEY, RECENT_KEEP, RECENT_SHOWN]).toEqual(['ci-users', 8, 5]);
  });

  it('is empty when nothing is stored', () => {
    expect(readRecent(store())).toEqual([]);
    expect(readRecent(store(''))).toEqual([]);
  });

  it('is what is stored', () => {
    expect(readRecent(store('["anna","ben"]'))).toEqual(['anna', 'ben']);
  });

  it('is empty when what is stored cannot be read, or storage is blocked', () => {
    expect(readRecent(store('not json'))).toEqual([]);
    expect(
      readRecent({
        getItem: () => {
          throw new DOMException('The operation is insecure.', 'SecurityError');
        },
      }),
    ).toEqual([]);
  });

  it('hands on what is stored even when it is not a list, as the page always has', () => {
    // A defect kept on purpose in this step, and listed in the roadmap: the page then fails.
    expect(readRecent(store('null'))).toBeNull();
    expect(readRecent(store('{"a":1}'))).toEqual({ a: 1 });
    expect(() => rememberUser(store('{"a":1}'), 'anna')).toThrow('list.filter is not a function');
  });

  it('puts a new name at the front', () => {
    const s = store('["anna","ben"]');
    expect(rememberUser(s, 'cara')).toEqual([]);
    expect(s.kept.get(RECENT_KEY)).toBe('["cara","anna","ben"]');
  });

  it('moves a name that is already there to the front, once', () => {
    const s = store('["anna","ben","cara"]');
    expect(rememberUser(s, 'ben')).toEqual([]);
    expect(s.kept.get(RECENT_KEY)).toBe('["ben","anna","cara"]');
  });

  it('keeps eight names and says which fell off the end', () => {
    const eight = ['a1', 'b2', 'c3', 'd4', 'e5', 'f6', 'g7', 'h8'];
    const s = store(JSON.stringify(eight));
    expect(rememberUser(s, 'new')).toEqual(['h8']);
    expect(JSON.parse(s.kept.get(RECENT_KEY)!)).toEqual(['new', ...eight.slice(0, 7)]);
    // Looking up one of the eight again pushes nobody off.
    expect(rememberUser(s, 'd4')).toEqual([]);
  });

  it('says every name beyond the eighth fell off, when more than eight were stored', () => {
    const ten = Array.from({ length: 10 }, (_, i) => `player-${i}`);
    expect(rememberUser(store(JSON.stringify(ten)), 'new')).toEqual(['player-7', 'player-8', 'player-9']);
  });

  it('carries on when storage will not take the list', () => {
    const s = store('["anna"]');
    s.setItem = () => {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    };
    expect(rememberUser(s, 'ben')).toEqual([]);
  });

  it('is shown as buttons, five at most, and as nothing when it is empty', () => {
    expect(recentHtml([])).toBe('');
    expect(recentHtml(['anna', 'ben'])).toBe(
      'Recent: <button type="button" data-u="anna">anna</button><button type="button" data-u="ben">ben</button>',
    );
    expect(recentHtml(['a1', 'b2', 'c3', 'd4', 'e5', 'f6', 'g7']).match(/<button/g)).toHaveLength(5);
  });

  it('escapes a stored name, which anything on this origin could have written', () => {
    expect(recentHtml(['"><img src=x onerror=1>'])).toBe(
      'Recent: <button type="button" data-u="&quot;&gt;&lt;img src=x onerror=1&gt;">&quot;&gt;&lt;img src=x onerror=1&gt;</button>',
    );
  });
});

describe("the sample report's notes", () => {
  it('say a sample is being built, not that anyone is being looked up', () => {
    expect(sampleLookupHtml()).toContain('<h2>Building the sample report…</h2>');
    expect(sampleLookupHtml()).toContain('id="cancel"');
    expect(sampleLookupHtml()).not.toContain('Looking up');
  });

  it('say while it builds that the games are synthetic and nothing is downloaded', () => {
    const h = sampleLoadingHtml({
      name: 'Sample Player',
      games: 1500,
      done: 25,
      total: 50,
      label: 'Jun 2024',
      cached: 0,
    });
    expect(h).toContain('<h2>Building the sample report</h2>');
    expect(h).toContain('<p><b>1,500</b> games so far · 25 of 50 months · Jun 2024</p>');
    expect(h).toContain('aria-valuenow="50"');
    expect(h).toContain(
      '<p>These games are synthetic and are written in your browser. Nothing is downloaded from chess.com.</p>',
    );
    expect(h).not.toContain('chess.com serves one month per request');
    expect(h).not.toContain('Sample Player');
  });

  it('say above the report that it is a sample, with the number of games', () => {
    expect(sampleBannerHtml(3000)).toBe(
      '<p class="warn sample-note" id="sample-note"><b>This is a sample report.</b> Its 3,000 games are synthetic: a generator wrote them, and there is no real player or opponent behind any of them. They are analyzed exactly as a real account\'s games would be. Enter a chess.com username above to see your own.</p>',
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
