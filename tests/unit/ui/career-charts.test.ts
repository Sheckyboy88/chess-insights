// The career section's charts of months and hours: the river of games by time class, every
// rating, and the clock of when the games began, with what each says of a month or an hour under
// the pointer or the keyboard. Pure functions: the view that puts them in a page, and answers the
// pointer and the keyboard with them, is tested in career-view.test.ts.

import { describe, expect, it } from 'vitest';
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
  flowOf,
  monthX,
  riverHtml,
  scaleOf,
  smooth,
  yearAxis,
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

  it('draws bands that never cross, however the months go up and down', () => {
    // Every point of a band's edge is an average of the months around it with weights the same for
    // every edge, so an edge that is below another at every month is below it everywhere. Read
    // both curves at the same places along them and compare.
    const months = 40;
    let seed = 7;
    const rand = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 30;
    const low = Array.from({ length: months }, rand);
    const high = low.map((v) => v + rand() * (seed % 3 === 0 ? 0 : 1));
    const a = sample(smooth(low, months));
    const b = sample(smooth(high, months));
    expect(a.length).toBe(b.length);
    for (let i = 0; i < a.length; i++) {
      expect(a[i][0]).toBeCloseTo(b[i][0], 0);
      expect(a[i][1]).toBeLessThanOrEqual(b[i][1] + 0.11);
    }
    // The ends run flat to the edges of the box.
    expect(a[0]).toEqual([0, Math.round(low[0] * 10) / 10]);
    expect(a[a.length - 1][0]).toBe(1000);
  });

  it('puts each month in the middle of its share of the width', () => {
    expect(monthX(0, 4)).toBe(125);
    expect(monthX(3, 4)).toBe(875);
  });

  it('names the years along the bottom, as many as fit, and the first only when it has room', () => {
    const spans = (h: string) => [...h.matchAll(/left:([\d.]+)%">(\d+)</g)].map((m) => [+m[1], +m[2]]);
    // May 2022 to December 2026: 2022 has eight months of room, so it is named at the left edge.
    expect(spans(yearAxis(2022 * 12 + 4, 56))).toEqual([
      [0, 2022],
      [14.29, 2023],
      [35.71, 2024],
      [57.14, 2025],
      [78.57, 2026],
    ]);
    // November 2022 on: two months of 2022 are too few to hold its number.
    expect(spans(yearAxis(2022 * 12 + 10, 50)).map((s) => s[1])).toEqual([2023, 2024, 2025, 2026]);
    // A long career names every second, fifth or tenth year.
    expect(spans(yearAxis(2000 * 12, 26 * 12)).map((s) => s[1])).toEqual([2000, 2005, 2010, 2015, 2020]);
    expect(spans(yearAxis(2010 * 12, 12 * 12)).map((s) => s[1])).toEqual([
      2010, 2012, 2014, 2016, 2018, 2020,
    ]);
    // A year that would begin at the right edge is not named: February 2023 to January 2025.
    expect(spans(yearAxis(2023 * 12 + 1, 24)).map((s) => s[1])).toEqual([2023, 2024]);
    expect(yearAxis(2023 * 12, 3)).toContain('aria-hidden="true"');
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
    // A band's name goes inside it only where it is wide enough to hold it.
    const names = [...r.html.matchAll(/<span class="cr-in k-(\w+)"/g)].map((m) => m[1]);
    expect(names.length).toBeGreaterThan(0);
    expect(names).not.toContain('daily');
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
    // Each month is a control point of the curves: along the band's top edge, then back along
    // its bottom edge from the last month.
    const bands = paths.map(([, , d]) => {
      const ys = [...d.matchAll(/Q[\d.]+ ([\d.]+)/g)].map((m) => +m[1]);
      expect(ys).toHaveLength(2 * fl.M);
      return { top: ys.slice(0, fl.M), bottom: ys.slice(fl.M).reverse() };
    });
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

/** The points of a path written by `smooth`, its curves read at eight places each. */
function sample(d: string): [number, number][] {
  const nums = (s: string): number[] => s.trim().split(/\s+/).map(Number);
  const parts = d.split(/(?=[LQ])/);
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
    const [cx, cy, ex, ey] = v;
    for (let k = 1; k <= 8; k++) {
      const t = k / 8;
      const u = 1 - t;
      out.push([u * u * x + 2 * u * t * cx + t * t * ex, u * u * y + 2 * u * t * cy + t * t * ey]);
    }
    [x, y] = [ex, ey];
  }
  return out;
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
    expect(r.html).not.toContain('<h5 class="cr-site">');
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
    expect([...r.html.matchAll(/<h5 class="cr-site">([^<]+)<\/h5>/g)].map((m) => m[1])).toEqual([
      'chess.com',
      'Lichess',
    ]);
    expect(Object.keys(r.reads)).toEqual(['rating-0', 'rating-1']);
    expect(r.reads['rating-0'][1]).toBe('End of Feb 2024\nBlitz: 1,250');
    expect(r.reads['rating-1'][1]).toBe('End of Feb 2024\nBlitz: 1,650');
    // The peak the records give is chess.com's, the rating card's site, so only its chart names it.
    const charts = r.html.split('<h5 class="cr-site">');
    expect(charts[1]).toContain('>Peak 1,250<');
    expect(charts[2]).not.toContain('cr-peak');
    expect(r.desc).toContain('Each site rates on a scale of its own');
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
    expect(k.html).toMatch(/Most begin between \d+ [AP]M and \d+ [AP]M: [\d,]+ games\./);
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
