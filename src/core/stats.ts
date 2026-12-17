// The numbers behind the report, from the games that pass the filters.

import { add, agg, sc, topKey } from './agg.ts';
import { commonLine, family } from './openings.ts';
import { base } from './timecontrol.ts';
import type {
  Agg,
  ClockRow,
  ClockStats,
  Color,
  EndStats,
  Filters,
  FirstMoveRow,
  OpeningRow,
  OpeningSide,
  RatingMonth,
  RatingStats,
  SessionGame,
  Stats,
  TiltStats,
} from './types.ts';

type OpeningAcc = OpeningRow & { gs?: SessionGame[] };
const COLORS: readonly Color[] = ['w', 'b'];

/** Whose rating a game carries: ratings on two sites are on two scales, and are never drawn as one line. */
export type RatingPool = 'chess.com' | 'Lichess' | 'file';

/**
 * The pool of a game from a PGN file, by its address: a file exported from chess.com or Lichess
 * names the game's page there. A game from a file that does not say where it was played is in a
 * pool of its own.
 */
export function filePool(u: string): RatingPool {
  if (/^https?:\/\/(?:[a-z0-9-]+\.)*chess\.com\//i.test(u)) return 'chess.com';
  if (/^https?:\/\/(?:[a-z0-9-]+\.)*lichess\.org\//i.test(u)) return 'Lichess';
  return 'file';
}

/**
 * Aggregate the filtered games. `F` must be in the order the games ended, and must come from
 * `sessions`, which is where each game's place in a sitting is worked out.
 * `f` matters only for the clock (which time control) and the rating (which time class).
 * `pool` says whose rating each game carries, for a career of accounts on more than one site.
 * Without it every game's rating is one site's, as it was before careers could span sites.
 */
export function stats(
  F: readonly SessionGame[],
  f?: Pick<Filters, 'cls' | 'tc'> | null,
  pool?: (g: SessionGame) => RatingPool,
): Stats {
  const all = agg();
  const col: Record<Color, Agg> = { w: agg(), b: agg() };
  const len = [0, 1, 2, 3, 4].map(agg);
  const ses = [0, 1, 2, 3, 4, 5].map(agg);
  const tilt: TiltStats = { start: agg(), win: agg(), draw: agg(), l1: agg(), l2: agg(), l3: agg() };
  const end: EndStats = { 1: {}, 0.5: {}, 0: {} };
  const tcN: Record<string, number> = {};
  const clsN: Record<string, number> = {};
  const fam: Record<Color, Map<string, OpeningAcc>> = { w: new Map(), b: new Map() };
  const first: Record<Color, Map<string, FirstMoveRow>> = { w: new Map(), b: new Map() };
  let nSess = 0;
  for (const g of F) {
    add(all, g);
    add(col[g.c], g);
    end[g.r][g.m] = (end[g.r][g.m] || 0) + 1;
    clsN[g.k] = (clsN[g.k] || 0) + 1;
    if (g.k !== 'daily' && g.tc) tcN[g.tc] = (tcN[g.tc] || 0) + 1;
    if (g.n) {
      const mv = Math.ceil(g.n / 2);
      add(len[mv <= 20 ? 0 : mv <= 30 ? 1 : mv <= 40 ? 2 : mv <= 60 ? 3 : 4], g);
      const name = family(g.e);
      let a = fam[g.c].get(name);
      if (!a) fam[g.c].set(name, (a = Object.assign(agg(), { name, gs: [] })));
      add(a, g);
      a.gs!.push(g);
      const fm = g.p.split(' ')[0];
      let b = first[g.c].get(fm);
      if (!b) first[g.c].set(fm, (b = Object.assign(agg(), { mv: fm })));
      add(b, g);
    }
    if (g.sn) {
      add(ses[Math.min(g.sn, 6) - 1], g);
      add(
        tilt[
          g.pv === -1
            ? 'start'
            : g.lb >= 3
              ? 'l3'
              : g.lb === 2
                ? 'l2'
                : g.lb === 1
                  ? 'l1'
                  : g.pv === 1
                    ? 'win'
                    : 'draw'
        ],
        g,
      );
      if (g.sn === 1) nSess++;
    }
  }

  // Openings
  const openings = {} as Record<Color, OpeningSide>;
  for (const c of COLORS) {
    const n = col[c].n;
    const min = Math.max(5, Math.round(n * 0.01));
    const sig = Math.max(20, Math.round(n * 0.02));
    const rows = [...fam[c].values()]
      .filter((a) => a.n >= min && a.name !== 'Unnamed opening')
      .sort((a, b) => b.n - a.n);
    for (const a of rows.slice(0, 12)) a.line = commonLine(a.gs!);
    const solid = rows.filter((a) => a.n >= sig);
    let best: OpeningAcc | null = null;
    let worst: OpeningAcc | null = null;
    for (const a of solid) {
      if (!best || sc(a) > sc(best)) best = a;
      if (!worst || sc(a) < sc(worst)) worst = a;
    }
    for (const a of fam[c].values()) delete a.gs;
    const firsts = [...first[c].values()]
      .filter((a) => a.mv && a.n >= min)
      .sort((a, b) => b.n - a.n)
      .slice(0, 5);
    openings[c] = {
      rows: rows.slice(0, 12),
      more: Math.max(0, rows.length - 12),
      best: best !== worst ? best : null,
      worst: best !== worst ? worst : null,
      firsts,
      min,
    };
  }

  // Clock
  const tcSel = f && f.tc && f.tc !== 'all' ? f.tc : topKey(tcN);
  let clock: ClockStats | null = null;
  if (tcSel && !tcSel.includes('/')) {
    const b = base(tcSel);
    const thr = Math.max(10, Math.round(b * 0.1));
    const acc: Record<0 | 1, [number, number, number][]> = {
      1: [
        [0, 0, 0],
        [0, 0, 0],
        [0, 0, 0],
      ],
      0: [
        [0, 0, 0],
        [0, 0, 0],
        [0, 0, 0],
      ],
    };
    let n = 0;
    let L = 0;
    let W = 0;
    let lessT = 0;
    let lessN = 0;
    let under = 0;
    let underN = 0;
    let onTime = 0;
    let wOnTime = 0;
    for (const g of F) {
      if (g.tc !== tcSel) continue;
      n++;
      if (g.r !== 0.5)
        for (let i = 0; i < 3; i++) {
          const x = g.ck[i];
          const y = g.ck[3 + i];
          if (x >= 0 && y >= 0) {
            const a = acc[g.r][i];
            a[0] += x;
            a[1] += y;
            a[2]++;
          }
        }
      if (g.r === 0) {
        L++;
        if (g.m === 'timeout') onTime++;
        const x = g.ck[6];
        const y = g.ck[7];
        if (x >= 0 && y >= 0) {
          lessN++;
          if (x < y) lessT++;
        }
        if (x >= 0) {
          underN++;
          if (x < thr) under++;
        }
      } else if (g.r === 1) {
        W++;
        if (g.m === 'timeout') wOnTime++;
      }
    }
    const rows: ClockRow[] = [];
    for (const res of [1, 0] as const)
      [10, 20, 30].forEach((mv, i) => {
        const a = acc[res][i];
        if (a[2]) rows.push({ res, mv, my: a[0] / a[2], op: a[1] / a[2], n: a[2] });
      });
    clock = {
      tc: tcSel,
      base: b,
      thr,
      n,
      L,
      W,
      rows,
      lessT: lessN ? lessT / lessN : NaN,
      under: underN ? under / underN : NaN,
      onTime: L ? onTime / L : NaN,
      wOnTime: W ? wOnTime / W : NaN,
    };
  }

  // Rating
  const cls = f && f.cls && f.cls !== 'all' ? f.cls : topKey(clsN);
  let rating: RatingStats | null = null;
  let R = F.filter((g) => g.k === cls && g.me > 0);
  // Games from more than one site: the rating is the one site's that has the most of these games.
  // Plain object on purpose: a tie goes to the site listed first, the site of the oldest game.
  let site: RatingPool | null = null;
  if (pool) {
    const pools: Record<string, number> = {};
    for (const g of R) {
      const p = pool(g);
      pools[p] = (pools[p] || 0) + 1;
    }
    if (Object.keys(pools).length > 1) {
      site = topKey(pools) as RatingPool;
      R = R.filter((g) => pool(g) === site);
    }
  }
  if (R.length) {
    const months: RatingMonth[] = [];
    const years = new Map<number, number>();
    let cur: RatingMonth | null = null;
    let peak: { v: number; t: number } | null = null;
    for (const g of R) {
      const d = new Date(g.t * 1000);
      const key = d.getUTCFullYear() * 12 + d.getUTCMonth();
      if (!cur || cur.key !== key) months.push((cur = { key, lo: g.me, hi: g.me, close: g.me, n: 0 }));
      cur.lo = Math.min(cur.lo, g.me);
      cur.hi = Math.max(cur.hi, g.me);
      cur.close = g.me;
      cur.n++;
      if (!peak || g.me > peak.v) peak = { v: g.me, t: g.t };
      years.set(d.getUTCFullYear(), g.me);
    }
    rating = {
      // `R` is not empty, so `cls` and `peak` are set.
      cls: cls!,
      months,
      peak: peak!,
      now: R[R.length - 1].me,
      nowT: R[R.length - 1].t,
      n: R.length,
      years,
    };
    if (site) rating.site = site;
  }
  return { all, col, len, ses, tilt, end, openings, clock, rating, clsN, tcN, nSess };
}
