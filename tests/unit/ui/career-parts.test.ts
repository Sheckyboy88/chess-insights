// The career section's pure parts: the picture's geometry and drawing, the charts, the words,
// the record tiles, the section's markup in each of its three modes, and which mode a report is
// in. The view that puts them into a page is tested in career-view.test.ts.

import { describe, expect, it } from 'vitest';
import { career, type Career, type Tz } from '../../../src/core/records.ts';
import type { GameRecord } from '../../../src/core/types.ts';
import { PAYMENTS } from '../../../src/config/payments.ts';
import {
  busiestHour,
  calendarHtml,
  calendarStart,
  ratingLine,
  resultBar,
  shade,
  shadeRanges,
  shades,
  streakChart,
  streakTable,
  weekEmpty,
  weekTable,
  yearsHtml,
} from '../../../src/ui/career/charts.ts';
import {
  FREE,
  NAMES,
  PAID,
  parts,
  sectionHtml,
  tileHtml,
  tiles,
  type SectionInput,
} from '../../../src/ui/career/html.ts';
import {
  compose,
  KEEP_AT,
  KEPT_AT,
  passMode,
  restOf,
  SOLD_AT,
  wantsPreview,
} from '../../../src/ui/career/pass.ts';
import {
  draw,
  hit,
  layout,
  lineOf,
  maxHeight,
  monthKey,
  step,
  type Ctx,
  type Paint,
} from '../../../src/ui/career/picture.ts';
import {
  clock12,
  count,
  dayTxt,
  daysTxt,
  duration,
  ending,
  gameLines,
  gameLink,
  hourTxt,
  kindOf,
  monthKeyTxt,
  siteName,
  siteWords,
} from '../../../src/ui/career/words.ts';
import { download, loadNew, standardPlayer } from '../../support/archives.ts';
import { record } from '../../support/records.ts';

const UTC: Tz = () => 0;
const DAY = 86400;
const day = (y: number, m: number, d: number): number => Date.UTC(y, m, d) / 1000 / DAY;
const FIXTURE = loadNew(download(standardPlayer(300))).games;
const C300 = career(FIXTURE, FIXTURE, UTC, null);

/** Each game's local month, as the view works it out. */
const monthsOf = (c: Career): Int32Array =>
  Int32Array.from(c.games, (g) => {
    const d = new Date(g.t * 1000);
    return monthKey(d.getUTCFullYear(), d.getUTCMonth());
  });

// ---------- the picture ----------

describe('the picture', () => {
  it('has nothing to lay out without games, or in a box too narrow for it', () => {
    expect(layout([], 800)).toBeNull();
    expect(layout([monthKey(2024, 0)], 119)).toBeNull();
    expect(layout([monthKey(2024, 0)], 120)).not.toBeNull();
  });

  it('puts a month a row, leaves a thin row for a month without games, and labels each year', () => {
    const jan = monthKey(2024, 0);
    const L = layout([jan - 1, jan - 1, jan, jan, jan, jan + 2], 800)!;
    expect(L.s).toBe(16);
    expect(L.p).toBe(18);
    expect(L.x0).toBe(48);
    // December, January, an empty February, March.
    expect(L.lines.map((l) => [l.month, l.first, l.n])).toEqual([
      [jan - 1, 0, 2],
      [jan, 2, 3],
      [jan + 2, 5, 1],
    ]);
    expect(L.empty.map((e) => e.month)).toEqual([jan + 1]);
    expect(L.years.map((y) => y.year)).toEqual([2023, 2024]);
    expect(Array.from(L.x)).toEqual([48, 66, 48, 66, 84, 48]);
    // January starts lower than a month would, because a new year begins there.
    expect(L.lines[1].y - L.lines[0].y).toBeGreaterThan(L.p + 2);
    expect(L.y[0]).toBe(0);
    expect(L.H).toBe(Math.ceil(L.lines[2].y + L.p - 2));
  });

  it('runs a month over more lines when it has more games than fit in one', () => {
    const m = monthKey(2024, 5);
    const L = layout(new Array<number>(100).fill(m), 400)!;
    expect(L.lines.length).toBe(Math.ceil(100 / L.cols));
    expect(L.lines.reduce((a, l) => a + l.n, 0)).toBe(100);
    // The lines of one month touch: a month reads as one block.
    expect(L.lines[1].y - L.lines[0].y).toBe(L.p);
  });

  it.each([
    [300, 1100],
    [300, 390],
    [3000, 1100],
    [3000, 390],
    [20000, 1100],
    [20000, 320],
  ])('gives each of %s games a square of its own inside a box %s wide, and stays short enough', (n, W) => {
    // Games spread over about five years, more of them in some months than in others.
    const months = Array.from({ length: n }, (_, i) => monthKey(2021, 0) + Math.floor((i / n) ** 1.3 * 60));
    const L = layout(months, W)!;
    expect(L.W).toBe(W);
    if (L.s > 2) expect(L.H).toBeLessThanOrEqual(maxHeight(W));
    const seen = new Set<string>();
    for (let i = 0; i < n; i++) {
      expect(L.x[i]).toBeGreaterThanOrEqual(L.x0);
      expect(L.x[i] + L.s).toBeLessThanOrEqual(W);
      expect(L.y[i] + L.s).toBeLessThanOrEqual(L.H);
      seen.add(`${L.x[i]},${L.y[i]}`);
    }
    expect(seen.size).toBe(n);
  });

  it('makes the squares as large as the height allows', () => {
    const months = Array.from({ length: 3000 }, (_, i) => monthKey(2021, 0) + Math.floor(i / 60));
    const L = layout(months, 1100)!;
    const bigger = [16, 14, 12, 10, 8, 7, 6, 5, 4, 3].find((s) => s > L.s && s - L.s <= 2) ?? 0;
    // One size up would have been too tall.
    if (bigger) expect(L.H).toBeLessThanOrEqual(maxHeight(1100));
    expect(L.s).toBeGreaterThanOrEqual(6);
  });

  it('finds the game under a point, and none between squares, months or past the end of a line', () => {
    const L = layout(monthsOf(C300), 700)!;
    for (let i = 0; i < C300.games.length; i++) expect(hit(L, L.x[i] + L.s / 2, L.y[i] + L.s / 2)).toBe(i);
    expect(hit(L, L.x0 - 1, L.y[0] + 1)).toBe(-1);
    expect(hit(L, 5, -5)).toBe(-1);
    expect(hit(L, L.x0 + 1, L.H + 50)).toBe(-1);
    const short = L.lines.find((l) => l.n < L.cols)!;
    expect(hit(L, L.x0 + short.n * L.p + 1, short.y + 1)).toBe(-1);
    // In the space between two months.
    const a = L.lines.findIndex(
      (l, i) => i > 0 && l.month !== L.lines[i - 1].month && l.y > L.lines[i - 1].y + L.p,
    );
    expect(hit(L, L.x0 + 1, L.lines[a].y - 1)).toBe(-1);
  });

  it('moves the cursor with the arrow keys, Home and End', () => {
    const m = monthKey(2024, 0);
    // A box with room for 10 squares a line: January has 13 games (10 and 3), February 5.
    const L = layout([...new Array<number>(13).fill(m), ...new Array<number>(5).fill(m + 1)], 48 + 10 * 18)!;
    expect(L.cols).toBe(10);
    expect(L.lines.map((l) => [l.first, l.n])).toEqual([
      [0, 10],
      [10, 3],
      [13, 5],
    ]);
    expect(step(L, 4, 'ArrowRight')).toBe(5);
    expect(step(L, 17, 'ArrowRight')).toBe(17);
    expect(step(L, 0, 'ArrowLeft')).toBe(0);
    expect(step(L, 4, 'Home')).toBe(0);
    expect(step(L, 4, 'End')).toBe(17);
    // Down from the fifth square goes to the shorter line's last; down again to the fifth of February.
    expect(step(L, 4, 'ArrowDown')).toBe(12);
    expect(step(L, 11, 'ArrowDown')).toBe(14);
    expect(step(L, 14, 'ArrowDown')).toBe(14);
    expect(step(L, 14, 'ArrowUp')).toBe(11);
    expect(step(L, 3, 'ArrowUp')).toBe(3);
    expect(step(L, 3, 'a')).toBe(-1);
    expect([0, 9, 10, 12, 13, 17].map((i) => lineOf(L, i))).toEqual([0, 0, 1, 1, 2, 2]);
  });

  describe('drawn', () => {
    const m = monthKey(2024, 0);
    const L = layout([m, m, m, m + 2], 800)!;
    const paint = (over: Partial<Paint> = {}): Paint => ({
      fill: ['red', 'gray', 'green'],
      rule: 'rule',
      label: 'label',
      bg: 'white',
      font: '12px sans-serif',
      only: null,
      cursor: -1,
      upTo: Infinity,
      ring: 'ink',
      ...over,
    });
    /** A canvas context that writes down what is drawn. */
    const fake = (): { ctx: Ctx; log: string[] } => {
      const log: string[] = [];
      const ctx = {
        fillStyle: '',
        strokeStyle: '',
        lineWidth: 1,
        font: '',
        textBaseline: 'alphabetic',
        globalAlpha: 1,
        clearRect: () => log.push('clear'),
        fillRect: (x: number, y: number, w: number, h: number) =>
          log.push(`fillRect ${ctx.fillStyle} ${x},${y},${w},${h}`),
        strokeRect: (x: number, y: number, w: number, h: number) =>
          log.push(`strokeRect ${ctx.strokeStyle} ${x},${y},${w},${h}`),
        fillText: (t: string) => log.push(`text ${ctx.fillStyle} ${t}`),
        beginPath: () => undefined,
        rect: (x: number, y: number) => log.push(`rect ${x},${y}`),
        fill: () => log.push(`fill ${ctx.fillStyle} ${ctx.globalAlpha}`),
        setTransform: () => undefined,
      };
      return { ctx: ctx as unknown as Ctx, log };
    };

    it('draws the year labels, a rule for the empty month, and each game in the colour of its result', () => {
      const { ctx, log } = fake();
      draw(ctx, L, [1, 0, 0.5, 1], paint());
      expect(log.filter((l) => l.startsWith('text'))).toEqual(['text label 2024']);
      expect(log.filter((l) => l.startsWith('fillRect'))).toHaveLength(1);
      expect(log.find((l) => l.startsWith('fillRect'))).toMatch(/^fillRect rule 48,/);
      // Losses, then draws, then wins, each in one go.
      expect(log.filter((l) => l.startsWith('rect') || l.startsWith('fill '))).toEqual([
        'rect 66,0',
        'fill red 1',
        'rect 84,0',
        'fill gray 1',
        'rect 48,0',
        `rect 48,${L.y[3]}`,
        'fill green 1',
      ]);
      expect(log.some((l) => l.startsWith('strokeRect'))).toBe(false);
    });

    it('draws only the games filled in so far', () => {
      const { ctx, log } = fake();
      draw(ctx, L, [1, 0, 0.5, 1], paint({ upTo: 2 }));
      expect(log.filter((l) => l.startsWith('rect'))).toEqual(['rect 66,0', 'rect 48,0']);
    });

    it('fades the games a record does not cover, and rings the cursor', () => {
      const { ctx, log } = fake();
      draw(ctx, L, [1, 0, 0.5, 1], paint({ only: Uint8Array.from([0, 1, 0, 0]), cursor: 1 }));
      const fills = log.filter((l) => l.startsWith('fill '));
      expect(fills.slice(0, 3)).toEqual(['fill red 0.16', 'fill gray 0.16', 'fill green 0.16']);
      expect(fills.slice(3)).toEqual(['fill red 1', 'fill gray 1', 'fill green 1']);
      expect(log.filter((l) => l.startsWith('strokeRect'))).toEqual([
        'strokeRect white 65,-1,18,18',
        'strokeRect ink 63,-3,22,22',
      ]);
    });
  });
});

