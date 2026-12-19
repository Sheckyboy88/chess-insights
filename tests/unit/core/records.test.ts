// The career's records and counts (src/core/records.ts): each record on games written by hand,
// then every record of the fixture careers against a plain count of its own, in three time zones.

import { describe, expect, it } from 'vitest';
import { sessions } from '../../../src/core/sessions.ts';
import {
  began,
  career,
  dateOf,
  localDay,
  localTime,
  moves,
  weekday,
  type Tz,
} from '../../../src/core/records.ts';
import type { GameRecord } from '../../../src/core/types.ts';
import { download, loadNew, standardPlayer } from '../../support/archives.ts';
import { record } from '../../support/records.ts';

const UTC: Tz = () => 0;
/** New York in 2024: five hours behind UTC, and four from 07:00 UTC on 10 March to 06:00 UTC on 3 November. */
const NEW_YORK: Tz = (t) =>
  t >= Date.UTC(2024, 2, 10, 7) / 1000 && t < Date.UTC(2024, 10, 3, 6) / 1000 ? -240 : -300;
const DAY = 86400;
const HOUR = 3600;
/** Midnight UTC at the start of Monday 4 March 2024, in seconds. */
const MON = Date.UTC(2024, 2, 4) / 1000;
const DAY0 = MON / DAY;

/** Games one after another, a minute apart, with these results: 1 a win, 0 a loss, 0.5 a draw. */
const played = (results: number[], from = MON + 12 * HOUR): GameRecord[] =>
  results.map((r, i) =>
    record({ r: r as GameRecord['r'], t: from + i * 600, s: from + i * 600 - 300, u: `g${100 + i}` }),
  );

describe('dates and times', () => {
  it('turns a moment into local time and a local day', () => {
    const t = Date.UTC(2024, 2, 4, 23, 30) / 1000;
    expect(localDay(t, UTC)).toBe(DAY0);
    // An hour ahead of UTC, 23:30 is already the next day.
    expect(localDay(t, () => 60)).toBe(DAY0 + 1);
    // Five hours behind, 03:30 is still the day before.
    expect(localDay(t - 20 * HOUR, () => -300)).toBe(DAY0 - 1);
    expect(localTime(t, () => -300)).toBe(t - 5 * HOUR);
  });

  it('turns a day back into a date, and knows the day of the week', () => {
    expect(dateOf(DAY0)).toEqual([2024, 2, 4]);
    expect(dateOf(DAY0 - 4)).toEqual([2024, 1, 29]);
    expect(weekday(DAY0)).toBe(0);
    expect(weekday(DAY0 + 6)).toBe(6);
    // 1 January 1970 was a Thursday, and the day before it a Wednesday.
    expect(weekday(0)).toBe(3);
    expect(weekday(-1)).toBe(2);
  });

  it('takes a game as begun when it ended if the archive gives no start, and counts moves from plies', () => {
    expect(began(record({ s: 0, t: 500 }))).toBe(500);
    expect(began(record({ s: 400, t: 500 }))).toBe(400);
    expect([0, 1, 2, 3, 41].map(moves)).toEqual([0, 1, 1, 2, 21]);
  });
});

describe('streaks', () => {
  const results = [1, 1, 0, 1, 1, 1, 0.5, 0, 0, 1];

  it('finds the longest run of wins, of losses, and of games without a loss', () => {
    const r = career(played(results), [], UTC, null).records;
    expect(r.win).toEqual({ n: 3, i0: 3, i1: 5 });
    expect(r.loss).toEqual({ n: 2, i0: 7, i1: 8 });
    // A draw does not end a run without a loss.
    expect(r.unbeaten).toEqual({ n: 4, i0: 3, i1: 6 });
  });

  it('counts the runs of each length', () => {
    const c = career(played(results), [], UTC, null);
    expect(c.runs.win).toEqual([0, 1, 1, 1]);
    expect(c.runs.loss).toEqual([0, 1, 1]);
  });

  it('keeps the first of two runs of the same length, as a record stands until it is beaten', () => {
    const r = career(played([1, 1, 0, 1, 1, 0, 0, 1, 0, 0]), [], UTC, null).records;
    expect(r.win).toEqual({ n: 2, i0: 0, i1: 1 });
    expect(r.loss).toEqual({ n: 2, i0: 5, i1: 6 });
  });

  it('has none where there is none', () => {
    const r = career(played([0.5, 0.5]), [], UTC, null).records;
    expect(r.win).toBeNull();
    expect(r.loss).toBeNull();
    expect(r.unbeaten).toEqual({ n: 2, i0: 0, i1: 1 });
    expect(career(played([0]), [], UTC, null).records.unbeaten).toBeNull();
  });

  it('reads the games in the order they ended, whatever order they come in', () => {
    const games = played(results);
    const shuffled = [
      games[5],
      games[0],
      games[9],
      games[2],
      games[7],
      games[1],
      games[4],
      games[8],
      games[3],
      games[6],
    ];
    const c = career(shuffled, [], UTC, null);
    expect(c.games.map((g) => g.u)).toEqual(games.map((g) => g.u));
    expect(c.records.win).toEqual({ n: 3, i0: 3, i1: 5 });
  });

  it('puts two games that ended at the same second in the order of their addresses', () => {
    const a = record({ u: 'b', t: MON, r: 1 });
    const b = record({ u: 'a', t: MON, r: 0 });
    expect(career([a, b], [], UTC, null).games.map((g) => g.u)).toEqual(['a', 'b']);
  });
});

