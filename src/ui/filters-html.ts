// The filter row above the report.

import { N } from '../core/format.ts';
import { tcLabel } from '../core/timecontrol.ts';
import type { Filters, GameRecord } from '../core/types.ts';
import { esc } from './esc.ts';

export interface FiltersView {
  html: string;
  /**
   * The time control to hold from now on: "all" when the one that was selected
   * has no games in the chosen time class, otherwise unchanged.
   */
  tc: string;
}

export function filtersView(G: readonly GameRecord[], f: Filters): FiltersView {
  // Plain objects on purpose: ties in the time-control list fall in the order JavaScript lists keys.
  const cnt: Record<string, number> = {};
  const tcs: Record<string, number> = {};
  const years = new Set<number>();
  for (const g of G) {
    cnt[g.k] = (cnt[g.k] || 0) + 1;
    years.add(new Date(g.t * 1000).getUTCFullYear());
    if (f.cls === 'all' || g.k === f.cls) tcs[g.tc] = (tcs[g.tc] || 0) + 1;
  }
  const classes = ['ultrabullet', 'bullet', 'blitz', 'rapid', 'classical', 'daily'].filter((k) => cnt[k]);
  const chip = (k: string, label: string, n: number): string =>
    `<button type="button" role="radio" data-cls="${k}" aria-checked="${f.cls === k}">${label}<span>${N(n)}</span></button>`;
  const tcList = Object.entries(tcs)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 14);
  const tc = f.tc !== 'all' && !tcs[f.tc] ? 'all' : f.tc;
  const yrs = [...years].sort((a, b) => b - a);
  const periods: string[][] = [
    ['all', 'All time'],
    ['12m', 'Last 12 months'],
    ['3m', 'Last 3 months'],
    ...yrs.map((y) => [String(y), String(y)]),
  ];
  const html = `<div class="chips" role="radiogroup" aria-label="Game type">${chip('all', 'All', G.length)}${classes.map((k) => chip(k, k[0].toUpperCase() + k.slice(1), cnt[k])).join('')}</div>
      <label>Time control <select id="f-tc"><option value="all">All</option>${tcList.map(([t, n]) => `<option value="${esc(t)}"${tc === t ? ' selected' : ''}>${esc(tcLabel(t))} (${N(n)})</option>`).join('')}</select></label>
      <label>Period <select id="f-per">${periods.map(([v, l]) => `<option value="${v}"${f.per === v ? ' selected' : ''}>${l}</option>`).join('')}</select></label>
      <label><input type="checkbox" id="f-rated"${f.rated ? ' checked' : ''}> Rated only</label>`;
  return { html, tc };
}
