// The career's records and counts (src/core/records.ts): each record on games written by hand,
// then every record of the fixture careers against a plain count of its own, in three time zones.

import { describe, expect, it } from 'vitest';
import { sessions } from '../../../src/core/sessions.ts';
import {
  began,
  career,
  dateOf,
  localDay,
  localTime,
  moves,
  weekday,
  type Tz,
} from '../../../src/core/records.ts';
import type { GameRecord } from '../../../src/core/types.ts';
import { download, loadNew, standardPlayer } from '../../support/archives.ts';
import { record } from '../../support/records.ts';

const UTC: Tz = () => 0;
const DAY = 86400;
const HOUR = 3600;
/** Midnight UTC at the start of Monday 4 March 2024, in seconds. */
const MON = Date.UTC(2024, 2, 4) / 1000;
const DAY0 = MON / DAY;

/** Games one after another, a minute apart, with these results: 1 a win, 0 a loss, 0.5 a draw. */
const played = (results: number[], from = MON + 12 * HOUR): GameRecord[] =>
  results.map((r, i) =>
    record({ r: r as GameRecord['r'], t: from + i * 600, s: from + i * 600 - 300, u: `g${100 + i}` }),
  );

describe('dates and times', () => {
  it('turns a moment into local time and a local day', () => {
    const t = Date.UTC(2024, 2, 4, 23, 30) / 1000;
    expect(localDay(t, UTC)).toBe(DAY0);
    // An hour ahead of UTC, 23:30 is already the next day.
    expect(localDay(t, () => 60)).toBe(DAY0 + 1);
    // Five hours behind, 03:30 is still the day before.
    expect(localDay(t - 20 * HOUR, () => -300)).toBe(DAY0 - 1);
    expect(localTime(t, () => -300)).toBe(t - 5 * HOUR);
  });

  it('turns a day back into a date, and knows the day of the week', () => {
    expect(dateOf(DAY0)).toEqual([2024, 2, 4]);
    expect(dateOf(DAY0 - 4)).toEqual([2024, 1, 29]);
    expect(weekday(DAY0)).toBe(0);
    expect(weekday(DAY0 + 6)).toBe(6);
    // 1 January 1970 was a Thursday, and the day before it a Wednesday.
    expect(weekday(0)).toBe(3);
    expect(weekday(-1)).toBe(2);
  });

  it('takes a game as begun when it ended if the archive gives no start, and counts moves from plies', () => {
    expect(began(record({ s: 0, t: 500 }))).toBe(500);
    expect(began(record({ s: 400, t: 500 }))).toBe(400);
    expect([0, 1, 2, 3, 41].map(moves)).toEqual([0, 1, 1, 2, 21]);
  });
});

describe('streaks', () => {
  const results = [1, 1, 0, 1, 1, 1, 0.5, 0, 0, 1];

  it('finds the longest run of wins, of losses, and of games without a loss', () => {
    const r = career(played(results), [], UTC, null).records;
    expect(r.win).toEqual({ n: 3, i0: 3, i1: 5 });
    expect(r.loss).toEqual({ n: 2, i0: 7, i1: 8 });
    // A draw does not end a run without a loss.
    expect(r.unbeaten).toEqual({ n: 4, i0: 3, i1: 6 });
  });

  it('counts the runs of each length', () => {
    const c = career(played(results), [], UTC, null);
    expect(c.runs.win).toEqual([0, 1, 1, 1]);
    expect(c.runs.loss).toEqual([0, 1, 1]);
  });

  it('keeps the first of two runs of the same length, as a record stands until it is beaten', () => {
    const r = career(played([1, 1, 0, 1, 1, 0, 0, 1, 0, 0]), [], UTC, null).records;
    expect(r.win).toEqual({ n: 2, i0: 0, i1: 1 });
    expect(r.loss).toEqual({ n: 2, i0: 5, i1: 6 });
  });

  it('has none where there is none', () => {
    const r = career(played([0.5, 0.5]), [], UTC, null).records;
    expect(r.win).toBeNull();
    expect(r.loss).toBeNull();
    expect(r.unbeaten).toEqual({ n: 2, i0: 0, i1: 1 });
    expect(career(played([0]), [], UTC, null).records.unbeaten).toBeNull();
  });

  it('reads the games in the order they ended, whatever order they come in', () => {
    const games = played(results);
    const shuffled = [
      games[5],
      games[0],
      games[9],
      games[2],
      games[7],
      games[1],
      games[4],
      games[8],
      games[3],
      games[6],
    ];
    const c = career(shuffled, [], UTC, null);
    expect(c.games.map((g) => g.u)).toEqual(games.map((g) => g.u));
    expect(c.records.win).toEqual({ n: 3, i0: 3, i1: 5 });
  });

  it('puts two games that ended at the same second in the order of their addresses', () => {
    const a = record({ u: 'b', t: MON, r: 1 });
    const b = record({ u: 'a', t: MON, r: 0 });
    expect(career([a, b], [], UTC, null).games.map((g) => g.u)).toEqual(['a', 'b']);
  });
});

