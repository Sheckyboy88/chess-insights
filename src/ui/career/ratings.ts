// Every rating: each time class's rating at the end of each day it was played, and its peak, over
// the whole career, on the river's months so that the two charts line up. A career on more than one site gets a chart for each
// site, because each site rates on a scale of its own. Ratings and peaks are facts about the
// games, so none of it goes through the evidence rules (docs/PRODUCT.md).
//
// Pure. The career section's worker writes the markup, and the view reads out a month under the
// pointer or the keyboard from the lines written here (`reads`).

import { N } from '../../core/format.ts';
import { localDay, type Career, type Tz } from '../../core/records.ts';
import type { GameRecord } from '../../core/types.ts';
import { esc } from '../esc.ts';
import { classOf, classTxt, CLASSES, gutterOf, OTHER, yearAxis, type Flow } from './river.ts';
import { dayTxt, monthKeyTxt, siteName, siteWords } from './words.ts';

/** The chart's box, in the units of its viewBox, which the stylesheet stretches to the card. */
const W = 1000;
const H = 100;

/** How many steps a line keeps across the chart's width: a step every two units at most. */
const STEPS = 500;

/** The day a month begins, as a day number. Months are year times 12 plus the month from 0. */
const monthDay = (key: number): number => Date.UTC(Math.floor(key / 12), key % 12, 1) / 86400000;

/** One class's ratings on one site: the rating after the day's last game, for each day played. */
interface Line {
  k: string;
  days: number[];
  vs: number[];
  peak: { v: number; day: number };
}

/** Clean steps for the rating scale, the smallest that draws no more than five lines across. */
const TICKS = [10, 20, 25, 50, 100, 200, 250, 500, 1000];

/** The ratings markup, the sentence under its title, and what is read out for each month of each site's chart, by its `data-read`. */
export interface Ratings {
  html: string;
  desc: string;
  reads: Record<string, string[]>;
}

/**
 * Where the names at the ends of the lines go, as a share of the height from the top: each at its
 * line's last rating, moved apart where two would overlap. `gap` is the least distance between two.
 */
export function spread(ys: readonly number[], gap: number): number[] {
  const order = ys.map((_y, i) => i).sort((a, b) => ys[a] - ys[b]);
  const out = ys.slice();
  // Down the list, each at least `gap` below the one above, then back up, so that none falls off the bottom.
  for (let j = 1; j < order.length; j++) out[order[j]] = Math.max(out[order[j]], out[order[j - 1]] + gap);
  const over = out[order[order.length - 1]] - 1;
  if (over > 0) {
    out[order[order.length - 1]] -= over;
    for (let j = order.length - 2; j >= 0; j--)
      out[order[j]] = Math.min(out[order[j]], out[order[j + 1]] - gap);
  }
  return out.map((y) => Math.max(0, y));
}

/** The lines of one site's games, by class, fastest first. */
function linesOf(games: readonly GameRecord[], tz: Tz): Line[] {
  const by = new Map<string, Line>();
  for (const g of games) {
    if (!(g.me > 0)) continue;
    const k = classOf(g.k);
    let l = by.get(k);
    if (!l) by.set(k, (l = { k, days: [], vs: [], peak: { v: 0, day: 0 } }));
    const day = localDay(g.t, tz);
    // The games come in the order they ended, so the day's last rating is the one kept.
    if (l.days[l.days.length - 1] === day) l.vs[l.vs.length - 1] = g.me;
    else {
      l.days.push(day);
      l.vs.push(g.me);
    }
    if (g.me > l.peak.v) l.peak = { v: g.me, day };
  }
  return [...CLASSES, OTHER].filter((k) => by.has(k)).map((k) => by.get(k)!);
}