// ---------- the charts ----------

describe('shades', () => {
  it('have nothing to cut when there are no counts, or every count is the same', () => {
    expect(shades([])).toEqual([]);
    expect(shades([0, 0])).toEqual([]);
    expect(shades([3, 3, 3])).toEqual([]);
    expect(shade(0, [])).toBe(0);
    expect(shade(3, [])).toBe(3);
  });

  it.each([
    [[1, 2, 3, 4, 5, 6, 7, 8, 9, 10]],
    [[1, 1, 1, 1, 1, 1, 1, 1, 2, 40]],
    [[5, 5, 5, 6]],
    [[1, 2]],
    [[0, 0, 7, 1, 1, 1, 1, 30, 2, 2, 3, 3, 3, 3, 12]],
    [FIXTURE.map((g) => g.n)],
  ])(
    'go from light to dark, the largest count is the darkest, and the legend says the same: %#',
    (counts) => {
      const cuts = shades(counts);
      const max = Math.max(...counts);
      let last = 0;
      for (let n = 1; n <= max; n++) {
        const q = shade(n, cuts);
        expect(q).toBeGreaterThanOrEqual(last);
        last = q;
        // The legend's range for n has n's shade.
        const range = shadeRanges(cuts).find((r) => {
          const [a, b] = r.text.replace(/,/g, '').split(/–|\+/);
          return n >= +a && (r.text.endsWith('+') || n <= +(b || a));
        })!;
        expect(range.q, `${n}`).toBe(q);
      }
      expect(shade(max, cuts)).toBe(cuts.length ? 5 : 3);
      expect(shade(1, cuts)).toBe(cuts.length ? 1 : 3);
    },
  );
});