describe('days', () => {
  const on = (day: number, hour: number, fields: Partial<GameRecord> = {}): GameRecord =>
    record({ t: (DAY0 + day) * DAY + hour * HOUR, s: (DAY0 + day) * DAY + hour * HOUR - 300, ...fields });

  it('counts the games of each local day, and finds the busiest day and the most days in a row', () => {
    const games = [on(0, 10), on(1, 9), on(1, 10), on(2, 8), on(5, 8), on(5, 9), on(5, 10), on(6, 7)];
    const c = career(games, [], UTC, null);
    expect([...c.days.keys()]).toEqual([DAY0, DAY0 + 1, DAY0 + 2, DAY0 + 5, DAY0 + 6]);
    expect(c.days.get(DAY0 + 1)!.n).toBe(2);
    expect(c.records.busiest!.day).toBe(DAY0 + 5);
    expect(c.records.busiest!.a.n).toBe(3);
    expect(c.records.daysInARow).toEqual({ n: 3, from: DAY0, to: DAY0 + 2 });
  });

  it('keeps the first of two equal records', () => {
    const c = career([on(0, 10), on(0, 11), on(3, 10), on(3, 11), on(4, 10)], [], UTC, null);
    expect(c.records.busiest!.day).toBe(DAY0);
    expect(c.records.daysInARow).toEqual({ n: 2, from: DAY0 + 3, to: DAY0 + 4 });
  });

  it("files a game under the visitor's own day", () => {
    // 23:30 UTC on Monday is Tuesday an hour ahead, and so joins Tuesday's game.
    const games = [on(0, 23.5), on(1, 12)];
    expect(career(games, [], UTC, null).records.busiest!.day).toBe(DAY0);
    const ahead = career(games, [], () => 60, null);
    expect([...ahead.days.keys()]).toEqual([DAY0 + 1]);
    expect(ahead.records.busiest).toMatchObject({ day: DAY0 + 1, a: { n: 2 } });
  });

  it('finds the longest break between one game ending and the next starting, of a day or more', () => {
    const games = [on(0, 10), on(1, 9.9), on(4, 10, { s: (DAY0 + 4) * DAY + 9 * HOUR }), on(4, 11)];
    const r = career(games, [], UTC, null).records;
    expect(r.gap).toEqual({ i0: 1, i1: 2, secs: 3 * DAY - 0.9 * HOUR });
    // Less than a day apart is not a break.
    expect(career([on(0, 10), on(0, 20), on(1, 9)], [], UTC, null).records.gap).toBeNull();
  });
});

