// The rating chart: where each thing is drawn, and what the pointer is told.

import { describe, expect, it } from 'vitest';
import type { RatingMonth, RatingStats } from '../../../src/core/types.ts';
import { ratingChart } from '../../../src/ui/rating-chart.ts';
import { rating } from '../../support/numbers.ts';

const key = (y: number, m: number): number => y * 12 + (m - 1);
const month = (y: number, m: number, lo: number, hi: number, close: number, n = 40): RatingMonth => ({
  key: key(y, m),
  lo,
  hi,
  close,
  n,
});
const at = (y: number, m: number): number => Date.UTC(y, m - 1, 15) / 1000;

/** Three months of 2026: the rating ends them on 1210, 1250 and 1240, and peaks at 1300 in March. */
const three = (over: Partial<RatingStats> = {}): RatingStats =>
  rating({
    months: [
      month(2026, 1, 1180, 1220, 1210),
      month(2026, 2, 1200, 1260, 1250, 1234),
      month(2026, 3, 1230, 1300, 1240),
    ],
    peak: { v: 1300, t: at(2026, 3) },
    now: 1240,
    ...over,
  });
/** A month a year from January of `from` to December of `to`, the rating climbing 10 a year. */
const years = (from: number, to: number): RatingStats => {
  const months = Array.from({ length: to - from + 1 }, (_, i) =>
    month(from + i, 1, 1000 + i * 10, 1020 + i * 10, 1010 + i * 10),
  );
  months.push(month(to, 12, 1000, 1020, 1010));
  return rating({ months, peak: { v: 1020 + (to - from) * 10, t: at(to, 1) } });
};

const gridLabels = (markup: string): number[] =>
  [...markup.matchAll(/text-anchor="end">(-?\d+)<\/text>/g)].map((m) => +m[1]);
const yearLabels = (markup: string): number[] =>
  [...markup.matchAll(/text-anchor="middle">(\d{4})<\/text>/g)].map((m) => +m[1]);
const linePoints = (markup: string): [number, number][] =>
  [.../<path d="([^"]+)"/.exec(markup)![1].matchAll(/[ML]([\d.]+),([\d.]+)/g)].map((m) => [+m[1], +m[2]]);
const bandPoints = (markup: string): [number, number][] =>
  /<polygon points="([^"]+)"/
    .exec(markup)![1]
    .split(' ')
    .map((p) => p.split(',').map(Number) as [number, number]);

describe('the size of the chart', () => {
  it.each([
    [600, 600, 228],
    [1200, 1200, 320],
    [390, 390, 200],
    [700, 700, 266],
  ])('in a box %d wide is %d by %d: 38%% as high as wide, between 200 and 320', (width, W, H) => {
    const c = ratingChart(three(), width);
    expect([c.W, c.H]).toEqual([W, H]);
  });

  it('is 600 wide when the box has no width yet', () => {
    expect(ratingChart(three(), 0).W).toBe(600);
  });
});

describe('the rating scale', () => {
  it('runs in round steps from just under the lowest rating to just over the highest', () => {
    // 1180 to 1300 is a span of 120: steps of 25 give no more than five to the span.
    expect(gridLabels(ratingChart(three(), 600).markup)).toEqual([
      1150, 1175, 1200, 1225, 1250, 1275, 1300, 1325,
    ]);
  });

  it.each([
    [1000, 1040, 25],
    [1000, 1250, 50],
    [1000, 1500, 100],
    [1000, 2000, 200],
    [1000, 2250, 250],
    [500, 3000, 500],
    [0, 3200, 1000],
  ])('from %d to %d is marked every %d', (lo, hi, step) => {
    const labels = gridLabels(
      ratingChart(rating({ months: [month(2026, 1, lo, hi, hi)], peak: { v: hi, t: at(2026, 1) } }), 600)
        .markup,
    );
    expect(labels[1] - labels[0]).toBe(step);
    expect(labels[0]).toBeLessThanOrEqual(lo);
    expect(labels.at(-1)).toBeGreaterThanOrEqual(hi);
    expect(labels.every((v) => v % step === 0)).toBe(true);
  });

  it.each([
    [0, 6000, 2000],
    [-8499, 9999, 5000],
    [1500, 99_999_999, 20_000_000],
  ])('from %d to %d, further apart than any two ratings, is marked every %d', (lo, hi, step) => {
    const labels = gridLabels(
      ratingChart(rating({ months: [month(2026, 1, lo, hi, hi)], peak: { v: hi, t: at(2026, 1) } }), 600)
        .markup,
    );
    expect(labels[1] - labels[0]).toBe(step);
    expect(labels[0]).toBeLessThanOrEqual(lo);
    expect(labels.at(-1)).toBeGreaterThanOrEqual(hi);
  });

  it('draws no more than eight lines across, however far apart the ratings are', () => {
    // From the security review: a file's rating of 99,999,999 beside one of 1,500 drew 110,000
    // lines, and one of 99,999,999,999 built markup until the engine refused it.
    for (const top of [2500, 5001, 99_999, 99_999_999, 99_999_999_999, Number.MAX_VALUE / 2]) {
      const R = rating({
        months: [month(2020, 1, 1500, 1500, 1500), month(2020, 2, top, top, top)],
        peak: { v: top, t: at(2020, 2) },
        now: top,
      });
      const { markup } = ratingChart(R, 600);
      expect((markup.match(/stroke="var\(--line\)"/g) ?? []).length, String(top)).toBeLessThanOrEqual(8);
    }
  });

  it('draws nothing, not even the surface the pointer moves over, for ratings that are not numbers', () => {
    for (const [lo, hi] of [
      [1500, Infinity],
      [-Infinity, 1500],
      [NaN, 1500],
      [1500, Number.MAX_VALUE],
    ]) {
      const R = rating({ months: [month(2026, 1, lo, hi, 1500)], peak: { v: 1500, t: at(2026, 1) } });
      expect(ratingChart(R, 600).markup, `${lo} to ${hi}`).toBe('');
    }
  });

  it('gives a rating that never moved a span of 50 to sit in', () => {
    expect(
      gridLabels(
        ratingChart(
          rating({ months: [month(2026, 1, 1200, 1200, 1200)], peak: { v: 1200, t: at(2026, 1) } }),
          600,
        ).markup,
      ),
    ).toEqual([1175, 1200, 1225]);
  });

  it('puts a higher rating higher on the page', () => {
    const [jan, feb, mar] = linePoints(ratingChart(three(), 600).markup);
    // The months end on 1210, 1250 and 1240.
    expect(feb[1]).toBeLessThan(mar[1]);
    expect(mar[1]).toBeLessThan(jan[1]);
  });

  it('keeps everything between the top margin and the axis', () => {
    const c = ratingChart(three(), 600);
    for (const [, y] of [...linePoints(c.markup), ...bandPoints(c.markup)]) {
      expect(y).toBeGreaterThanOrEqual(14);
      expect(y).toBeLessThanOrEqual(c.H - 28);
    }
  });
});