describe('the calendar', () => {
  /**
   * The squares of a year's picture, by where they are: its column and its row, and its shade.
   * Each shade is one path, a square of 7 for each day, which the stylesheet strokes 4 wide.
   */
  const squares = (svg: string): Map<string, number> => {
    const out = new Map<string, number>();
    for (const [, q, d] of svg.matchAll(/<path class="q(\d)" d="([^"]*)"\/>/g))
      for (const [, x, y] of d.matchAll(/M(\d+) (\d+)h7v7h-7z/g)) {
        const at = `${(+x - 2) / 13},${(+y - 2) / 13}`;
        expect(out.has(at), `one square at ${at}`).toBe(false);
        out.set(at, +q);
      }
    // Nothing else is in the picture.
    expect(svg.replace(/<path class="q\d" d="(?:M\d+ \d+h7v7h-7z)+"\/>/g, '')).toBe('');
    return out;
  };

  it('starts each year on the Monday on or before 1 January', () => {
    // 1 January 2024 was a Monday, 1 January 2023 a Sunday.
    expect(calendarStart(2024)).toBe(day(2024, 0, 1));
    expect(calendarStart(2023)).toBe(day(2022, 11, 26));
  });

  it('draws a year a row, newest first, a square for every day of it, and says the busiest day', () => {
    const at = (d: number, n: number): GameRecord[] =>
      Array.from({ length: n }, (_, i) => record({ t: d * DAY + 3600 * (i + 1) }));
    const c = career(
      [...at(day(2023, 6, 4), 2), ...at(day(2024, 1, 29), 5), ...at(day(2024, 2, 1), 1)],
      [],
      UTC,
      null,
    );
    const h = calendarHtml(c);
    const svgs = [...h.matchAll(/<svg class="cr-cal"[^>]*aria-label="([^"]*)">(.*?)<\/svg>/g)];
    expect(svgs.map((s) => s[1])).toEqual([
      '2024: 2 days played. Busiest: Feb 29, 2024, 5 games.',
      '2023: 1 day played. Busiest: Jul 4, 2023, 2 games.',
    ]);
    expect(squares(svgs[0][2]).size).toBe(366);
    expect(squares(svgs[1][2]).size).toBe(365);
    // One path a shade.
    expect([...svgs[0][2].matchAll(/<path/g)]).toHaveLength(new Set(squares(svgs[0][2]).values()).size);
    // The 29th of February is the darkest square, and the only one.
    expect([...squares(svgs[0][2]).values()].filter((q) => q === 5)).toHaveLength(1);
    // The same numbers as a table.
    expect(h).toContain('<summary>Games each month, as a table</summary>');
    expect(h).toMatch(
      /<th scope="row">2024<\/th><td class="num">0<\/td><td class="num">5<\/td><td class="num">1<\/td>/,
    );
    expect(calendarHtml(career([], [], UTC, null))).toBe('');
  });

  it('puts each day in its week column and weekday row, Monday at the top', () => {
    // Worked out here with the Date object alone: the column is whole weeks since the Monday on
    // or before 1 January, and the row is the day of the week counted from Monday.
    const place = (y: number, m: number, d: number): [number, number] => {
      const jan1 = Date.UTC(y, 0, 1);
      const monday = jan1 - ((new Date(jan1).getUTCDay() + 6) % 7) * DAY * 1000;
      const at = Date.UTC(y, m, d);
      return [Math.floor((at - monday) / (7 * DAY * 1000)), (new Date(at).getUTCDay() + 6) % 7];
    };
    const dates: [number, number, number, number][] = [
      [2023, 0, 1, 1],
      [2023, 6, 4, 2],
      [2023, 11, 31, 1],
      [2024, 1, 29, 5],
      [2024, 2, 1, 1],
      [2024, 11, 30, 1],
    ];
    const games = dates.flatMap(([y, m, d, n]) =>
      Array.from({ length: n }, (_, i) => record({ t: Date.UTC(y, m, d, 12, i) / 1000 })),
    );
    const h = calendarHtml(career(games, [], UTC, null));
    const svgs = new Map(
      [...h.matchAll(/<div class="cr-cal-y"><h5>(\d+) .*?<svg class="cr-cal"[^>]*>(.*?)<\/svg>/g)].map(
        (s) => [+s[1], s[2]],
      ),
    );
    for (const [y, m, d] of dates) {
      const [col, row] = place(y, m, d);
      expect(squares(svgs.get(y)!).get(`${col},${row}`), `${y}-${m + 1}-${d}`).toBeGreaterThan(0);
    }
    // Every other square is empty.
    expect([...squares(svgs.get(2023)!).values()].filter((q) => q > 0)).toHaveLength(3);
    expect([...squares(svgs.get(2024)!).values()].filter((q) => q > 0)).toHaveLength(3);
    // 1 January 2023 was a Sunday, so it is the bottom of the first column.
    expect(place(2023, 0, 1)).toEqual([0, 6]);
  });
});

describe('when you play', () => {
  it('is a week of hours as a table, with every count written for a screen reader, and the totals', () => {
    const h = weekTable(C300);
    expect([...h.matchAll(/<tbody>.*<\/tbody>/g)].join('').match(/<tr><th scope="row">/g)).toHaveLength(7);
    expect([...h.matchAll(/<td class="q\d"/g)]).toHaveLength(168);
    const counted = [...h.matchAll(/<td [^>]*><span class="sr">([\d,]+)<\/span><\/td>/g)].reduce(
      (a, m) => a + +m[1].replace(',', ''),
      0,
    );
    expect(counted).toBe(C300.weekN);
    // Each day's games at the end of its row, and each hour's along the bottom, which add up to them all.
    const all = (row: string) =>
      [...row.matchAll(/<td class="num all">([\d,]+)<\/td>/g)].map((m) => +m[1].replace(',', ''));
    const days = h
      .split('<tbody>')[1]
      .split('</tbody>')[0]
      .split('</tr>')
      .filter(Boolean)
      .map((row) => all(row)[0]);
    expect(days).toHaveLength(7);
    expect(days.reduce((a, b) => a + b, 0)).toBe(C300.weekN);
    const foot = all(h.split('<tfoot>')[1]);
    expect(foot).toHaveLength(25);
    expect(foot.slice(0, 24).reduce((a, b) => a + b, 0)).toBe(C300.weekN);
    expect(foot[24]).toBe(C300.weekN);
    expect(h).toContain(
      '<caption class="sr">Live games by the day of the week and the hour they began, in your time zone</caption>',
    );
  });

  it('says so when there are no live games, and names the busiest hour when there are', () => {
    const daily = career([record({ k: 'daily' })], [], UTC, null);
    expect(weekEmpty(daily)).toBe('<p class="empty">No live games in this selection.</p>');
    expect(weekEmpty(C300)).toBe('');
    expect(busiestHour(daily)).toBe('');
    // Live games whose start times the archive does not give cannot be placed in an hour.
    const unknown = career([record({ k: 'blitz', s: 0 }), record({ k: 'daily' })], [], UTC, null);
    expect(weekEmpty(unknown)).toBe(
      '<p class="empty">No live game in this selection has a known start time.</p>',
    );
    // Monday 4 March 2024, 21:10 UTC.
    const one = career([record({ s: 1709586600, t: 1709587200 })], [], UTC, null);
    expect(busiestHour(one)).toBe('Mondays between 9 PM and 10 PM');
    // The last hour of the week runs to midnight.
    const late = Date.UTC(2024, 2, 10, 23, 30) / 1000;
    expect(busiestHour(career([record({ s: late, t: late + 600 })], [], UTC, null))).toBe(
      'Sundays between 11 PM and 12 AM',
    );
    // On a tie, the earlier hour of the week.
    const tie = [late, 1709586600].map((s) => record({ s, t: s + 600 }));
    expect(busiestHour(career(tie, [], UTC, null))).toBe('Mondays between 9 PM and 10 PM');
  });
});

describe('the streak chart', () => {
  it('has a bar up for each length of run of wins and down for losses, and names both records', () => {
    const svg = streakChart(C300.runs, 600);
    const win = C300.records.win!.n;
    const loss = C300.records.loss!.n;
    expect(svg).toContain(`>${win} wins</text>`);
    expect(svg).toContain(`>${loss} losses</text>`);
    expect([...svg.matchAll(/<rect class="w"/g)]).toHaveLength(
      C300.runs.win.filter((n, i) => i > 0 && n > 0).length,
    );
    expect([...svg.matchAll(/<rect class="l"/g)]).toHaveLength(
      C300.runs.loss.filter((n, i) => i > 0 && n > 0).length,
    );
    expect(svg).toContain(
      `aria-label="Runs of wins and of losses by length. The longest run of wins was ${count(win, 'game')}, the longest run of losses ${count(loss, 'game')}."`,
    );
    expect(svg).not.toContain('NaN');
    expect(svg).toMatch(/^<svg class="cr-streaks" width="600" /);
    // Never narrower than 260.
    expect(streakChart(C300.runs, 100)).toMatch(/^<svg class="cr-streaks" width="260" /);
  });

  it('names a run of one in the singular, and says so when there are no wins or no losses', () => {
    const of = (results: number[]): string =>
      streakChart(
        career(
          results.map((r) => record({ r: r as GameRecord['r'] })),
          [],
          UTC,
          null,
        ).runs,
        600,
      );
    const label = (svg: string): string => /aria-label="([^"]*)"/.exec(svg)![1];
    const notes = (svg: string): string[] =>
      [...svg.matchAll(/<text class="note"[^>]*>([^<]*)</g)].map((m) => m[1]);
    const one = of([1, 0.5, 0]);
    expect(notes(one)).toEqual(['1 win', '1 loss']);
    expect(label(one)).toBe(
      'Runs of wins and of losses by length. The longest run of wins was 1 game, the longest run of losses 1 game.',
    );
    const wins = of([1, 1, 0.5]);
    expect(notes(wins)).toEqual(['2 wins']);
    expect(label(wins)).toBe(
      'Runs of wins and of losses by length. The longest run of wins was 2 games, no losses.',
    );
    const losses = of([0, 0, 0]);
    expect(notes(losses)).toEqual(['3 losses']);
    expect(label(losses)).toBe(
      'Runs of wins and of losses by length. No wins, the longest run of losses 3 games.',
    );
    for (const svg of [one, wins, losses]) expect(svg).not.toMatch(/NaN|-1|undefined/);
  });

  it('is nothing for a career of draws, and its table lists only the lengths there were', () => {
    const draws = career([record({ r: 0.5 }), record({ r: 0.5 })], [], UTC, null);
    expect(streakChart(draws.runs, 600)).toBe('');
    const c = career(
      [1, 1, 0, 1, 1, 1].map((r) => record({ r: r as GameRecord['r'] })),
      [],
      UTC,
      null,
    );
    expect(streakTable(c)).toContain(
      '<tbody><tr><th scope="row">1</th><td class="num">0</td><td class="num">1</td></tr><tr><th scope="row">2</th><td class="num">1</td><td class="num">0</td></tr><tr><th scope="row">3</th><td class="num">1</td><td class="num">0</td></tr></tbody>',
    );
  });
});

