// A career's records and the counts the career section draws: streaks, the biggest upset, the
// busiest day, days played, and when the games were played. Counts and records are facts about
// the games, so none of this goes through the evidence rules (docs/PRODUCT.md).
//
// Pure. The visitor's time zone comes in as an argument, because a day played is the visitor's
// day, and the machine that runs a test may be anywhere.

import { add, agg } from './agg.ts';
import { sessions } from './sessions.ts';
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
   * The sitting with the most of the games shown, and at least two of them. A sitting is as
   * sessions.ts numbers them over all the games, as the "Sessions and streaks" card has it:
   * live games with no more than 30 minutes between one ending and the next starting. `from` is
   * when the first of the games shown began, and `secs` runs from then to the last one's end.
   */
  sitting: { at: number[]; a: Agg; from: number; secs: number } | null;
  /** The local day, and time class, whose rated games gained the most rating points. */
  bestDay: RatingDay | null;
  /** The local day, and time class, whose rated games lost the most rating points. */
  worstDay: RatingDay | null;
  /** The biggest rise of one time class's rating, on one site, from a low to a later high. */
  climb: { k: string; site: string; i0: number; i1: number; gain: number } | null;
  /**
   * The longest time with no game going: from the end of the game that ended last so far to the
   * start of the next game to begin, taken in the order the games began. A daily game still
   * going ends a break. `i0` is the game before, `i1` the game after. `secs` is measured on the
   * visitor's clock, so that a break's days are a calendar's across a change of the clocks, and
   * a break is a day or more of it.
   */
  gap: { i0: number; i1: number; secs: number } | null;
  /** Time at the board: live games whose start time is known, and how long they took altogether. */
  hours: { secs: number; n: number } | null;
  /** The highest rating in the main time class, and the game it came after. */
  peak: { k: string; site: string; v: number; i: number } | null;
}

export interface RatingDay {
  k: string;
  /** Whose rating it is, for a career on more than one site: see `Career.mixed`. */
  site: string;
  day: number;
  /** Rating points won or lost in the day's rated games of that class. */
  delta: number;
  /** Those games, as places in `Career.games`: the rated games whose rating before is known. */
  at: number[];
}

export interface Year {
  y: number;
  a: Agg;
  /** Days with at least one game. */
  days: number;
  /** The year's highest rating in the time class it played most, or null when no game had a rating. */
  peak: { k: string; site: string; v: number } | null;
}

export interface Career {
  /**
   * The games, in the order they ended. Every place below is a place in this list. A game with no
   * end time has no date, and is left out of everything here.
   */
  games: GameRecord[];
  /** Games the filters keep that have no end time, and so are left out. */
  undated: number;
  all: Agg;
  /** Each local day with games, and its games. */
  days: Map<number, Agg>;
  records: Records;
  /** How many runs of wins, and of losses, there were of each length. `[3]` is runs of exactly three. */
  runs: { win: number[]; loss: number[] };
  years: Year[];
  /**
   * Live games whose start time is known, by local day of the week and hour they began:
   * `[weekday * 24 + hour]`, Monday first.
   */
  week: number[];
  /** Live games counted in `week`. */
  weekN: number;
  /** The sites of the games shown, as `pool` names them, in the order of their first game. */
  sites: string[];
  /**
   * Whether the player's games are on more than one site. Each site rates on a scale of its own,
   * so then a rating is compared only with the same site's, and the records say whose it is.
   */
  mixed: boolean;
  /** The site of a game, as `pool` names it. */
  pool: (g: GameRecord) => string;
}

/** The order games are read in: when they ended, then their address, so that the order never depends on the input's. */
const byEnd = (a: GameRecord, b: GameRecord): number => a.t - b.t || (a.u < b.u ? -1 : a.u > b.u ? 1 : 0);

/** A game with no end time has no date: the archive's reader writes 0 for it. */
const dated = (g: GameRecord): boolean => g.t > 0;

/**
 * Which sitting each live game is in, numbered in the order the sittings began. The numbering is
 * sessions.ts's own, run on the same games, so a sitting here is the card's sitting.
 */
