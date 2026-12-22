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
 * A line through `ys`, one value a month, drawn as a curve through the middles between them, each
 * value pulling the curve toward it. Every point of such a curve is an average of the values
 * around it with weights that never go below 0, the same weights for every line drawn with the
 * same months. So of two lines drawn this way, the lower stays below the higher everywhere, and
 * the river's layers never cross. The ends run flat to the edges of the box.
 */
export function smooth(ys: readonly number[], M: number, back = false): string {
  const pts: [number, number][] = ys.map((y, i) => [monthX(i, M), y]);
  pts.unshift([0, ys[0]]);
  pts.push([W, ys[ys.length - 1]]);
  if (back) pts.reverse();
  const mid = (a: [number, number], b: [number, number]): string =>
    `${f((a[0] + b[0]) / 2)} ${f((a[1] + b[1]) / 2)}`;
  let d = `${f(pts[0][0])} ${f(pts[0][1])}L${mid(pts[0], pts[1])}`;
  for (let i = 1; i < pts.length - 1; i++) d += `Q${f(pts[i][0])} ${f(pts[i][1])} ${mid(pts[i], pts[i + 1])}`;
  return `${d}L${f(pts[pts.length - 1][0])} ${f(pts[pts.length - 1][1])}`;
}

/**
 * The years along the bottom of a chart of months: a tick where each year begins, and its number,
 * as many as fit: every year, or every second or fifth one over a long career.
 */
export function yearAxis(m0: number, M: number): string {
  const y0 = Math.floor(m0 / 12);
  const y1 = Math.floor((m0 + M - 1) / 12);
  const every = [1, 2, 5, 10].find((k) => (y1 - y0) / k <= 7) ?? 20;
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
  return `<div class="cr-years-axis" aria-hidden="true">${out}</div>`;
}

/** The river's markup, the sentence under its title, and what is read out for each month. */
export interface River {
  html: string;
  desc: string;
  reads: string[];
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
  const top = Math.max(1, ...total);
  const s = FILL / top;
  // The layers run from the top of the river down, its middle on the middle of the box.
  const edges: number[][] = [total.map((t) => H / 2 - (t * s) / 2)];
  ks.forEach((_k, j) => edges.push(edges[j].map((y, i) => y + n[j][i] * s)));
  const layers = ks
    .map((k, j) => `<path class="k-${k}" d="M${smooth(edges[j], M)}L${smooth(edges[j + 1], M, true)}Z"/>`)
    .join('');
  // A layer's name goes inside it, at its widest month, where it is wide enough to hold it.
  const names = ks
    .map((k, j) => {
      let best = 0;
      for (let i = 1; i < M; i++) if (n[j][i] > n[j][best]) best = i;
      if (n[j][best] * s < 15) return '';
      const x = Math.min(92, Math.max(8, (monthX(best, M) / W) * 100));
      const y = (edges[j][best] + edges[j + 1][best]) / 2;
      return `<span class="cr-in k-${k}" style="left:${x.toFixed(2)}%;top:${y.toFixed(2)}%" aria-hidden="true">${esc(classTxt(k))}</span>`;
    })
    .join('');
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
    `${legend}<div class="cr-read cr-river-box" tabindex="0" role="application" data-read="river" data-n="${M}" aria-label="${esc(label)}">` +
    `<svg class="cr-river" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true">${layers}</svg>` +
    `${names}<span class="cr-scale" style="height:${f(k * s)}%" aria-hidden="true"><b>${count(k, 'game')}</b></span>` +
    `<i class="cr-guide" hidden></i><div class="cr-tip cr-rtip" aria-hidden="true" hidden></div></div>${yearAxis(fl.m0, M)}` +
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