describe('days', () => {
  const on = (day: number, hour: number, fields: Partial<GameRecord> = {}): GameRecord =>
    record({ t: (DAY0 + day) * DAY + hour * HOUR, s: (DAY0 + day) * DAY + hour * HOUR - 300, ...fields });

  it('counts the games of each local day, and finds the busiest day and the most days in a row', () => {
    const games = [on(0, 10), on(1, 9), on(1, 10), on(2, 8), on(5, 8), on(5, 9), on(5, 10), on(6, 7)];
    const c = career(games, [], UTC, null);
    expect([...c.days.keys()]).toEqual([DAY0, DAY0 + 1, DAY0 + 2, DAY0 + 5, DAY0 + 6]);
    expect(c.days.get(DAY0 + 1)!.n).toBe(2);
    expect(c.records.busiest!.day).toBe(DAY0 + 5);
    expect(c.records.busiest!.a.n).toBe(3);
    expect(c.records.daysInARow).toEqual({ n: 3, from: DAY0, to: DAY0 + 2 });
  });

  it('keeps the first of two equal records', () => {
    const c = career([on(0, 10), on(0, 11), on(3, 10), on(3, 11), on(4, 10)], [], UTC, null);
    expect(c.records.busiest!.day).toBe(DAY0);
    expect(c.records.daysInARow).toEqual({ n: 2, from: DAY0 + 3, to: DAY0 + 4 });
  });

  it("files a game under the visitor's own day", () => {
    // 23:30 UTC on Monday is Tuesday an hour ahead, and so joins Tuesday's game.
    const games = [on(0, 23.5), on(1, 12)];
    expect(career(games, [], UTC, null).records.busiest!.day).toBe(DAY0);
    const ahead = career(games, [], () => 60, null);
    expect([...ahead.days.keys()]).toEqual([DAY0 + 1]);
    expect(ahead.records.busiest).toMatchObject({ day: DAY0 + 1, a: { n: 2 } });
  });

  it('finds the longest break between one game ending and the next starting, of a day or more', () => {
    const games = [on(0, 10), on(1, 9.9), on(4, 10, { s: (DAY0 + 4) * DAY + 9 * HOUR }), on(4, 11)];
    const r = career(games, [], UTC, null).records;
    expect(r.gap).toEqual({ i0: 1, i1: 2, secs: 3 * DAY - 0.9 * HOUR });
    // Less than a day apart is not a break.
    expect(career([on(0, 10), on(0, 20), on(1, 9)], [], UTC, null).records.gap).toBeNull();
  });

  it('ends a break when a game begins, even a daily game still going when the next one begins', () => {
    const games = [
      on(0, 10, { u: 'a' }),
      // Begun on day 5 and finished on day 30: a daily game is going all that time.
      on(30, 10, { u: 'daily', k: 'daily', s: (DAY0 + 5) * DAY + 10 * HOUR }),
      on(20, 10, { u: 'b' }),
      on(40, 10, { u: 'c' }),
    ];
    const c = career(games, [], UTC, null);
    expect(c.games.map((g) => g.u)).toEqual(['a', 'b', 'daily', 'c']);
    // Day 0 to day 5, and day 30 to day 40 less the five minutes game c took: the second is longer.
    expect(c.records.gap).toEqual({ i0: 2, i1: 3, secs: 10 * DAY - 300 });
    // Without game c, the longest break is the five days before the daily game began, not the
    // twenty before game b.
    expect(career(games.slice(0, 3), [], UTC, null).records.gap).toEqual({ i0: 0, i1: 2, secs: 5 * DAY });
  });

  it('keeps the first of two equal breaks', () => {
    const games = [on(0, 10), on(2, 10), on(4, 10)];
    expect(career(games, [], UTC, null).records.gap).toMatchObject({ i0: 0, i1: 1 });
  });

  it("measures a break on the visitor's clock, across a change of the clocks too", () => {
    const at = (y: number, m: number, d: number, h: number, min = 0): number =>
      Date.UTC(y, m, d, h, min) / 1000;
    const pair = (end: number, next: number): GameRecord[] => [
      record({ s: end - 600, t: end, u: 'a' }),
      record({ s: next, t: next + 300, u: 'b' }),
    ];
    // Spring: noon on 5 March to noon on 12 March in New York is 167 hours, and seven days on the clock.
    const spring = career(pair(at(2024, 2, 5, 17), at(2024, 2, 12, 16)), [], NEW_YORK, null).records.gap;
    expect(spring).toEqual({ i0: 0, i1: 1, secs: 7 * DAY });
    // Autumn: 24 and a half hours from 22:00 on 2 November are 23 and a half on the clock: no break.
    expect(
      career(pair(at(2024, 10, 3, 2), at(2024, 10, 4, 2, 30)), [], NEW_YORK, null).records.gap,
    ).toBeNull();
    // An hour later it is one, of 24 and a half hours on the clock.
    const autumn = career(pair(at(2024, 10, 3, 2), at(2024, 10, 4, 3, 30)), [], NEW_YORK, null).records.gap;
    expect(autumn).toEqual({ i0: 0, i1: 1, secs: 24.5 * HOUR });
  });
});

