// The career month by month: how many games were played each month, in each time class, drawn as
// a river that runs from the first month to the last, the fastest games on top. Counts, which are
// facts about the games, so none of it goes through the evidence rules (docs/PRODUCT.md).
//
// Pure. The career section's worker writes the markup, and the view reads out a month under the
// pointer or the keyboard from the lines written here (`reads`).

import { N } from '../../core/format.ts';
import { dateOf, localDay, type Career, type Tz } from '../../core/records.ts';
import { esc } from '../esc.ts';
import { count, monthKeyTxt, title } from './words.ts';

/** Time classes, fastest first: the order of the river's layers, and of every legend of them. */
export const CLASSES = ['ultrabullet', 'bullet', 'blitz', 'rapid', 'classical', 'daily'];

/** A game whose time class is none of those, as a game from a file can be. */
export const OTHER = 'other';

/** A class as the legends name it: "Blitz", or "No time class". */
export const classTxt = (k: string): string => (k === OTHER ? 'No time class' : title(k));

/** The games of each month, in each class. */
export interface Flow {
  /** The first month, as year times 12 plus the month from 0, and how many months to the last. */
  m0: number;
  M: number;
  /** The classes that have games, fastest first, with "other" last. */
  ks: string[];
  /** Games by class and month: `n[k][i]`, `k` a place in `ks`. */
  n: number[][];
  /** Games by month. */
  total: number[];
}

/** A game's class, as the river has it: one of `CLASSES`, or "other". */
export const classOf = (k: string): string => (CLASSES.indexOf(k) >= 0 ? k : OTHER);

/** The month of every game, in the visitor's time zone, as year times 12 plus the month from 0. */
export function monthOf(t: number, tz: Tz): number {
  const [y, m] = dateOf(localDay(t, tz));
  return y * 12 + m;
}

/** Count a career's games by month and class. Null for a career with no games. */
export function flowOf(c: Career, tz: Tz): Flow | null {
  const G = c.games;
  if (!G.length) return null;
  const at = G.map((g) => monthOf(g.t, tz));
  const m0 = at[0];
  const M = at[at.length - 1] - m0 + 1;
  const by = new Map<string, number[]>();
  const total = new Array<number>(M).fill(0);
  G.forEach((g, i) => {
    const k = classOf(g.k);
    let row = by.get(k);
    if (!row) by.set(k, (row = new Array<number>(M).fill(0)));
    row[at[i] - m0]++;
    total[at[i] - m0]++;
  });
  const ks = [...CLASSES, OTHER].filter((k) => by.has(k));
  return { m0, M, ks, n: ks.map((k) => by.get(k)!), total };
}

/** The river's box, in the units of its viewBox, which the stylesheet stretches to the card. */
const W = 1000;
const H = 100;
/** How much of the height the busiest month takes up. */
const FILL = 96;

/** A number in a path, to a tenth. */
const f = (x: number): string => String(Math.round(x * 10) / 10);

/** Where month `i` is drawn: the middle of its share of the width. */
export const monthX = (i: number, M: number): number => ((i + 0.5) * W) / M;

/**
 * A line through one value a month, as curves from month to month, flat from the edges of the box
 * to the first month and from the last. Each piece from month `i` to the next is a cubic Bézier
 * curve, and its control values are `a[i]` and `b[i]`, a third of a month from either end.
 */
export interface Curve {
  v: number[];
  a: number[];
  b: number[];
}

/**
 * The curve through `d`, a band's thickness each month, that goes through every month's value and
 * never beyond the values at the two ends of a piece: its slope at a month is Steffen's, which is
 * 0 where the month is higher or lower than both its neighbours, and at the first and the last
 * month. So a band is as thick as its games at each month, has no thickness at a month without
 * them, and is never thinner than nothing between two months: every control value is 0 or more.
 */
export function curveOf(d: readonly number[]): Curve {
  const M = d.length;
  const m = new Array<number>(M).fill(0);
  for (let i = 1; i < M - 1; i++) {
    const s0 = d[i] - d[i - 1];
    const s1 = d[i + 1] - d[i];
    m[i] = (Math.sign(s0) + Math.sign(s1)) * Math.min(Math.abs(s0), Math.abs(s1), Math.abs(s0 + s1) / 4);
  }
  const a: number[] = [];
  const b: number[] = [];
  for (let i = 0; i < M - 1; i++) {
    a.push(d[i] + m[i] / 3);
    b.push(d[i + 1] - m[i + 1] / 3);
  }
  return { v: d.slice(), a, b };
}

