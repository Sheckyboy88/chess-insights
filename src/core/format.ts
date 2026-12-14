// How numbers, clocks and dates are written.

import type { Color } from './types.ts';

export const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 0.5123 to "51.2%". */
export const P = (x: number): string => (Math.round(x * 1000) / 10).toFixed(1) + '%';
/** 0.5123 to "51%". */
export const P0 = (x: number): string => Math.round(x * 100) + '%';
/** 20000 to "20,000". */
export const N = (x: number | string): string => Number(x).toLocaleString('en-US');

/** Seconds to "m:ss", or "h:mm:ss" from an hour up. */
export const clockTxt = (seconds: number): string => {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor(s / 60) % 60;
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};

/** Seconds since 1970 to "Mar 2024", in UTC. */
export const monthTxt = (t: number): string => {
  const d = new Date(t * 1000);
  return `${MON[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};

export const side = (c: Color): string => (c === 'w' ? 'White' : 'Black');