describe('when the games were played', () => {
  it('counts live games by the local day of the week and hour they began, and leaves daily games out', () => {
    const games = [
      // Monday 09:40 to 09:50, Monday 09:59 to 10:20, Sunday 23:10 UTC, and a daily game.
      record({ s: MON + 9 * HOUR + 2400, t: MON + 9 * HOUR + 3000 }),
      record({ s: MON + 9 * HOUR + 3540, t: MON + 10 * HOUR + 1200 }),
      record({ s: MON + 6 * DAY + 23 * HOUR + 600, t: MON + 6 * DAY + 23 * HOUR + 1200 }),
      record({ k: 'daily', s: MON + 3 * HOUR, t: MON + 2 * DAY }),
    ];
    const c = career(games, [], UTC, null);
    expect(c.weekN).toBe(3);
    expect(c.week[9]).toBe(2);
    expect(c.week[6 * 24 + 23]).toBe(1);
    expect(c.week.reduce((a, b) => a + b, 0)).toBe(3);
    // Two hours ahead, Sunday 23:10 is Monday 01:10.
    const ahead = career(games, [], () => 120, null);
    expect(ahead.week[1]).toBe(1);
    expect(ahead.week[11]).toBe(2);
  });

  it('uses the end of a game that has no start time', () => {
    const c = career([record({ s: 0, t: MON + 14 * HOUR + 5 })], [], UTC, null);
    expect(c.week[14]).toBe(1);
  });

  it('adds up the time at the board of live games whose start is known and that took under 12 hours', () => {
    const games = [
      record({ s: MON, t: MON + 600 }),
      record({ s: MON + HOUR, t: MON + HOUR + 900 }),
      record({ s: 0, t: MON + 2 * HOUR }),
      record({ k: 'daily', s: MON, t: MON + DAY }),
      record({ s: MON, t: MON + 13 * HOUR }),
    ];
    expect(career(games, [], UTC, null).records.hours).toEqual({ secs: 1500, n: 2 });
    expect(career([record({ s: 0 })], [], UTC, null).records.hours).toBeNull();
  });

  it('finds the sitting with the most games, measuring each gap as sessions.ts does', () => {
    const at = (start: number, end: number, fields: Partial<GameRecord> = {}): GameRecord =>
      record({ s: MON + start, t: MON + end, ...fields });
    const games = [
      // A sitting of three games, from 0:00 to 0:40.
      at(0, 600),
      at(900, 1500, { r: 0 }),
      at(2000, 2400, { r: 0.5 }),
      // More than half an hour after the last one ended: a sitting of four, from 2:00 to 3:00.
      at(7200, 7800),
      at(8000, 8600),
      at(9000, 9600),
      at(10200, 10800),
      // A daily game in the middle of it is not part of it.
      at(7300, 7400, { k: 'daily' }),
    ];
    const s = career(games, [], UTC, null).records.sitting!;
    expect(s.at).toEqual([4, 5, 6, 7]);
    expect(s.a).toEqual({ n: 4, w: 4, d: 0, l: 0 });
    expect(s.secs).toBe(3600);
    expect(career(games, [], UTC, null).records.sitting!.at.length).toBe(maxSitting(games));
  });

  it('measures a gap from the end of the game begun before, not from the latest end so far', () => {
    // A long game, a short one begun during it, and one begun 31 minutes after the short one ended.
    const games = [
      record({ s: MON, t: MON + 3000, u: 'long' }),
      record({ s: MON + 100, t: MON + 200, u: 'short' }),
      record({ s: MON + 200 + 1860, t: MON + 2400, u: 'next' }),
    ];
    const s = career(games, [], UTC, null).records.sitting!;
    expect(s.at.length).toBe(2);
    expect(maxSitting(games)).toBe(2);
  });
});

/** The most games in one sitting, as sessions.ts numbers them. */
const maxSitting = (games: readonly GameRecord[]): number =>
  Math.max(0, ...sessions(games).games.map((g) => g.sn));

