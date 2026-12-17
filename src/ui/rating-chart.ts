// The rating chart: a line for where each month ended and a band for its low to high.
// Pure geometry and markup. app.ts puts it into the page and wires the pointer.

import { MON, N } from '../core/format.ts';
import type { RatingStats } from '../core/types.ts';

const ML = 44;
const MR = 16;
const MT = 14;
const MB = 28;

export interface RatingTip {
  /** Where the marker line goes, in viewBox units. */
  cx: number;
  /** The rating the month ended on, as a height in viewBox units. */
  y: number;
  text: string;
}

export interface RatingChart {
  /** viewBox width and height. */
  W: number;
  H: number;
  /** The markup that goes inside the svg element. */
  markup: string;
  /** The month nearest to a pointer position given in viewBox units. */
  tipAt(x: number): RatingTip;
}

/**
 * The first round step, from `first` up, that `fits`: 1, 2, 2.5 and 5 times each power of ten.
 * Infinity when none does, as for a span that is not a number.
 */
function roundStep(first: number, fits: (step: number) => boolean): number {
  for (let p = 1; p < Infinity; p *= 10)
    for (const m of [1, 2, 2.5, 5]) if (m * p >= first && fits(m * p)) return m * p;
  return Infinity;
}

/**
 * `width` is the width of the box the chart sits in, in CSS pixels. 0 falls back to 600.
 * `soFar` while games are still arriving: the peak is then the peak of the months that are in.
 */
export function ratingChart(R: RatingStats, width: number, soFar = false): RatingChart {
  const W = width || 600;
  const H = Math.round(Math.max(200, Math.min(320, W * 0.38)));
  const M = R.months;
  const x0 = M[0].key;
  const x1 = M[M.length - 1].key + 1;
  let lo = Infinity;
  let hi = -Infinity;
  for (const m of M) {
    lo = Math.min(lo, m.lo);
    hi = Math.max(hi, m.hi);
  }
  const span = Math.max(50, hi - lo);
  // No more than five steps to the span, so no more than eight lines however far apart the
  // ratings are: 25, 50, 100, 200, 250, 500, 1000, 2000 and on.
  const stepY = roundStep(25, (s) => span / s <= 5);
  lo = Math.floor((lo - span * 0.05) / stepY) * stepY;
  hi = Math.ceil((hi + span * 0.05) / stepY) * stepY;
  // Ratings or months that are not numbers to draw, or too far apart for the scale to be one:
  // nothing is drawn, not even the surface the pointer moves over.
  if (!isFinite(lo) || !isFinite(hi) || !isFinite(x0) || !isFinite(x1))
    return { W, H, markup: '', tipAt: () => ({ cx: 0, y: 0, text: '' }) };
  const X = (k: number): number => ML + ((k - x0) / Math.max(1, x1 - x0)) * (W - ML - MR);
  const Y = (v: number): number => MT + ((hi - v) / (hi - lo)) * (H - MT - MB);
  let g = '';
  for (let i = 0, lines = Math.round((hi - lo) / stepY); i <= lines; i++) {
    const v = lo + i * stepY;
    g += `<line x1="${ML}" x2="${W - MR}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${ML - 8}" y="${Y(v) + 4}" text-anchor="end">${v}</text>`;
  }
  const y0 = Math.floor(x0 / 12);
  const y1 = Math.floor((x1 - 1) / 12);
  const yspan = y1 - y0 + 1;
  const room = Math.max(2, Math.floor((W - ML - MR) / 70));
  // The old page's rule, which falls back to every tenth year however many that makes: kept up to
  // two centuries, so that every chess.com career is drawn as it was (an archive can hold a game
  // dated 1970). Beyond, as only the dates in a file can be, round steps that fit the width.
  const fit = [1, 2, 3, 5, 10].find((s) => yspan / s <= room);
  const ystep = fit || (yspan <= 200 ? 10 : roundStep(10, (s) => yspan / s <= room));
  for (let y = Math.ceil(y0 / ystep) * ystep; y <= y1; y += ystep)
    if (y * 12 >= x0)
      g += `<line x1="${X(y * 12)}" x2="${X(y * 12)}" y1="${H - MB}" y2="${H - MB + 5}" stroke="var(--mute)"/><text x="${X(y * 12)}" y="${H - 8}" text-anchor="middle">${y}</text>`;
  const mid = (k: number): number => X(k + 0.5);
  const band =
    M.map((m) => `${mid(m.key).toFixed(1)},${Y(m.hi).toFixed(1)}`).join(' ') +
    ' ' +
    M.slice()
      .reverse()
      .map((m) => `${mid(m.key).toFixed(1)},${Y(m.lo).toFixed(1)}`)
      .join(' ');
  const line = M.map((m, i) => `${i ? 'L' : 'M'}${mid(m.key).toFixed(1)},${Y(m.close).toFixed(1)}`).join('');
  const pk = R.peak;
  const pd = new Date(pk.t * 1000);
  const pkey = pd.getUTCFullYear() * 12 + pd.getUTCMonth();
  const lastM = M[M.length - 1];
  const px = mid(pkey);
  const anchor = px > W - 120 ? 'end' : px < ML + 60 ? 'start' : 'middle';
  g += `<polygon points="${band}" fill="var(--you)" opacity=".16"/>`;
  g += `<path d="${line}" fill="none" stroke="var(--you)" stroke-width="2" stroke-linejoin="round"/>`;
  g += `<circle cx="${px}" cy="${Y(pk.v)}" r="5" fill="var(--you)" stroke="var(--bg)" stroke-width="2"/><text x="${px}" y="${Y(pk.v) - 10}" text-anchor="${anchor}" style="fill:var(--ink);font-weight:600">${soFar ? 'Peak so far:' : 'Peak'} ${pk.v}</text>`;
  g += `<circle cx="${mid(lastM.key)}" cy="${Y(lastM.close)}" r="5" fill="var(--you)" stroke="var(--bg)" stroke-width="2"/>`;
  g += `<line id="rx" y1="${MT}" y2="${H - MB}" stroke="var(--ink)" opacity="0"/><rect x="${ML}" y="0" width="${W - ML - MR}" height="${H}" fill="transparent" id="rhit"/>`;
  const tipAt = (x: number): RatingTip => {
    const k = x0 + ((x - ML) / (W - ML - MR)) * (x1 - x0);
    let best = M[0];
    for (const m of M) if (Math.abs(m.key + 0.5 - k) < Math.abs(best.key + 0.5 - k)) best = m;
    return {
      cx: mid(best.key),
      y: Y(best.close),
      text: `${MON[best.key % 12]} ${Math.floor(best.key / 12)}: ended ${best.close} (range ${best.lo}–${best.hi}, ${N(best.n)} games)`,
    };
  };
  return { W, H, markup: g, tipAt };
}
