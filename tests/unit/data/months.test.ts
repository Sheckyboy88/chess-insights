// Which months to ask for, and which of them are finished and may be kept.

import { describe, expect, it } from 'vitest';
import {
  firstOpen,
  indexOf,
  monthIndex,
  monthOf,
  monthStart,
  planMonths,
  ymOf,
} from '../../../src/data/months.ts';

const API = 'https://api.chess.com/pub/player/someone/games';
const list = (...months: string[]): string[] => months.map((m) => `${API}/${m}`);
const kept = (now: Date, ...months: string[]): string[] =>
  planMonths(list(...months), 'someone', now)
    .filter((m) => m.cache)
    .map((m) => m.ym);

describe('the plan for a list of archives', () => {
  it('gives each month its name, its place in time and its key in the cache', () => {
    expect(planMonths(list('2024/03'), 'someone', new Date(Date.UTC(2026, 11, 13)))).toEqual([
      {
        url: `${API}/2024/03`,
        ym: '2024/03',
        idx: 2024 * 12 + 2,
        key: 'someone|2024/03',
        cache: true,
      },
    ]);
  });

  it('keeps the order of the list', () => {
    const plan = planMonths(
      list('2026/11', '2025/01', '2026/12'),
      'someone',
      new Date(Date.UTC(2026, 11, 13)),
    );
    expect(plan.map((m) => m.ym)).toEqual(['2026/11', '2025/01', '2026/12']);
  });

  it('never keeps the month the visit is in', () => {
    expect(kept(new Date(Date.UTC(2026, 11, 13, 12)), '2026/10', '2026/11', '2026/12')).toEqual([
      '2026/10',
      '2026/11',
    ]);
    // The last second of the month is still that month.
    expect(kept(new Date(Date.UTC(2026, 11, 31, 23, 59, 59)), '2026/11', '2026/12')).toEqual(['2026/11']);
  });

  it('does not keep the month before either, on the first two days of a month', () => {
    const months = ['2026/10', '2026/11', '2026/12'];
    expect(kept(new Date(Date.UTC(2026, 11, 1, 0, 0, 0)), ...months)).toEqual(['2026/10']);
    expect(kept(new Date(Date.UTC(2026, 11, 2, 23, 59, 59)), ...months)).toEqual(['2026/10']);
    expect(kept(new Date(Date.UTC(2026, 11, 3, 0, 0, 0)), ...months)).toEqual(['2026/10', '2026/11']);
  });

  it('counts across the new year', () => {
    expect(kept(new Date(Date.UTC(2027, 0, 1, 8)), '2026/11', '2026/12', '2027/01')).toEqual(['2026/11']);
    expect(kept(new Date(Date.UTC(2027, 0, 3, 8)), '2026/11', '2026/12', '2027/01')).toEqual([
      '2026/11',
      '2026/12',
    ]);
  });

  it('goes by UTC, as chess.com files games', () => {
    // 1 December in UTC, whatever the visitor's own clock says.
    expect(kept(new Date('2026-12-01T00:30:00+14:00'), '2026/10', '2026/11')).toEqual(['2026/10']);
  });

  it('takes an address that does not end in a month as it is', () => {
    const [m] = planMonths(['https://example.org/odd'], 'someone', new Date(Date.UTC(2026, 11, 13)));
    expect(m).toEqual({
      url: 'https://example.org/odd',
      ym: 'https://example.org/odd',
      idx: 0,
      key: 'someone|https://example.org/odd',
      cache: true,
    });
  });

  it("stops, in the browser's own words, on an entry that is not text", () => {
    // The old page showed this text to the visitor, so the words are kept. See src/data/months.ts.
    expect(() => planMonths([5 as unknown as string], 'someone', new Date())).toThrow(
      new TypeError('url.match is not a function'),
    );
  });
});

describe('the month a game is filed in', () => {
  it('is the UTC month it ended in', () => {
    expect(monthOf(Date.UTC(2024, 2, 31, 23, 59, 59) / 1000)).toBe('2024/03');
    expect(monthOf(Date.UTC(2024, 3, 1) / 1000)).toBe('2024/04');
    expect(monthOf(Date.UTC(2026, 11, 13) / 1000)).toBe('2026/12');
    expect(monthOf(0)).toBe('1970/01');
  });
});

describe('the first month that is not finished', () => {
  it('is the month of the visit from its third day on, and the month before on its first two days, in UTC', () => {
    expect(firstOpen(Date.UTC(2026, 11, 13, 12))).toBe(2026 * 12 + 11);
    expect(firstOpen(Date.UTC(2026, 11, 3))).toBe(2026 * 12 + 11);
    expect(firstOpen(Date.UTC(2026, 11, 2, 23, 59, 59, 999))).toBe(2026 * 12 + 10);
    expect(firstOpen(Date.UTC(2026, 11, 1))).toBe(2026 * 12 + 10);
    // On the first of January, December is not finished yet.
    expect(firstOpen(Date.UTC(2027, 0, 1, 12))).toBe(2026 * 12 + 11);
  });

  it('is the same from a Date as from a time in milliseconds', () => {
    for (const ms of [Date.UTC(2026, 11, 2), Date.UTC(2026, 11, 3)])
      expect(firstOpen(new Date(ms))).toBe(firstOpen(ms));
  });
});

describe('a month as a number', () => {
  it('is the year times 12 plus the month counted from 0, in UTC', () => {
    expect(monthIndex(Date.UTC(2026, 11, 31, 23, 59, 59, 999))).toBe(2026 * 12 + 11);
    expect(monthIndex(Date.UTC(2027, 0, 1))).toBe(2027 * 12);
    expect(monthIndex(0)).toBe(1970 * 12);
  });

  it('is written "YYYY/MM", and read back from that', () => {
    expect([ymOf(2026 * 12 + 11), ymOf(2027 * 12), ymOf(2010 * 12 + 8)]).toEqual([
      '2026/12',
      '2027/01',
      '2010/09',
    ]);
    for (const i of [2010 * 12, 2026 * 12 + 11, 2027 * 12]) expect(indexOf(ymOf(i))).toBe(i);
  });

  it('cannot be read from anything but a year and a month of it', () => {
    for (const ym of ['2026-12', '2026/1', '26/12', '2026/12/01', '', 'latest', '2026/13', '2026/00'])
      expect([ym, indexOf(ym)]).toEqual([ym, Number.NaN]);
  });

  it('begins at the first millisecond of its month', () => {
    expect(monthStart(2026 * 12 + 11)).toBe(Date.UTC(2026, 11, 1));
    expect(monthStart(2027 * 12)).toBe(Date.UTC(2027, 0, 1));
    expect(monthIndex(monthStart(2026 * 12 + 6))).toBe(2026 * 12 + 6);
    expect(monthIndex(monthStart(2026 * 12 + 6) - 1)).toBe(2026 * 12 + 5);
  });
});