describe('single games', () => {
  it('finds the biggest upset: a win against the highest rating above the player', () => {
    const games = [
      record({ r: 1, me: 1200, op: 1400 }),
      record({ r: 1, me: 1300, op: 1600 }),
      record({ r: 0, me: 1300, op: 2000 }),
      record({ r: 1, me: 0, op: 2500 }),
      record({ r: 1, me: 1700, op: 1600 }),
    ];
    expect(career(games, [], UTC, null).records.upset).toEqual({ i: 1, gap: 300 });
    expect(career([games[2], games[4]], [], UTC, null).records.upset).toBeNull();
  });

  it('finds the quickest win by checkmate and the longest game', () => {
    const games = [
      record({ r: 1, m: 'checkmated', n: 40 }),
      record({ r: 1, m: 'checkmated', n: 25 }),
      record({ r: 0, m: 'checkmated', n: 10 }),
      record({ r: 1, m: 'resigned', n: 8 }),
      record({ r: 0.5, m: 'repetition', n: 151 }),
      record({ r: 1, m: 'checkmated', n: 0 }),
    ];
    const r = career(games, [], UTC, null).records;
    expect(r.mate).toEqual({ i: 1, moves: 13 });
    expect(r.longest).toEqual({ i: 4, moves: 76 });
  });

  it('finds the peak of the time class it is given, or of the one played most', () => {
    const games = [
      record({ k: 'blitz', me: 1500 }),
      record({ k: 'rapid', me: 1700 }),
      record({ k: 'blitz', me: 1550 }),
      record({ k: 'blitz', me: 1520 }),
    ];
    expect(career(games, [], UTC, 'rapid').records.peak).toEqual({ k: 'rapid', v: 1700, i: 1 });
    expect(career(games, [], UTC, null).records.peak).toEqual({ k: 'blitz', v: 1550, i: 2 });
    expect(career(games, [], UTC, 'bullet').records.peak).toBeNull();
  });
});

describe('rating', () => {
  let minute = 0;
  /** A game on a day, a minute after the one before. */
  const day = (d: number, me: number, fields: Partial<GameRecord> = {}): GameRecord =>
    record({ t: (DAY0 + d) * DAY + 12 * HOUR + ++minute * 60, me, ...fields });

  it('finds the best and the worst day from the change each rated game made', () => {
    const games = [
      day(0, 1200),
      day(0, 1210),
      day(1, 1230),
      day(1, 1250),
      day(2, 1200),
      day(2, 1190),
      // An unrated game moves nothing, and a game of another class counts for its own class.
      day(2, 1190, { ra: false }),
      day(2, 900, { k: 'rapid' }),
      day(2, 905, { k: 'rapid' }),
    ];
    const r = career(games, games, UTC, null).records;
    expect(r.bestDay).toEqual({ k: 'blitz', day: DAY0 + 1, delta: 40, n: 2 });
    expect(r.worstDay).toEqual({ k: 'blitz', day: DAY0 + 2, delta: -60, n: 2 });
  });

  it('works out each change from the game before in all the games, not only those shown', () => {
    const games = [day(0, 1200), day(1, 1180), day(2, 1215)];
    const shown = games.slice(1);
    expect(career(shown, games, UTC, null).records.worstDay).toMatchObject({ day: DAY0 + 1, delta: -20 });
    // Without the games that were filtered out, the first game shown has nothing to be measured from.
    expect(career(shown, shown, UTC, null).records.worstDay).toBeNull();
  });

  it('finds the biggest climb from a low to a later high in one time class', () => {
    // A low in another class is not a low of this one.
    const games = (
      [
        [1200, 'blitz'],
        [1100, 'blitz'],
        [500, 'rapid'],
        [1300, 'blitz'],
        [1250, 'blitz'],
        [1400, 'blitz'],
      ] as const
    ).map(([me, k]) => day(3, me, { k }));
    expect(career(games, games, UTC, null).records.climb).toEqual({ k: 'blitz', i0: 1, i1: 5, gain: 300 });
    expect(career([record({ me: 1300 }), record({ me: 1200 })], [], UTC, null).records.climb).toBeNull();
  });
});

