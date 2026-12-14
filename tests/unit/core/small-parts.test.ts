// The small parts of the analysis, each on values worked out by hand.

import { describe, expect, it } from 'vitest';
import { add, agg, merge, sc, topKey } from '../../../src/core/agg.ts';
import { collect } from '../../../src/core/collect.ts';
import { defaultFilters, filterGames, periodRange } from '../../../src/core/filters.ts';
import { clockTxt, monthTxt, N, P, P0, side } from '../../../src/core/format.ts';
import { base, tcLabel } from '../../../src/core/timecontrol.ts';
import type { GameRecord } from '../../../src/core/types.ts';
import { cleanUser, isUsername } from '../../../src/core/username.ts';
import { record } from '../../support/records.ts';

describe('counting results', () => {
  it('counts a win, a loss and anything else as a draw', () => {
    const a = agg();
    for (const r of [1, 1, 0, 0.5, 1]) add(a, { r });
    expect(a).toEqual({ n: 5, w: 3, d: 1, l: 1 });
  });

  it('scores wins plus half of draws over games', () => {
    expect(sc({ n: 5, w: 3, d: 1, l: 1 })).toBe(0.7);
    expect(sc({ n: 2, w: 0, d: 2, l: 0 })).toBe(0.5);
    expect(sc({ n: 1, w: 0, d: 0, l: 1 })).toBe(0);
  });

  it('has no score for no games', () => {
    expect(sc(agg())).toBeNaN();
    expect(sc(null)).toBeNaN();
    expect(sc(undefined)).toBeNaN();
  });

  it('adds counts together', () => {
    expect(merge({ n: 3, w: 1, d: 1, l: 1 }, { n: 2, w: 2, d: 0, l: 0 })).toEqual({ n: 5, w: 3, d: 1, l: 1 });
    expect(merge()).toEqual(agg());
  });

  it('finds the key with the highest count, and the first of two that tie', () => {
    expect(topKey({ blitz: 4, rapid: 9, bullet: 1 })).toBe('rapid');
    expect(topKey({ blitz: 4, rapid: 4 })).toBe('blitz');
    expect(topKey({})).toBeNull();
    // Keys that are whole numbers come first whatever order they were added in. Time controls are such keys.
    expect(topKey({ '600': 7, '180': 7 })).toBe('180');
  });
});

describe('putting months together', () => {
  const g = (u: string, t: number): GameRecord => record({ u, t });

  it('makes one list in the order the games ended', () => {
    expect(collect([[g('b', 20), g('c', 30)], [g('a', 10)]]).map((x) => x.u)).toEqual(['a', 'b', 'c']);
  });

  it('keeps a game once when two months hold it', () => {
    expect(collect([[g('a', 10)], [g('a', 10), g('b', 5)]]).map((x) => x.u)).toEqual(['b', 'a']);
  });

  it('keeps every game that has no address', () => {
    expect(collect([[g('', 1), g('', 2)]])).toHaveLength(2);
  });

  it('passes over a month that never arrived', () => {
    expect(collect([undefined, [g('a', 1)], undefined])).toHaveLength(1);
  });
});

describe('time controls', () => {
  it.each([
    ['300', '5|0'],
    ['180+2', '3|2'],
    ['60', '1|0'],
    ['30', '0.5|0'],
    ['20+1', '0.33|1'],
    ['1/86400', '1 day/move'],
    ['1/259200', '3 days/move'],
    ['1/1209600', '14 days/move'],
    ['', 'unknown'],
  ])('writes %s as %s', (tc, label) => {
    expect(tcLabel(tc)).toBe(label);
  });

  it('reads the starting time in seconds', () => {
    expect(base('300')).toBe(300);
    expect(base('180+2')).toBe(180);
    expect(base(600)).toBe(600);
    // Daily controls and anything unreadable have none.
    expect(base('1/86400')).toBe(0);
    expect(base('')).toBe(0);
  });
});

describe('usernames', () => {
  it.each([
    ['  Hikaru  ', 'hikaru'],
    ['@MagnusCarlsen', 'magnuscarlsen'],
    ['https://www.chess.com/member/Some_Player-1', 'some_player-1'],
    ['chess.com/players/someone', 'someone'],
    ['https://www.chess.com/player/someone', 'someone'],
    ['https://www.chess.com/stats/live/Someone', 'someone'],
    ['https://www.chess.com/member/Someone/games', 'someone'],
  ])('reads %s as %s', (typed, user) => {
    expect(cleanUser(typed)).toBe(user);
    expect(isUsername(cleanUser(typed))).toBe(true);
  });

  it.each(['a', '', 'two words', 'x'.repeat(31), 'né', 'semi;colon', '<b>'])(
    'does not take %j for a username',
    (typed) => {
      expect(isUsername(cleanUser(typed))).toBe(false);
    },
  );

  it('takes two to thirty letters, digits, hyphens and underscores', () => {
    expect(isUsername('ab')).toBe(true);
    expect(isUsername('x'.repeat(30))).toBe(true);
    expect(isUsername('a_b-9')).toBe(true);
    // Upper case is not a username until it has been cleaned.
    expect(isUsername('Hikaru')).toBe(false);
  });
});

