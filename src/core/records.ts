// A career's records and the counts the career section draws: streaks, the biggest upset, the
// busiest day, days played, and when the games were played. Counts and records are facts about
// the games, so none of this goes through the evidence rules (docs/PRODUCT.md).
//
// Pure. The visitor's time zone comes in as an argument, because a day played is the visitor's
// day, and the machine that runs a test may be anywhere.

import { add, agg } from './agg.ts';
import { SESSION_GAP } from './sessions.ts';
import type { Agg, GameRecord } from './types.ts';

/** Minutes to add to UTC to get local time, at a moment given in seconds since 1970. */
export type Tz = (t: number) => number;

const DAY = 86400;

/** Local time, in seconds since 1970, of a moment given in seconds since 1970. */
export const localTime = (t: number, tz: Tz): number => t + tz(t) * 60;

/** The local day of a moment: whole days since 1 January 1970, in local time. */
export const localDay = (t: number, tz: Tz): number => Math.floor(localTime(t, tz) / DAY);

/** The local calendar date of a day number: [year, month from 0, day of the month]. */
export function dateOf(day: number): [number, number, number] {
  const d = new Date(day * DAY * 1000);
  return [d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()];
}

/** Day of the week of a day number, from 0 for Monday to 6 for Sunday. 1 January 1970 was a Thursday. */
export const weekday = (day: number): number => (((day + 3) % 7) + 7) % 7;

/** When a game began: its start time when the archive gives one, its end time when not. */
export const began = (g: GameRecord): number => g.s || g.t;

/** Moves from plies: a move is White's ply and Black's reply. */
export const moves = (plies: number): number => Math.ceil(plies / 2);

/** A run of games in a row, as places in `Career.games`, from `i0` to `i1` inclusive. */
export interface Run {
  n: number;
  i0: number;
  i1: number;
}

export interface Records {
  /** The longest run of wins. A draw or a loss ends it. */
  win: Run | null;
  /** The longest run of losses. A draw or a win ends it. */
  loss: Run | null;
  /** The longest run without a loss. Only a loss ends it. */
  unbeaten: Run | null;
  /** The most local days in a row with at least one game: their count and the first and last day. */
  daysInARow: { n: number; from: number; to: number } | null;
  /**
   * The win against the opponent rated furthest above the player, both ratings as recorded after
   * the game. Only wins against a higher rating count.
   */
  upset: { i: number; gap: number } | null;
  /** The win by checkmate in the fewest moves. */
  mate: { i: number; moves: number } | null;
  /** The game with the most moves. */
  longest: { i: number; moves: number } | null;
  /** The local day with the most games. */
  busiest: { day: number; a: Agg } | null;
  /**
   * The sitting with the most games: live games with no more than 30 minutes between one ending
   * and the next starting, as sessions.ts counts them, among the games shown.
   */
  sitting: { at: number[]; a: Agg; secs: number } | null;
  /** The local day, and time class, whose rated games gained the most rating points. */
  bestDay: RatingDay | null;
  /** The local day, and time class, whose rated games lost the most rating points. */
  worstDay: RatingDay | null;
  /** The biggest rise of one time class's rating from a low to a later high. */
  climb: { k: string; i0: number; i1: number; gain: number } | null;
  /** The longest time between one game ending and the next starting: the games either side. */
  gap: { i0: number; i1: number; secs: number } | null;
  /** Time at the board: live games whose start time is known, and how long they took altogether. */
  hours: { secs: number; n: number } | null;
  /** The highest rating in the main time class, and the game it came after. */
  peak: { k: string; v: number; i: number } | null;
}

export interface RatingDay {
  k: string;
  day: number;
  /** Rating points won or lost in the day's rated games of that class. */
  delta: number;
  /** Those games. */
  n: number;
}

export interface Year {
  y: number;
  a: Agg;
  /** Days with at least one game. */
  days: number;
  /** The year's highest rating in the time class it played most, or null when no game had a rating. */
  peak: { k: string; v: number } | null;
}

export interface Career {
  /** The games, in the order they ended. Every place below is a place in this list. */
  games: GameRecord[];
  all: Agg;
  /** Each local day with games, and its games. */
  days: Map<number, Agg>;
  records: Records;
  /** How many runs of wins, and of losses, there were of each length. `[3]` is runs of exactly three. */
  runs: { win: number[]; loss: number[] };
  years: Year[];
  /** Live games by local day of the week and hour they began: `[weekday * 24 + hour]`, Monday first. */
  week: number[];
  /** Live games counted in `week`. */
  weekN: number;
}

/** The order games are read in: when they ended, then their address, so that the order never depends on the input's. */
const byEnd = (a: GameRecord, b: GameRecord): number => a.t - b.t || (a.u < b.u ? -1 : a.u > b.u ? 1 : 0);