/**
 * `x` plus `k` times `y`, for curves of the same months. A sum of the curves of the bands above an
 * edge is the curve of that edge: the same months, and so the same places along it.
 */
const plus = (x: Curve, y: Curve, k = 1): Curve => ({
  v: x.v.map((v, i) => v + k * y.v[i]),
  a: x.a.map((v, i) => v + k * y.a[i]),
  b: x.b.map((v, i) => v + k * y.b[i]),
});

/** A curve as a path across the box from the left, or from the right with `back`. */
export function curvePath(c: Curve, back = false): string {
  const M = c.v.length;
  const x = (i: number): number => monthX(i, M);
  const t = W / M / 3;
  const last = c.v[M - 1];
  if (!back) {
    let d = `0 ${f(c.v[0])}L${f(x(0))} ${f(c.v[0])}`;
    for (let i = 0; i < M - 1; i++)
      d += `C${f(x(i) + t)} ${f(c.a[i])} ${f(x(i + 1) - t)} ${f(c.b[i])} ${f(x(i + 1))} ${f(c.v[i + 1])}`;
    return `${d}L${W} ${f(last)}`;
  }
  let d = `${W} ${f(last)}L${f(x(M - 1))} ${f(last)}`;
  for (let i = M - 2; i >= 0; i--)
    d += `C${f(x(i + 1) - t)} ${f(c.b[i])} ${f(x(i) + t)} ${f(c.a[i])} ${f(x(i))} ${f(c.v[i])}`;
  return `${d}L0 ${f(c.v[0])}`;
}

/**
 * How wide each class's name is at 600 12px, in CSS pixels: measured in Chromium in Inter, the
 * site's own font, and in the system's sans-serif, which a page waiting for its font or the copy
 * of a report to keep shows, and the wider of the two taken.
 */
export const NAME_W: Record<string, number> = {
  ultrabullet: 61,
  bullet: 34,
  blitz: 26,
  rapid: 34,
  classical: 53,
  daily: 29,
  other: 78,
};

/**
 * The gutter on the right of a chart of months, in CSS pixels, the same for the river and every
 * rating, so that their months line up: room for the river's scale, and for the longest name of
 * the classes `ks` at the end of a line, 10 pixels from it.
 */
export const gutterOf = (ks: readonly string[]): number =>
  Math.ceil(Math.max(62, ...ks.map((k) => (NAME_W[k] ?? NAME_W.other) + 10))) + 4;

/**
 * A pill with a band's name in it, in CSS pixels: its text, 6 pixels of padding on either side and
 * 2 of band beside it, and half its height, 18 pixels and 2 of band above and below, in the
 * river's units when the river is at its shortest, 170 pixels on a phone (career.css).
 */
export const pillW = (k: string): number => (NAME_W[k] ?? NAME_W.other) + 16;
export const PILL_H = (11 / 170) * H;

/** How many places a curve is read at in a month: a piece's x runs evenly from month to month. */
const STEP = 8;

/** A curve read at every eighth of a month, from the first month to the last. */
export function samplesOf(c: Curve): number[] {
  const M = c.v.length;
  const out: number[] = [];
  for (let i = 0; i < M - 1; i++)
    for (let k = 0; k < STEP; k++) {
      const t = k / STEP;
      const u = 1 - t;
      out.push(u * u * u * c.v[i] + 3 * u * u * t * c.a[i] + 3 * u * t * t * c.b[i] + t * t * t * c.v[i + 1]);
    }
  out.push(c.v[M - 1]);
  return out;
}

/** The narrowest river a name is worth working out for: narrower than any river the page draws. */
const NARROWEST = 200;

/**
 * Where a band's name fits inside it: the place to put it, in the river's units, and how wide the
 * river must be, in CSS pixels, for its pill to keep inside the band, which the page compares with
 * its box. Read every eighth of a month, the band holds the pill, a `w` pixels wide one, as far
 * either side of the place as both its edges stay clear of it. Null for a band that never does.
 */