describe('when the games were played', () => {
  it('counts live games by the local day of the week and hour they began, and leaves daily games out', () => {
    const games = [
      // Monday 09:40 to 09:50, Monday 09:59 to 10:20, Sunday 23:10 UTC, and a daily game.
      record({ s: MON + 9 * HOUR + 2400, t: MON + 9 * HOUR + 3000 }),
      record({ s: MON + 9 * HOUR + 3540, t: MON + 10 * HOUR + 1200 }),
      record({ s: MON + 6 * DAY + 23 * HOUR + 600, t: MON + 6 * DAY + 23 * HOUR + 1200 }),
      record({ k: 'daily', s: MON + 3 * HOUR, t: MON + 2 * DAY }),
    ];
    const c = career(games, [], UTC, null);
    expect(c.weekN).toBe(3);
    expect(c.week[9]).toBe(2);
    expect(c.week[6 * 24 + 23]).toBe(1);
    expect(c.week.reduce((a, b) => a + b, 0)).toBe(3);
    // Two hours ahead, Sunday 23:10 is Monday 01:10.
    const ahead = career(games, [], () => 120, null);
    expect(ahead.week[1]).toBe(1);
    expect(ahead.week[11]).toBe(2);
  });

  it('leaves out a game whose start time the archive does not give', () => {
    const c = career([record({ s: 0, t: MON + 14 * HOUR + 5 })], [], UTC, null);
    expect(c.weekN).toBe(0);
    expect(c.week.every((n) => n === 0)).toBe(true);
  });

  it("reads the visitor's offset at the moment itself, across a change of the clocks", () => {
    // New York, 10 March 2024: the clocks go from 2:00 to 3:00, at 07:00 UTC.
    const at = (h: number, m: number): GameRecord =>
      record({ s: Date.UTC(2024, 2, 10, h, m) / 1000, t: Date.UTC(2024, 2, 10, h, m + 5) / 1000 });
    const c = career([at(6, 30), at(7, 30)], [], NEW_YORK, null);
    // A Sunday, at 1:30 and at 3:30 local time, both on 10 March.
    expect(c.week[6 * 24 + 1]).toBe(1);
    expect(c.week[6 * 24 + 3]).toBe(1);
    expect([...c.days.keys()]).toEqual([Date.UTC(2024, 2, 10) / 1000 / DAY]);
  });

  it('adds up the time at the board of live games whose start is known and that took under 12 hours', () => {
    const games = [
      record({ s: MON, t: MON + 600 }),
      record({ s: MON + HOUR, t: MON + HOUR + 900 }),
      record({ s: 0, t: MON + 2 * HOUR }),
      record({ k: 'daily', s: MON, t: MON + DAY }),
      record({ s: MON, t: MON + 13 * HOUR }),
    ];
    expect(career(games, [], UTC, null).records.hours).toEqual({ secs: 1500, n: 2 });
    expect(career([record({ s: 0 })], [], UTC, null).records.hours).toBeNull();
  });

  it('finds the sitting with the most games, as sessions.ts numbers them', () => {
    const at = (start: number, end: number, fields: Partial<GameRecord> = {}): GameRecord =>
      record({ s: MON + start, t: MON + end, ...fields });
    const games = [
      // A sitting of three games, from 0:00 to 0:40.
      at(0, 600),
      at(900, 1500, { r: 0 }),
      at(2000, 2400, { r: 0.5 }),
      // More than half an hour after the last one ended: a sitting of four, from 2:00 to 3:00.
      at(7200, 7800),
      at(8000, 8600),
      at(9000, 9600),
      at(10200, 10800),
      // A daily game in the middle of it is not part of it.
      at(7300, 7400, { k: 'daily' }),
    ];
    const s = career(games, games, UTC, null).records.sitting!;
    expect(s.at).toEqual([4, 5, 6, 7]);
    expect(s.a).toEqual({ n: 4, w: 4, d: 0, l: 0 });
    expect(s.secs).toBe(3600);
    expect(s.at.length).toBe(maxSitting(games));
  });

  it('counts the games the filters keep of a sitting of all the games, as the sessions card does', () => {
    // Blitz and rapid in turn, each begun two minutes after the one before ended: one sitting of ten.
    const games: GameRecord[] = [];
    let t = MON + 10 * HOUR;
    for (let i = 0; i < 10; i++) {
      const k = i % 2 ? 'rapid' : 'blitz';
      const took = k === 'rapid' ? 40 * 60 : 5 * 60;
      games.push(record({ k, s: t, t: t + took, u: `s${i}` }));
      t += took + 120;
    }
    const blitz = games.filter((g) => g.k === 'blitz');
    const s = career(blitz, games, UTC, null).records.sitting!;
    expect(s.at).toEqual([0, 1, 2, 3, 4]);
    // From the first blitz game's start to the last one's end.
    expect(s.secs).toBe(blitz[4].t - blitz[0].s);
    // Counted again on the blitz games alone, the 40-minute rapid games would split it into five.
    expect(maxSitting(blitz)).toBe(1);
  });

  it('has no sitting of one game, and dates a game with no start, or a start after its end, from its end', () => {
    const one = [record({ s: MON, t: MON + 600 }), record({ s: MON + DAY, t: MON + DAY + 600 })];
    expect(career(one, one, UTC, null).records.sitting).toBeNull();
    const odd = [
      record({ s: 0, t: MON + 600, u: 'x' }),
      record({ s: MON + 700, t: MON + 500, u: 'y' }),
      record({ s: MON + 1300, t: MON + 1800, u: 'z' }),
    ];
    const s = career(odd, odd, UTC, null).records.sitting!;
    expect(s.at).toEqual([0, 1, 2]);
    // y's start is after its end, so it counts from its end, the earliest time there is. Taken at
    // its word, y would begin after x, the sitting would begin with x, and be 100 s shorter.
    expect(s.from).toBe(MON + 500);
    expect(s.secs).toBe(1300);
  });

  it('keeps the first of two sittings with as many games', () => {
    const games = [
      record({ s: MON, t: MON + 600 }),
      record({ s: MON + 700, t: MON + 1300 }),
      record({ s: MON + 5 * HOUR, t: MON + 5 * HOUR + 600 }),
      record({ s: MON + 5 * HOUR + 700, t: MON + 5 * HOUR + 1300 }),
    ];
    expect(career(games, games, UTC, null).records.sitting!.at).toEqual([0, 1]);
  });

  it('measures a gap from the end of the game begun before, not from the latest end so far', () => {
    // A long game, a short one begun during it, and one begun 31 minutes after the short one ended.
    const games = [
      record({ s: MON, t: MON + 3000, u: 'long' }),
      record({ s: MON + 100, t: MON + 200, u: 'short' }),
      record({ s: MON + 200 + 1860, t: MON + 2400, u: 'next' }),
    ];
    const s = career(games, games, UTC, null).records.sitting!;
    expect(s.at.length).toBe(2);
    expect(maxSitting(games)).toBe(2);
  });
});

