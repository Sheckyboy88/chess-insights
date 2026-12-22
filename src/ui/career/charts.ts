// The career section's charts as markup: the streak chart, the calendar, when the games were
// played, year by year, and the small rating line on a record. Pure functions of the numbers;
// the view puts them into the page, at the width of the box they go in.

import { sc } from '../../core/agg.ts';
import { MON, N, P0 } from '../../core/format.ts';
import { dateOf, weekday, type Career } from '../../core/records.ts';
import type { Agg } from '../../core/types.ts';
import { esc } from '../esc.ts';
import { count, dayTxt, hourTxt, siteName, WEEKDAYS } from './words.ts';

/**
 * Where counts are cut into five shades: the upper bounds of the first four, from the counts
 * themselves, so that a light player's busiest days and a heavy player's both reach the
 * darkest shade. A count of 0 has no shade.
 */
export function shades(counts: readonly number[]): number[] {
  const xs = counts.filter((x) => x > 0).sort((a, b) => a - b);
  if (!xs.length) return [];
  const cuts: number[] = [];
  for (const q of [0.2, 0.4, 0.6, 0.8]) {
    const v = xs[Math.min(xs.length - 1, Math.floor(q * xs.length))];
    if (!cuts.length || v > cuts[cuts.length - 1]) cuts.push(v);
  }
  // The top shade is for counts above the last cut. When the last cut is the largest count, drop it.
  if (cuts[cuts.length - 1] >= xs[xs.length - 1]) cuts.pop();
  return cuts;
}

/** The shade of a count, 0 for none and 1 to 5 from light to dark. */
export function shade(n: number, cuts: readonly number[]): number {
  if (n <= 0) return 0;
  let i = 0;
  while (i < cuts.length && n > cuts[i]) i++;
  // With fewer cuts than four, the shades used are spread from the lightest to the darkest.
  // With none, every count is the same, and takes the middle shade.
  return cuts.length ? 1 + Math.round((i * 4) / cuts.length) : 3;
}

/** The ranges the shades stand for, for the legend: "1", "2–3", "4+". */
export function shadeRanges(cuts: readonly number[]): { q: number; text: string }[] {
  const out: { q: number; text: string }[] = [];
  let from = 1;
  cuts.forEach((c, i) => {
    out.push({ q: 1 + Math.round((i * 4) / cuts.length), text: c === from ? N(c) : `${N(from)}–${N(c)}` });
    from = c + 1;
  });
  out.push({ q: cuts.length ? 5 : 3, text: `${N(from)}+` });
  return out;
}

export const legendShades = (cuts: readonly number[], unit: string): string =>
  `<div class="cr-legend" aria-hidden="true"><span>${unit}:</span>${shadeRanges(cuts)
    .map((r) => `<span><i class="q${r.q}"></i>${r.text}</span>`)
    .join('')}</div>`;

// ---------- the calendar ----------

/**
 * Calendar cells, in viewBox units: a side of 11, a step of 13, and corners rounded by 2. The
 * cells of a shade are one path, a square of 7 for each, which the stylesheet strokes 4 wide with
 * round joins in the shade's own colour: the same rounded square of 11 as a rect with rx 2, at
 * one element a shade where a rect a day made a career of fifteen years over 6,000 elements,
 * which a phone took longer than a tenth of a second to read.
 */
const CAL_P = 13;
const CAL_IN = 7;
const CAL_R = 2;

/** The Monday on or before 1 January of a year, as a day number. */
export function calendarStart(year: number): number {
  const jan1 = Date.UTC(year, 0, 1) / 86400000;
  return jan1 - weekday(jan1);
}