/** The rating of a line at the end of a day, or 0 before its first game. */
function ratingAt(l: Line, day: number): number {
  let lo = 0;
  let hi = l.days.length - 1;
  let at = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (l.days[mid] <= day) {
      at = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return at < 0 ? 0 : l.vs[at];
}

/** Every rating of a career, a chart for each site, or null when no game has a rating. */
export function ratingsHtml(c: Career, tz: Tz, fl: Flow | null): Ratings | null {
  if (!fl) return null;
  const sites = c.mixed ? c.sites : [''];
  const d0 = monthDay(fl.m0);
  const d1 = monthDay(fl.m0 + fl.M);
  const X = (day: number): number => ((day + 0.5 - d0) / (d1 - d0)) * W;
  const reads: Record<string, string[]> = {};
  // The river's gutter, so that the months of the two charts line up.
  const gutter = gutterOf(fl.ks);
  let html = '';
  sites.forEach((site, p) => {
    const lines = linesOf(
      c.games.filter((g) => !c.mixed || c.pool(g) === site),
      tz,
    );
    if (!lines.length) return;
    // The scale holds every rating at the end of a day, and every peak, which can come in the
    // middle of a day and be gone by its end.
    let lo = Infinity;
    let hi = -Infinity;
    for (const l of lines) {
      for (const v of l.vs) {
        lo = Math.min(lo, v);
        hi = Math.max(hi, v);
      }
      hi = Math.max(hi, l.peak.v);
    }
    const step = TICKS.find((t) => Math.ceil(hi / t) - Math.floor(lo / t) <= 5) ?? 2000;
    const y0 = Math.floor(lo / step) * step;
    const y1 = Math.max(y0 + step, Math.ceil(hi / step) * step);
    const Y = (v: number): number => (1 - (v - y0) / (y1 - y0)) * H;
    let grid = '';
    let ticks = '';
    for (let v = y0; v <= y1; v += step) {
      grid += `<line x1="0" x2="${W}" y1="${f(Y(v))}" y2="${f(Y(v))}"/>`;
      ticks += `<span style="top:${((Y(v) / H) * 100).toFixed(2)}%">${N(v)}</span>`;
    }
    // A rating stays where it was while a class goes unplayed: through a break of more than two
    // months, and after its last game to the end of the career, the line is drawn as dots.
    const paths = lines
      .map((l) => {
        const { on, off } = stepLine(l, X, Y);
        const end = X(l.days[l.days.length - 1]);
        const held = off + (end < W - 2 ? `M${f(end)} ${f(Y(l.vs[l.vs.length - 1]))}H${W}` : '');
        return `<path class="k-${l.k}" d="${on}"/>${held ? `<path class="k-${l.k} held" d="${held}"/>` : ''}`;
      })
      .join('');
    // Each line's name at its end, beside the chart.
    const ends = spread(
      lines.map((l) => Y(l.vs[l.vs.length - 1]) / H),
      0.09,
    );
    const names = lines
      .map(
        (l, j) =>
          `<span class="cr-end" style="top:${(ends[j] * 100).toFixed(2)}%">${esc(classTxt(l.k))}</span>`,
      )
      .join('');
    // The peak of each class is a dot, and the peak the records name gets its number beside it.
    const named = c.records.peak && (!c.mixed || c.records.peak.site === site) ? c.records.peak.k : '';
    const dots = lines
      .map((l) => {
        const x = (X(l.peak.day) / W) * 100;
        const y = (Y(l.peak.v) / H) * 100;
        const said =
          classOf(named) === l.k
            ? `<span class="cr-peak${y < 22 ? ' below' : ''}${x > 80 ? ' left' : ''}" style="left:${x.toFixed(2)}%;top:${y.toFixed(2)}%">Peak ${N(l.peak.v)}</span>`
            : '';
        return `<i class="cr-dot k-${l.k}" style="left:${x.toFixed(2)}%;top:${y.toFixed(2)}%"></i>${said}`;
      })
      .join('');
    const where = c.mixed ? ` ${siteWords(site)}` : '';
    const key = `rating-${p}`;
    reads[key] = Array.from({ length: fl.M }, (_v, i) => {
      const end = monthDay(fl.m0 + i + 1) - 1;
      const rows = lines
        .map((l) => [l, ratingAt(l, end)] as const)
        .filter(([, v]) => v > 0)
        .map(([l, v]) => `${classTxt(l.k)}: ${N(v)}`);
      return [`End of ${monthKeyTxt(fl.m0 + i)}`, ...(rows.length ? rows : ['No rated games yet'])].join(
        '\n',
      );
    });
    const legend = `<div class="cr-legend cr-ks">${lines
      .map(
        (l) =>
          `<span><i class="k-${l.k} ln"></i>${esc(classTxt(l.k))}: ${N(l.vs[l.vs.length - 1])} last, peak ${N(l.peak.v)}</span>`,
      )
      .join('')}</div>`;
    const label = `Ratings${where}, by time class, ${monthKeyTxt(fl.m0)} to ${monthKeyTxt(fl.m0 + fl.M - 1)}. ${lines
      .map((l) => `${classTxt(l.k)} peaked at ${N(l.peak.v)} on ${dayTxt(l.peak.day)}`)
      .join('. ')}. Arrow keys move from month to month.`;
    html +=
      (c.mixed ? `<h4 class="cr-site">${esc(siteName(site))}</h4>` : '') +
      legend +
      `<div class="cr-read cr-lines-box" style="margin-right:${gutter}px" tabindex="0" role="application" data-read="${key}" data-n="${fl.M}" aria-label="${esc(label)}">` +
      `<svg class="cr-lines" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><g class="grid">${grid}</g>${paths}</svg>` +
      // After the lines, so that each number of the scale, ringed in the card's colour, is drawn
      // over a line that passes under it: the lines' run-in clips them (career.css), and an
      // element clipped is drawn in the order of the page with the positioned ones.
      `<div class="cr-ticks" aria-hidden="true">${ticks}</div>` +
      `<div aria-hidden="true">${dots}${names}</div><i class="cr-guide" hidden></i><div class="cr-tip cr-rtip" aria-hidden="true" hidden></div></div>` +
      `${yearAxis(fl.m0, fl.M, gutter)}<p class="sr" aria-live="polite" data-say="${key}"></p>${ratingsTable(lines)}`;
  });
  if (!html) return null;
  const desc = `Each time class's rating at the end of each day it was played, a line for each, with a dot at its peak.${c.mixed ? ' Each site rates on a scale of its own, so each has a chart of its own.' : ''}`;
  return { html, desc, reads };
}

/** A number in a path, to a tenth. */
const f = (x: number): string => String(Math.round(x * 10) / 10);

/** How long a class can go unplayed before its line is drawn as dots: two months. */
const IDLE = 61;

/**
 * A class's rating as a line of steps: level from one day played to the next, since a rating
 * stays where it is between games, and up or down where it changed. The width is cut into
 * `STEPS` slots, and within one only its last rating stands, drawn from its first day. Where the
 * class went unplayed for longer than `IDLE` days, the level is drawn as dots (`off`), as it is
 * after the last game, and the line (`on`) carries on where play began again. A peak that its
 * slot does not end on, one in the middle of a day or followed in the slot by a lower rating, is
 * drawn as a spike up to it and back, so that the line reaches the dot at the peak.
 */
export function stepLine(
  l: Pick<Line, 'days' | 'vs'> & { peak?: Line['peak'] },
  X: (day: number) => number,
  Y: (v: number) => number,
): { on: string; off: string } {
  const xs: number[] = [];
  const vs: number[] = [];
  const first: number[] = [];
  const last: number[] = [];
  const slots: number[] = [];
  let at = -1;
  l.days.forEach((day, i) => {
    const slot = Math.floor((X(day) / W) * STEPS);
    if (slot !== at) {
      xs.push(X(day));
      vs.push(l.vs[i]);
      first.push(day);
      last.push(day);
      slots.push(slot);
      at = slot;
    } else {
      vs[vs.length - 1] = l.vs[i];
      last[last.length - 1] = day;
    }
  });
  const peak = l.peak;
  const top = peak ? Math.floor((X(peak.day) / W) * STEPS) : -1;
  const spike = (i: number): string =>
    peak && slots[i] === top && peak.v > vs[i] ? `V${f(Y(peak.v))}V${f(Y(vs[i]))}` : '';
  let on = `M${f(xs[0])} ${f(Y(vs[0]))}${spike(0)}`;
  let off = '';
  for (let i = 1; i < xs.length; i++) {
    const y = f(Y(vs[i - 1]));
    if (first[i] - last[i - 1] > IDLE) {
      off += `M${f(xs[i - 1])} ${y}H${f(xs[i])}`;
      on += `M${f(xs[i])} ${y}`;
    } else on += `H${f(xs[i])}`;
    if (vs[i] !== vs[i - 1]) on += `V${f(Y(vs[i]))}`;
    on += spike(i);
  }
  return { on, off };
}

/** The ratings as a table: each class's first, peak and last rating, with their days. */
function ratingsTable(lines: readonly Line[]): string {
  const rows = lines
    .map((l) => {
      const n = l.days.length - 1;
      return `<tr><th scope="row">${esc(classTxt(l.k))}</th><td class="num">${N(l.vs[0])} <span class="cr-k">${dayTxt(l.days[0])}</span></td><td class="num">${N(l.peak.v)} <span class="cr-k">${dayTxt(l.peak.day)}</span></td><td class="num">${N(l.vs[n])} <span class="cr-k">${dayTxt(l.days[n])}</span></td></tr>`;
    })
    .join('');
  return `<details class="cr-table"><summary>First, peak and last ratings, as a table</summary><div class="scroll"><table><thead><tr><th scope="col">Time class</th><th scope="col" class="num">First</th><th scope="col" class="num">Peak</th><th scope="col" class="num">Last</th></tr></thead><tbody>${rows}</tbody></table></div></details>`;
}