describe('the months', () => {
  it('are drawn at their middles, evenly across the width between the margins', () => {
    // 600 wide leaves 540 between a left margin of 44 and a right one of 16: 180 a month.
    expect(linePoints(ratingChart(three(), 600).markup).map((p) => p[0])).toEqual([134, 314, 494]);
  });

  it('have a band from each low to each high: the highs forward, then the lows back', () => {
    const band = bandPoints(ratingChart(three(), 600).markup);
    expect(band.map((p) => p[0])).toEqual([134, 314, 494, 494, 314, 134]);
    // Each high is above its low.
    for (let i = 0; i < 3; i++) expect(band[i][1]).toBeLessThan(band[5 - i][1]);
  });

  it('leave a gap in the width for a month with no games', () => {
    const R = three({ months: [month(2026, 1, 1180, 1220, 1210), month(2026, 3, 1230, 1300, 1240)] });
    expect(linePoints(ratingChart(R, 600).markup).map((p) => p[0])).toEqual([134, 494]);
  });

  it('copes with a single month', () => {
    const c = ratingChart(
      rating({ months: [month(2026, 6, 1180, 1220, 1210)], peak: { v: 1220, t: at(2026, 6) } }),
      600,
    );
    expect(linePoints(c.markup)).toHaveLength(1);
    expect(c.markup).not.toContain('NaN');
    expect(c.tipAt(300).text).toBe('Jun 2026: ended 1210 (range 1180–1220, 40 games)');
  });
});

describe('the years along the bottom', () => {
  it('are marked where each begins, when it begins inside the chart', () => {
    expect(yearLabels(ratingChart(three(), 600).markup)).toEqual([2026]);
    // March 2025 to February 2026: 2025 began before the chart did.
    const R = rating({
      months: [month(2025, 3, 1000, 1020, 1010), month(2026, 2, 1000, 1020, 1010)],
      peak: { v: 1020, t: at(2025, 3) },
    });
    const c = ratingChart(R, 600);
    expect(yearLabels(c.markup)).toEqual([2026]);
    // January 2026 is 10 of the chart's 12 months along.
    expect(c.markup).toContain(`<line x1="${44 + (10 / 12) * 540}" x2="${44 + (10 / 12) * 540}"`);
  });

  it('thin out when there are too many for the width', () => {
    // 17 years. A wide chart has room for every other one, a phone for every fifth.
    expect(yearLabels(ratingChart(years(2010, 2026), 1200).markup)).toEqual([
      2010, 2012, 2014, 2016, 2018, 2020, 2022, 2024, 2026,
    ]);
    expect(yearLabels(ratingChart(years(2010, 2026), 390).markup)).toEqual([2010, 2015, 2020, 2025]);
  });

  it('fall back to every tenth year, as the old page did, for a career of up to two centuries', () => {
    // An archive can hold a game dated 1970 (a time of 0). On a phone the old page marked every
    // tenth year, more than the width has room for, and so does this page.
    expect(yearLabels(ratingChart(years(1970, 2026), 390).markup)).toEqual([
      1970, 1980, 1990, 2000, 2010, 2020,
    ]);
    expect(yearLabels(ratingChart(years(1827, 2026), 390).markup)).toHaveLength(20);
  });

  it('thin out to round steps for a career that spans centuries, as the dates in a file can', () => {
    expect(yearLabels(ratingChart(years(1000, 2026), 600).markup)).toEqual([
      1000, 1200, 1400, 1600, 1800, 2000,
    ]);
    expect(yearLabels(ratingChart(years(1000, 2026), 390).markup)).toEqual([1000, 1500, 2000]);
  });

  it('are all marked when there is room', () => {
    expect(yearLabels(ratingChart(years(2022, 2026), 600).markup)).toEqual([2022, 2023, 2024, 2025, 2026]);
  });
});