describe('years', () => {
  it('counts each local year: games, days played, and the peak of the class played most', () => {
    const y23 = Date.UTC(2023, 11, 31, 23, 30) / 1000;
    const games = [
      record({ t: y23 - 2 * DAY, me: 1300, k: 'rapid' }),
      record({ t: y23 - DAY, me: 1250, k: 'blitz' }),
      record({ t: y23 - DAY + 60, me: 1280, k: 'blitz' }),
      record({ t: y23 - DAY + 120, me: 1260, k: 'blitz' }),
      record({ t: y23, me: 1400, k: 'rapid', r: 0 }),
      record({ t: y23 + 2 * DAY, me: 0, k: 'daily', r: 0.5 }),
    ];
    const c = career(games, [], UTC, null);
    // Blitz was played most in 2023, so its peak is the year's, though rapid's was higher.
    expect(c.years).toEqual([
      { y: 2023, a: { n: 5, w: 4, d: 0, l: 1 }, days: 3, peak: { k: 'blitz', v: 1280 } },
      { y: 2024, a: { n: 1, w: 0, d: 1, l: 0 }, days: 1, peak: null },
    ]);
    // An hour ahead, the last game of 2023 is played in 2024.
    expect(career(games, [], () => 60, null).years.map((y) => [y.y, y.a.n])).toEqual([
      [2023, 4],
      [2024, 2],
    ]);
  });
});

describe('a career with no games', () => {
  it('has no records and no counts', () => {
    const c = career([], [], UTC, null);
    expect(c.games).toEqual([]);
    expect(c.all.n).toBe(0);
    expect(c.years).toEqual([]);
    expect(c.weekN).toBe(0);
    expect(Object.values(c.records).every((v) => v === null)).toBe(true);
  });
});

// ---------- the fixture careers, against plain counts ----------

/** Each record worked out again, the long way, without anything from records.ts but the order. */
function plainly(shown: GameRecord[], every: GameRecord[], tz: Tz, main: string | null) {
  const order = (a: GameRecord, b: GameRecord): number => a.t - b.t || (a.u < b.u ? -1 : a.u > b.u ? 1 : 0);
  const G = [...shown].sort(order);
  const dayOfT = (t: number): number => {
    const d = new Date((t + tz(t) * 60) * 1000);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 86400000;
  };
  const longest = (keep: (g: GameRecord) => boolean): number => {
    let best = 0;
    let run = 0;
    for (const g of G) {
      run = keep(g) ? run + 1 : 0;
      best = Math.max(best, run);
    }
    return best;
  };
  const perDay = new Map<number, number>();
  for (const g of G) perDay.set(dayOfT(g.t), (perDay.get(dayOfT(g.t)) ?? 0) + 1);
  const days = [...perDay.keys()].sort((a, b) => a - b);
  let inARow = 0;
  for (let i = 0, run = 0; i < days.length; i++) {
    run = i && days[i] === days[i - 1] + 1 ? run + 1 : 1;
    inARow = Math.max(inARow, run);
  }
  const prev = new Map<string, number>();
  const last = new Map<string, number>();
  for (const g of [...every].sort(order)) {
    if (g.me > 0) {
      if (last.has(g.k)) prev.set(g.u, last.get(g.k)!);
      last.set(g.k, g.me);
    }
  }
  const delta = new Map<string, number>();
  for (const g of G) {
    if (!g.ra || !(g.me > 0) || !prev.has(g.u)) continue;
    const key = `${dayOfT(g.t)}|${g.k}`;
    delta.set(key, (delta.get(key) ?? 0) + g.me - prev.get(g.u)!);
  }
  let climb = 0;
  for (let j = 0; j < G.length; j++)
    for (let i = 0; i < j; i++)
      if (G[i].k === G[j].k && G[i].me > 0 && G[j].me > 0) climb = Math.max(climb, G[j].me - G[i].me);
  let gap = 0;
  for (let i = 1; i < G.length; i++) gap = Math.max(gap, (G[i].s || G[i].t) - G[i - 1].t);
  const wins = G.filter((g) => g.r === 1);
  const timed = G.filter((g) => g.k !== 'daily' && g.s > 0 && g.t > g.s && g.t - g.s <= 12 * 3600);
  const mainK =
    main ??
    [...new Set(G.map((g) => g.k))].sort(
      (a, b) =>
        G.filter((g) => g.k === b).length - G.filter((g) => g.k === a).length ||
        G.findIndex((g) => g.k === a) - G.findIndex((g) => g.k === b),
    )[0];
  const week = new Array<number>(168).fill(0);
  for (const g of G.filter((x) => x.k !== 'daily')) {
    const d = new Date(((g.s || g.t) + tz(g.s || g.t) * 60) * 1000);
    week[((d.getUTCDay() + 6) % 7) * 24 + d.getUTCHours()]++;
  }
  return {
    win: longest((g) => g.r === 1),
    loss: longest((g) => g.r === 0),
    unbeaten: longest((g) => g.r !== 0),
    busiest: Math.max(...perDay.values()),
    inARow,
    upset: Math.max(0, ...wins.filter((g) => g.me > 0 && g.op > g.me).map((g) => g.op - g.me)),
    mate: Math.min(Infinity, ...wins.filter((g) => g.m === 'checkmated' && g.n > 0).map((g) => moves(g.n))),
    longest: Math.max(...G.map((g) => moves(g.n))),
    best: Math.max(0, ...delta.values()),
    worst: Math.min(0, ...delta.values()),
    climb,
    gap: gap >= DAY ? gap : 0,
    hours: timed.reduce((a, g) => a + g.t - g.s, 0),
    peak: Math.max(0, ...G.filter((g) => g.k === mainK && g.me > 0).map((g) => g.me)),
    sitting: maxSitting(G),
    week,
    years: [...new Set(G.map((g) => new Date(dayOfT(g.t) * 86400000).getUTCFullYear()))].length,
  };
}