function sittingOf(every: readonly GameRecord[]): Map<GameRecord, number> {
  const numbered = sessions(every).games;
  // sessions.ts takes the live games in the order they began. Games that began at the same
  // moment are in one sitting, numbered in the order it took them, which an older browser's
  // sort may not keep: their numbers put them back in that order.
  const order = numbered
    .map((g, i) => ({ g, i }))
    .filter((x) => x.g.k !== 'daily')
    .sort((a, b) => (a.g.s || a.g.t) - (b.g.s || b.g.t) || a.g.sn - b.g.sn || a.i - b.i);
  const out = new Map<GameRecord, number>();
  let id = 0;
  for (const { g, i } of order) {
    if (g.sn === 1) id++;
    out.set(every[i], id);
  }
  return out;
}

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
 *
 * `pool` says where each game was played, as the report has it: its account's site, and for a
 * PGN file the site its address names (stats.ts's `filePool`). When the player's games are on
 * more than one site, a rating is compared only with the same site's in the same time class, and
 * `site` is the site of the rating card, whose peak is shown, when the card names one. Left out,
 * every game is on one site that goes unnamed.
 */
export function career(
  shown: readonly GameRecord[],
  every: readonly GameRecord[],
  tz: Tz,
  main: string | null,
  pool: (g: GameRecord) => string = () => '',
  site: string | null = null,
): Career {
  const games = shown.filter(dated).sort(byEnd);
  const mixed = new Set(every.map(pool)).size > 1;
  // What a rating is compared with: the same time class, on the same site.
  const scale = mixed ? (g: GameRecord): string => `${pool(g)}|${g.k}` : (g: GameRecord): string => g.k;
  const sites: string[] = [];
  const all = agg();
  const days = new Map<number, Agg>();
  const week = new Array<number>(7 * 24).fill(0);
  let weekN = 0;
  const dayOf: number[] = [];
  for (const g of games) {
    add(all, g);
    const at = pool(g);
    if (!sites.includes(at)) sites.push(at);
    const d = localDay(g.t, tz);
    dayOf.push(d);
    let a = days.get(d);
    if (!a) days.set(d, (a = agg()));
    add(a, g);
    if (g.k !== 'daily' && g.s > 0) {
      const b = localTime(g.s, tz);
      const bd = Math.floor(b / DAY);
      week[weekday(bd) * 24 + Math.floor((b - bd * DAY) / 3600)]++;
      weekN++;
    }
  }

  // The rating each game started from: the rating after the game before it in the same time
  // class, on the same site.
  const before = new Map<GameRecord, number>();
  const last = new Map<string, number>();
  for (const g of every.filter(dated).sort(byEnd)) {
    if (!(g.me > 0)) continue;
    const prev = last.get(scale(g));
    if (prev !== undefined) before.set(g, prev);
    last.set(scale(g), g.me);
  }

  const on: Scale = { scale, pool, mixed, site: mixed ? site : null };
  return {
    games,
    undated: shown.length - games.length,
    all,
    days,
    records: records(games, dayOf, days, before, main, sittingOf(every), tz, on),
    runs: { win: runLengths(games, (g) => g.r === 1), loss: runLengths(games, (g) => g.r === 0) },
    years: years(games, dayOf, on),
    week,
    weekN,
    sites,
    mixed,
    pool,
  };
}

/** How ratings are kept apart: by time class, and by site when there is more than one. */
interface Scale {
  /** What a rating is compared with: its time class, or its site and time class. */
  scale: (g: GameRecord) => string;
  pool: (g: GameRecord) => string;
  /** Whether the player's games are on more than one site. */
  mixed: boolean;
  /** The site whose peak is shown, when the rating card names one. */
  site: string | null;
}

function records(
  games: readonly GameRecord[],
  dayOf: readonly number[],
  days: ReadonlyMap<number, Agg>,
  before: ReadonlyMap<GameRecord, number>,
  main: string | null,
  sitting: ReadonlyMap<GameRecord, number>,
  tz: Tz,
  on: Scale,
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
  // The peak is one site's. With the games on more than one site and no site given, it is the
  // site's with the most games in that class that carry a rating, as the rating card chooses it.
  const peakSite = on.mixed
    ? (on.site ??
      topClass(
        games.filter((g) => g.k === mainK && g.me > 0),
        on.pool,
      ))
    : null;

  games.forEach((g, i) => {
    if (g.r === 1 && g.me > 0 && g.op > g.me && (!upset || g.op - g.me > upset.gap))
      upset = { i, gap: g.op - g.me };
    if (g.r === 1 && g.m === 'checkmated' && g.n > 0 && (!mate || moves(g.n) < mate.moves))
      mate = { i, moves: moves(g.n) };
    if (g.n > 0 && (!longest || moves(g.n) > longest.moves)) longest = { i, moves: moves(g.n) };
    if (g.k !== 'daily' && g.s > 0 && g.t > g.s && g.t - g.s <= 12 * 3600) {
      secs += g.t - g.s;
      timed++;
    }
    if (g.me > 0) {
      if (g.k === mainK && (!on.mixed || on.pool(g) === peakSite) && (!peak || g.me > peak.v))
        peak = { k: g.k, site: on.pool(g), v: g.me, i };
      const lo = low.get(on.scale(g));
      if (!lo || g.me < lo.v) low.set(on.scale(g), { v: g.me, i });
      else if (g.me - lo.v > 0 && (!climb || g.me - lo.v > climb.gain))
        climb = { k: g.k, site: on.pool(g), i0: lo.i, i1: i, gain: g.me - lo.v };
    }
    const from = before.get(g);
    if (g.ra && g.me > 0 && from !== undefined) {
      const key = `${dayOf[i]}|${on.scale(g)}`;
      let rd = dayDelta.get(key);
      if (!rd) dayDelta.set(key, (rd = { k: g.k, site: on.pool(g), day: dayOf[i], delta: 0, at: [] }));
      rd.delta += g.me - from;
      rd.at.push(i);
    }
  });

  // The longest break, the games taken in the order they began. The end that counts is the
  // latest so far, so a game still going when the next one began ends no break.
  const starts = Array.from(games, (_g, i) => i).sort((a, b) => began(games[a]) - began(games[b]) || a - b);
  let end = 0;
  let endAt = -1;
  for (const i of starts) {
    const g = games[i];
    if (endAt >= 0) {
      const wait = localTime(began(g), tz) - localTime(end, tz);
      if (wait >= DAY && (!gap || wait > gap.secs)) gap = { i0: endAt, i1: i, secs: wait };
    }
    if (endAt < 0 || g.t > end) {
      end = g.t;
      endAt = i;
    }
  }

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
    sitting: longestSitting(games, sitting),
    bestDay,
    worstDay,
    climb,
    gap,
    hours: timed ? { secs, n: timed } : null,
    peak,
  };
}