describe('year by year', () => {
  it('is a row a year, newest first, with a bar of results whose label says the counts', () => {
    expect(resultBar({ n: 6, w: 3, d: 1, l: 2 })).toBe(
      '<span class="cr-bar" role="img" aria-label="3 wins, 1 draw, 2 losses"><i class="w" style="flex:3 1 0"></i><i class="d" style="flex:1 1 0"></i><i class="l" style="flex:2 1 0"></i></span>',
    );
    expect(resultBar({ n: 1, w: 0, d: 0, l: 1 })).toContain('aria-label="1 loss"');
    expect(resultBar({ n: 0, w: 0, d: 0, l: 0 })).toBe('');
    const h = yearsHtml(C300);
    const years = [...h.matchAll(/<td class="nm" data-l="Year"><b>(\d+)<\/b>/g)].map((m) => +m[1]);
    expect(years).toEqual(C300.years.map((y) => y.y).reverse());
    expect(yearsHtml(career([record({ me: 0, k: 'daily' })], [], UTC, null))).toContain(
      '<td class="num" data-l="Peak">–</td>',
    );
  });

  it('counts each year’s games, its days played, its score and its peak in the class it played most', () => {
    const at = (y: number, m: number, d: number, fields: Partial<GameRecord> = {}): GameRecord =>
      record({ t: Date.UTC(y, m, d, 12) / 1000, ...fields });
    const games = [
      at(2023, 0, 5, { r: 1, k: 'rapid', me: 1300 }),
      at(2023, 0, 5, { r: 0, k: 'blitz', me: 1250 }),
      at(2023, 5, 1, { r: 0.5, k: 'blitz', me: 1240 }),
      at(2024, 2, 4, { r: 1, k: 'blitz', me: 1500 }),
    ];
    const rows = [...yearsHtml(career(games, [], UTC, null)).matchAll(/<tr><td class="nm"(.*?)<\/tr>/g)].map(
      (m) =>
        [...m[1].matchAll(/data-l="(Year|Games|Days played|Score|Peak)">(.*?)<\/td>/g)].map((c) =>
          c[2].replace(/<[^>]*>/g, ''),
        ),
    );
    expect(rows).toEqual([
      ['2024', '1', '1', '100%', '1,500 blitz'],
      ['2023', '3', '2', '50%', '1,250 blitz'],
    ]);
  });
});

describe('a rating line', () => {
  it('is nothing with fewer than two ratings, and draws a stronger part only when it is given one', () => {
    expect(ratingLine([1500], -1, -1)).toBe('');
    const plain = ratingLine([1500, 1520, 1490], -1, -1);
    expect(plain).not.toContain('class="hi"');
    expect(plain).not.toContain('NaN');
    expect(plain).toContain('points="0.00,20.67 50.00,2.00 100.00,30.00"');
    expect(ratingLine([1500, 1520, 1490], 0, 1)).toContain(
      '<polyline points="0.00,20.67 50.00,2.00" class="hi"/>',
    );
    expect(ratingLine([1500, 1500], 1, 1)).not.toContain('class="hi"');
  });
});

// ---------- the words ----------

describe('the words', () => {
  it('write dates, spans of days, months, times and lengths of time', () => {
    expect(dayTxt(day(2024, 2, 3))).toBe('Mar 3, 2024');
    expect(daysTxt(day(2024, 2, 3), day(2024, 2, 3))).toBe('Mar 3, 2024');
    expect(daysTxt(day(2024, 2, 3), day(2024, 3, 5))).toBe('Mar 3 to Apr 5, 2024');
    expect(daysTxt(day(2023, 11, 30), day(2024, 0, 2))).toBe('Dec 30, 2023 to Jan 2, 2024');
    expect(monthKeyTxt(monthKey(2024, 11))).toBe('Dec 2024');
    expect(clock12(0)).toBe('12:00 AM');
    expect(clock12(13 * 3600 + 5 * 60)).toBe('1:05 PM');
    expect(clock12(-60)).toBe('11:59 PM');
    expect([0, 9, 12, 23].map(hourTxt)).toEqual(['12 AM', '9 AM', '12 PM', '11 PM']);
    expect([20, 59 * 60, 3600, 3720, 4 * 3600 + 30].map(duration)).toEqual([
      '0 min',
      '59 min',
      '1 h',
      '1 h 2 min',
      '4 h 1 min',
    ]);
    expect([count(1, 'game'), count(2, 'game'), count(1200, 'loss', 'losses')]).toEqual([
      '1 game',
      '2 games',
      '1,200 losses',
    ]);
  });

  it('say how a game ended, and link only to a game on chess.com or Lichess', () => {
    expect(ending(record({ r: 1, m: 'checkmated' }))).toBe('by checkmate');
    expect(ending(record({ r: 0, m: 'timeout' }))).toBe('on time');
    expect(ending(record({ r: 0.5, m: 'repetition' }))).toBe('by repetition');
    expect(ending(record({ r: 0.5, m: 'checkmated' }))).toBe('');
    expect(ending(record({ r: 1, m: 'something-new' }))).toBe('');
    for (const u of ['https://www.chess.com/game/live/1', 'https://lichess.org/abcdefgh'])
      expect(gameLink(record({ u }))).toBe(u);
    // A game from a file names an address of its own choosing.
    for (const u of [
      'http://www.chess.com/game/live/1',
      'https://www.chess.com.evil.test/',
      'http://lichess.org/abcdefgh',
      'https://lichess.org.evil.test/abcdefgh',
      'https://www.lichess.org/abcdefgh',
      'javascript:alert(1)',
      'pgn:0123456789abcdef',
    ])
      expect(gameLink(record({ u }))).toBe('');
  });

  it('describe a game in a few lines, in local time', () => {
    const g = record({
      r: 1,
      m: 'checkmated',
      c: 'b',
      n: 61,
      t: Date.UTC(2024, 2, 4, 21, 41) / 1000,
      k: 'blitz',
      tc: '180+2',
      ra: false,
      me: 1520,
      op: 1610,
    });
    expect(gameLines(g, UTC)).toEqual([
      'Win as Black by checkmate, 31 moves',
      'Mar 4, 2024, 9:41 PM',
      'Blitz 3|2, unrated',
      'Opponent 1,610, you 1,520 after it',
    ]);
    expect(gameLines(g, () => 180)[1]).toBe('Mar 5, 2024, 12:41 AM');
    expect(gameLines(record({ n: 0, me: 0, op: 0, m: 'x' }), UTC)).toHaveLength(3);
  });

  it('name the kind of a game from any site, and leave it out for a file that does not say', () => {
    expect(kindOf(record({ k: 'blitz', tc: '180+2' }))).toBe('Blitz 3|2');
    // As the filters write a time control (src/core/timecontrol.ts).
    expect(kindOf(record({ k: 'ultrabullet', tc: '15+0' }))).toBe('Ultrabullet 0.25|0');
    expect(kindOf(record({ k: 'classical', tc: '1800+20' }))).toBe('Classical 30|20');
    // A game over the board, from a file: no kind and no time control.
    const otb = record({ k: '', tc: '', ra: true, n: 0, me: 0, op: 0 });
    expect(kindOf(otb)).toBe('');
    expect(gameLines(otb, UTC)).toHaveLength(2);
    expect(gameLines({ ...otb, ra: false }, UTC)[2]).toBe('Unrated');
  });

  it("name a site, and where its ratings are, a file's included", () => {
    expect(['chess.com', 'Lichess', 'file'].map(siteName)).toEqual(['chess.com', 'Lichess', 'PGN files']);
    expect(['chess.com', 'Lichess', 'file'].map(siteWords)).toEqual([
      'on chess.com',
      'on Lichess',
      'in the PGN files',
    ]);
  });
});