describe('the peak and the present', () => {
  it('are each marked with a dot, the peak with its rating', () => {
    const c = ratingChart(three(), 600);
    const dots = [...c.markup.matchAll(/<circle cx="([\d.]+)" cy="([\d.]+)" r="5"/g)].map((m) => [
      +m[1],
      +m[2],
    ]);
    expect(dots).toHaveLength(2);
    // The peak was in March, and March is the last month.
    expect(dots[0][0]).toBe(494);
    expect(dots[1][0]).toBe(494);
    // The peak, 1300, is above where March ended, 1240.
    expect(dots[0][1]).toBeLessThan(dots[1][1]);
    expect(c.markup).toContain('>Peak 1300</text>');
  });

  it.each([
    ['at the right edge, to the left of the dot', 3, 'end'],
    ['in the middle, over the dot', 2, 'middle'],
  ])("writes the peak's label %s", (_where, m, anchor) => {
    const c = ratingChart(three({ peak: { v: 1300, t: at(2026, m) } }), 600);
    expect(c.markup).toContain(
      `text-anchor="${anchor}" style="fill:var(--ink);font-weight:600">Peak 1300</text>`,
    );
  });

  it("writes the peak's label to the right of the dot at the left edge", () => {
    // Twelve months, the peak in the first: its dot is 22 from the left margin.
    const months = Array.from({ length: 12 }, (_, i) => month(2026, i + 1, 1000, 1020, 1010));
    const c = ratingChart(rating({ months, peak: { v: 1020, t: at(2026, 1) } }), 600);
    expect(c.markup).toContain(
      'text-anchor="start" style="fill:var(--ink);font-weight:600">Peak 1020</text>',
    );
  });

  it('says the peak is the peak so far while games are still arriving, and draws the rest as it is', () => {
    const whole = ratingChart(three(), 600);
    const soFar = ratingChart(three(), 600, true);
    expect(soFar.markup).toContain('>Peak so far: 1300</text>');
    expect(whole.markup).not.toContain('so far');
    expect(soFar.markup.replace('>Peak so far: 1300<', '>Peak 1300<')).toBe(whole.markup);
  });
});

describe('the pointer', () => {
  const c = ratingChart(three(), 600);

  it('has a marker line and a surface to move over, as wide as the months', () => {
    expect(c.markup).toContain('<line id="rx" y1="14" y2="200" stroke="var(--ink)" opacity="0"/>');
    expect(c.markup).toContain('<rect x="44" y="0" width="540" height="228" fill="transparent" id="rhit"/>');
  });

  it('is told about the month it is nearest to', () => {
    expect(c.tipAt(44).text).toBe('Jan 2026: ended 1210 (range 1180–1220, 40 games)');
    expect(c.tipAt(300).text).toBe('Feb 2026: ended 1250 (range 1200–1260, 1,234 games)');
    expect(c.tipAt(584).text).toBe('Mar 2026: ended 1240 (range 1230–1300, 40 games)');
  });

  it("is told where that month's marker goes: its middle, at the rating it ended on", () => {
    const [, feb] = linePoints(c.markup);
    const tip = c.tipAt(300);
    expect(tip.cx).toBe(314);
    expect(tip.y).toBeCloseTo(feb[1], 1);
  });

  it('gets the earlier month when it is exactly between two', () => {
    // Half way between the middles of January (134) and February (314).
    expect(c.tipAt(224).text).toMatch(/^Jan 2026/);
    expect(c.tipAt(224.5).text).toMatch(/^Feb 2026/);
  });

  it('gets the first or the last month when it is outside them', () => {
    expect(c.tipAt(-50).text).toMatch(/^Jan 2026/);
    expect(c.tipAt(5000).text).toMatch(/^Mar 2026/);
  });

  it('skips a month with no games to the nearest that has some', () => {
    const R = three({ months: [month(2026, 1, 1180, 1220, 1210), month(2026, 3, 1230, 1300, 1240)] });
    const gap = ratingChart(R, 600);
    expect(gap.tipAt(300).text).toMatch(/^Jan 2026/);
    expect(gap.tipAt(330).text).toMatch(/^Mar 2026/);
  });
});