/** The calendar of every day played: a year a row, a week a column, Monday at the top. */
export function calendarHtml(c: Career): string {
  const days = [...c.days.keys()].sort((a, b) => a - b);
  if (!days.length) return '';
  const cuts = shades([...c.days.values()].map((a) => a.n));
  const y0 = dateOf(days[0])[0];
  const y1 = dateOf(days[days.length - 1])[0];
  let out = '';
  for (let y = y1; y >= y0; y--) {
    const start = calendarStart(y);
    const first = Date.UTC(y, 0, 1) / 86400000;
    const end = Date.UTC(y + 1, 0, 1) / 86400000;
    const weeks = Math.ceil((end - start) / 7);
    const paths = ['', '', '', '', '', ''];
    let played = 0;
    let top: [number, Agg] | null = null;
    for (let d = first; d < end; d++) {
      const a = c.days.get(d);
      if (a) {
        played++;
        if (!top || a.n > top[1].n) top = [d, a];
      }
      const col = Math.floor((d - start) / 7);
      const row = weekday(d);
      paths[shade(a ? a.n : 0, cuts)] +=
        `M${col * CAL_P + CAL_R} ${row * CAL_P + CAL_R}h${CAL_IN}v${CAL_IN}h-${CAL_IN}z`;
    }
    const cells = paths.map((d, q) => (d ? `<path class="q${q}" d="${d}"/>` : '')).join('');
    const months = MON.map((m, i) => {
      const at = Math.floor((Date.UTC(y, i, 1) / 86400000 - start) / 7);
      return `<span style="left:${((at / weeks) * 100).toFixed(2)}%">${m}</span>`;
    }).join('');
    const label = `${y}: ${count(played, 'day')} played${top ? `. Busiest: ${dayTxt(top[0])}, ${count(top[1].n, 'game')}.` : '.'}`;
    out += `<div class="cr-cal-y"><h5>${y} <span>${count(played, 'day')} played</span></h5><div class="cr-cal-m" aria-hidden="true">${months}</div><svg class="cr-cal" viewBox="0 0 ${weeks * CAL_P - 2} ${7 * CAL_P - 2}" data-start="${start}" data-weeks="${weeks}" role="img" aria-label="${esc(label)}">${cells}</svg></div>`;
  }
  return `${legendShades(cuts, 'Games in a day')}<div class="cr-cals">${out}</div>${calendarTable(c)}`;
}

