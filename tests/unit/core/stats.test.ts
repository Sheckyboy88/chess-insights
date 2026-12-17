// The numbers behind the report, on small sets of games where every answer can be counted by hand.

import { describe, expect, it } from 'vitest';
import { filePool, stats, type RatingPool } from '../../../src/core/stats.ts';
import type { Agg, Result, SessionGame } from '../../../src/core/types.ts';
import { placed } from '../../support/records.ts';

/** `count` games alike. */
const many = (count: number, fields: Partial<SessionGame>): SessionGame[] =>
  Array.from({ length: count }, () => placed(fields));

describe('the overall score and the score by colour', () => {
  it('count wins, draws and losses', () => {
    const S = stats([
      placed({ c: 'w', r: 1 }),
      placed({ c: 'w', r: 0 }),
      placed({ c: 'b', r: 0.5 }),
      placed({ c: 'b', r: 1 }),
    ]);
    expect(S.all).toEqual({ n: 4, w: 2, d: 1, l: 1 });
    expect(S.col.w).toEqual({ n: 2, w: 1, d: 0, l: 1 });
    expect(S.col.b).toEqual({ n: 2, w: 1, d: 1, l: 0 });
  });

  it('are all zero for no games', () => {
    const S = stats([]);
    expect(S.all).toEqual({ n: 0, w: 0, d: 0, l: 0 });
    expect(S.clock).toBeNull();
    expect(S.rating).toBeNull();
    expect(S.nSess).toBe(0);
    expect(S.openings.w).toEqual({ rows: [], more: 0, best: null, worst: null, firsts: [], min: 5 });
  });
});

describe('game length', () => {
  it('is counted in full moves, in five bands', () => {
    // Plies: 40 is 20 moves, 41 is 21, 60 is 30, 61 is 31, 80 is 40, 81 is 41, 120 is 60, 121 is 61.
    const S = stats([40, 41, 60, 61, 80, 81, 120, 121].map((n) => placed({ n })));
    expect(S.len.map((a) => a.n)).toEqual([1, 2, 2, 2, 1]);
  });

  it('leaves out a game whose moves are unknown', () => {
    const S = stats([placed({ n: 0 }), placed({ n: 1 })]);
    expect(S.len.map((a) => a.n)).toEqual([1, 0, 0, 0, 0]);
    expect(S.all.n).toBe(2);
  });
});

describe('sittings', () => {
  it('count games by their place in a sitting, with the sixth and later together', () => {
    const S = stats([1, 2, 3, 4, 5, 6, 7, 12].map((sn) => placed({ sn, pv: sn === 1 ? -1 : 1 })));
    expect(S.ses.map((a) => a.n)).toEqual([1, 1, 1, 1, 1, 3]);
    expect(S.nSess).toBe(1);
  });

  it('leave out games with no place in one, which are the daily games', () => {
    const S = stats([placed({ sn: 0, k: 'daily' }), placed({ sn: 1 })]);
    expect(S.ses.map((a) => a.n)).toEqual([1, 0, 0, 0, 0, 0]);
    expect(S.tilt.start.n).toBe(1);
    expect(S.nSess).toBe(1);
  });

  it('sort games by what came just before them', () => {
    const S = stats([
      placed({ sn: 1, pv: -1, lb: 0, r: 1 }),
      placed({ sn: 2, pv: 1, lb: 0, r: 0 }),
      placed({ sn: 3, pv: 0, lb: 1, r: 0 }),
      placed({ sn: 4, pv: 0, lb: 2, r: 0 }),
      placed({ sn: 5, pv: 0, lb: 3, r: 0.5 }),
      placed({ sn: 6, pv: 0.5, lb: 0, r: 1 }),
      placed({ sn: 7, pv: 1, lb: 0, r: 0 }),
      placed({ sn: 8, pv: 0, lb: 1, r: 0 }),
      placed({ sn: 9, pv: 0, lb: 2, r: 0 }),
      placed({ sn: 10, pv: 0, lb: 3, r: 0 }),
      placed({ sn: 11, pv: 0, lb: 4, r: 1 }),
    ]);
    const n = Object.fromEntries(Object.entries(S.tilt).map(([k, a]: [string, Agg]) => [k, a.n]));
    expect(n).toEqual({ start: 1, win: 2, draw: 1, l1: 2, l2: 2, l3: 3 });
    // Four or more losses in a row count with three.
    expect(S.tilt.l3).toEqual({ n: 3, w: 1, d: 1, l: 1 });
  });
});