// ---------- the records as tiles, and the section ----------

describe('the records as tiles', () => {
  it('always have the three free ones, saying so when the games have none', () => {
    const t = tiles(career([record({ r: 0.5, me: 0 })], [], UTC, null), UTC);
    expect(FREE.map((k) => [t.get(k)!.value, t.get(k)!.when])).toEqual([
      ['0', 'No wins in this selection.'],
      ['0', 'No losses in this selection.'],
      ['–', 'No game in this selection has a rating.'],
    ]);
    expect(FREE.every((k) => !t.get(k)!.show)).toBe(true);
  });

  it('have each record the games have, and only those', () => {
    const t = tiles(C300, UTC);
    for (const k of PAID) expect(t.has(k), k).toBe(true);
    const few = tiles(career([record({ r: 0 })], [], UTC, null), UTC);
    expect(PAID.filter((k) => few.has(k))).toEqual(['days', 'longest', 'busiest']);
    // Two games in one sitting make a sitting. The sittings are found among all the games.
    const two = [record({ r: 0, s: 1000, t: 1300 }), record({ r: 0, s: 1400, t: 1700 })];
    expect(PAID.filter((k) => tiles(career(two, two, UTC, null), UTC).has(k))).toEqual([
      'days',
      'longest',
      'busiest',
      'sitting',
      'hours',
    ]);
    expect(tiles(career(two, [], UTC, null), UTC).has('sitting')).toBe(false);
  });

  it('say each record in a number and a plain sentence', () => {
    const t = tiles(C300, UTC);
    const r = C300.records;
    expect(t.get('win')).toMatchObject({
      value: String(r.win!.n),
      unit: 'wins in a row',
      name: 'Longest winning streak',
    });
    expect(t.get('upset')!.value).toBe(`+${r.upset!.gap}`);
    expect(t.get('worst')!.value).toBe(`\u2212${-r.worstDay!.delta}`);
    expect(t.get('peak')!.game).toBe(C300.games[r.peak!.i]);
    for (const tile of t.values()) {
      expect(tile.when, tile.key).toMatch(/^[A-Z0-9].*\.$/);
      expect(tile.value, tile.key).not.toMatch(/NaN|undefined|Infinity/);
      expect(tile.when, tile.key).not.toMatch(/NaN|undefined|Infinity/);
    }
  });

  it('are written with their heading at the level asked for, a button for the picture, and a link to the game', () => {
    const tile = tiles(C300, UTC).get('upset')!;
    const h = tileHtml(tile, 'upset', 3);
    expect(h).toMatch(/^<li class="cr-rec" data-rec="upset"><h3>Biggest upset<\/h3>/);
    // The button keeps its words when pressed, and says which record it is to a screen reader.
    expect(h).toContain(
      '<button class="cr-show" type="button" data-show="upset" aria-pressed="true">Show on the picture<span class="sr">: Biggest upset</span></button>',
    );
    expect(h).toContain(
      `<a class="cr-open" href="${tile.game!.u}" target="_blank" rel="noopener">Open the game<span class="sr">: Biggest upset</span></a>`,
    );
    expect(tileHtml(tile, '', 4)).toContain(
      'aria-pressed="false">Show on the picture<span class="sr">: Biggest upset</span></button>',
    );
    expect(tileHtml(tile, '', 4)).toContain('<h4>Biggest upset</h4>');
    expect(tileHtml({ ...tile, game: record({ u: '"><script>' }) }, '', 4)).not.toContain('<a ');
    // A tile that shows nothing on the picture and opens no game has no actions at all.
    expect(tileHtml({ ...tile, show: false, game: null }, '', 4)).not.toContain('cr-acts');
  });

  it('write every word as text, never as markup', () => {
    const tile = tiles(C300, UTC).get('upset')!;
    const h = tileHtml({ ...tile, name: '<b>N</b>', unit: '<i>U</i>', when: '<s>W</s>' }, '', 4);
    expect(h).toContain('<h4>&lt;b&gt;N&lt;/b&gt;</h4>');
    expect(h).toContain('<span>&lt;i&gt;U&lt;/i&gt;</span>');
    expect(h).toContain('<p class="cr-when">&lt;s&gt;W&lt;/s&gt;</p>');
    expect(h).toContain('<span class="sr">: &lt;b&gt;N&lt;/b&gt;</span></button>');
    expect(h).not.toMatch(/<b>N|<i>U|<s>W/);
  });
});