/** The longest run of games that `keep` accepts. On a tie the first run stands, as a record does. */
function longestRun(games: readonly GameRecord[], keep: (g: GameRecord) => boolean): Run | null {
  let best: Run | null = null;
  let start = -1;
  for (let i = 0; i <= games.length; i++) {
    if (i < games.length && keep(games[i])) {
      if (start < 0) start = i;
      continue;
    }
    if (start >= 0 && (!best || i - start > best.n)) best = { n: i - start, i0: start, i1: i - 1 };
    start = -1;
  }
  return best;
}

/** How many runs of each length `keep` makes. */
function runLengths(games: readonly GameRecord[], keep: (g: GameRecord) => boolean): number[] {
  const out: number[] = [];
  let len = 0;
  for (let i = 0; i <= games.length; i++) {
    if (i < games.length && keep(games[i])) {
      len++;
      continue;
    }
    if (len) {
      while (out.length <= len) out.push(0);
      out[len]++;
    }
    len = 0;
  }
  return out;
}

/**
 * The career's records and counts.
 *
 * `shown` is the games the filters keep, in any order. `every` is all of the player's games: a
 * rating change is worked out from the game before in the same time class, which the filters may
 * have left out. `main` is the time class whose peak is shown, as the rating card chooses it.
 */
export function career(
  shown: readonly GameRecord[],
  every: readonly GameRecord[],
  tz: Tz,
  main: string | null,
): Career {
  const games = [...shown].sort(byEnd);
  const all = agg();
  const days = new Map<number, Agg>();
  const week = new Array<number>(7 * 24).fill(0);
  let weekN = 0;
  const dayOf: number[] = [];
  for (const g of games) {
    add(all, g);
    const d = localDay(g.t, tz);
    dayOf.push(d);
    let a = days.get(d);
    if (!a) days.set(d, (a = agg()));
    add(a, g);
    if (g.k !== 'daily') {
      const b = localTime(began(g), tz);
      const bd = Math.floor(b / DAY);
      week[weekday(bd) * 24 + Math.floor((b - bd * DAY) / 3600)]++;
      weekN++;
    }
  }

  // The rating each game started from: the rating after the game before it in the same time class.
  const before = new Map<string, number>();
  const last = new Map<string, number>();
  for (const g of [...every].sort(byEnd)) {
    if (!(g.me > 0)) continue;
    const prev = last.get(g.k);
    if (prev !== undefined) before.set(g.u, prev);
    last.set(g.k, g.me);
  }

  return {
    games,
    all,
    days,
    records: records(games, dayOf, days, before, main),
    runs: { win: runLengths(games, (g) => g.r === 1), loss: runLengths(games, (g) => g.r === 0) },
    years: years(games, dayOf),
    week,
    weekN,
  };
}