describe('how games ended', () => {
  it('is counted for wins, draws and losses apart', () => {
    const S = stats([
      placed({ r: 1, m: 'resigned' }),
      placed({ r: 1, m: 'resigned' }),
      placed({ r: 1, m: 'timeout' }),
      placed({ r: 0, m: 'checkmated' }),
      placed({ r: 0.5, m: 'agreed' }),
    ]);
    expect(S.end).toEqual({ 1: { resigned: 2, timeout: 1 }, 0.5: { agreed: 1 }, 0: { checkmated: 1 } });
  });
});

describe('what the games are', () => {
  it('counts time classes, and time controls of live games', () => {
    const S = stats([
      placed({ k: 'blitz', tc: '300' }),
      placed({ k: 'blitz', tc: '180+2' }),
      placed({ k: 'rapid', tc: '600' }),
      placed({ k: 'daily', tc: '1/86400', sn: 0 }),
      placed({ k: 'blitz', tc: '' }),
    ]);
    expect(S.clsN).toEqual({ blitz: 3, rapid: 1, daily: 1 });
    expect(S.tcN).toEqual({ '300': 1, '180+2': 1, '600': 1 });
  });
});

describe('openings', () => {
  const italian = { e: 'Italian-Game-Two-Knights-Defense', p: 'e4 e5 Nf3 Nc6 Bc4 Nf6' };
  const ruy = { e: 'Ruy-Lopez-Opening-Morphy-Defense', p: 'e4 e5 Nf3 Nc6 Bb5 a6' };
  const french = { e: 'French-Defense', p: 'e4 e6 d4 d5' };
  const london = { e: 'London-System', p: 'd4 d5 Bf4' };
  const white = [
    ...many(20, { ...italian, r: 1 }),
    ...many(5, { ...italian, r: 0 }),
    ...many(11, { ...ruy, r: 1 }),
    ...many(11, { ...ruy, r: 0 }),
    ...many(4, { ...french, r: 1 }),
    ...many(6, { e: '', p: 'a3 a6', r: 0 }),
    ...many(7, { ...london, r: 0.5 }),
  ];

  it('are grouped by family, most played first, with the line most of their games share', () => {
    const O = stats(white).openings.w;
    // 64 games as White. An opening is listed from 5 games, and can be best or worst from 20.
    expect(O.min).toBe(5);
    expect(O.rows.map((r) => [r.name, r.n, r.line])).toEqual([
      ['Italian Game', 25, 'e4 e5 Nf3 Nc6 Bc4 Nf6'],
      ['Ruy Lopez Opening', 22, 'e4 e5 Nf3 Nc6 Bb5 a6'],
      ['London System', 7, 'd4 d5 Bf4'],
    ]);
    expect(O.more).toBe(0);
  });

  it('leave out an opening with too few games, and games whose opening has no name', () => {
    const names = stats(white).openings.w.rows.map((r) => r.name);
    expect(names).not.toContain('French Defense');
    expect(names).not.toContain('Unnamed opening');
  });

  it('name a best and a worst among those with enough games', () => {
    const O = stats(white).openings.w;
    expect(O.best).toMatchObject({ name: 'Italian Game', n: 25, w: 20, l: 5 });
    expect(O.worst).toMatchObject({ name: 'Ruy Lopez Opening', n: 22, w: 11, l: 11 });
  });

  it('name neither when only one opening has enough games', () => {
    const O = stats([...many(25, italian), ...many(7, london)]).openings.w;
    expect(O.rows).toHaveLength(2);
    expect(O.best).toBeNull();
    expect(O.worst).toBeNull();
  });

  it('list the five most played first moves', () => {
    const O = stats(white).openings.w;
    expect(O.firsts.map((f) => [f.mv, f.n])).toEqual([
      ['e4', 51],
      ['d4', 7],
      ['a3', 6],
    ]);
  });

  it('are kept apart for White and for Black', () => {
    const S = stats([...many(6, { ...italian, c: 'w' }), ...many(8, { ...french, c: 'b' })]);
    expect(S.openings.w.rows.map((r) => r.name)).toEqual(['Italian Game']);
    expect(S.openings.b.rows.map((r) => r.name)).toEqual(['French Defense']);
    expect(S.openings.b.firsts.map((f) => f.mv)).toEqual(['e4']);
  });

  it('show twelve and count the rest', () => {
    const names = Array.from({ length: 14 }, (_, i) => `Opening${'ABCDEFGHIJKLMN'[i]}-Defense`);
    const games = names.flatMap((e, i) => many(5 + i, { e, p: 'e4 e5' }));
    const O = stats(games).openings.w;
    expect(O.rows).toHaveLength(12);
    expect(O.more).toBe(2);
    expect(O.rows[0].n).toBe(18);
  });

  it('ask for more games of an opening as the history grows: one in a hundred to be listed', () => {
    const games = [...many(990, italian), ...many(9, london), ...many(10, french)];
    const O = stats(games).openings.w;
    // 1,009 games as White: listed from 10 games.
    expect(O.min).toBe(10);
    expect(O.rows.map((r) => r.name)).toEqual(['Italian Game', 'French Defense']);
  });
});