/** The most games in one sitting, as sessions.ts numbers them. */
const maxSitting = (games: readonly GameRecord[]): number =>
  Math.max(0, ...sessions(games).games.map((g) => g.sn));

describe('single games', () => {
  it('finds the biggest upset: a win against the highest rating above the player', () => {
    const games = [
      record({ r: 1, me: 1200, op: 1400 }),
      record({ r: 1, me: 1300, op: 1600 }),
      record({ r: 0, me: 1300, op: 2000 }),
      record({ r: 1, me: 0, op: 2500 }),
      record({ r: 1, me: 1700, op: 1600 }),
    ];
    expect(career(games, [], UTC, null).records.upset).toEqual({ i: 1, gap: 300 });
    expect(career([games[2], games[4]], [], UTC, null).records.upset).toBeNull();
    // A win against the same rating is no upset.
    expect(career([record({ r: 1, me: 1500, op: 1500 })], [], UTC, null).records.upset).toBeNull();
  });

  it('keeps the first of two equal records', () => {
    const games = [
      record({ r: 1, me: 1200, op: 1300, m: 'checkmated', n: 30 }),
      record({ r: 1, me: 1250, op: 1350, m: 'checkmated', n: 30 }),
      record({ r: 1, me: 1300, op: 1200, n: 29 }),
    ];
    const r = career(games, [], UTC, null).records;
    expect(r.upset).toEqual({ i: 0, gap: 100 });
    expect(r.mate).toEqual({ i: 0, moves: 15 });
    expect(r.longest).toEqual({ i: 0, moves: 15 });
    const peaks = [record({ me: 1500 }), record({ me: 1400 }), record({ me: 1500 })];
    expect(career(peaks, [], UTC, null).records.peak).toMatchObject({ v: 1500, i: 0 });
  });

  it('finds the quickest win by checkmate and the longest game', () => {
    const games = [
      record({ r: 1, m: 'checkmated', n: 40 }),
      record({ r: 1, m: 'checkmated', n: 25 }),
      record({ r: 0, m: 'checkmated', n: 10 }),
      record({ r: 1, m: 'resigned', n: 8 }),
      record({ r: 0.5, m: 'repetition', n: 151 }),
      record({ r: 1, m: 'checkmated', n: 0 }),
    ];
    const r = career(games, [], UTC, null).records;
    expect(r.mate).toEqual({ i: 1, moves: 13 });
    expect(r.longest).toEqual({ i: 4, moves: 76 });
  });

  it('finds the peak of the time class it is given, or of the one played most', () => {
    const games = [
      record({ k: 'blitz', me: 1500 }),
      record({ k: 'rapid', me: 1700 }),
      record({ k: 'blitz', me: 1550 }),
      record({ k: 'blitz', me: 1520 }),
    ];
    // Games on one site, whose name is not given, are on the site ''.
    expect(career(games, [], UTC, 'rapid').records.peak).toEqual({ k: 'rapid', site: '', v: 1700, i: 1 });
    expect(career(games, [], UTC, null).records.peak).toEqual({ k: 'blitz', site: '', v: 1550, i: 2 });
    expect(career(games, [], UTC, 'bullet').records.peak).toBeNull();
  });
});