describe('each record in words', () => {
  const H = 3600;
  /** Monday 4 March 2024, midnight UTC, in seconds. */
  const MON = Date.UTC(2024, 2, 4) / 1000;
  const of = (games: GameRecord[], tz: Tz = UTC, every: GameRecord[] = games) =>
    tiles(career(games, every, tz, null), tz);
  const said = (games: GameRecord[], key: string, tz: Tz = UTC, every?: GameRecord[]) => {
    const t = of(games, tz, every).get(key)!;
    return [t.value, t.unit, t.when];
  };

  it('says the streaks, the run without a loss and the days in a row, from the first day to the last', () => {
    const g = [1, 1, 0.5, 0].map((r, i) =>
      record({ r: r as GameRecord['r'], t: MON + i * 86400 + 12 * H, s: 0, n: 40 }),
    );
    expect(said(g, 'win')).toEqual(['2', 'wins in a row', 'Mar 4 to Mar 5, 2024.']);
    expect(said(g, 'loss')).toEqual(['1', 'loss', 'Mar 7, 2024.']);
    expect(said(g, 'unbeaten')).toEqual(['3', 'games without a loss', 'Mar 4 to Mar 6, 2024.']);
    expect(said(g, 'days')).toEqual(['4', 'days in a row', 'Mar 4 to Mar 7, 2024.']);
    expect(said([record({ r: 0.5, t: MON })], 'unbeaten')).toEqual([
      '1',
      'game without a loss',
      'Mar 4, 2024.',
    ]);
    expect(said([record({ r: 0.5, t: MON })], 'days')).toEqual(['1', 'day', 'Mar 4, 2024.']);
  });

  it('says the upset, the quickest mate and the longest game, with the side and the day', () => {
    const upset = record({ r: 1, me: 1500, op: 1501, t: MON + 3 * H });
    expect(said([upset], 'upset')).toEqual(['+1', 'rating point', 'Beat 1,501 as 1,500, Mar 4, 2024.']);
    expect(said([record({ r: 1, me: 900, op: 1900, t: MON })], 'upset')[0]).toBe('+1,000');
    const mate = record({ r: 1, m: 'checkmated', c: 'b', n: 8, t: MON + 3 * H });
    expect(said([mate], 'mate')).toEqual(['4', 'moves', 'As Black, Mar 4, 2024.']);
    expect(said([record({ r: 1, m: 'checkmated', n: 1, t: MON })], 'mate')).toEqual([
      '1',
      'move',
      'As White, Mar 4, 2024.',
    ]);
    const long = record({ r: 0.5, c: 'b', n: 301, t: MON + 3 * H });
    expect(said([long], 'longest')).toEqual(['151', 'moves', 'A draw as Black, Mar 4, 2024.']);
    expect(said([record({ r: 0, n: 2, t: MON })], 'longest')).toEqual([
      '1',
      'move',
      'A loss as White, Mar 4, 2024.',
    ]);
  });

  it('says the busiest day and the longest sitting, with how they went', () => {
    const g = [1, 0, 0.5].map((r, i) =>
      record({ r: r as GameRecord['r'], s: MON + 10 * H + i * 600, t: MON + 10 * H + i * 600 + 500 }),
    );
    expect(said(g, 'busiest')).toEqual(['3', 'games in a day', 'Mar 4, 2024: 1 won, 1 drawn, 1 lost.']);
    expect(said(g.slice(0, 1), 'busiest')).toEqual(['1', 'game', 'Mar 4, 2024: 1 won, 0 drawn, 0 lost.']);
    // 10:00 to 10:28:20: the first game's start to the last game's end.
    expect(said(g, 'sitting')).toEqual(['3', 'games in one sitting', '28 min, Mar 4, 2024.']);
    // Under a minute, the sitting says only its day.
    const quick = [record({ s: MON + 10, t: MON + 30 }), record({ s: MON + 35, t: MON + 50 })];
    expect(said(quick, 'sitting')).toEqual(['2', 'games in one sitting', 'Mar 4, 2024.']);
    // A sitting past midnight is dated by the day it began, though its first game ended the next day.
    const late = [record({ s: MON - 300, t: MON + 300 }), record({ s: MON + 400, t: MON + 900 })];
    expect(said(late, 'sitting')).toEqual(['2', 'games in one sitting', '20 min, Mar 3, 2024.']);
  });

  it('says the best and worst days over how many rated games, and the climb from its low to its high', () => {
    const rated = (me: number, h: number, ra = true) => record({ me, ra, k: 'rapid', t: MON + h * H });
    const g = [rated(1500, 1), rated(1510, 2), rated(1530, 3), rated(1490, 26), rated(1480, 27, false)];
    expect(said(g, 'best')).toEqual(['+30', 'rapid rating in a day', 'Mar 4, 2024, over 2 rated games.']);
    // The unrated game is left out of its day's change.
    expect(said(g, 'worst')).toEqual([
      '\u221240',
      'rapid rating in a day',
      'Mar 5, 2024, over 1 rated game.',
    ]);
    expect(said(g, 'climb')).toEqual(['+30', 'rapid rating', 'From 1,500 to 1,530 on Mar 4, 2024.']);
    const later = [rated(1500, 1), rated(1600, 30)];
    expect(said(later, 'climb')[2]).toBe('From 1,500 on Mar 4, 2024 to 1,600 on Mar 5, 2024.');
  });

  it('says the longest break in whole days on the clock, across a change of the clocks too', () => {
    const g = [
      record({ s: MON - 600, t: MON }),
      record({ s: MON + 3 * 86400 + 600, t: MON + 3 * 86400 + 900 }),
    ];
    expect(said(g, 'gap')).toEqual(['3', 'days without a game', 'Mar 4 to Mar 7, 2024.']);
    // Whole days: two days and 18 hours are two.
    const most = [record({ s: MON - 600, t: MON }), record({ s: MON + 66 * H, t: MON + 66 * H + 300 })];
    expect(said(most, 'gap').slice(0, 2)).toEqual(['2', 'days without a game']);
    // New York in 2024: clocks forward on 10 March, back on 3 November. 7 days on the clock in
    // March are 167 hours.
    const NY: Tz = (t) =>
      t >= Date.UTC(2024, 2, 10, 7) / 1000 && t < Date.UTC(2024, 10, 3, 6) / 1000 ? -240 : -300;
    const from = Date.UTC(2024, 2, 5, 17) / 1000;
    const dst = [record({ s: from - 600, t: from }), record({ s: from + 167 * H, t: from + 167 * H + 300 })];
    expect(said(dst, 'gap', NY)).toEqual(['7', 'days without a game', 'Mar 5 to Mar 12, 2024.']);
    expect(
      said([record({ s: MON - 600, t: MON }), record({ s: MON + 86400, t: MON + 86400 + 60 })], 'gap')[1],
    ).toBe('day without a game');
    // In November, 24 and a half hours from 22:00 on 2 November are 23 and a half on the clock:
    // never "0 days". No break at all, and an hour more is one day.
    const end = Date.UTC(2024, 10, 3, 2) / 1000;
    const after = (h: number) => [
      record({ s: end - 600, t: end }),
      record({ s: end + h * H, t: end + h * H + 300 }),
    ];
    expect(of(after(24.5), NY).has('gap')).toBe(false);
    expect(said(after(25.5), 'gap', NY)).toEqual(['1', 'day without a game', 'Nov 2 to Nov 3, 2024.']);
  });

  it('says the time at the board in seconds, minutes or hours', () => {
    const at = (secs: number[]) =>
      secs.map((d, i) => record({ k: 'blitz', s: MON + i * 50000, t: MON + i * 50000 + d }));
    expect(said(at([1]), 'hours')).toEqual(['1', 'second', 'Over 1 live game whose start time is known.']);
    expect(said(at([59]), 'hours').slice(0, 2)).toEqual(['59', 'seconds']);
    expect(said(at([60]), 'hours').slice(0, 2)).toEqual(['1', 'minute']);
    // To the nearest minute.
    expect(said(at([150]), 'hours').slice(0, 2)).toEqual(['3', 'minutes']);
    expect(said(at([149]), 'hours').slice(0, 2)).toEqual(['2', 'minutes']);
    expect(said(at([600, 900]), 'hours')).toEqual([
      '25',
      'minutes',
      'Over 2 live games whose start time is known.',
    ]);
    expect(said(at([3600]), 'hours').slice(0, 2)).toEqual(['1.0', 'hours']);
    expect(said(at([3600, 1800]), 'hours').slice(0, 2)).toEqual(['1.5', 'hours']);
    expect(said(at([11 * 3600, 11 * 3600 - 1800]), 'hours').slice(0, 2)).toEqual(['22', 'hours']);
    // A daily game, or one with no start time, is not counted.
    expect(of([record({ k: 'daily', s: MON, t: MON + 600 }), record({ s: 0, t: MON })]).has('hours')).toBe(
      false,
    );
  });

  it('says the peak after the game it came after, in the class played most', () => {
    const g = [
      record({ k: 'blitz', me: 1400, t: MON + H }),
      record({ k: 'blitz', me: 1450, t: MON + 2 * H }),
      record({ k: 'rapid', me: 1900, t: MON + 3 * H }),
    ];
    expect(said(g, 'peak')).toEqual(['1,450', 'blitz rating', 'After a game on Mar 4, 2024.']);
  });

  it("names the site of every rating when the games are on more than one, and draws one site's ratings in its line", () => {
    const pool = (g: GameRecord): string =>
      g.u.startsWith('https://lichess.org/') ? 'Lichess' : 'chess.com';
    const at = (site: 'c' | 'L', me: number, h: number): GameRecord =>
      record({
        me,
        k: 'blitz',
        t: MON + h * H,
        u: site === 'L' ? `https://lichess.org/g${h}abcdef` : `https://www.chess.com/game/live/${h}`,
      });
    const g = [at('L', 2000, 1), at('c', 1500, 2), at('c', 1540, 3), at('L', 1990, 4), at('c', 1530, 5)];
    const t = tiles(career(g, g, UTC, 'blitz', pool, 'chess.com'), UTC);
    expect([t.get('peak')!.value, t.get('peak')!.unit]).toEqual(['1,540', 'blitz rating on chess.com']);
    // The same day: +40 and -10 on chess.com, and -10 on Lichess, each from its own site's game before.
    expect([t.get('best')!.value, t.get('best')!.unit]).toEqual([
      '+30',
      'blitz rating on chess.com in a day',
    ]);
    expect([t.get('worst')!.value, t.get('worst')!.unit]).toEqual([
      '\u221210',
      'blitz rating on Lichess in a day',
    ]);
    expect([t.get('climb')!.value, t.get('climb')!.unit]).toEqual(['+40', 'blitz rating on chess.com']);
    // An upset is two ratings of one game, on its site's scale, and says which.
    const won = [
      ...g,
      record({ me: 1980, op: 2150, r: 1, k: 'blitz', t: MON + 6 * H, u: 'https://lichess.org/g6abcdef' }),
    ];
    expect(tiles(career(won, won, UTC, 'blitz', pool), UTC).get('upset')!.when).toBe(
      'Beat 2,150 as 1,980 on Lichess, Mar 4, 2024.',
    );
    // The small line under the peak draws chess.com's three ratings, and none of Lichess's.
    const line = /<polyline points="([^"]*)" class="all"/.exec(t.get('peak')!.mini)![1];
    expect(line.split(' ')).toHaveLength(3);
    const files = (g: GameRecord): string => (g.u.startsWith('https://lichess.org/') ? 'Lichess' : 'file');
    const f = tiles(career(g, g, UTC, 'blitz', files, 'file'), UTC);
    expect(f.get('peak')!.unit).toBe('blitz rating in the PGN files');
    // On one site nothing is named.
    const one = g.filter((x) => pool(x) === 'chess.com');
    expect(tiles(career(one, one, UTC, 'blitz', pool), UTC).get('peak')!.unit).toBe('blitz rating');
  });
});