describe('writing numbers, clocks and dates', () => {
  it('writes shares to one decimal place or none', () => {
    expect(P(0.5123)).toBe('51.2%');
    expect(P(0.5)).toBe('50.0%');
    expect(P(1)).toBe('100.0%');
    expect(P0(0.5123)).toBe('51%');
    expect(P0(0.005)).toBe('1%');
  });

  it('groups thousands', () => {
    expect(N(20000)).toBe('20,000');
    expect(N(999)).toBe('999');
    expect(N('3086')).toBe('3,086');
  });

  it('writes a clock as minutes and seconds, with hours from an hour up', () => {
    expect(clockTxt(0)).toBe('0:00');
    expect(clockTxt(49)).toBe('0:49');
    expect(clockTxt(130.4)).toBe('2:10');
    expect(clockTxt(59.6)).toBe('1:00');
    expect(clockTxt(3600)).toBe('1:00:00');
    expect(clockTxt(86399)).toBe('23:59:59');
    expect(clockTxt(-5)).toBe('0:00');
  });

  it('writes a month in UTC', () => {
    expect(monthTxt(Date.UTC(2024, 2, 31, 23, 59, 59) / 1000)).toBe('Mar 2024');
    expect(monthTxt(Date.UTC(2024, 3, 1) / 1000)).toBe('Apr 2024');
  });

  it('names the colours', () => {
    expect(side('w')).toBe('White');
    expect(side('b')).toBe('Black');
  });
});

describe('the filters', () => {
  const NOW = Date.UTC(2026, 11, 13, 12) / 1000;
  const DAY = 86400;

  it('start with everything', () => {
    expect(defaultFilters()).toEqual({ cls: 'all', tc: 'all', per: 'all', rated: false });
  });

  it('turn a period into a range of end times', () => {
    expect(periodRange('all', NOW)).toEqual([0, Infinity]);
    expect(periodRange('12m', NOW)).toEqual([NOW - 365 * DAY, Infinity]);
    expect(periodRange('3m', NOW)).toEqual([NOW - 91 * DAY, Infinity]);
    expect(periodRange('2024', NOW)).toEqual([Date.UTC(2024, 0, 1) / 1000, Date.UTC(2025, 0, 1) / 1000]);
    // Anything else is everything.
    expect(periodRange('last week', NOW)).toEqual([0, Infinity]);
  });

  const games = [
    record({ u: 'a', t: Date.UTC(2024, 0, 1) / 1000, k: 'blitz', tc: '300', ra: true }),
    record({ u: 'b', t: Date.UTC(2024, 11, 31, 23, 59, 59) / 1000, k: 'blitz', tc: '180+2', ra: false }),
    record({ u: 'c', t: Date.UTC(2025, 0, 1) / 1000, k: 'rapid', tc: '600', ra: true }),
    record({ u: 'd', t: NOW - 91 * DAY, k: 'rapid', tc: '600', ra: true }),
    record({ u: 'e', t: NOW - 91 * DAY - 1, k: 'daily', tc: '1/86400', ra: true }),
    record({ u: 'f', t: NOW - DAY, k: 'bullet', tc: '60', ra: false }),
  ];
  const pass = (f: Partial<ReturnType<typeof defaultFilters>>): string =>
    filterGames(games, { ...defaultFilters(), ...f }, NOW)
      .map((g) => g.u)
      .join('');

  it('keep every game by default, in the order given', () => {
    expect(pass({})).toBe('abcdef');
  });

  it('keep one time class, one time control, or rated games', () => {
    expect(pass({ cls: 'blitz' })).toBe('ab');
    expect(pass({ tc: '600' })).toBe('cd');
    expect(pass({ rated: true })).toBe('acde');
    expect(pass({ cls: 'rapid', tc: '300' })).toBe('');
  });

  it('keep a year from its first second to its last', () => {
    expect(pass({ per: '2024' })).toBe('ab');
    expect(pass({ per: '2025' })).toBe('c');
  });

  it('keep the last 91 days and the last 365, counted from the moment of the visit', () => {
    expect(pass({ per: '3m' })).toBe('df');
    expect(pass({ per: '12m' })).toBe('def');
  });
});
