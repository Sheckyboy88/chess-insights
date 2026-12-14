// Numbers written by hand for unit tests: the shapes the analysis hands to the report.

import { agg } from '../../src/core/agg.ts';
import type { Agg, ClockStats, OpeningSide, RatingStats, Stats } from '../../src/core/types.ts';

/** `n` games with a score of `score`: wins and losses only. */
export const scoring = (n: number, score: number): Agg => {
  const w = Math.round(n * score);
  return { n, w, d: 0, l: n - w };
};
export const noOpenings = (): OpeningSide => ({
  rows: [],
  more: 0,
  best: null,
  worst: null,
  firsts: [],
  min: 5,
});

/** Numbers that give no finding: 100 games at 50%, nothing else known. */
export const plain = (over: Partial<Stats> = {}): Stats => ({
  all: scoring(100, 0.5),
  col: { w: scoring(50, 0.5), b: scoring(50, 0.5) },
  len: [agg(), agg(), agg(), agg(), agg()],
  ses: [agg(), agg(), agg(), agg(), agg(), agg()],
  tilt: { start: agg(), win: agg(), draw: agg(), l1: agg(), l2: agg(), l3: agg() },
  end: { 1: {}, 0.5: {}, 0: {} },
  openings: { w: noOpenings(), b: noOpenings() },
  clock: null,
  rating: null,
  clsN: {},
  tcN: {},
  nSess: 0,
  ...over,
});
export const clock = (over: Partial<ClockStats>): ClockStats => ({
  tc: '300',
  base: 300,
  thr: 30,
  n: 100,
  L: 50,
  W: 50,
  rows: [],
  lessT: NaN,
  under: NaN,
  onTime: 0,
  wOnTime: 0,
  ...over,
});
export const rating = (over: Partial<RatingStats>): RatingStats => ({
  cls: 'blitz',
  months: [],
  peak: { v: 1540, t: Date.UTC(2026, 5, 15) / 1000 },
  now: 1493,
  nowT: 0,
  n: 500,
  years: new Map(),
  ...over,
});
