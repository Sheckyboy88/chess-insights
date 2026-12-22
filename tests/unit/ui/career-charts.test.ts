// The career section's charts of months and hours: the river of games by time class, every
// rating, and the clock of when the games began, with what each says of a month or an hour under
// the pointer or the keyboard. Pure functions: the view that puts them in a page, and answers the
// pointer and the keyboard with them, is tested in career-view.test.ts.

import { describe, expect, it, vi } from 'vitest';
import { career, type Tz } from '../../../src/core/records.ts';
import type { GameRecord } from '../../../src/core/types.ts';
import {
  cellAt,
  cellBox,
  cellMid,
  cellPath,
  clockHtml,
  SIZE,
  weekTotals,
} from '../../../src/ui/career/clock.ts';
import { ratingsHtml, spread, stepLine } from '../../../src/ui/career/ratings.ts';
import { moveBy } from '../../../src/ui/career/readout.ts';
import {
  classOf,
  CLASSES,
  curveOf,
  curvePath,
  flowOf,
  gutterOf,
  highest,
  monthX,
  NAME_W,
  PILL_H,
  pillW,
  riverHtml,
  scaleOf,
  yearAxis,
  type Flow,
} from '../../../src/ui/career/river.ts';
import { download, loadNew, standardPlayer } from '../../support/archives.ts';
import { record } from '../../support/records.ts';

const UTC: Tz = () => 0;
const FIXTURE = loadNew(download(standardPlayer(300))).games;
const C300 = career(FIXTURE, FIXTURE, UTC, null);

/** Seconds since 1970 at noon UTC on a day. */
const at = (y: number, m: number, d: number, h = 12): number => Date.UTC(y, m, d, h) / 1000;

/** The text of a chart's legend entries, in order. */
const legend = (h: string): string[] =>
  [...(/<div class="cr-legend cr-ks">(.*?)<\/div>/.exec(h)?.[1] ?? '').matchAll(/<\/i>([^<]*)<\/span>/g)].map(
    (m) => m[1],
  );

// ---------- the river ----------

