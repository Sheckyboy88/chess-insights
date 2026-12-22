// When the games were played, as a clock: the 24 hours of the day around it, midnight at the top,
// and the days of the week as rings, Monday in the middle and Sunday outside. Each cell is shaded
// by how many live games began in that hour, as the calendar shades a day. Counts, so facts.
//
// Pure. The career section's worker writes the markup. The view reads out a cell under the
// pointer or the keyboard from the lines written here, and outlines it with `cellPath`.

import { N } from '../../core/format.ts';
import type { Career } from '../../core/records.ts';
import { esc } from '../esc.ts';
import { legendShades, shade, shades } from './charts.ts';
import { count, hourTxt, WEEKDAYS } from './words.ts';

/** The clock's box, in the units of its viewBox: square, with its middle at the middle. */
export const SIZE = 320;
const C = SIZE / 2;
/** The hole in the middle, and the width of a day's ring. */
const R0 = 40;
const RING = 11;
/** The gap at midnight where the days are named, in degrees, and the gap around each cell. */
const NOTCH = 14;
const GAP_R = 0.8;
const GAP_A = 0.5;

/** Where an hour begins, in degrees clockwise from midnight at the top. */
const angle = (h: number): number => NOTCH / 2 + (h * (360 - NOTCH)) / 24;

const f = (x: number): string => String(Math.round(x * 10) / 10);

/** A point on the clock, `r` from the middle, `deg` clockwise from the top. */
function at(r: number, deg: number): string {
  const a = (deg * Math.PI) / 180;
  return `${f(C + r * Math.sin(a))} ${f(C - r * Math.cos(a))}`;
}

/** The cell of a day (0 for Monday) and an hour (0 to 23), as a path. */
export function cellPath(day: number, hour: number): string {
  const r1 = R0 + day * RING + GAP_R / 2;
  const r2 = R0 + (day + 1) * RING - GAP_R / 2;
  const a1 = angle(hour) + GAP_A / 2;
  const a2 = angle(hour + 1) - GAP_A / 2;
  return `M${at(r1, a1)}A${f(r1)} ${f(r1)} 0 0 1 ${at(r1, a2)}L${at(r2, a2)}A${f(r2)} ${f(r2)} 0 0 0 ${at(r2, a1)}Z`;
}

/** The middle of the cell of a day and an hour, in the clock's units. */
export function cellMid(day: number, hour: number): [number, number] {
  const r = R0 + (day + 0.5) * RING;
  const a = ((angle(hour) + angle(hour + 1)) / 2) * (Math.PI / 180);
  return [C + r * Math.sin(a), C - r * Math.cos(a)];
}

/**
 * The box round the cell of a day and an hour, in the clock's units: left, top, right and bottom.
 * The note about a cell is put above or below it, so that it never covers it.
 */