describe('rating', () => {
  let minute = 0;
  /** A game on a day, a minute after the one before. */
  const day = (d: number, me: number, fields: Partial<GameRecord> = {}): GameRecord =>
    record({ t: (DAY0 + d) * DAY + 12 * HOUR + ++minute * 60, me, ...fields });

  it('finds the best and the worst day from the change each rated game made', () => {
    const games = [
      day(0, 1200),
      day(0, 1210),
      day(1, 1230),
      day(1, 1250),
      day(2, 1200),
      day(2, 1190),
      // An unrated game moves nothing, and a game of another class counts for its own class.
      day(2, 1190, { ra: false }),
      day(2, 900, { k: 'rapid' }),
      day(2, 905, { k: 'rapid' }),
    ];
    const r = career(games, games, UTC, null).records;
    expect(r.bestDay).toEqual({ k: 'blitz', site: '', day: DAY0 + 1, delta: 40, at: [2, 3] });
    expect(r.worstDay).toEqual({ k: 'blitz', site: '', day: DAY0 + 2, delta: -60, at: [4, 5] });
  });

  it('leaves a game with no rating out of the chain of ratings', () => {
    const games = [day(0, 1200), day(1, 0), day(1, 1250)];
    expect(career(games, games, UTC, null).records.bestDay).toMatchObject({ delta: 50, at: [2] });
  });

  it('has no best day without a gain, and no worst day without a loss', () => {
    const games = [day(0, 1200), day(1, 1210), day(1, 1200)];
    const r = career(games, games, UTC, null).records;
    expect(r.bestDay).toBeNull();
    expect(r.worstDay).toBeNull();
  });

  it('keeps the earlier of two equal days', () => {
    const games = [day(0, 1200), day(1, 1230), day(2, 1200), day(3, 1230), day(4, 1200)];
    const r = career(games, games, UTC, null).records;
    expect(r.bestDay).toMatchObject({ day: DAY0 + 1, delta: 30 });
    expect(r.worstDay).toMatchObject({ day: DAY0 + 2, delta: -30 });
    expect(r.climb).toEqual({ k: 'blitz', site: '', i0: 0, i1: 1, gain: 30 });
  });

  it('looks a game up by the game itself, so games without an address keep apart', () => {
    const games = [day(0, 1200, { u: '' }), day(1, 1100, { u: '' }), day(1, 1180, { u: '' })];
    // -100, then +80: the day comes to -20. Looked up by address, both would start from 1200.
    expect(career(games, games, UTC, null).records.worstDay).toMatchObject({ delta: -20, at: [1, 2] });
  });

  it('works out each change from the game before in all the games, not only those shown', () => {
    const games = [day(0, 1200), day(1, 1180), day(2, 1215)];
    const shown = games.slice(1);
    expect(career(shown, games, UTC, null).records.worstDay).toMatchObject({ day: DAY0 + 1, delta: -20 });
    // Without the games that were filtered out, the first game shown has nothing to be measured from.
    expect(career(shown, shown, UTC, null).records.worstDay).toBeNull();
  });

  it('finds the biggest climb from a low to a later high in one time class', () => {
    // A low in another class is not a low of this one.
    const games = (
      [
        [1200, 'blitz'],
        [1100, 'blitz'],
        [500, 'rapid'],
        [1300, 'blitz'],
        [1250, 'blitz'],
        [1400, 'blitz'],
      ] as const
    ).map(([me, k]) => day(3, me, { k }));
    expect(career(games, games, UTC, null).records.climb).toEqual({
      k: 'blitz',
      site: '',
      i0: 1,
      i1: 5,
      gain: 300,
    });
    expect(career([record({ me: 1300 }), record({ me: 1200 })], [], UTC, null).records.climb).toBeNull();
  });
});

describe('years', () => {
  it('counts each local year: games, days played, and the peak of the class played most', () => {
    const y23 = Date.UTC(2023, 11, 31, 23, 30) / 1000;
    const games = [
      record({ t: y23 - 2 * DAY, me: 1300, k: 'rapid' }),
      record({ t: y23 - DAY, me: 1250, k: 'blitz' }),
      record({ t: y23 - DAY + 60, me: 1280, k: 'blitz' }),
      record({ t: y23 - DAY + 120, me: 1260, k: 'blitz' }),
      record({ t: y23, me: 1400, k: 'rapid', r: 0 }),
      record({ t: y23 + 2 * DAY, me: 0, k: 'daily', r: 0.5 }),
    ];
    const c = career(games, [], UTC, null);
    // Blitz was played most in 2023, so its peak is the year's, though rapid's was higher.
    expect(c.years).toEqual([
      { y: 2023, a: { n: 5, w: 4, d: 0, l: 1 }, days: 3, peak: { k: 'blitz', site: '', v: 1280 } },
      { y: 2024, a: { n: 1, w: 0, d: 1, l: 0 }, days: 1, peak: null },
    ]);
    // An hour ahead, the last game of 2023 is played in 2024.
    expect(career(games, [], () => 60, null).years.map((y) => [y.y, y.a.n])).toEqual([
      [2023, 4],
      [2024, 2],
    ]);
  });
});