describe('the clock', () => {
  /** Clock readings: mine and theirs after moves 10, 20 and 30, then each side's last. */
  const ck = (mine: number[], theirs: number[], last: [number, number]): number[] => [
    ...mine,
    ...theirs,
    ...last,
  ];

  it('averages the time left in wins and in losses, at the most played time control', () => {
    const S = stats([
      placed({ tc: '300', r: 0, m: 'timeout', ck: ck([200, 100, 20], [220, 180, 120], [0, 90]) }),
      placed({ tc: '300', r: 0, m: 'resigned', ck: ck([240, 140, -1], [200, 100, -1], [35, 20]) }),
      placed({ tc: '300', r: 1, m: 'timeout', ck: ck([250, 200, 150], [240, 150, 40], [140, 0]) }),
      placed({ tc: '300', r: 0.5, m: 'agreed', ck: ck([1, 1, 1], [1, 1, 1], [1, 1]) }),
      placed({ tc: '600', r: 0, m: 'resigned', ck: ck([9, 9, 9], [9, 9, 9], [9, 9]) }),
    ]);
    const C = S.clock!;
    expect(C.tc).toBe('300');
    expect(C.base).toBe(300);
    // "Low on time" is under a tenth of the starting time.
    expect(C.thr).toBe(30);
    expect([C.n, C.L, C.W]).toEqual([4, 2, 1]);
    expect(C.rows).toEqual([
      { res: 1, mv: 10, my: 250, op: 240, n: 1 },
      { res: 1, mv: 20, my: 200, op: 150, n: 1 },
      { res: 1, mv: 30, my: 150, op: 40, n: 1 },
      { res: 0, mv: 10, my: 220, op: 210, n: 2 },
      { res: 0, mv: 20, my: 120, op: 140, n: 2 },
      // Only one of the two losses reached move 30.
      { res: 0, mv: 30, my: 20, op: 120, n: 1 },
    ]);
    // One of the two losses was on time, one ended with less time than the opponent, one under 30 seconds.
    expect(C.onTime).toBe(0.5);
    expect(C.lessT).toBe(0.5);
    expect(C.under).toBe(0.5);
    expect(C.wOnTime).toBe(1);
  });

  it('counts a clock that reads zero: only -1 means there was no clock', () => {
    const C = stats([
      // A win with my clock at zero after move 10, and the opponent's at zero after move 20.
      placed({ r: 1, ck: [0, 50, -1, 200, 0, -1, 30, 80] }),
      // A loss by resignation in which the opponent's last clock reads zero.
      placed({ r: 0, m: 'resigned', ck: [-1, -1, -1, -1, -1, -1, 5, 0] }),
    ]).clock!;
    expect(C.rows).toEqual([
      { res: 1, mv: 10, my: 0, op: 200, n: 1 },
      { res: 1, mv: 20, my: 50, op: 0, n: 1 },
    ]);
    // One loss with both last clocks known, and I did not have less than a zero.
    expect(C.lessT).toBe(0);
  });

  it('uses the time control the filter names', () => {
    const games = [...many(5, { tc: '300' }), placed({ tc: '600', r: 0, m: 'timeout' })];
    expect(stats(games).clock!.tc).toBe('300');
    const C = stats(games, { cls: 'all', tc: '600' }).clock!;
    expect([C.tc, C.n, C.L, C.onTime]).toEqual(['600', 1, 1, 1]);
  });

  it('calls ten seconds low for the fastest games', () => {
    expect(stats(many(3, { tc: '60' })).clock!.thr).toBe(10);
    expect(stats(many(3, { tc: '600+5' })).clock!.thr).toBe(60);
  });

  it('has nothing to say about daily games', () => {
    expect(stats(many(3, { k: 'daily', tc: '1/86400', sn: 0 })).clock).toBeNull();
    expect(stats(many(3, { tc: '300' }), { cls: 'all', tc: '1/86400' }).clock).toBeNull();
  });

  it('has no shares where there is nothing to divide by', () => {
    const C = stats(many(3, { tc: '300', r: 0.5, m: 'agreed' })).clock!;
    expect([C.L, C.W]).toEqual([0, 0]);
    expect(C.onTime).toBeNaN();
    expect(C.wOnTime).toBeNaN();
    expect(C.lessT).toBeNaN();
    expect(C.under).toBeNaN();
    expect(C.rows).toEqual([]);
  });
});