describe('the river', () => {
  it('counts every game by month and time class, the fastest class first and a game of none last', () => {
    const g = [
      record({ t: at(2024, 0, 5), k: 'blitz' }),
      record({ t: at(2024, 0, 9), k: 'bullet' }),
      record({ t: at(2024, 2, 1), k: 'blitz' }),
      record({ t: at(2024, 2, 2), k: '' }),
      record({ t: at(2024, 2, 3), k: 'daily' }),
    ];
    const fl = flowOf(career(g, g, UTC, null), UTC)!;
    expect(fl.m0).toBe(2024 * 12);
    // January to March: February has no games, and is still a month of the river.
    expect(fl.M).toBe(3);
    expect(fl.ks).toEqual(['bullet', 'blitz', 'daily', 'other']);
    expect(fl.n).toEqual([
      [1, 0, 0],
      [1, 0, 1],
      [0, 0, 1],
      [0, 0, 1],
    ]);
    expect(fl.total).toEqual([2, 0, 3]);
    expect(classOf('correspondence')).toBe('other');
    expect(CLASSES.map(classOf)).toEqual(CLASSES);
    expect(flowOf(career([], [], UTC, null), UTC)).toBeNull();
    expect(riverHtml(null)).toBeNull();
    // A career of one month has no river: a band of one width from end to end.
    const one = g.slice(0, 2);
    expect(flowOf(career(one, one, UTC, null), UTC)!.M).toBe(1);
    expect(riverHtml(flowOf(career(one, one, UTC, null), UTC))).toBeNull();
    expect(riverHtml(fl)).not.toBeNull();
  });

  it('puts a game in the month of the visitor, not of UTC', () => {
    // 1 February 2024, 01:00 UTC: still January for a visitor five hours behind.
    const g = [record({ t: at(2024, 1, 1, 1) })];
    const west: Tz = () => -300;
    expect(flowOf(career(g, g, west, null), west)!.m0).toBe(2024 * 12);
    expect(flowOf(career(g, g, UTC, null), UTC)!.m0).toBe(2024 * 12 + 1);
  });

  it('draws each band through every month, as thick as its games, with none at a month without them', () => {
    // Four classes over 40 months, a month without games in each now and then, and the river
    // read along each band's two edges, at the same places along both.
    const M = 40;
    let seed = 7;
    const rand = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const n = [0, 1, 2, 3].map(() =>
      Array.from({ length: M }, () => (rand() < 0.25 ? 0 : Math.round(rand() * 40))),
    );
    const total = n[0].map((_v, i) => n.reduce((a, row) => a + row[i], 0));
    const fl: Flow = { m0: 2020 * 12, M, ks: ['bullet', 'blitz', 'rapid', 'daily'], n, total };
    const paths = [...riverHtml(fl)!.html.matchAll(/<path class="k-(\w+)" d="M([^"]+)Z"/g)];
    expect(paths).toHaveLength(4);
    let perGame = 0;
    paths.forEach(([, , d], j) => {
      const [there, back] = halves(d);
      const top = sample(there);
      const bottom = sample(back).reverse();
      expect(top.length).toBe(bottom.length);
      for (let p = 0; p < top.length; p++) {
        expect(top[p][0]).toBeCloseTo(bottom[p][0], 5);
        // Never thinner than nothing.
        expect(bottom[p][1] - top[p][1]).toBeGreaterThanOrEqual(-0.11);
      }
      // At each month, as thick as its games, the same height a game in every band, and nothing
      // at a month without them.
      for (let i = 0; i < M; i++) {
        const x = Math.round(monthX(i, M) * 10) / 10;
        const at = top.findIndex(([tx]) => Math.abs(tx - x) < 1e-6);
        expect(at, `month ${i}`).toBeGreaterThan(-1);
        const thick = bottom[at][1] - top[at][1];
        if (!perGame && n[j][i] >= 20) perGame = thick / n[j][i];
        if (perGame) expect(thick).toBeCloseTo(n[j][i] * perGame, 0);
        if (!n[j][i]) expect(thick).toBeCloseTo(0, 0);
      }
      // Inside the box, from top to bottom.
      for (const [, y] of [...top, ...bottom]) {
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(100);
      }
    });
    expect(perGame).toBeGreaterThan(0);
    // The curve itself: through every value, and its control values never below the lesser of
    // the two months they join, so a band never goes below nothing.
    const c = curveOf([0, 10, 0, 0, 5, 30, 30, 2]);
    expect(c.v).toEqual([0, 10, 0, 0, 5, 30, 30, 2]);
    for (let i = 0; i < 7; i++)
      for (const v of [c.a[i], c.b[i]]) {
        expect(v).toBeGreaterThanOrEqual(Math.min(c.v[i], c.v[i + 1]) - 1e-9);
        expect(v).toBeLessThanOrEqual(Math.max(c.v[i], c.v[i + 1]) + 1e-9);
      }
    // Level at a month higher or lower than both its neighbours, and at the ends.
    expect([c.a[0], c.b[0], c.a[1], c.b[5], c.a[6]]).toEqual([0, 10, 10, 30, 30]);
    // The ends run flat to the edges of the box.
    expect(curvePath(c).startsWith('0 0L62.5 0C')).toBe(true);
    expect(curvePath(c).endsWith('L1000 2')).toBe(true);
    expect(curvePath(c, true).startsWith('1000 2L937.5 2C')).toBe(true);
  });

  it('draws a river over centuries, as a file with a year mistyped can make, in a call Safari can make', () => {
    // A file's dates run from the year 100 to 9999. The months of a career that long, or its river
    // read every eighth of a month, are more numbers than an engine takes as the arguments of one
    // call: Safari's takes 65,536, and the stand-in for Math.max here holds the river to that.
    const M = 70_000;
    const n = [new Array<number>(M).fill(0)];
    n[0][0] = 3;
    n[0][M - 1] = 5;
    const fl: Flow = { m0: 1000 * 12, M, ks: ['blitz'], n, total: n[0].slice() };
    const max = Math.max;
    const most = vi.spyOn(Math, 'max').mockImplementation((...xs: number[]) => {
      if (xs.length > 65_536) throw new RangeError('Maximum call stack size exceeded.');
      return max(...xs);
    });
    try {
      const r = riverHtml(fl)!;
      expect(r.desc).toContain('The busiest month was Apr 6833, with 5 games.');
      expect(r.reads).toHaveLength(M);
    } finally {
      most.mockRestore();
    }
    expect(highest([])).toBe(1);
    expect(highest([0.5, 7, 3])).toBe(7);
  });

  it('puts each month in the middle of its share of the width', () => {
    expect(monthX(0, 4)).toBe(125);
    expect(monthX(3, 4)).toBe(875);
  });

  it('names the years along the bottom, as many as fit, and the first only when it has room', () => {
    const spans = (h: string) => [...h.matchAll(/left:([\d.]+)%">(\d+)</g)].map((m) => [+m[1], +m[2]]);
    // May 2022 to December 2026: 2022 has eight months of room, so it is named at the left edge.
    expect(spans(yearAxis(2022 * 12 + 4, 56, 66))).toEqual([
      [0, 2022],
      [14.29, 2023],
      [35.71, 2024],
      [57.14, 2025],
      [78.57, 2026],
    ]);
    // November 2022 on: two months of 2022 are too few to hold its number.
    expect(spans(yearAxis(2022 * 12 + 10, 50, 66)).map((s) => s[1])).toEqual([2023, 2024, 2025, 2026]);
    // A long career names every second, fifth or tenth year.
    expect(spans(yearAxis(2000 * 12, 26 * 12, 66)).map((s) => s[1])).toEqual([2000, 2005, 2010, 2015, 2020]);
    expect(spans(yearAxis(2010 * 12, 12 * 12, 66)).map((s) => s[1])).toEqual([
      2010, 2012, 2014, 2016, 2018, 2020,
    ]);
    // Over centuries, as a file with a year mistyped can make, every 20th, 50th, 200th year.
    expect(spans(yearAxis(1900 * 12, 127 * 12, 66)).map((s) => s[1])).toEqual([
      1900, 1920, 1940, 1960, 1980, 2000,
    ]);
    expect(spans(yearAxis(1724 * 12, 301 * 12, 66)).map((s) => s[1])).toEqual([
      1750, 1800, 1850, 1900, 1950, 2000,
    ]);
    expect(spans(yearAxis(1024 * 12 + 4, 12_000, 66)).map((s) => s[1])).toEqual([1200, 1400, 1600, 1800]);
    // A year that would begin at the right edge is not named: February 2023 to January 2025.
    expect(spans(yearAxis(2023 * 12 + 1, 24, 66)).map((s) => s[1])).toEqual([2023, 2024]);
    expect(yearAxis(2023 * 12, 3, 66)).toContain('aria-hidden="true"');
    // Beside the gutter of the chart above it, so that the years line up with its months.
    expect(yearAxis(2023 * 12, 3, 92)).toContain('style="margin-right:92px"');
  });

  it('leaves a gutter beside the charts of months as wide as the longest name at the end of a line', () => {
    // Room for the river's scale at least, and for each name 10 pixels from its line.
    expect(gutterOf(['bullet', 'blitz', 'rapid', 'daily'])).toBe(66);
    expect(gutterOf(['ultrabullet', 'blitz'])).toBe(NAME_W.ultrabullet + 14);
    expect(gutterOf(['blitz', 'other'])).toBe(NAME_W.other + 14);
    // The river, every rating and their years share it.
    const g = [
      record({ t: at(2024, 0, 5), k: 'blitz', me: 1200 }),
      record({ t: at(2024, 2, 2), k: '', me: 1300 }),
    ];
    const c = career(g, g, UTC, null);
    const fl = flowOf(c, UTC)!;
    const html = riverHtml(fl)!.html + ratingsHtml(c, UTC, fl)!.html;
    expect(
      [...html.matchAll(/class="(cr-read [\w-]+|cr-years-axis)" style="margin-right:(\d+)px"/g)].map(
        (m) => `${m[1]} ${m[2]}`,
      ),
    ).toEqual([
      `cr-read cr-river-box ${NAME_W.other + 14}`,
      `cr-years-axis ${NAME_W.other + 14}`,
      `cr-read cr-lines-box ${NAME_W.other + 14}`,
      `cr-years-axis ${NAME_W.other + 14}`,
    ]);
  });

  it('measures the river with the roundest number of games that fits', () => {
    // A game is 2 units tall: 20 games are 40, the most the scale may be.
    expect(scaleOf(2, 40)).toBe(20);
    expect(scaleOf(0.4, 40)).toBe(100);
    expect(scaleOf(0.08, 40)).toBe(500);
    // With games taller than the most, the scale is one game.
    expect(scaleOf(48, 40)).toBe(1);
  });

  it('says what each month holds, names wide bands inside them, and gives every year as a table', () => {
    const fl = flowOf(C300, UTC)!;
    const r = riverHtml(fl)!;
    expect(r.reads).toHaveLength(fl.M);
    r.reads.forEach((read, i) => {
      const [head, ...rows] = read.split('\n');
      expect(head).toMatch(new RegExp(`^[A-Z][a-z]{2} \\d{4}: ${fl.total[i]} games?$`));
      expect(rows.reduce((a, row) => a + +row.split(': ')[1], 0)).toBe(fl.total[i]);
    });
    // Each class in the legend with its games, and the legend's numbers add up to them all.
    const entries = legend(r.html);
    expect(entries.map((e) => e.replace(/ [\d,]+$/, ''))).toEqual(['Bullet', 'Blitz', 'Rapid', 'Daily']);
    expect(entries.reduce((a, e) => a + +e.split(' ')[1].replace(',', ''), 0)).toBe(300);
    // A band's name goes inside it, in a pill the page shows where the river is wide enough.
    const names = [...r.html.matchAll(/<span class="cr-in k-(\w+)"[^>]* data-w="(\d+)" hidden/g)];
    expect(names.length).toBeGreaterThan(0);
    expect(names.map((m) => m[1])).not.toContain('daily');
    const busiest = fl.total.indexOf(Math.max(...fl.total));
    expect(r.desc).toContain(`with ${Math.max(...fl.total)} games.`);
    expect(r.html).toContain(`data-read="river" data-n="${fl.M}"`);
    expect(r.html).toContain(`data-say="river"`);
    expect(r.reads[busiest]).toMatch(/^\w{3} \d{4}: \d+ games/);
    // The table: a year a row, whose cells add up to the year's games.
    const rows = [...r.html.matchAll(/<tr><th scope="row">(\d{4})<\/th>(.*?)<\/tr>/g)];
    let sum = 0;
    for (const [, , cells] of rows) {
      const v = [...cells.matchAll(/>([\d,]+)</g)].map((m) => +m[1].replace(',', ''));
      expect(v.slice(0, -1).reduce((a, b) => a + b, 0)).toBe(v[v.length - 1]);
      sum += v[v.length - 1];
    }
    expect(sum).toBe(300);
    expect(r.html).not.toContain('NaN');
  });

  it('stacks the bands down from the top of the river, its middle on the middle of the box, each as thick as its games', () => {
    const fl = flowOf(C300, UTC)!;
    const paths = [...riverHtml(fl)!.html.matchAll(/<path class="k-(\w+)" d="([^"]+)"/g)];
    expect(paths.map((p) => p[1])).toEqual(fl.ks);
    // The curves go through each month: along the band's top edge, then back along its bottom
    // edge from the last month.
    const xs = new Set(
      Array.from({ length: fl.M }, (_v, i) => String(Math.round(monthX(i, fl.M) * 10) / 10)),
    );
    const bands = paths.map(([, , d]) => {
      const ys = [...d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].filter((m) => xs.has(m[1])).map((m) => +m[2]);
      expect(ys).toHaveLength(2 * fl.M);
      return { top: ys.slice(0, fl.M), bottom: ys.slice(fl.M).reverse() };
    });
    // The river where it is widest, between two months as one band thins and the next grows, fills
    // the box less a margin of 2 at the top and the bottom.
    let widest = 0;
    for (const [, , d] of paths) {
      const [there, back] = halves(d.slice(1, -1));
      for (const [, y] of [...sample(there), ...sample(back)]) {
        expect(y).toBeGreaterThanOrEqual(2 - 0.11);
        expect(y).toBeLessThanOrEqual(98 + 0.11);
        widest = Math.max(widest, Math.abs(y - 50));
      }
    }
    expect(widest).toBeGreaterThanOrEqual(48 - 0.11);
    const last = bands[bands.length - 1];
    const busiest = fl.total.indexOf(Math.max(...fl.total));
    const perGame = (last.bottom[busiest] - bands[0].top[busiest]) / fl.total[busiest];
    expect(perGame).toBeGreaterThan(0);
    for (let i = 0; i < fl.M; i++) {
      // The river's middle is the box's.
      expect(bands[0].top[i] + last.bottom[i]).toBeCloseTo(100, 0);
      bands.forEach((b, j) => {
        expect(b.bottom[i] - b.top[i]).toBeCloseTo(fl.n[j][i] * perGame, 0);
        if (j > 0) expect(b.top[i]).toBeCloseTo(bands[j - 1].bottom[i], 1);
      });
    }
  });

  it('fits the river in its box where it is widest, which can be between two months', () => {
    // Blitz falls from its peak as rapid climbs to its own: the two are 42 games together in the
    // busiest month, and more than 44 between it and the next.
    const n = [
      [4, 26, 11, 2],
      [2, 16, 30, 4],
    ];
    const fl: Flow = { m0: 2024 * 12, M: 4, ks: ['blitz', 'rapid'], n, total: [6, 42, 41, 6] };
    const paths = [...riverHtml(fl)!.html.matchAll(/<path class="k-(\w+)" d="M([^"]+)Z"/g)];
    const ys = paths.flatMap(([, , d]) => halves(d).flatMap((half) => sample(half).map(([, y]) => y)));
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(2 - 0.11);
    expect(Math.max(...ys)).toBeLessThanOrEqual(98 + 0.11);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThanOrEqual(96 - 0.22);
  });

  it('puts a pill with a band’s name where it keeps inside the band, once the river is wide enough', () => {
    // Read each band of the 3,000-game fixture's river along the width of its name's pill, with
    // the river as narrow as the page shows it at: the pill stays clear of both edges of its band.
    const games = loadNew(download(standardPlayer(3000))).games;
    const c = career(games, games, UTC, null);
    const fl = flowOf(c, UTC)!;
    const html = riverHtml(fl)!.html;
    const paths = new Map(
      [...html.matchAll(/<path class="k-(\w+)" d="M([^"]+)Z"/g)].map(([, k, d]) => {
        const [there, back] = halves(d);
        return [k, { top: sample(there), bottom: sample(back).reverse() }];
      }),
    );
    const names = [
      ...html.matchAll(
        /<span class="cr-in k-(\w+)" style="left:([\d.]+)%;top:([\d.]+)%" data-w="(\d+)" hidden aria-hidden="true">([^<]+)<\/span>/g,
      ),
    ];
    expect(names.length).toBeGreaterThan(1);
    for (const [, k, left, top, w, text] of names) {
      expect(text).toBe(k === 'other' ? 'No time class' : k.charAt(0).toUpperCase() + k.slice(1));
      const band = paths.get(k)!;
      // Half the pill's width, in the river's units, at a box of the width it asks for.
      const half = ((pillW(k) / 2) * 1000) / Number(w);
      const x0 = Number(left) * 10;
      expect(x0 - half).toBeGreaterThanOrEqual(0);
      expect(x0 + half).toBeLessThanOrEqual(1000);
      for (let x = x0 - half; x <= x0 + half; x += half / 20) {
        expect(yAt(band.top, x), `${k} top at ${x}`).toBeLessThanOrEqual(Number(top) - PILL_H + 0.11);
        expect(yAt(band.bottom, x), `${k} bottom at ${x}`).toBeGreaterThanOrEqual(
          Number(top) + PILL_H - 0.11,
        );
      }
    }
    // A pill is its name's width and its padding, and a name too wide for the narrowest band is
    // left out.
    expect(pillW('blitz')).toBe(NAME_W.blitz + 16);
  });

  it('draws one band, and says one game, for the smallest river: a game in each of two months', () => {
    const one = [record({ t: at(2024, 4, 1) })];
    expect(riverHtml(flowOf(career(one, one, UTC, null), UTC))).toBeNull();
    const g = [...one, record({ t: at(2024, 5, 1) })];
    const r = riverHtml(flowOf(career(g, g, UTC, null), UTC))!;
    expect(r.reads).toEqual(['May 2024: 1 game\nBlitz: 1', 'Jun 2024: 1 game\nBlitz: 1']);
    expect([...r.html.matchAll(/<path class="k-/g)]).toHaveLength(1);
    expect(r.html).toContain('<b>1 game</b>');
    expect(r.html).not.toContain('NaN');
  });
});

/**
 * A band's path, less its M and Z, as its two edges: along the top from the left, and back along
 * the bottom from the right. The top ends at the right edge of the box, where the bottom begins.
 */
function halves(d: string): [string, string] {
  const end = d.indexOf('L1000 ');
  const cut = d.indexOf('L1000 ', end + 1);
  return [d.slice(0, cut), d.slice(cut + 1)];
}

/** The points of a path written by `curvePath`, its curves read at eight places each. */
function sample(d: string): [number, number][] {
  const nums = (s: string): number[] => s.trim().split(/\s+/).map(Number);
  const parts = d.split(/(?=[LC])/);
  const out: [number, number][] = [];
  let [x, y] = nums(parts[0]);
  out.push([x, y]);
  for (const p of parts.slice(1)) {
    const v = nums(p.slice(1));
    if (p.startsWith('L')) {
      [x, y] = v;
      out.push([x, y]);
      continue;
    }
    const [ax, ay, bx, by, ex, ey] = v;
    for (let k = 1; k <= 8; k++) {
      const t = k / 8;
      const u = 1 - t;
      const at = (p0: number, p1: number, p2: number, p3: number): number =>
        u * u * u * p0 + 3 * u * u * t * p1 + 3 * u * t * t * p2 + t * t * t * p3;
      out.push([at(x, ax, bx, ex), at(y, ay, by, ey)]);
    }
    [x, y] = [ex, ey];
  }
  return out;
}

/** A path's curves read at `x`, where it crosses it. */
function yAt(points: [number, number][], x: number): number {
  for (let k = 1; k < points.length; k++) {
    const [x0, y0] = points[k - 1];
    const [x1, y1] = points[k];
    if (x >= Math.min(x0, x1) && x <= Math.max(x0, x1))
      return x1 === x0 ? Math.min(y0, y1) : y0 + ((x - x0) / (x1 - x0)) * (y1 - y0);
  }
  throw new Error(`No point of the path at ${x}.`);
}

// ---------- every rating ----------

describe('every rating', () => {
  it('keeps the names at the ends of the lines apart, in their order, inside the chart', () => {
    const ys = [0.5, 0.52, 0.51, 0.1, 0.98, 0.99];
    const out = spread(ys, 0.09);
    const order = (v: number[]) => v.map((_y, i) => i).sort((a, b) => v[a] - v[b]);
    expect(order(out)).toEqual(order(ys));
    const sorted = [...out].sort((a, b) => a - b);
    for (let i = 1; i < sorted.length; i++)
      expect(sorted[i] - sorted[i - 1]).toBeGreaterThanOrEqual(0.09 - 1e-9);
    expect(Math.min(...out)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...out)).toBeLessThanOrEqual(1);
    // Names that are far enough apart stay where they are.
    expect(spread([0.2, 0.6], 0.09)).toEqual([0.2, 0.6]);
  });

  it('draws a rating as steps, and a break of more than two months as dots', () => {
    const X = (day: number) => day;
    const Y = (v: number) => v / 10;
    // Days 0, 10 and 20 played, then nothing until day 200.
    const { on, off } = stepLine({ days: [0, 10, 20, 200], vs: [1000, 1010, 990, 1020] }, X, Y);
    expect(on).toBe('M0 100H10V101H20V99M200 99V102');
    expect(off).toBe('M20 99H200');
    // Played every week: no dots.
    expect(stepLine({ days: [0, 7, 14], vs: [1000, 1000, 1010] }, X, Y).off).toBe('');
  });

  it('draws a line for each class, a dot at each peak, and names the peak the records give', () => {
    const fl = flowOf(C300, UTC)!;
    const r = ratingsHtml(C300, UTC, fl)!;
    const classes = [...r.html.matchAll(/<path class="k-(\w+)" d=/g)].map((m) => m[1]);
    expect(classes).toEqual(['bullet', 'blitz', 'rapid', 'daily']);
    expect([...r.html.matchAll(/<i class="cr-dot k-/g)]).toHaveLength(4);
    // One peak is named, the record's, in its class.
    const named = [...r.html.matchAll(/<span class="cr-peak[^"]*"[^>]*>Peak ([\d,]+)<\/span>/g)];
    expect(named).toHaveLength(1);
    expect(+named[0][1].replace(',', '')).toBe(C300.records.peak!.v);
    // Every line's name beside its end.
    expect([...r.html.matchAll(/<span class="cr-end"[^>]*>(\w+)<\/span>/g)].map((m) => m[1])).toEqual([
      'Bullet',
      'Blitz',
      'Rapid',
      'Daily',
    ]);
    expect(r.html).toContain(`data-read="rating-0" data-n="${fl.M}"`);
    expect(r.html).not.toContain('class="cr-site"');
    expect(r.html).not.toContain('NaN');
  });

  it("says each class's rating at the end of each month, and nothing before its first game", () => {
    const g = [
      record({ t: at(2024, 0, 3), k: 'blitz', me: 1200 }),
      record({ t: at(2024, 0, 20), k: 'blitz', me: 1215 }),
      record({ t: at(2024, 2, 9), k: 'rapid', me: 1400 }),
      record({ t: at(2024, 2, 10), k: 'blitz', me: 1190 }),
    ];
    const c = career(g, g, UTC, 'blitz');
    const r = ratingsHtml(c, UTC, flowOf(c, UTC))!;
    expect(r.reads['rating-0']).toEqual([
      'End of Jan 2024\nBlitz: 1,215',
      'End of Feb 2024\nBlitz: 1,215',
      'End of Mar 2024\nBlitz: 1,190\nRapid: 1,400',
    ]);
    // The legend: the last rating and the peak.
    expect(legend(r.html)).toEqual(['Blitz: 1,190 last, peak 1,215', 'Rapid: 1,400 last, peak 1,400']);
    // The table: first, peak and last, each with its day.
    expect(r.html).toContain(
      '<tr><th scope="row">Blitz</th><td class="num">1,200 <span class="cr-k">Jan 3, 2024</span></td><td class="num">1,215 <span class="cr-k">Jan 20, 2024</span></td><td class="num">1,190 <span class="cr-k">Mar 10, 2024</span></td></tr>',
    );
    // Before its first rated game, a month says so.
    const late = [record({ t: at(2024, 0, 3), ra: false, me: 0 }), record({ t: at(2024, 1, 3), me: 1300 })];
    const c2 = career(late, late, UTC, 'blitz');
    expect(ratingsHtml(c2, UTC, flowOf(c2, UTC))!.reads['rating-0'][0]).toBe(
      'End of Jan 2024\nNo rated games yet',
    );
  });

  it('has nothing to draw when no game has a rating', () => {
    const g = [record({ me: 0, ra: false }), record({ me: 0, ra: false })];
    const c = career(g, g, UTC, null);
    expect(ratingsHtml(c, UTC, flowOf(c, UTC))).toBeNull();
    expect(ratingsHtml(c, UTC, null)).toBeNull();
  });

  it('draws a chart for each site, since each rates on a scale of its own', () => {
    const pool = (g: GameRecord): string =>
      g.u.startsWith('https://lichess.org/') ? 'Lichess' : 'chess.com';
    const g = [
      record({ t: at(2024, 0, 3), me: 1200 }),
      record({ t: at(2024, 0, 4), me: 1650, u: 'https://lichess.org/abcdefgh' }),
      record({ t: at(2024, 1, 4), me: 1250 }),
    ];
    const c = career(g, g, UTC, 'blitz', pool, 'chess.com');
    const r = ratingsHtml(c, UTC, flowOf(c, UTC))!;
    // Each under a heading of its own, one level below the card's.
    expect([...r.html.matchAll(/<h4 class="cr-site">([^<]+)<\/h4>/g)].map((m) => m[1])).toEqual([
      'chess.com',
      'Lichess',
    ]);
    expect(Object.keys(r.reads)).toEqual(['rating-0', 'rating-1']);
    expect(r.reads['rating-0'][1]).toBe('End of Feb 2024\nBlitz: 1,250');
    expect(r.reads['rating-1'][1]).toBe('End of Feb 2024\nBlitz: 1,650');
    // The peak the records give is chess.com's, the rating card's site, so only its chart names it.
    const charts = r.html.split('<h4 class="cr-site">');
    expect(charts[1]).toContain('>Peak 1,250<');
    expect(charts[2]).not.toContain('cr-peak');
    expect(r.desc).toContain('Each site rates on a scale of its own');
    // Each chart's name says its site as the records say it.
    expect(r.html).toContain('aria-label="Ratings on chess.com, by time class,');
    expect(r.html).toContain('aria-label="Ratings on Lichess, by time class,');
    // A PGN file's games are rated on a scale of the file's.
    const filed = (g: GameRecord): string => (g.u.startsWith('https://lichess.org/') ? 'file' : 'chess.com');
    const cf = career(g, g, UTC, 'blitz', filed, 'chess.com');
    const rf = ratingsHtml(cf, UTC, flowOf(cf, UTC))!;
    expect(rf.html).toContain('<h4 class="cr-site">PGN files</h4>');
    expect(rf.html).toContain('aria-label="Ratings in the PGN files, by time class,');
  });

  it('reaches a peak that came in the middle of a day, with the line and the scale', () => {
    // Up to 1,450 in the first game of a day that ends at 1,380: the day's rating is 1,380, and
    // its peak 1,450.
    const g = [
      record({ t: at(2024, 0, 3, 9), me: 1300 }),
      record({ t: at(2024, 0, 9, 9), me: 1450 }),
      record({ t: at(2024, 0, 9, 18), me: 1380 }),
      record({ t: at(2024, 2, 1), me: 1350 }),
    ];
    const c = career(g, g, UTC, 'blitz');
    const r = ratingsHtml(c, UTC, flowOf(c, UTC))!;
    const dot = /<i class="cr-dot k-blitz" style="left:([\d.]+)%;top:([\d.]+)%">/.exec(r.html)!;
    // Inside the chart: the scale reaches the peak, not only the ratings the days ended on.
    expect(+dot[2]).toBeGreaterThanOrEqual(0);
    const ticks = [...r.html.matchAll(/<span style="top:[\d.]+%">([\d,]+)<\/span>/g)].map((m) =>
      Number(m[1].replace(',', '')),
    );
    expect(Math.max(...ticks)).toBeGreaterThanOrEqual(1450);
    // The line goes up to it on its day and back down to where the day ended.
    const d = /<path class="k-blitz" d="([^"]+)"/.exec(r.html)![1];
    const ys = [...d.matchAll(/V([\d.]+)/g)].map((m) => +m[1]);
    expect(Math.min(...ys)).toBeCloseTo(+dot[2], 0);
    // As steps: a spike where the peak is not where its slot ends.
    const X = (day: number) => day;
    const Y = (v: number) => v / 10;
    expect(stepLine({ days: [0, 10, 20], vs: [1000, 1010, 990], peak: { v: 1040, day: 10 } }, X, Y).on).toBe(
      'M0 100H10V101V104V101H20V99',
    );
    // and none where it is.
    expect(stepLine({ days: [0, 10, 20], vs: [1000, 1040, 990], peak: { v: 1040, day: 10 } }, X, Y).on).toBe(
      'M0 100H10V104H20V99',
    );
    expect(stepLine({ days: [0, 10], vs: [1000, 990], peak: { v: 1030, day: 0 } }, X, Y).on).toBe(
      'M0 100V103V100H10V99',
    );
  });
});

// ---------- the clock ----------

describe('the clock', () => {
  it('finds every cell at its own middle, and none in the middle, outside, or in the gap at midnight', () => {
    for (let d = 0; d < 7; d++)
      for (let h = 0; h < 24; h++) {
        const [x, y] = cellMid(d, h);
        expect(cellAt(x, y)).toBe(d * 24 + h);
        expect(cellPath(d, h)).toMatch(/^M[\d. ]+A[\d. ]+L[\d. ]+A[\d. ]+Z$/);
      }
    expect(cellAt(SIZE / 2, SIZE / 2)).toBe(-1);
    expect(cellAt(SIZE / 2, 2)).toBe(-1);
    // Straight up from the middle, through Thursday's ring: the gap where the days are named.
    expect(cellAt(SIZE / 2, SIZE / 2 - 40 - 3.5 * 11)).toBe(-1);
    // Noon is at the bottom, the morning before it on the right, and six in the morning to the right.
    expect(cellAt(SIZE / 2 + 1, SIZE / 2 + 60) % 24).toBe(11);
    expect(cellAt(SIZE / 2 - 1, SIZE / 2 + 60) % 24).toBe(12);
    expect(cellAt(SIZE / 2 + 60, SIZE / 2 - 1) % 24).toBe(5);
  });

  it('boxes every cell: its outline and its middle are inside the box, which is no bigger than they need', () => {
    for (let d = 0; d < 7; d++)
      for (let h = 0; h < 24; h++) {
        const [x0, y0, x1, y1] = cellBox(d, h);
        const [mx, my] = cellMid(d, h);
        expect(mx > x0 && mx < x1 && my > y0 && my < y1).toBe(true);
        // The outline's corners, as cellPath writes them, are inside it, and each side of the box
        // is reached by the outline, to within the gap drawn round each cell.
        const xy = (cellPath(d, h).match(/[\d.]+ [\d.]+(?=A|L|Z)/g) ?? []).map((q) =>
          q.split(' ').map(Number),
        );
        expect(xy).toHaveLength(4);
        for (const [x, y] of xy)
          expect(x >= x0 - 0.1 && x <= x1 + 0.1 && y >= y0 - 0.1 && y <= y1 + 0.1).toBe(true);
        expect(Math.min(...xy.map((q) => q[0])) - x0).toBeLessThan(1.2);
        expect(y1 - Math.max(...xy.map((q) => q[1]))).toBeLessThan(1.2);
      }
    // At six in the morning, on Sunday's ring, a cell is taller than it is wide.
    const [x0, y0, x1, y1] = cellBox(6, 6);
    expect(y1 - y0).toBeGreaterThan(x1 - x0);
  });

  it('adds up each day of the week and each hour of the day', () => {
    const week = Array.from({ length: 168 }, (_v, i) => i % 5);
    const { byDay, byHour } = weekTotals(week);
    expect(byDay).toHaveLength(7);
    expect(byHour).toHaveLength(24);
    const all = week.reduce((a, b) => a + b, 0);
    expect(byDay.reduce((a, b) => a + b, 0)).toBe(all);
    expect(byHour.reduce((a, b) => a + b, 0)).toBe(all);
    expect(byHour[0]).toBe([0, 24, 48, 72, 96, 120, 144].reduce((a, i) => a + (i % 5), 0));
  });

  it('says what each hour of the week holds, starts the keyboard on the busiest, and gives the days and hours beside it', () => {
    const k = clockHtml(C300)!;
    expect(k.reads).toHaveLength(168);
    expect(k.reads[0]).toMatch(/^Mondays, 12 AM to 1 AM: [\d,]+ games?$/);
    expect(k.reads[167]).toMatch(/^Sundays, 11 PM to 12 AM: [\d,]+ games?$/);
    const top = C300.week.indexOf(Math.max(...C300.week));
    expect(k.html).toContain(`data-read="clock" data-n="168" data-start="${top}"`);
    expect(k.html).toContain(`The busiest hour was ${k.reads[top]}.`);
    // Each day's games beside the clock, Monday first, adding up to every live game.
    const days = [...k.html.matchAll(/<b>([\d,]+)<span class="sr"> games<\/span><\/b>/g)].map((m) =>
      Number(m[1].replace(',', '')),
    );
    expect(days).toEqual(weekTotals(C300.week).byDay);
    expect([...k.html.matchAll(/<div class="cr-vbars"[^>]*>(.*?)<\/div>/g)][0][1].match(/<i /g)).toHaveLength(
      24,
    );
    // The busiest hour of the day, with its games, as the bars beside it show it.
    const byHour = weekTotals(C300.week).byHour;
    const busy = byHour.indexOf(Math.max(...byHour));
    const h12 = (h: number) => `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;
    expect(k.html).toContain(
      `The busiest hour of the day: ${h12(busy)} to ${h12((busy + 1) % 24)}, with ${byHour[busy].toLocaleString('en-US')} games.`,
    );
    expect(k.html).not.toContain('NaN');
  });

  it('has no clock when no live game has a known start time', () => {
    const g = [record({ k: 'daily' }), record({ k: 'blitz', s: 0 })];
    expect(clockHtml(career(g, g, UTC, null))).toBeNull();
  });
});

// ---------- the keyboard ----------

describe('the keyboard on a chart', () => {
  it('goes a month at a time, a year with page up and down, and stops at the ends', () => {
    expect(moveBy('ArrowLeft', 5, 40, false)).toBe(4);
    expect(moveBy('ArrowRight', 5, 40, false)).toBe(6);
    expect(moveBy('ArrowLeft', 0, 40, false)).toBe(0);
    expect(moveBy('ArrowRight', 39, 40, false)).toBe(39);
    expect(moveBy('PageDown', 5, 40, false)).toBe(17);
    expect(moveBy('PageUp', 5, 40, false)).toBe(0);
    expect(moveBy('Home', 5, 40, false)).toBe(0);
    expect(moveBy('End', 5, 40, false)).toBe(39);
    // Up and down are the page's, to scroll it.
    expect(moveBy('ArrowUp', 5, 40, false)).toBe(-1);
    expect(moveBy('ArrowDown', 5, 40, false)).toBe(-1);
    expect(moveBy('a', 5, 40, false)).toBe(-1);
  });

  it('goes an hour at a time round the clock, and a day at a time up and down', () => {
    // Monday 11 PM, then Tuesday midnight.
    expect(moveBy('ArrowRight', 23, 168, true)).toBe(24);
    expect(moveBy('ArrowDown', 30, 168, true)).toBe(54);
    expect(moveBy('ArrowUp', 30, 168, true)).toBe(6);
    // Up from Monday and down from Sunday stay on the hour.
    expect(moveBy('ArrowUp', 3, 168, true)).toBe(3);
    expect(moveBy('ArrowDown', 160, 168, true)).toBe(160);
    expect(moveBy('End', 3, 168, true)).toBe(167);
    expect(moveBy('PageDown', 3, 168, true)).toBe(-1);
  });
});