/** The calendar as a table: games each month, a year a row. */
function calendarTable(c: Career): string {
  const byMonth = new Map<number, number>();
  for (const [d, a] of c.days) {
    const [y, m] = dateOf(d);
    byMonth.set(y * 12 + m, (byMonth.get(y * 12 + m) ?? 0) + a.n);
  }
  const rows = c.years
    .map(
      (yr) =>
        `<tr><th scope="row">${yr.y}</th>${MON.map((_, m) => `<td class="num">${N(byMonth.get(yr.y * 12 + m) ?? 0)}</td>`).join('')}</tr>`,
    )
    .reverse()
    .join('');
  return `<details class="cr-table"><summary>Games each month, as a table</summary><div class="scroll"><table><thead><tr><th scope="col">Year</th>${MON.map((m) => `<th scope="col" class="num">${m}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table></div></details>`;
}

// ---------- when the games were played ----------

/** What "When you play" says in place of the clock when no live game can be placed in an hour, or ''. */
export function weekEmpty(c: Career): string {
  if (c.weekN) return '';
  return c.games.some((g) => g.k !== 'daily')
    ? '<p class="empty">No live game in this selection has a known start time.</p>'
    : '<p class="empty">No live games in this selection.</p>';
}

/** Live games by day of the week and hour they began, as a table whose cells are shaded: the clock's table. */
export function weekTable(c: Career): string {
  const cuts = shades(c.week);
  const head = Array.from(
    { length: 24 },
    (_, h) =>
      `<th scope="col">${h % 6 === 0 ? `<span aria-hidden="true">${hourTxt(h)}</span>` : ''}<span class="sr">${hourTxt(h)}</span></th>`,
  ).join('');
  const byHour = new Array<number>(24).fill(0);
  const rows = WEEKDAYS.map((day, w) => {
    let all = 0;
    const cells = Array.from({ length: 24 }, (_, h) => {
      const n = c.week[w * 24 + h];
      all += n;
      byHour[h] += n;
      return `<td class="q${shade(n, cuts)}" title="${day}, ${hourTxt(h)}: ${count(n, 'game')}"><span class="sr">${N(n)}</span></td>`;
    }).join('');
    return `<tr><th scope="row"><span aria-hidden="true">${day.slice(0, 3)}</span><span class="sr">${day}</span></th>${cells}<td class="num all">${N(all)}</td></tr>`;
  }).join('');
  // Each hour's games over the week, and each day's over its hours.
  const foot = `<tfoot><tr><th scope="row"><span aria-hidden="true">All</span><span class="sr">Every day</span></th>${byHour
    .map((n) => `<td class="num all">${N(n)}</td>`)
    .join('')}<td class="num all">${N(c.weekN)}</td></tr></tfoot>`;
  return `<div class="scroll"><table class="cr-week"><caption class="sr">Live games by the day of the week and the hour they began, in your time zone</caption><thead><tr><td></td>${head}<th scope="col" class="all">All<span class="sr"> hours</span></th></tr></thead><tbody>${rows}</tbody>${foot}</table></div>`;
}

/** The busiest hour of the week, in words, or ''. */
export function busiestHour(c: Career): string {
  let best = -1;
  for (let i = 0; i < c.week.length; i++) if (best < 0 || c.week[i] > c.week[best]) best = i;
  if (best < 0 || !c.week[best]) return '';
  const w = Math.floor(best / 24);
  const h = best % 24;
  return `${WEEKDAYS[w]}s between ${hourTxt(h)} and ${hourTxt((h + 1) % 24)}`;
}

// ---------- streaks ----------

/**
 * Every run of wins (up) and of losses (down), by its length. `W` is the width of the box in CSS
 * pixels: the chart is drawn at that size, so its words stay the size of the page's.
 */
export function streakChart(runs: Career['runs'], W: number): string {
  const win = runs.win;
  const loss = runs.loss;
  const L = Math.max(win.length, loss.length) - 1;
  if (L < 1) return '';
  const width = Math.max(260, W);
  const H = 222;
  const ML = 8;
  const MR = 8;
  const mid = 104;
  const arm = 88;
  let top = 1;
  for (let i = 1; i <= L; i++) top = Math.max(top, win[i] ?? 0, loss[i] ?? 0);
  const step = (width - ML - MR) / L;
  const bw = Math.max(1, Math.min(28, step - (step >= 6 ? 2 : 1)));
  const h = (n: number): number => (n > 0 ? Math.max(2, (n / top) * arm) : 0);
  let bars = '';
  for (let i = 1; i <= L; i++) {
    const x = ML + (i - 1) * step + (step - bw) / 2;
    const w = win[i] ?? 0;
    const l = loss[i] ?? 0;
    if (w)
      bars += `<rect class="w" x="${x.toFixed(1)}" y="${(mid - 1 - h(w)).toFixed(1)}" width="${bw.toFixed(1)}" height="${h(w).toFixed(1)}" rx="${bw >= 6 ? 2 : 0}"/>`;
    if (l)
      bars += `<rect class="l" x="${x.toFixed(1)}" y="${mid + 1}" width="${bw.toFixed(1)}" height="${h(l).toFixed(1)}" rx="${bw >= 6 ? 2 : 0}"/>`;
  }
  const every = [1, 2, 5, 10, 20, 50].find((k) => (L / k) * 34 <= width - ML - MR) ?? 100;
  let ticks = '';
  for (let i = 1; i <= L; i++)
    if (i % every === 0 || (i === 1 && every !== 2))
      ticks += `<text x="${(ML + (i - 0.5) * step).toFixed(1)}" y="${H - 6}" text-anchor="middle">${i}</text>`;
  // The longest run of each, or 0 when there is none: `runLengths` gives [] for no runs at all.
  const lw = Math.max(0, win.length - 1);
  const ll = Math.max(0, loss.length - 1);
  const at = (i: number): number => ML + (i - 0.5) * step;
  const anchor = (x: number): string => (x > width - 60 ? 'end' : x < 60 ? 'start' : 'middle');
  const notes =
    (lw > 0
      ? `<text class="note" x="${at(lw).toFixed(1)}" y="${(mid - 8 - h(win[lw])).toFixed(1)}" text-anchor="${anchor(at(lw))}">${count(lw, 'win')}</text>`
      : '') +
    (ll > 0
      ? `<text class="note" x="${at(ll).toFixed(1)}" y="${(mid + 18 + h(loss[ll])).toFixed(1)}" text-anchor="${anchor(at(ll))}">${count(ll, 'loss', 'losses')}</text>`
      : '');
  return `<svg class="cr-streaks" width="${width}" height="${H}" viewBox="0 0 ${width} ${H}" role="img" aria-label="Runs of wins and of losses by length. ${lw ? `The longest run of wins was ${count(lw, 'game')}` : 'No wins'}, ${ll ? `the longest run of losses ${count(ll, 'game')}` : 'no losses'}."><line x1="${ML}" x2="${width - MR}" y1="${mid}" y2="${mid}" class="axis"/>${bars}${notes}${ticks}</svg>`;
}

/** The streak chart's numbers as a table. */
export function streakTable(c: Career): string {
  const L = Math.max(c.runs.win.length, c.runs.loss.length) - 1;
  let rows = '';
  for (let i = 1; i <= L; i++) {
    const w = c.runs.win[i] ?? 0;
    const l = c.runs.loss[i] ?? 0;
    if (w || l)
      rows += `<tr><th scope="row">${i}</th><td class="num">${N(w)}</td><td class="num">${N(l)}</td></tr>`;
  }
  return `<details class="cr-table"><summary>Every run, as a table</summary><table><thead><tr><th scope="col">Games in a row</th><th scope="col" class="num">Runs of wins</th><th scope="col" class="num">Runs of losses</th></tr></thead><tbody>${rows}</tbody></table></details>`;
}

// ---------- year by year ----------

/** Wins, draws and losses as one bar of three parts. */
export function resultBar(a: Agg): string {
  if (!a.n) return '';
  const parts = (
    [
      ['w', a.w, 'win', 'wins'],
      ['d', a.d, 'draw', 'draws'],
      ['l', a.l, 'loss', 'losses'],
    ] as const
  ).filter((x) => x[1] > 0);
  return `<span class="cr-bar" role="img" aria-label="${parts.map(([, v, one, many]) => count(v, one, many)).join(', ')}">${parts
    .map(([k, v]) => `<i class="${k}" style="flex:${v} 1 0"></i>`)
    .join('')}</span>`;
}

export function yearsHtml(c: Career): string {
  const rows = [...c.years]
    .reverse()
    .map(
      (y) =>
        `<tr><td class="nm" data-l="Year"><b>${y.y}</b></td><td class="num" data-l="Games">${N(y.a.n)}</td><td class="num" data-l="Days played">${N(y.days)}</td><td data-l="Results">${resultBar(y.a)}</td><td class="num" data-l="Score">${P0(sc(y.a))}</td><td class="num" data-l="Peak">${y.peak ? `${N(y.peak.v)} <span class="cr-k">${esc([y.peak.k, c.mixed ? siteName(y.peak.site) : ''].filter(Boolean).join(', '))}</span>` : '–'}</td></tr>`,
    )
    .join('');
  return `<table class="stack cr-years"><thead><tr><th scope="col">Year</th><th scope="col" class="num">Games</th><th scope="col" class="num">Days played</th><th scope="col">Wins, draws, losses</th><th scope="col" class="num">Score</th><th scope="col" class="num">Peak rating</th></tr></thead><tbody>${rows}</tbody></table>`;
}

// ---------- a rating line ----------

/**
 * A small line of one time class's rating after each game, with part of it drawn stronger.
 * `points` are ratings in order; `from` and `to` mark the stronger part, as places in `points`.
 * Without a stronger part (`from` of -1), the line is drawn alone.
 */
export function ratingLine(points: readonly number[], from: number, to: number): string {
  if (points.length < 2) return '';
  const n = points.length;
  const every = Math.max(1, Math.ceil(n / 160));
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of points) {
    lo = Math.min(lo, v);
    hi = Math.max(hi, v);
  }
  const span = Math.max(1, hi - lo);
  const X = (i: number): string => ((i / (n - 1)) * 100).toFixed(2);
  const Y = (v: number): string => (2 + (1 - (v - lo) / span) * 28).toFixed(2);
  const pts = (a: number, b: number): string => {
    const out: string[] = [];
    for (let i = a; i <= b; i += every) out.push(`${X(i)},${Y(points[i])}`);
    // The last point always, once.
    if ((b - a) % every) out.push(`${X(b)},${Y(points[b])}`);
    return out.join(' ');
  };
  const strong = from >= 0 && to > from ? `<polyline points="${pts(from, to)}" class="hi"/>` : '';
  return `<svg class="cr-line" viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts(0, n - 1)}" class="all"/>${strong}</svg>`;
}