describe('the rating', () => {
  const at = (y: number, m: number, d: number): number => Date.UTC(y, m - 1, d, 12) / 1000;
  const rated = (t: number, me: number, k = 'blitz', r: Result = 1): SessionGame => placed({ t, me, k, r });

  it('is followed month by month in the most played time class', () => {
    const S = stats([
      rated(at(2025, 11, 3), 1000),
      rated(at(2025, 11, 20), 1040),
      rated(at(2025, 12, 1), 1020),
      rated(at(2025, 12, 30), 1100),
      rated(at(2026, 1, 5), 1100),
      rated(at(2026, 1, 9), 1080),
      rated(at(2026, 1, 10), 1500, 'rapid'),
    ]);
    const R = S.rating!;
    expect(R.cls).toBe('blitz');
    expect(R.n).toBe(6);
    expect(R.months).toEqual([
      { key: 2025 * 12 + 10, lo: 1000, hi: 1040, close: 1040, n: 2 },
      { key: 2025 * 12 + 11, lo: 1020, hi: 1100, close: 1100, n: 2 },
      { key: 2026 * 12, lo: 1080, hi: 1100, close: 1080, n: 2 },
    ]);
    // Of two games at the same highest rating, the peak is the first.
    expect(R.peak).toEqual({ v: 1100, t: at(2025, 12, 30) });
    expect([R.now, R.nowT]).toEqual([1080, at(2026, 1, 9)]);
    expect([...R.years]).toEqual([
      [2025, 1100],
      [2026, 1080],
    ]);
  });

  it('follows the time class the filter names', () => {
    const games = [
      rated(at(2026, 1, 1), 1000),
      rated(at(2026, 1, 2), 1010),
      rated(at(2026, 1, 3), 1500, 'rapid'),
    ];
    expect(stats(games, { cls: 'rapid', tc: 'all' }).rating).toMatchObject({ cls: 'rapid', now: 1500, n: 1 });
  });

  it('leaves out games with no rating, and has none when no game has one', () => {
    const S = stats([rated(at(2026, 1, 1), 0), rated(at(2026, 1, 2), 900)]);
    expect(S.rating!.n).toBe(1);
    expect(stats([rated(at(2026, 1, 1), 0)]).rating).toBeNull();
  });
});