function records(
  games: readonly GameRecord[],
  dayOf: readonly number[],
  days: ReadonlyMap<number, Agg>,
  before: ReadonlyMap<string, number>,
  main: string | null,
): Records {
  let upset: Records['upset'] = null;
  let mate: Records['mate'] = null;
  let longest: Records['longest'] = null;
  let gap: Records['gap'] = null;
  let secs = 0;
  let timed = 0;
  let peak: Records['peak'] = null;
  const dayDelta = new Map<string, RatingDay>();
  const low = new Map<string, { v: number; i: number }>();
  let climb: Records['climb'] = null;
  const mainK = main ?? topClass(games);

  games.forEach((g, i) => {
    if (g.r === 1 && g.me > 0 && g.op > g.me && (!upset || g.op - g.me > upset.gap))
      upset = { i, gap: g.op - g.me };
    if (g.r === 1 && g.m === 'checkmated' && g.n > 0 && (!mate || moves(g.n) < mate.moves))
      mate = { i, moves: moves(g.n) };
    if (g.n > 0 && (!longest || moves(g.n) > longest.moves)) longest = { i, moves: moves(g.n) };
    if (i > 0) {
      const wait = began(g) - games[i - 1].t;
      if (wait >= DAY && (!gap || wait > gap.secs)) gap = { i0: i - 1, i1: i, secs: wait };
    }
    if (g.k !== 'daily' && g.s > 0 && g.t > g.s && g.t - g.s <= 12 * 3600) {
      secs += g.t - g.s;
      timed++;
    }
    if (g.me > 0) {
      if (g.k === mainK && (!peak || g.me > peak.v)) peak = { k: g.k, v: g.me, i };
      const lo = low.get(g.k);
      if (!lo || g.me < lo.v) low.set(g.k, { v: g.me, i });
      else if (g.me - lo.v > 0 && (!climb || g.me - lo.v > climb.gain))
        climb = { k: g.k, i0: lo.i, i1: i, gain: g.me - lo.v };
    }
    const from = before.get(g.u);
    if (g.ra && g.me > 0 && from !== undefined) {
      const key = `${dayOf[i]}|${g.k}`;
      let rd = dayDelta.get(key);
      if (!rd) dayDelta.set(key, (rd = { k: g.k, day: dayOf[i], delta: 0, n: 0 }));
      rd.delta += g.me - from;
      rd.n++;
    }
  });

  let bestDay: RatingDay | null = null;
  let worstDay: RatingDay | null = null;
  for (const rd of dayDelta.values()) {
    if (
      rd.delta > 0 &&
      (!bestDay || rd.delta > bestDay.delta || (rd.delta === bestDay.delta && rd.day < bestDay.day))
    )
      bestDay = rd;
    if (
      rd.delta < 0 &&
      (!worstDay || rd.delta < worstDay.delta || (rd.delta === worstDay.delta && rd.day < worstDay.day))
    )
      worstDay = rd;
  }

  let busiest: Records['busiest'] = null;
  let daysInARow: Records['daysInARow'] = null;
  let runFrom = 0;
  let prevDay = NaN;
  for (const [day, a] of [...days].sort((x, y) => x[0] - y[0])) {
    if (!busiest || a.n > busiest.a.n) busiest = { day, a };
    if (day !== prevDay + 1) runFrom = day;
    prevDay = day;
    if (!daysInARow || day - runFrom + 1 > daysInARow.n)
      daysInARow = { n: day - runFrom + 1, from: runFrom, to: day };
  }

  return {
    win: longestRun(games, (g) => g.r === 1),
    loss: longestRun(games, (g) => g.r === 0),
    unbeaten: longestRun(games, (g) => g.r !== 0),
    daysInARow,
    upset,
    mate,
    longest,
    busiest,
    sitting: longestSitting(games),
    bestDay,
    worstDay,
    climb,
    gap,
    hours: timed ? { secs, n: timed } : null,
    peak,
  };
}

/** The time class with the most games. On a tie, the one whose first game came first. */
function topClass(games: readonly GameRecord[]): string | null {
  const n = new Map<string, number>();
  for (const g of games) n.set(g.k, (n.get(g.k) ?? 0) + 1);
  let top: string | null = null;
  for (const [k, v] of n) if (top === null || v > n.get(top)!) top = k;
  return top;
}

/** The sitting with the most games, as places in `games`. On a tie the first stands. */
function longestSitting(games: readonly GameRecord[]): Records['sitting'] {
  const live = games
    .map((g, i) => ({ g, i }))
    .filter((x) => x.g.k !== 'daily')
    .sort((a, b) => began(a.g) - began(b.g) || a.i - b.i);
  let best: Records['sitting'] = null;
  // `last` is when the game before ended, which is what sessions.ts measures the gap from. `to` is
  // when the sitting's last game to end ended.
  let cur: { at: number[]; a: Agg; from: number; to: number; last: number } | null = null;
  const close = (): void => {
    if (cur && (!best || cur.at.length > best.at.length))
      best = { at: cur.at.sort((a, b) => a - b), a: cur.a, secs: cur.to - cur.from };
  };
  for (const { g, i } of live) {
    if (!cur || began(g) - cur.last > SESSION_GAP) {
      close();
      cur = { at: [], a: agg(), from: began(g), to: g.t, last: g.t };
    }
    cur.at.push(i);
    add(cur.a, g);
    cur.last = g.t;
    cur.to = Math.max(cur.to, g.t);
  }
  close();
  return best;
}

/** One row a local year: its games, the days it had games, and the peak of the class it played most. */
function years(games: readonly GameRecord[], dayOf: readonly number[]): Year[] {
  const out = new Map<number, { a: Agg; days: Set<number>; cls: Map<string, { n: number; peak: number }> }>();
  games.forEach((g, i) => {
    const y = dateOf(dayOf[i])[0];
    let row = out.get(y);
    if (!row) out.set(y, (row = { a: agg(), days: new Set(), cls: new Map() }));
    add(row.a, g);
    row.days.add(dayOf[i]);
    let c = row.cls.get(g.k);
    if (!c) row.cls.set(g.k, (c = { n: 0, peak: 0 }));
    c.n++;
    if (g.me > c.peak) c.peak = g.me;
  });
  return [...out]
    .sort((a, b) => a[0] - b[0])
    .map(([y, row]) => {
      let top: [string, { n: number; peak: number }] | null = null;
      for (const e of row.cls) if (!top || e[1].n > top[1].n) top = e;
      return {
        y,
        a: row.a,
        days: row.days.size,
        peak: top && top[1].peak > 0 ? { k: top[0], v: top[1].peak } : null,
      };
    });
}