describe('a career on more than one site', () => {
  // Each site rates on a scale of its own. A game's site is given by `pool`, as stats.ts's
  // filePool gives it, here by the first letter of its address.
  const pool = (g: GameRecord): string => (g.u.startsWith('L') ? 'Lichess' : 'chess.com');
  let minute = 0;
  /** A game on a site, on a day, a minute after the one before. */
  const on = (site: 'c' | 'L', d: number, me: number, fields: Partial<GameRecord> = {}): GameRecord =>
    record({ t: (DAY0 + d) * DAY + 12 * HOUR + ++minute * 60, me, u: `${site}${minute}`, ...fields });

  it('says which sites the games shown are on, in the order of their first game, and whether there are two', () => {
    const games = [on('L', 0, 1500), on('c', 0, 1200), on('L', 1, 1510)];
    const c = career(games, games, UTC, null, pool);
    expect(c.sites).toEqual(['Lichess', 'chess.com']);
    expect(c.mixed).toBe(true);
    expect(c.pool(games[1])).toBe('chess.com');
    // Filtered down to one site, the player's games are still on two.
    const one = career(games.slice(0, 1), games, UTC, null, pool);
    expect(one.sites).toEqual(['Lichess']);
    expect(one.mixed).toBe(true);
    // Left out, every game is on one site with no name.
    expect(career(games, games, UTC, null)).toMatchObject({ sites: [''], mixed: false });
  });

  it("measures a game's change from the game before on its own site, never another's", () => {
    // 1500 on Lichess, then 1200 on chess.com: not a loss of 300 points.
    const games = [on('L', 0, 1500), on('c', 1, 1200), on('c', 1, 1180), on('L', 2, 1530)];
    const r = career(games, games, UTC, null, pool).records;
    expect(r.worstDay).toEqual({ k: 'blitz', site: 'chess.com', day: DAY0 + 1, delta: -20, at: [2] });
    expect(r.bestDay).toEqual({ k: 'blitz', site: 'Lichess', day: DAY0 + 2, delta: 30, at: [3] });
    // On one site the same games are one chain.
    expect(career(games, games, UTC, null).records.worstDay).toMatchObject({ delta: -320, at: [1, 2] });
  });

  it("finds a climb on one site only, and keeps two sites' days apart", () => {
    // A low on chess.com and a high on Lichess are not a climb.
    const games = [on('c', 3, 900), on('L', 3, 1400), on('L', 3, 1450), on('c', 3, 1000)];
    const r = career(games, games, UTC, null, pool).records;
    expect(r.climb).toEqual({ k: 'blitz', site: 'chess.com', i0: 0, i1: 3, gain: 100 });
    // Both sites played on one day: each site's games make a day of their own.
    expect(r.bestDay).toEqual({ k: 'blitz', site: 'chess.com', day: DAY0 + 3, delta: 100, at: [3] });
    expect(career(games, games, UTC, null).records.climb).toMatchObject({ i0: 0, i1: 2, gain: 550 });
  });

  it("shows the peak of the rating card's site, or else of the site with the most games in the class", () => {
    const games = [on('L', 4, 2100), on('c', 4, 1500), on('c', 4, 1550), on('L', 4, 2000, { k: 'rapid' })];
    expect(career(games, games, UTC, 'blitz', pool, 'chess.com').records.peak).toEqual({
      k: 'blitz',
      site: 'chess.com',
      v: 1550,
      i: 2,
    });
    expect(career(games, games, UTC, 'blitz', pool, 'Lichess').records.peak).toMatchObject({ v: 2100, i: 0 });
    // No site given: chess.com has two blitz games to Lichess's one, so its peak is shown, never
    // the higher number of the other site.
    expect(career(games, games, UTC, 'blitz', pool).records.peak).toMatchObject({
      site: 'chess.com',
      v: 1550,
    });
    // A site given for games on one site is not needed: every game is that site's.
    const one = games.slice(1, 3);
    expect(career(one, one, UTC, 'blitz', pool, 'Lichess').records.peak).toMatchObject({ v: 1550 });
    // Games with no rating, as a file without Elo tags has, do not make a site the peak's: the
    // rating card counts only games that carry one, and names no site when one site has them all.
    const file = [...games, ...[1, 2, 3].map(() => on('L', 4, 0))];
    expect(career(file, file, UTC, 'blitz', pool).records.peak).toMatchObject({ site: 'chess.com', v: 1550 });
    const unrated = [on('c', 4, 1500), on('c', 4, 1509), on('L', 4, 0), on('L', 4, 0), on('L', 4, 0)];
    expect(career(unrated, unrated, UTC, 'blitz', pool).records.peak).toMatchObject({
      site: 'chess.com',
      v: 1509,
    });
  });

  it('gives a year the peak of the class played most on the site it was played most on', () => {
    const games = [on('L', 5, 2100), on('c', 5, 1500), on('c', 5, 1550), on('L', 5, 1900, { k: 'rapid' })];
    expect(career(games, games, UTC, null, pool).years[0].peak).toEqual({
      k: 'blitz',
      site: 'chess.com',
      v: 1550,
    });
    // On one site, blitz is the class played most, and its peak is the higher number.
    expect(career(games, games, UTC, null).years[0].peak).toEqual({ k: 'blitz', site: '', v: 2100 });
    // Games with no rating are not counted: the year's peak is of the class with the most rated games.
    const unrated = [on('c', 5, 1500), on('c', 5, 1509), on('L', 5, 0), on('L', 5, 0), on('L', 5, 0)];
    expect(career(unrated, unrated, UTC, null, pool).years.at(-1)!.peak).toEqual({
      k: 'blitz',
      site: 'chess.com',
      v: 1509,
    });
  });
});

