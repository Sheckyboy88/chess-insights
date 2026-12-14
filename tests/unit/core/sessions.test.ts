// Sittings: which games were played one after another, and what came just before each.

import { describe, expect, it } from 'vitest';
import { SESSION_GAP, sessions } from '../../../src/core/sessions.ts';
import type { GameRecord, Result } from '../../../src/core/types.ts';
import { record } from '../../support/records.ts';

const T0 = Date.UTC(2026, 5, 1, 18) / 1000;
/** A ten-minute live game that starts `start` seconds after six in the evening. */
const live = (start: number, r: Result, extra: Partial<GameRecord> = {}): GameRecord =>
  record({ s: T0 + start, t: T0 + start + 600, r, ...extra });
const places = (games: readonly GameRecord[]): [number, number, number][] =>
  sessions(games).games.map((g) => [g.sn, g.pv, g.lb]);

describe('sittings', () => {
  it('number the games of one sitting, and note what came before each', () => {
    // Four games back to back: a loss, a loss, a win, a draw.
    const games = [live(0, 0), live(700, 0), live(1400, 1), live(2100, 0.5)];
    expect(sessions(games).count).toBe(1);
    expect(places(games)).toEqual([
      // place in the sitting, the result before it (-1 at the start), losses in a row before it
      [1, -1, 0],
      [2, 0, 1],
      [3, 0, 2],
      [4, 1, 0],
    ]);
  });

  it('start a new sitting after a gap of more than thirty minutes, and not after exactly thirty', () => {
    expect(SESSION_GAP).toBe(1800);
    const first = live(0, 0);
    const exactly = live(600 + 1800, 0);
    const over = live(600 + 1800 + 600 + 1801, 1);
    const s = sessions([first, exactly, over]);
    expect(s.count).toBe(2);
    expect(s.games.map((g) => [g.sn, g.pv, g.lb])).toEqual([
      [1, -1, 0],
      [2, 0, 1],
      [1, -1, 0],
    ]);
  });

  it('forget a run of losses when a sitting ends', () => {
    const games = [live(0, 0), live(700, 0), live(100_000, 0), live(100_700, 1)];
    expect(places(games)).toEqual([
      [1, -1, 0],
      [2, 0, 1],
      [1, -1, 0],
      [2, 0, 1],
    ]);
  });

  it('count a draw as the end of a run of losses', () => {
    const games = [live(0, 0), live(700, 0.5), live(1400, 0)];
    expect(places(games).map((p) => p[2])).toEqual([0, 1, 0]);
  });

  it('leave daily games out: no place, nothing before them, and no part in the gaps', () => {
    const daily = record({ k: 'daily', s: T0 + 650, t: T0 + 690, r: 0 });
    const games = [live(0, 1), daily, live(700, 1)];
    const s = sessions(games);
    expect(s.count).toBe(1);
    expect(s.games.map((g) => [g.sn, g.pv, g.lb])).toEqual([
      [1, -1, 0],
      [0, -1, 0],
      [2, 1, 0],
    ]);
  });

  it('go by the order the games started in, whatever order they are given in', () => {
    const a = live(0, 0);
    const b = live(700, 1);
    const c = live(1400, 0);
    const s = sessions([c, a, b]);
    // The answer comes back in the order given.
    expect(s.games.map((g) => g.u)).toEqual([c.u, a.u, b.u]);
    expect(s.games.map((g) => [g.sn, g.pv, g.lb])).toEqual([
      [3, 1, 0],
      [1, -1, 0],
      [2, 0, 1],
    ]);
  });

  it('use the end time for a game with no start time', () => {
    const first = live(0, 1);
    // It ended twenty minutes after the first did. With no start time, that is where it is placed.
    const noStart = record({ s: 0, t: first.t + 1200, r: 1 });
    expect(sessions([first, noStart]).count).toBe(1);
    const late = record({ s: 0, t: first.t + 1801, r: 1 });
    expect(sessions([first, late]).count).toBe(2);
  });

  it('leave the games they were given as they were', () => {
    const games = [live(0, 0), live(700, 1)];
    const before = JSON.stringify(games);
    const s = sessions(games);
    expect(JSON.stringify(games)).toBe(before);
    expect(s.games[0]).not.toBe(games[0]);
    expect(s.games[0]).toMatchObject(games[0]);
  });

  it('make nothing of no games', () => {
    expect(sessions([])).toEqual({ games: [], count: 0 });
  });
});