export function nameAt(top: Curve, bottom: Curve, w: number): { x: number; y: number; width: number } | null {
  const M = top.v.length;
  const T = samplesOf(top);
  const B = samplesOf(bottom);
  const clear = (p: number, y: number): boolean => T[p] <= y - PILL_H && B[p] >= y + PILL_H;
  let best: { x: number; y: number; width: number } | null = null;
  for (let c = 1; c < T.length - 1; c++) {
    const y = (T[c] + B[c]) / 2;
    if (!clear(c, y)) continue;
    // The pill reaches `s` eighths of a month either side, and fits a river 4 w M / s wide.
    let s = 0;
    while (c - s - 1 >= 0 && c + s + 1 < T.length && clear(c - s - 1, y) && clear(c + s + 1, y)) {
      s++;
      if ((STEP / 2) * w * M <= NARROWEST * s) break;
    }
    if (!s) continue;
    const width = Math.ceil(((STEP / 2) * w * M) / s);
    if (!best || width < best.width) best = { x: monthX(c / STEP, M), y, width };
  }
  return best;
}

/**
 * The years along the bottom of a chart of months: a tick where each year begins, and its number,
 * as many as fit, eight at most: every year, or every second, fifth, tenth, twentieth or fiftieth
 * one over a long career, and so on. `gutter` is the gutter beside the chart, in CSS pixels, so
 * that the years line up with its months.
 */
export function yearAxis(m0: number, M: number, gutter: number): string {
  const y0 = Math.floor(m0 / 12);
  const y1 = Math.floor((m0 + M - 1) / 12);
  const step = (k: number): number => [1, 2, 5][k % 3] * 10 ** Math.floor(k / 3);
  let k = 0;
  while ((y1 - y0) / step(k) > 7) k++;
  const every = step(k);
  let out = '';
  for (let y = y0; y <= y1; y++) {
    // The first year is named at the left edge when it begins part of the way through, as long
    // as its number has room before the next year's.
    const i = Math.max(0, y * 12 - m0);
    const at = (i / M) * 100;
    const room = ((y * 12 + 12 - m0) / M) * 100 - at;
    if (y % every || (i === 0 && y * 12 < m0 && room < 9) || at > 94) continue;
    out += `<span style="left:${at.toFixed(2)}%">${y}</span>`;
  }
  return `<div class="cr-years-axis" style="margin-right:${gutter}px" aria-hidden="true">${out}</div>`;
}

/** The river's markup, the sentence under its title, and what is read out for each month. */
export interface River {
  html: string;
  desc: string;
  reads: string[];
}

/**
 * The highest of `xs`, and 1 at least. A loop: a career whose dates are centuries apart, as a file
 * with a year mistyped can make, has tens of thousands of months, and a list that long, spread
 * into `Math.max`, passes more arguments than an engine takes (65,536 in Safari's).
 */
export function highest(xs: readonly number[]): number {
  let most = 1;
  for (const x of xs) if (x > most) most = x;
  return most;
}

/** The scale beside the river: the roundest number of games whose height is at most `most` units. */
export function scaleOf(s: number, most: number): number {
  let k = 1;
  for (const m of [2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000]) if (m * s <= most) k = m;
  return k;
}

/**
 * The river of a career's games, or null when it has none or they all fall in one month: a river
 * of one month is a band of one width from end to end, and says no more than the header's count.
 */