describe('the rating of a career on more than one site', () => {
  // Two sites rate on two scales, so one line never joins them. The pool says whose rating a
  // game carries; here it is read off the game's address, as a file's games are.
  const at = (d: number): number => Date.UTC(2026, 0, d, 12) / 1000;
  const on = (site: 'c' | 'l', d: number, me: number, k = 'blitz'): SessionGame =>
    placed({
      t: at(d),
      me,
      k,
      u: site === 'c' ? `https://www.chess.com/game/live/${d}` : `https://lichess.org/g${d}`,
    });
  const pool = (g: SessionGame): RatingPool => filePool(g.u);

  it('is the rating of the site with the most rated games of the time class, and says which', () => {
    const games = [on('l', 1, 1900), on('c', 2, 1200), on('l', 3, 1910), on('c', 4, 1210), on('c', 5, 1190)];
    const R = stats(games, null, pool).rating!;
    expect(R).toMatchObject({ site: 'chess.com', n: 3, now: 1190, peak: { v: 1210, t: at(4) } });
    expect(R.months).toEqual([{ key: 2026 * 12, lo: 1190, hi: 1210, close: 1190, n: 3 }]);
  });

  it('goes to the site of the oldest such game when two sites have as many', () => {
    const games = [on('l', 1, 1900), on('c', 2, 1200), on('c', 3, 1210), on('l', 4, 1910)];
    expect(stats(games, null, pool).rating).toMatchObject({ site: 'Lichess', n: 2, now: 1910 });
  });

  it('counts only the games of the time class that have a rating', () => {
    const games = [
      on('c', 1, 1200),
      on('c', 2, 1210),
      on('l', 3, 0),
      on('l', 4, 0),
      on('l', 5, 0),
      on('l', 6, 1500, 'rapid'),
      on('l', 7, 1510, 'rapid'),
      on('l', 8, 1900),
    ];
    expect(stats(games, { cls: 'blitz', tc: 'all' }, pool).rating).toMatchObject({ site: 'chess.com', n: 2 });
    // The rapid games are all on Lichess: one site, so none is named.
    const rapid = stats(games, { cls: 'rapid', tc: 'all' }, pool).rating!;
    expect(rapid).toMatchObject({ cls: 'rapid', n: 2, now: 1510 });
    expect(rapid.site).toBeUndefined();
  });

  it('is what it was before careers could span sites when the games are from one', () => {
    const games = [on('c', 1, 1200), on('c', 2, 1210), on('c', 3, 1190)];
    const R = stats(games, null, pool).rating!;
    expect(R).toEqual(stats(games).rating);
    expect('site' in R).toBe(false);
  });

  it('leaves the rest of the numbers alone: only the rating is one site’s', () => {
    const games = [on('l', 1, 1900), on('c', 2, 1200), on('c', 3, 1210)];
    const pooled = stats(games, null, pool);
    const plain = stats(games);
    expect({ ...pooled, rating: null }).toEqual({ ...plain, rating: null });
  });
});

describe('the pool of a game read from a PGN file', () => {
  it.each([
    ['https://www.chess.com/game/live/123', 'chess.com'],
    ['http://chess.com/game/daily/1', 'chess.com'],
    ['https://WWW.Chess.com/game/live/1', 'chess.com'],
    ['https://lichess.org/abcdEFGH', 'Lichess'],
    ['https://en.lichess.org/abcdEFGH', 'Lichess'],
    ['https://chess.com.example/game/1', 'file'],
    ['https://notchess.com/game/1', 'file'],
    ['https://lichess.org.example/abc', 'file'],
    ['https://example.com/?from=https://lichess.org/abc', 'file'],
    ['www.chess.com/game/live/1', 'file'],
    ['file:0123456789abcdef#12', 'file'],
    ['', 'file'],
  ])('of a game at "%s" is %s', (u, want) => {
    expect(filePool(u)).toBe(want);
  });
});