describe('a career with no games', () => {
  it('has no records and no counts', () => {
    const c = career([], [], UTC, null);
    expect(c.games).toEqual([]);
    expect(c.undated).toBe(0);
    expect(c.all.n).toBe(0);
    expect(c.years).toEqual([]);
    expect(c.weekN).toBe(0);
    expect(Object.values(c.records).every((v) => v === null)).toBe(true);
  });
});

describe('a game with no date', () => {
  it('is left out of everything, and counted', () => {
    const games = [
      record({ t: 0, s: 0, me: 1000, r: 1, u: 'none' }),
      record({ t: MON + 600, s: MON, me: 1200, r: 1, u: 'a' }),
      record({ t: MON + DAY, s: MON + DAY - 300, me: 1210, r: 1, u: 'b' }),
    ];
    const c = career(games, games, UTC, null);
    expect(c.undated).toBe(1);
    expect(c.games.map((g) => g.u)).toEqual(['a', 'b']);
    expect(c.all.n).toBe(2);
    expect(c.years.map((y) => y.y)).toEqual([2024]);
    expect(c.records.win).toEqual({ n: 2, i0: 0, i1: 1 });
    expect(c.records.gap).toBeNull();
    // Nor is its rating the one the next game started from.
    expect(c.records.bestDay).toMatchObject({ delta: 10, at: [1] });
  });
});

// ---------- the fixture careers, against plain counts ----------

/** Each record worked out again, the long way, without anything from records.ts but the order. */
function plainly(shown: GameRecord[], every: GameRecord[], tz: Tz, main: string | null) {
  const order = (a: GameRecord, b: GameRecord): number => a.t - b.t || (a.u < b.u ? -1 : a.u > b.u ? 1 : 0);
  const G = [...shown].sort(order);
  const dayOfT = (t: number): number => {
    const d = new Date((t + tz(t) * 60) * 1000);
    return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / 86400000;
  };
  const longest = (keep: (g: GameRecord) => boolean): number => {
    let best = 0;
    let run = 0;
    for (const g of G) {
      run = keep(g) ? run + 1 : 0;
      best = Math.max(best, run);
    }
    return best;
  };
  const perDay = new Map<number, number>();
  for (const g of G) perDay.set(dayOfT(g.t), (perDay.get(dayOfT(g.t)) ?? 0) + 1);
  const days = [...perDay.keys()].sort((a, b) => a - b);
  let inARow = 0;
  for (let i = 0, run = 0; i < days.length; i++) {
    run = i && days[i] === days[i - 1] + 1 ? run + 1 : 1;
    inARow = Math.max(inARow, run);
  }
  const prev = new Map<string, number>();
  const last = new Map<string, number>();
  for (const g of [...every].sort(order)) {
    if (g.me > 0) {
      if (last.has(g.k)) prev.set(g.u, last.get(g.k)!);
      last.set(g.k, g.me);
    }
  }
  const delta = new Map<string, number>();
  for (const g of G) {
    if (!g.ra || !(g.me > 0) || !prev.has(g.u)) continue;
    const key = `${dayOfT(g.t)}|${g.k}`;
    delta.set(key, (delta.get(key) ?? 0) + g.me - prev.get(g.u)!);
  }
  let climb = 0;
  for (let j = 0; j < G.length; j++)
    for (let i = 0; i < j; i++)
      if (G[i].k === G[j].k && G[i].me > 0 && G[j].me > 0) climb = Math.max(climb, G[j].me - G[i].me);
  // A break: from the latest end of any game begun before, to a game's start. The first game
  // to begin has nothing before it, so no break ends at it.
  const begun = (g: GameRecord): number => g.s || g.t;
  let gap = 0;
  G.forEach((g, j) => {
    let end = -Infinity;
    G.forEach((h, i) => {
      if (begun(h) < begun(g) || (begun(h) === begun(g) && i < j)) end = Math.max(end, h.t);
    });
    if (end > -Infinity) gap = Math.max(gap, begun(g) - end);
  });
  const wins = G.filter((g) => g.r === 1);
  const timed = G.filter((g) => g.k !== 'daily' && g.s > 0 && g.t > g.s && g.t - g.s <= 12 * 3600);
  const mainK =
    main ??
    [...new Set(G.map((g) => g.k))].sort(
      (a, b) =>
        G.filter((g) => g.k === b).length - G.filter((g) => g.k === a).length ||
        G.findIndex((g) => g.k === a) - G.findIndex((g) => g.k === b),
    )[0];
  const week = new Array<number>(168).fill(0);
  for (const g of G.filter((x) => x.k !== 'daily' && x.s > 0)) {
    const d = new Date((g.s + tz(g.s) * 60) * 1000);
    week[((d.getUTCDay() + 6) % 7) * 24 + d.getUTCHours()]++;
  }
  // A sitting: the run of games sessions.ts numbers 1, 2, 3 over all the games, taken in the
  // order they began. The record is the most of the games shown in one of them.
  const numbered = sessions(every).games;
  const inOrder = numbered
    .map((g, i) => ({ g, i }))
    .filter((x) => x.g.k !== 'daily')
    .sort((a, b) => (a.g.s || a.g.t) - (b.g.s || b.g.t) || a.i - b.i);
  const sittingOfUrl = new Map<string, number>();
  let id = 0;
  for (const { g } of inOrder) sittingOfUrl.set(g.u, g.sn === 1 ? ++id : id);
  const perSitting = new Map<number, number>();
  for (const g of G)
    if (sittingOfUrl.has(g.u))
      perSitting.set(sittingOfUrl.get(g.u)!, (perSitting.get(sittingOfUrl.get(g.u)!) ?? 0) + 1);
  const sitting = Math.max(0, ...perSitting.values());
  return {
    win: longest((g) => g.r === 1),
    loss: longest((g) => g.r === 0),
    unbeaten: longest((g) => g.r !== 0),
    busiest: Math.max(...perDay.values()),
    inARow,
    upset: Math.max(0, ...wins.filter((g) => g.me > 0 && g.op > g.me).map((g) => g.op - g.me)),
    mate: Math.min(Infinity, ...wins.filter((g) => g.m === 'checkmated' && g.n > 0).map((g) => moves(g.n))),
    longest: Math.max(...G.map((g) => moves(g.n))),
    best: Math.max(0, ...delta.values()),
    worst: Math.min(0, ...delta.values()),
    climb,
    gap: gap >= DAY ? gap : 0,
    hours: timed.reduce((a, g) => a + g.t - g.s, 0),
    peak: Math.max(0, ...G.filter((g) => g.k === mainK && g.me > 0).map((g) => g.me)),
    sitting: sitting >= 2 ? sitting : 0,
    week,
    years: [...new Set(G.map((g) => new Date(dayOfT(g.t) * 86400000).getUTCFullYear()))].length,
  };
}