export function riverHtml(fl: Flow | null): River | null {
  if (!fl || fl.M < 2) return null;
  const { M, ks, n, total } = fl;
  const top = highest(total);
  // Each band's thickness is a curve through its months, and an edge between two bands is the sum
  // of the bands above it, from the top of the river down, its middle on the middle of the box.
  // Between two months the river can be wider than at either, as one band thins and the next
  // grows: read every eighth of a month, it fills `FILL` units where it is widest. A curve of the
  // games times `s` is the curve of the games, times `s`.
  const games = n.map((row) => curveOf(row));
  const sum = games.reduce((a, b) => plus(a, b));
  const s = FILL / highest(samplesOf(sum));
  const zero = curveOf(total.map(() => 0));
  const bands = games.map((g) => plus(zero, g, s));
  const all = plus(zero, sum, s);
  const edges: Curve[] = [plus(curveOf(total.map(() => H / 2)), all, -0.5)];
  bands.forEach((b, j) => edges.push(plus(edges[j], b)));
  const layers = ks
    .map((k, j) => `<path class="k-${k}" d="M${curvePath(edges[j])}L${curvePath(edges[j + 1], true)}Z"/>`)
    .join('');
  // A band's name goes inside it, in a pill, where the river is wide enough for it to fit: the
  // page shows it when its box is at least `data-w` pixels wide.
  const names = ks
    .map((k, j) => {
      const at = nameAt(edges[j], edges[j + 1], pillW(k));
      if (!at) return '';
      const x = (at.x / W) * 100;
      return `<span class="cr-in k-${k}" style="left:${x.toFixed(2)}%;top:${at.y.toFixed(2)}%" data-w="${at.width}" hidden aria-hidden="true">${esc(classTxt(k))}</span>`;
    })
    .join('');
  const gutter = gutterOf(ks);
  const busiest = total.indexOf(top);
  const most = `The busiest month was ${monthKeyTxt(fl.m0 + busiest)}, with ${count(top, 'game')}.`;
  const label = `Games each month by time class, ${monthKeyTxt(fl.m0)} to ${monthKeyTxt(fl.m0 + M - 1)}. ${most} Arrow keys move from month to month.`;
  // How tall a round number of games is, beside the river, since a river has no scale of its own.
  const k = scaleOf(s, 40);
  const legend = `<div class="cr-legend cr-ks">${ks
    .map(
      (k, j) =>
        `<span><i class="k-${k}"></i>${esc(classTxt(k))} ${N(n[j].reduce((a, b) => a + b, 0))}</span>`,
    )
    .join('')}</div>`;
  const reads = total.map((t, i) => {
    const lines = ks.filter((_k, j) => n[j][i] > 0).map((k) => `${classTxt(k)}: ${N(n[ks.indexOf(k)][i])}`);
    return [`${monthKeyTxt(fl.m0 + i)}: ${count(t, 'game')}`, ...lines].join('\n');
  });
  const html =
    `${legend}<div class="cr-read cr-river-box" style="margin-right:${gutter}px" tabindex="0" role="application" data-read="river" data-n="${M}" aria-label="${esc(label)}">` +
    `<svg class="cr-river" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${layers}</svg>` +
    `${names}<span class="cr-scale" style="height:${f(k * s)}%" aria-hidden="true"><b>${count(k, 'game')}</b></span>` +
    `<i class="cr-guide" hidden></i><div class="cr-tip cr-rtip" aria-hidden="true" hidden></div></div>${yearAxis(fl.m0, M, gutter)}` +
    `<p class="sr" aria-live="polite" data-say="river"></p>${riverTable(fl)}`;
  return {
    html,
    desc: `Games each month, a band for each time class: the wider the band, the more games. ${most}`,
    reads,
  };
}

/** The river as a table: games each year, in each class. */
function riverTable(fl: Flow): string {
  const years = new Map<number, number[]>();
  fl.total.forEach((_t, i) => {
    const y = Math.floor((fl.m0 + i) / 12);
    let row = years.get(y);
    if (!row) years.set(y, (row = new Array<number>(fl.ks.length).fill(0)));
    fl.ks.forEach((_k, j) => (row[j] += fl.n[j][i]));
  });
  const head = fl.ks.map((k) => `<th scope="col" class="num">${esc(classTxt(k))}</th>`).join('');
  const rows = [...years]
    .reverse()
    .map(
      ([y, row]) =>
        `<tr><th scope="row">${y}</th>${row.map((v) => `<td class="num">${N(v)}</td>`).join('')}<td class="num">${N(row.reduce((a, b) => a + b, 0))}</td></tr>`,
    )
    .join('');
  return `<details class="cr-table"><summary>Games each year, by time class, as a table</summary><div class="scroll"><table><thead><tr><th scope="col">Year</th>${head}<th scope="col" class="num">All</th></tr></thead><tbody>${rows}</tbody></table></div></details>`;
}