/** The time class with the most games. On a tie, the one whose first game came first. */
function topClass(games: readonly GameRecord[], of = (g: GameRecord): string => g.k): string | null {
  const n = new Map<string, number>();
  for (const g of games) n.set(of(g), (n.get(of(g)) ?? 0) + 1);
  let top: string | null = null;
  for (const [k, v] of n) if (top === null || v > n.get(top)!) top = k;
  return top;
}

/**
 * The sitting with the most of `games`, and at least two of them, as places in `games`. On a tie
 * the sitting that began first stands. Its time runs from the first of those games starting to the
 * last ending; a game whose start is unknown, or after its end, counts from its end.
 */
function longestSitting(
  games: readonly GameRecord[],
  sitting: ReadonlyMap<GameRecord, number>,
): Records['sitting'] {
  const by = new Map<number, { at: number[]; a: Agg; from: number; to: number }>();
  games.forEach((g, i) => {
    const id = sitting.get(g);
    if (id === undefined) return;
    const start = g.s > 0 && g.s <= g.t ? g.s : g.t;
    let cur = by.get(id);
    if (!cur) by.set(id, (cur = { at: [], a: agg(), from: start, to: g.t }));
    cur.at.push(i);
    add(cur.a, g);
    cur.from = Math.min(cur.from, start);
    cur.to = Math.max(cur.to, g.t);
  });
  let best: Records['sitting'] = null;
  for (const [, cur] of [...by].sort((x, y) => x[0] - y[0]))
    if (cur.at.length >= 2 && (!best || cur.at.length > best.at.length))
      best = { at: cur.at, a: cur.a, from: cur.from, secs: cur.to - cur.from };
  return best;
}

/**
 * One row a local year: its games, the days it had games, and the peak of the class it played
 * most, on the site it played it most when there is more than one.
 */
function years(games: readonly GameRecord[], dayOf: readonly number[], on: Scale): Year[] {
  interface Cls {
    k: string;
    site: string;
    n: number;
    peak: number;
  }
  const out = new Map<number, { a: Agg; days: Set<number>; cls: Map<string, Cls> }>();
  games.forEach((g, i) => {
    const y = dateOf(dayOf[i])[0];
    let row = out.get(y);
    if (!row) out.set(y, (row = { a: agg(), days: new Set(), cls: new Map() }));
    add(row.a, g);
    row.days.add(dayOf[i]);
    // The year's peak is of the time class, on its site, with the most games that carry a rating.
    if (!(g.me > 0)) return;
    let c = row.cls.get(on.scale(g));
    if (!c) row.cls.set(on.scale(g), (c = { k: g.k, site: on.pool(g), n: 0, peak: 0 }));
    c.n++;
    if (g.me > c.peak) c.peak = g.me;
  });
  return [...out]
    .sort((a, b) => a[0] - b[0])
    .map(([y, row]) => {
      let top: Cls | null = null;
      for (const c of row.cls.values()) if (!top || c.n > top.n) top = c;
      return {
        y,
        a: row.a,
        days: row.days.size,
        peak: top && top.peak > 0 ? { k: top.k, site: top.site, v: top.peak } : null,
      };
    });
}