describe.each([300, 3000] as const)('the %s-game fixture', (size) => {
  const all = loadNew(download(standardPlayer(size))).games;

  it.each([
    ['in UTC', 0],
    ['five hours behind', -300],
    ['five and a half hours ahead', 330],
  ])('has the records a plain count finds, %s', (_where, minutes) => {
    const tz: Tz = () => minutes;
    for (const [shown, main] of [
      [all, null],
      [all.filter((g) => g.k === 'blitz'), 'blitz'],
      [all.filter((g) => g.c === 'b' && g.ra), null],
    ] as const) {
      const c = career(shown, all, tz, main);
      const r = c.records;
      const p = plainly([...shown], all, tz, main);
      expect(r.win?.n ?? 0).toBe(p.win);
      expect(r.loss?.n ?? 0).toBe(p.loss);
      expect(r.unbeaten?.n ?? 0).toBe(p.unbeaten);
      expect(r.busiest?.a.n ?? 0).toBe(p.busiest);
      expect(r.daysInARow?.n ?? 0).toBe(p.inARow);
      expect(r.upset?.gap ?? 0).toBe(p.upset);
      expect(r.mate?.moves ?? Infinity).toBe(p.mate);
      expect(r.longest?.moves).toBe(p.longest);
      expect(r.bestDay?.delta ?? 0).toBe(p.best);
      expect(r.worstDay?.delta ?? 0).toBe(p.worst);
      expect(r.climb?.gain ?? 0).toBe(p.climb);
      expect(r.gap?.secs ?? 0).toBe(p.gap);
      expect(r.hours?.secs ?? 0).toBe(p.hours);
      expect(r.peak?.v ?? 0).toBe(p.peak);
      expect(r.sitting?.at.length ?? 0).toBe(p.sitting);
      expect(c.week).toEqual(p.week);
      expect(c.years).toHaveLength(p.years);
      // Each run is where it says it is, and every win and loss is in exactly one run.
      for (const [run, res] of [
        [r.win, 1],
        [r.loss, 0],
      ] as const) {
        if (!run) continue;
        expect(c.games.slice(run.i0, run.i1 + 1).every((g) => g.r === res)).toBe(true);
        expect(c.games[run.i0 - 1]?.r === res).toBe(false);
        expect(c.games[run.i1 + 1]?.r === res).toBe(false);
      }
      const total = (runs: number[]): number => runs.reduce((a, n, len) => a + n * len, 0);
      expect(total(c.runs.win)).toBe(c.all.w);
      expect(total(c.runs.loss)).toBe(c.all.l);
      expect([...c.days.values()].reduce((a, d) => a + d.n, 0)).toBe(shown.length);
    }
  });
});