export function cellBox(day: number, hour: number): [number, number, number, number] {
  const xs: number[] = [];
  const ys: number[] = [];
  for (const r of [R0 + day * RING, R0 + (day + 1) * RING])
    for (let k = 0; k <= 4; k++) {
      const a = ((angle(hour) + ((angle(hour + 1) - angle(hour)) * k) / 4) * Math.PI) / 180;
      xs.push(C + r * Math.sin(a));
      ys.push(C - r * Math.cos(a));
    }
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

/**
 * The cell at a point in the clock's units, as `day * 24 + hour`, or -1 outside every cell: in the
 * middle, past Sunday's ring, or in the gap at midnight.
 */
export function cellAt(x: number, y: number): number {
  const dx = x - C;
  const dy = y - C;
  const r = Math.sqrt(dx * dx + dy * dy);
  const day = Math.floor((r - R0) / RING);
  if (day < 0 || day > 6) return -1;
  let deg = (Math.atan2(dx, -dy) * 180) / Math.PI;
  if (deg < 0) deg += 360;
  const hour = Math.floor(((deg - NOTCH / 2) * 24) / (360 - NOTCH));
  return hour < 0 || hour > 23 ? -1 : day * 24 + hour;
}

/** The clock's markup, and what is read out for each cell, Monday's midnight first. */
export interface Clock {
  html: string;
  reads: string[];
}

/** The clock of a career, with the games of each day and of each hour beside it, or null when no live game has a known start time. */
export function clockHtml(c: Career): Clock | null {
  if (!c.weekN) return null;
  const cuts = shades(c.week);
  const paths = ['', '', '', '', '', ''];
  for (let d = 0; d < 7; d++)
    for (let h = 0; h < 24; h++) paths[shade(c.week[d * 24 + h], cuts)] += cellPath(d, h);
  const cells = paths.map((d, q) => (d ? `<path class="q${q}" d="${d}"/>` : '')).join('');
  // The hours around the outside, every three, and the days in the gap at midnight. Six in the
  // morning and six in the evening are written beside their ticks, midnight and noon above and below.
  const R = R0 + 7 * RING;
  let hours = '';
  for (let h = 0; h < 24; h += 3) {
    const deg = angle(h);
    const big = h % 6 === 0;
    hours += `<path class="tick" d="M${at(R + 2, deg)}L${at(R + (big ? 8 : 5), deg)}"/>`;
    if (!big) continue;
    const side = h === 6 ? 'start' : h === 18 ? 'end' : 'middle';
    const [x, y] = at(side === 'middle' ? R + 17 : R + 12, deg).split(' ');
    hours += `<text x="${x}" y="${y}" text-anchor="${side}" dominant-baseline="central">${h === 12 ? 'Noon' : hourTxt(h)}</text>`;
  }
  const days = WEEKDAYS.map(
    (d, i) =>
      `<text class="day" x="${C}" y="${f(C - R0 - i * RING - RING / 2)}" text-anchor="middle" dominant-baseline="central">${d.charAt(0)}</text>`,
  ).join('');
  const middle = `<text class="n" x="${C}" y="${C - 5}" text-anchor="middle">${N(c.weekN)}</text><text class="u" x="${C}" y="${C + 11}" text-anchor="middle">live games</text>`;
  const reads = c.week.map(
    (n, i) =>
      `${WEEKDAYS[Math.floor(i / 24)]}s, ${hourTxt(i % 24)} to ${hourTxt((i + 1) % 24)}: ${count(n, 'game')}`,
  );
  let top = 0;
  for (let i = 1; i < 168; i++) if (c.week[i] > c.week[top]) top = i;
  const label = `A clock of the hours the live games began, midnight at the top and noon at the bottom, a ring for each day of the week from Monday in the middle to Sunday outside. The busiest hour was ${reads[top]}. Arrow keys move from hour to hour, and up and down from day to day.`;
  const clock =
    `<div class="cr-read cr-clock-box" tabindex="0" role="application" data-read="clock" data-n="168" data-start="${top}" aria-label="${esc(label)}">` +
    `<svg class="cr-clock" viewBox="0 0 ${SIZE} ${SIZE}" aria-hidden="true"><g class="cells">${cells}</g><path class="hot" d=""/>${hours}${days}${middle}</svg>` +
    `<div class="cr-tip cr-rtip" aria-hidden="true" hidden></div></div>`;
  // Beside it, the games of each day of the week and of each hour of the day.
  const { byDay, byHour } = weekTotals(c.week);
  const dayTop = Math.max(1, ...byDay);
  const hourTop = Math.max(1, ...byHour);
  let busy = 0;
  for (let h = 1; h < 24; h++) if (byHour[h] > byHour[busy]) busy = h;
  const dayBars = `<ul class="cr-hbars">${WEEKDAYS.map(
    (d, w) =>
      `<li><span aria-hidden="true">${d.slice(0, 3)}</span><span class="sr">${d}:</span><span class="t"><i style="width:${((byDay[w] / dayTop) * 100).toFixed(1)}%"></i></span><b>${N(byDay[w])}<span class="sr"> games</span></b></li>`,
  ).join('')}</ul>`;
  const hourBars = `<div class="cr-vbars" aria-hidden="true">${byHour
    .map((n) => `<i style="height:${n ? Math.max(2, (n / hourTop) * 100).toFixed(1) : 0}%"></i>`)
    .join(
      '',
    )}</div><div class="cr-vbars-x" aria-hidden="true"><span>12 AM</span><span>6 AM</span><span>Noon</span><span>6 PM</span></div>`;
  const most = `<p class="cr-k">The busiest hour of the day: ${hourTxt(busy)} to ${hourTxt((busy + 1) % 24)}, with ${count(byHour[busy], 'game')}.</p>`;
  const html =
    `<div class="cr-when"><div>${legendShades(cuts, 'Games in an hour')}${clock}</div>` +
    `<div class="cr-margins"><h5>Games each day of the week</h5>${dayBars}<h5>Games each hour of the day</h5>${hourBars}${most}</div></div>` +
    `<p class="sr" aria-live="polite" data-say="clock"></p>`;
  return { html, reads };
}

/** The games of each day of the week, Monday first, and of each hour of the day, from a week of hours. */
export function weekTotals(week: readonly number[]): { byDay: number[]; byHour: number[] } {
  const byDay = new Array<number>(7).fill(0);
  const byHour = new Array<number>(24).fill(0);
  week.forEach((n, i) => {
    byDay[Math.floor(i / 24)] += n;
    byHour[i % 24] += n;
  });
  return { byDay, byHour };
}