describe('the section', () => {
  const input = (over: Partial<SectionInput> = {}): SectionInput => ({
    c: C300,
    tz: UTC,
    mode: 'off',
    preview: false,
    step: 'offer',
    pressed: '',
    ...over,
  });
  const paidValues = (h: string): string[] =>
    [...h.matchAll(/data-rec="(\w+)"/g)]
      .map((m) => m[1])
      .filter((k) => !(FREE as readonly string[]).includes(k));

  it('says how many games, over which months, on how many days, and how they went', () => {
    const h = sectionHtml(input());
    const [first, last] = [C300.games[0], C300.games[C300.games.length - 1]].map((g) => new Date(g.t * 1000));
    const mon = (d: Date): string =>
      `${d.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' })} ${d.getUTCFullYear()}`;
    expect(h).toContain(`<h2 id="cr-h">300 games, ${mon(first)} to ${mon(last)}</h2>`);
    expect(h).toContain(
      `<p class="cr-sub">${C300.days.size} days played. ${count(C300.all.w, 'win')}, ${count(C300.all.d, 'draw')}, ${count(C300.all.l, 'loss', 'losses')}.</p>`,
    );
    expect(h).toContain(
      '<canvas id="cr-c" tabindex="0" role="application" aria-label="Every game as one square, 300 games in the order they were played',
    );
    expect(h).toContain(
      '<p class="cr-about">Records follow the filters above. Dates and hours are in your time zone.',
    );
  });

  it('with payments off shows the free records and nothing more: no offer, no locked part', () => {
    const h = sectionHtml(input());
    expect([...h.matchAll(/data-rec="(\w+)"/g)].map((m) => m[1])).toEqual([...FREE]);
    expect(h).not.toMatch(/cr-full|cr-buy|cr-have|cr-key|Unlock|Locked|\$|€|£|price|pay/i);
  });

  it('locked shows the names of the records it holds, none of their values, and the offer', () => {
    const h = sectionHtml(input({ mode: 'locked', preview: true }));
    expect(paidValues(h)).toEqual([]);
    const ghost = /<div class="cr-ghost" aria-hidden="true">(.*?)<\/div>/.exec(h)![1];
    expect([...ghost.matchAll(/<h4>(.*?)<\/h4>/g)].map((m) => m[1])).toEqual(PAID.map((k) => NAMES[k]));
    // Words only: no number of the player's.
    expect(ghost.replace(/<[^>]*>/g, '')).not.toMatch(/\d/);
    expect(h).toContain(
      '<li>12 more records, such as your longest run without a loss and most days in a row</li>',
    );
    expect(h).toContain('<button class="btn pri" type="button" id="cr-buy">Unlock this report</button>');
    expect(h).toContain('<p class="cr-pass-note">Preview: no payment is taken and nothing is stored.</p>');
    expect(h).not.toContain('id="cr-key"');
    expect(h).not.toMatch(/\$|€|£|price/i);
    // The cards of the full career are not in the page at all.
    expect(h).not.toMatch(/cr-streaks-box|cr-cal"|cr-week"/);
  });

  it('locked names only the records these games have', () => {
    const c = career([record({ r: 0 }), record({ r: 0 })], [], UTC, null);
    const h = sectionHtml(input({ c, mode: 'locked', preview: true }));
    const ghost = /<div class="cr-ghost" aria-hidden="true">(.*?)<\/div>/.exec(h)![1];
    expect([...ghost.matchAll(/<h4>(.*?)<\/h4>/g)].map((m) => m[1])).toEqual([
      'Most days in a row',
      'Longest game',
      'Busiest day',
    ]);
    expect(h).toContain('<li>3 more records, such as your most days in a row and longest game</li>');
  });

  it('keeps its headings in order: the section, then the records and the full career, then the cards', () => {
    for (const mode of ['off', 'locked', 'open'] as const) {
      const h = sectionHtml(input({ mode, preview: true }));
      const levels = [...h.matchAll(/<h(\d)[ >]/g)].map((m) => +m[1]);
      expect(levels[0], mode).toBe(2);
      // No heading is more than one level below the one before it.
      levels.forEach((l, i) => i && expect(l - levels[i - 1], `${mode} ${i}`).toBeLessThanOrEqual(1));
    }
  });

  it('says how many games it left out for having no date', () => {
    const undated = [record({ t: 0 }), record({ t: 0 })];
    const h = sectionHtml(input({ c: career([...FIXTURE, ...undated], FIXTURE, UTC, null) }));
    expect(h).toMatch(/<p class="cr-sub">[^<]*\. 2 games with no date are left out\.<\/p>/);
    expect(h).toContain('<h2 id="cr-h">300 games, ');
    expect(sectionHtml(input({ c: career(undated.slice(0, 1), [], UTC, null) }))).toContain(
      'Change the filters above to see the career. 1 game with no date is left out.</p>',
    );
    expect(sectionHtml(input())).not.toContain('no date');
  });

  it('says Enter opens a game only when its games can be opened', () => {
    const label = (c: Career): string =>
      /<canvas id="cr-c"[^>]*aria-label="([^"]*)"/.exec(sectionHtml(input({ c })))![1];
    expect(label(C300)).toMatch(
      /Arrow keys move from game to game, and Enter opens the one with the cursor\.$/,
    );
    // The sample report's games are not on chess.com.
    const elsewhere = [record({ u: 'sample:game/1' }), record({ u: 'sample:game/2' })];
    expect(label(career(elsewhere, [], UTC, null))).toMatch(/Arrow keys move from game to game\.$/);
  });

  it('asks for the key at the second step, and fills in the preview key', () => {
    const h = sectionHtml(input({ mode: 'locked', preview: true, step: 'key' }));
    expect(h).toContain('<label for="cr-key-in">Your key</label>');
    expect(h).toContain('value="PREVIEW"');
    expect(h).not.toContain('id="cr-buy"');
    expect(sectionHtml(input({ mode: 'locked', preview: false, step: 'key' }))).not.toContain('value=');
  });

  it('open shows every record the games have, every card, and says when it is the preview', () => {
    const h = sectionHtml(input({ mode: 'open', preview: true }));
    expect(paidValues(h)).toEqual([...PAID]);
    // The river and every rating are in the free part, before the paid part's four.
    expect([...h.matchAll(/<article class="card cr-card[^"]*" id="([\w-]+)"/g)].map((m) => m[1])).toEqual([
      'cr-river',
      'cr-ratings',
      'cr-streaks',
      'cr-years',
      'cr-cal',
      'cr-week',
    ]);
    expect(h).toContain('Preview: this report is unlocked in this tab only, and no payment was taken.');
    expect(sectionHtml(input({ mode: 'open', preview: false }))).not.toContain('Preview');
    expect(h).not.toContain('NaN');
  });

  it('says when no game is left by the filters', () => {
    expect(sectionHtml(input({ c: career([], [], UTC, null) }))).toBe(
      '<header class="cr-head"><p class="cr-kick">The whole career</p><h2 id="cr-h">No games in this selection</h2><p class="cr-sub">Change the filters above to see the career.</p></header><div class="cr-rest" id="cr-rest"></div>',
    );
    expect(parts({ c: career([], [], UTC, null), tz: UTC, paid: true, preview: true })).toMatchObject({
      open: '',
      offer: '',
      key: '',
      about: '',
    });
  });

  it('is written in parts: the free part, the paid part open and at each locked step, and the line at the bottom', () => {
    const free = parts({ c: C300, tz: UTC, paid: false, preview: false });
    expect(free.top).toMatch(
      /^<header class="cr-head">.*<figure class="cr-pic">.*<ul class="cr-recs cr-free">.*<\/ul><div class="grid cr-cards"><article class="card cr-card wide" id="cr-river">.*<article class="card cr-card wide" id="cr-ratings">.*<\/article><\/div>$/,
    );
    // What the charts read out, for the free part's two, and for the clock once the paid part is written.
    expect(Object.keys(free.reads)).toEqual(['river', 'rating-0']);
    expect(Object.keys(parts({ c: C300, tz: UTC, paid: true, preview: true }).reads)).toEqual([
      'river',
      'rating-0',
      'clock',
    ]);
    expect(free.about).toMatch(/^<p class="cr-about">.*<\/p>$/);
    // Without payments and without the preview, the paid part is not written at all.
    expect([free.open, free.offer, free.key]).toEqual(['', '', '']);
    const paid = parts({ c: C300, tz: UTC, paid: true, preview: true });
    expect(paid.top).toBe(free.top);
    // The open part marks the one place where the view puts the button that downloads the report.
    expect(paid.open.split(KEEP_AT)).toHaveLength(2);
    const open = paid.open.replace(KEEP_AT, '');
    for (const [mode, step, part] of [
      ['off', 'offer', ''],
      ['locked', 'offer', paid.offer],
      ['locked', 'key', paid.key],
      ['open', 'offer', open],
      ['open', 'key', open],
    ] as const) {
      expect(restOf(paid, mode, step)).toBe(part);
      // The section as the page leaves it, once every piece is in, is the parts in order.
      expect(sectionHtml(input({ mode, step, preview: true }))).toBe(
        `${paid.top}<div class="cr-rest" id="cr-rest">${part}</div>${paid.about}`,
      );
      expect(compose(paid, mode, step)).toBe(sectionHtml(input({ mode, step, preview: true })));
    }
    expect(paid.offer).toContain('id="cr-buy"');
    expect(paid.key).toContain('id="cr-key"');
    expect(paid.open).toContain('id="cr-streaks-box"');
    // The button that downloads the report heads the full career when it is open, after what says
    // how it was unlocked, and otherwise follows the rest, above the line at the bottom.
    const KEEP = '<p class="cr-keep" id="cr-keep">Download</p>';
    expect(paid.open).toMatch(/<p class="warn cr-preview">[^<]*<\/p><!--keep--><ul class="cr-recs cr-wall">/);
    expect(compose(paid, 'open', 'key', '', '', KEEP)).toBe(
      `${paid.top}<div class="cr-rest" id="cr-rest">${paid.open.replace(KEEP_AT, KEEP)}</div>${paid.about}`,
    );
    for (const [mode, step] of [
      ['off', 'offer'],
      ['locked', 'offer'],
      ['locked', 'key'],
    ] as const)
      expect(compose(paid, mode, step, '', '', KEEP)).toBe(
        `${paid.top}<div class="cr-rest" id="cr-rest">${restOf(paid, mode, step)}</div>${KEEP}${paid.about}`,
      );
  });

  it('marks where the view writes the offer and how the report was unlocked, when reports are sold', () => {
    const sold = parts({ c: C300, tz: UTC, paid: true, preview: false, sold: true });
    // The offer names the report and its price, which the section's worker is not told.
    for (const step of ['offer', 'key'] as const) {
      expect(sold[step].split(SOLD_AT), step).toHaveLength(2);
      expect(sold[step], step).not.toMatch(/id="cr-buy"|id="cr-key"|Preview/);
    }
    expect(sold.open).toContain(`id="cr-full-h" tabindex="-1">The full career</h3>${KEPT_AT}${KEEP_AT}`);
    const OFFER = '<a class="btn pri" id="cr-buy">Unlock this report, $X</a>';
    expect(restOf(sold, 'locked', 'offer', 'unused', OFFER, 'unused')).toBe(
      sold.offer.replace(SOLD_AT, OFFER),
    );
    expect(restOf(sold, 'open', 'offer', '<p class="cr-kept">Kept</p>', 'unused', 'K')).toBe(
      sold.open.replace(KEPT_AT, '<p class="cr-kept">Kept</p>').replace(KEEP_AT, 'K'),
    );
    expect(Object.values(sold).join('')).not.toMatch(/\$|Polar|Terms of sale/);
    // Not sold, nothing is marked for the view but the download.
    const preview = parts({ c: C300, tz: UTC, paid: true, preview: true });
    expect(Object.values(preview).join('')).not.toMatch(/<!--(kept|sold)-->/);
  });

  it("says at the bottom whose ratings they are: one site's, the files', or each site's own", () => {
    const about = (us: string[]): string => {
      const games = us.map((u, i) => record({ u, t: 1_700_000_000 + i * 600 }));
      const c = career(games, games, UTC, null, (g) =>
        g.u.includes('lichess') ? 'Lichess' : g.u.includes('chess.com') ? 'chess.com' : 'file',
      );
      return /<p class="cr-about">([^<]*)<\/p>/.exec(sectionHtml(input({ c })))![1];
    };
    const LINE = 'Records follow the filters above. Dates and hours are in your time zone. ';
    expect(about(['https://www.chess.com/game/live/1'])).toBe(
      LINE + 'Ratings are as chess.com recorded them after each game.',
    );
    expect(about(['https://lichess.org/abcdefgh'])).toBe(
      LINE + 'Ratings are as Lichess recorded them after each game.',
    );
    expect(about(['pgn:0123456789abcdef'])).toBe(
      LINE + 'Ratings are as the PGN files give them, after each game.',
    );
    expect(about(['https://www.chess.com/game/live/1', 'https://lichess.org/abcdefgh'])).toBe(
      LINE +
        "Ratings are as each site recorded them after each game, and a site's are compared only with its own.",
    );
    // Games whose site is not given at all.
    expect(/<p class="cr-about">([^<]*)<\/p>/.exec(sectionHtml(input()))![1]).toBe(
      LINE + 'Ratings are as recorded after each game.',
    );
  });
});

describe('which mode a report is in', () => {
  it('is off while payments are off, unless the address asks for the preview', () => {
    expect(PAYMENTS.provider).toBe('none');
    expect(passMode(PAYMENTS, '', false)).toEqual({ mode: 'off', preview: false });
    expect(passMode(PAYMENTS, '?u=anna', true)).toEqual({ mode: 'off', preview: false });
    expect(passMode(PAYMENTS, '?sample&pass=preview', false)).toEqual({ mode: 'locked', preview: true });
    expect(passMode(PAYMENTS, '?pass=preview&u=anna', true)).toEqual({ mode: 'open', preview: true });
    expect(passMode(PAYMENTS, '?pass=Preview', false).mode).toBe('off');
  });

  it('never opens a paid section for free once payments are on', () => {
    const on = { provider: 'polar' } as unknown as typeof PAYMENTS;
    expect(passMode(on, '?pass=preview', true)).toEqual({ mode: 'off', preview: false });
  });

  it('reads an address it cannot make sense of as no preview', () => {
    expect(wantsPreview('%')).toBe(false);
    expect(wantsPreview('?pass=preview')).toBe(true);
  });
});