describe.each([300, 3000] as const)('the %s-game fixture', (size) => {
  const all = loadNew(download(standardPlayer(size))).games;

  it.each([
    ['in UTC', 0],
    ['five hours behind', -300],
    ['five and a half hours ahead', 330],
  ])('has the records a plain count finds, %s', (_where, minutes) => {
    const tz: Tz = () => minutes;
    for (const [shown, main] of [
      [all, null],
      [all.filter((g) => g.k === 'blitz'), 'blitz'],
      [all.filter((g) => g.c === 'b' && g.ra), null],
    ] as const) {
      const c = career(shown, all, tz, main);
      const r = c.records;
      const p = plainly([...shown], all, tz, main);
      expect(r.win?.n ?? 0).toBe(p.win);
      expect(r.loss?.n ?? 0).toBe(p.loss);
      expect(r.unbeaten?.n ?? 0).toBe(p.unbeaten);
      expect(r.busiest?.a.n ?? 0).toBe(p.busiest);
      expect(r.daysInARow?.n ?? 0).toBe(p.inARow);
      expect(r.upset?.gap ?? 0).toBe(p.upset);
      expect(r.mate?.moves ?? Infinity).toBe(p.mate);
      expect(r.longest?.moves).toBe(p.longest);
      expect(r.bestDay?.delta ?? 0).toBe(p.best);
      expect(r.worstDay?.delta ?? 0).toBe(p.worst);
      expect(r.climb?.gain ?? 0).toBe(p.climb);
      expect(r.gap?.secs ?? 0).toBe(p.gap);
      expect(r.hours?.secs ?? 0).toBe(p.hours);
      expect(r.peak?.v ?? 0).toBe(p.peak);
      expect(r.sitting?.at.length ?? 0).toBe(p.sitting);
      expect(c.week).toEqual(p.week);
      expect(c.years).toHaveLength(p.years);
      // Each run is where it says it is, and every win and loss is in exactly one run.
      for (const [run, res] of [
        [r.win, 1],
        [r.loss, 0],
      ] as const) {
        if (!run) continue;
        expect(c.games.slice(run.i0, run.i1 + 1).every((g) => g.r === res)).toBe(true);
        expect(c.games[run.i0 - 1]?.r === res).toBe(false);
        expect(c.games[run.i1 + 1]?.r === res).toBe(false);
      }
      const total = (runs: number[]): number => runs.reduce((a, n, len) => a + n * len, 0);
      expect(total(c.runs.win)).toBe(c.all.w);
      expect(total(c.runs.loss)).toBe(c.all.l);
      expect([...c.days.values()].reduce((a, d) => a + d.n, 0)).toBe(shown.length);
    }
  });
});
