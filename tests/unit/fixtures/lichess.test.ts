// A career as the fixtures write it for Lichess: that the same games come out as the
// chess.com rendering gives for the same career, and that every field means what Lichess
// means by it.

import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import { moves } from '../../../src/core/index.ts';
import type { LichessGame, LichessGamePlayer, LichessPerf } from '../../../src/core/lichess-types.ts';
import type { ArchiveGame } from '../../../src/core/types.ts';
import { BOOK } from '../../../src/fixtures/book.ts';
import type { Career, SimGame } from '../../../src/fixtures/career.ts';
import {
  PROG_GAMES,
  lichessGameId,
  lichessGameSpeed,
  lichessOpeningName,
  lichessPerf,
  lichessSpeed,
  lichessTimes,
  renderLichessGame,
  renderLichessPgn,
  renderLichessUser,
  type LichessOptions,
} from '../../../src/fixtures/lichess.ts';
import { renderGame } from '../../../src/fixtures/render.ts';
import { FIXTURES, careerOf, nullFixture, seededFixture } from '../../../src/fixtures/standard.ts';

const SITE = 'https://lichess.org';
const ME = { id: 'synthetic-lichess-player', username: 'Synthetic-Lichess-Player' };
const on = (extra: Partial<LichessOptions> = {}): LichessOptions => ({
  ...ME,
  site: SITE,
  shift: 0,
  ...extra,
});
/** Every switch of the export that adds something to a game. */
const EVERYTHING = { clocks: true, opening: true, accuracy: true, lastFen: true };
const CHESSCOM = {
  user: 'synthetic-lichess-player',
  username: ME.username,
  naming: 'fixture' as const,
  api: 'https://api.chess.com/pub',
  shift: 0,
};

/** The careers these tests go through: the three fixtures, and the one made for Lichess. */
const CAREERS = {
  300: careerOf(FIXTURES[300].spec),
  3000: careerOf(FIXTURES[3000].spec),
  20000: careerOf(FIXTURES[20000].spec),
  800: careerOf(seededFixture('lichess', 800).spec),
};
const NAMES = ['300', '800', '3000', '20000'] as const;

/** A game as a reader receives it: through JSON, so that nothing JSON cannot carry gets past. */
const game = (g: SimGame, o: LichessOptions): LichessGame =>
  JSON.parse(JSON.stringify(renderLichessGame(g, o))) as LichessGame;

interface Pair {
  g: SimGame;
  /** As chess.com's archive has the game. */
  a: ArchiveGame;
  /** As Lichess's export has it. */
  l: LichessGame;
}
const pairs = new Map<string, Pair[]>();
/** Every game of a career, written both ways. */
function both(name: (typeof NAMES)[number]): Pair[] {
  let p = pairs.get(name);
  if (!p)
    pairs.set(
      name,
      (p = CAREERS[name].games.map((g) => ({ g, a: renderGame(g, CHESSCOM), l: game(g, on(EVERYTHING)) }))),
    );
  return p;
}

const tag = (pgn: string, name: string): string | undefined =>
  new RegExp(`\\[${name} "([^"]*)"\\]`).exec(pgn)?.[1];
/** When a chess.com game began, from its PGN, in seconds. */
const began = (a: ArchiveGame): number =>
  Date.parse(`${tag(a.pgn!, 'UTCDate')!.replace(/\./g, '-')}T${tag(a.pgn!, 'UTCTime')!}Z`) / 1000;
const mine = (l: LichessGame): LichessGamePlayer =>
  l.players.white.user!.id === ME.id ? l.players.white : l.players.black;
const theirs = (l: LichessGame): LichessGamePlayer =>
  l.players.white.user!.id === ME.id ? l.players.black : l.players.white;
/** The rating a side has once the game is over. */
const after = (p: LichessGamePlayer): number => p.rating! + (p.ratingDiff ?? 0);

/** How Lichess names each of chess.com's result codes for the side that did not win. */
const STATUS: Record<string, string> = {
  checkmated: 'mate',
  resigned: 'resign',
  timeout: 'outoftime',
  abandoned: 'timeout',
  agreed: 'draw',
  repetition: 'draw',
  '50move': 'draw',
  insufficient: 'draw',
  stalemate: 'stalemate',
  timevsinsufficient: 'outoftime',
};
/** Lichess's speed for every time control the fixtures have, worked out by hand from its rule. */
const SPEED: Record<string, string> = {
  // 60, 100 and 160 seconds expected: under 180.
  '60': 'bullet',
  '60+1': 'bullet',
  '120+1': 'bullet',
  // 180, 260 and 300: under 480.
  '180': 'blitz',
  '180+2': 'blitz',
  '300': 'blitz',
  // 500, 600 and 1,300: under 1,500.
  '300+5': 'rapid',
  '600': 'rapid',
  '900+10': 'rapid',
  // 1,800.
  '1800': 'classical',
  '1/86400': 'correspondence',
  '1/259200': 'correspondence',
};

describe.each(NAMES)('the %s-game career, as Lichess and as chess.com write it', (name) => {
  const all = both(name);

  it('is the same games in the same order: colours, opponents, results, moves and times', () => {
    expect(all).toHaveLength(CAREERS[name].games.length);
    for (const { g, a, l } of all) {
      const at = `game ${g.index}`;
      const white = a.white!.username === ME.username;
      expect(l.players.white.user!.name, at).toBe(a.white!.username);
      expect(l.players.black.user!.name, at).toBe(a.black!.username);
      expect(l.players.white.user!.id, at).toBe(a.white!.username!.toLowerCase());
      expect(l.players[white ? 'white' : 'black'].user, at).toEqual({ name: ME.username, id: ME.id });
      expect(l.winner, at).toBe(
        a.white!.result === 'win' ? 'white' : a.black!.result === 'win' ? 'black' : undefined,
      );
      expect(l.moves, at).toBe(moves(a.pgn!, true).san.join(' '));
      expect(l.rated, at).toBe(a.rated);
      // Lichess keeps milliseconds. To the second, the times are chess.com's.
      expect(Math.floor(l.createdAt / 1000), at).toBe(began(a));
      expect(Math.floor(l.lastMoveAt / 1000), at).toBe(a.end_time);
      expect(l.lastMoveAt, at).toBeGreaterThan(l.createdAt);
    }
  });

  it('names each ending as Lichess does', () => {
    for (const { g, a, l } of all) {
      const code = a.white!.result === 'win' ? a.black!.result! : a.white!.result!;
      expect(STATUS[code], code).toBeDefined();
      expect(l.status, `game ${g.index}, ${code}`).toBe(STATUS[code]);
    }
  });

  it('gives the rating before the game, and with the change the rating chess.com shows after it', () => {
    for (const { g, a, l } of all) {
      const at = `game ${g.index}`;
      expect(after(l.players.white), at).toBe(a.white!.rating);
      expect(after(l.players.black), at).toBe(a.black!.rating);
      // Only a rated game moves a rating, and Lichess says nothing of a change that could not happen.
      for (const side of [l.players.white, l.players.black])
        expect(side.ratingDiff !== undefined, at).toBe(a.rated);
    }
  });

  it('gives the clock after every ply in hundredths of a second, as chess.com gives it in tenths', () => {
    let read = 0;
    for (const { g, a, l } of all) {
      if (a.time_class === 'daily') continue;
      const clk = moves(a.pgn!, true).clk;
      expect(clk, `game ${g.index}`).toHaveLength(g.plies);
      // A tenth of a second is ten hundredths, so the two readings are the same number.
      expect(l.clocks, `game ${g.index}`).toEqual(clk.map((seconds) => Math.round(seconds! * 100)));
      expect(l.clocks!.every((centis) => Number.isInteger(centis) && centis % 10 === 0)).toBe(true);
      read += g.plies;
    }
    expect(read).toBeGreaterThan(10_000);
  });

  it('ends on the same position, and starts from the same one where that is not the usual one', () => {
    for (const { g, a, l } of all) {
      expect(l.lastFen, `game ${g.index}`).toBe(a.fen);
      expect(l.initialFen, `game ${g.index}`).toBe(a.rules === 'chess960' ? a.initial_setup : undefined);
    }
  });

  it('has analysis on the games that have accuracy scores on chess.com, with the same scores', () => {
    let analysed = 0;
    for (const { g, a, l } of all) {
      const at = `game ${g.index}`;
      if (!a.accuracies) {
        expect(l.players.white.analysis, at).toBeUndefined();
        expect(l.players.black.analysis, at).toBeUndefined();
        continue;
      }
      analysed++;
      // Lichess gives a whole number of percent.
      expect(l.players.white.analysis!.accuracy, at).toBe(Math.round(a.accuracies.white));
      expect(l.players.black.analysis!.accuracy, at).toBe(Math.round(a.accuracies.black));
    }
    expect(analysed).toBeGreaterThan(0);
  });
});

describe('the endings of the fixtures', () => {
  it('are all met in the 20,000-game career, so every one is checked against chess.com above', () => {
    const met = new Set(CAREERS[20000].games.map((g) => g.termination));
    expect([...met].sort()).toEqual(Object.keys(STATUS).sort());
  });

  it('keep a flag fall and a player who left apart, though each site calls one of them "timeout"', () => {
    for (const { a, l } of both('3000')) {
      const codes = [a.white!.result, a.black!.result];
      // chess.com's "timeout" is a flag fall, which is Lichess's "outoftime".
      if (codes.includes('timeout')) expect(l.status).toBe('outoftime');
      // Lichess's "timeout" is a player who left, which is chess.com's "abandoned".
      expect(l.status === 'timeout').toBe(codes.includes('abandoned'));
    }
  });

  it('give a flag fall against a bare king as a flag fall that nobody won', () => {
    const drawn = both('20000').filter(({ g }) => g.termination === 'timevsinsufficient');
    expect(drawn.length).toBeGreaterThan(0);
    for (const { l } of drawn) {
      expect(l.status).toBe('outoftime');
      expect(l.winner).toBeUndefined();
    }
  });

  it('give no winner to a drawn game, and a winner to every other', () => {
    for (const { g, l } of both('20000')) {
      const drawn = l.status === 'draw' || l.status === 'stalemate' || g.termination === 'timevsinsufficient';
      expect(l.winner === undefined, `game ${g.index}`).toBe(drawn);
      if (g.result === 1) expect(l.winner).toBe(g.color === 'w' ? 'white' : 'black');
      if (g.result === 0) expect(l.winner).toBe(g.color === 'w' ? 'black' : 'white');
    }
  });
});

describe('the rating in a game', () => {
  it.each(NAMES)('is the one the game before it left, in the %s-game career', (name) => {
    // A career keeps one rating for each of chess.com's classes, and its games are in the order
    // they ended, which is the order its ratings moved in. Variant games stand apart.
    const now = new Map<string, number>();
    let checked = 0;
    for (const { g, l } of both(name)) {
      if (g.rules !== 'chess') continue;
      const had = now.get(g.timeClass);
      if (had !== undefined) {
        expect(mine(l).rating, `game ${g.index}`).toBe(had);
        checked++;
      }
      now.set(g.timeClass, after(mine(l)));
    }
    expect(checked).toBeGreaterThan(280);
  });

  it('moves by what the career says: up after a win and down after a loss against an equal', () => {
    let ups = 0;
    let downs = 0;
    for (const { g, l } of both('3000')) {
      if (!g.rated || !g.truth) continue;
      expect(mine(l).rating).toBe(g.truth.ratingBefore);
      expect(theirs(l).rating).toBe(g.truth.opponentBefore);
      expect(mine(l).ratingDiff).toBe(g.ratingAfter - g.truth.ratingBefore);
      if (g.result === 1) expect(mine(l).ratingDiff).toBeGreaterThanOrEqual(0);
      if (g.result === 0) expect(mine(l).ratingDiff).toBeLessThanOrEqual(0);
      if (mine(l).ratingDiff! > 0) ups++;
      if (mine(l).ratingDiff! < 0) downs++;
    }
    expect(ups).toBeGreaterThan(1000);
    expect(downs).toBeGreaterThan(1000);
  });

  it('is made up for a variant game, which a career keeps no rating before: a few points either way', () => {
    const variants = both('3000').filter(({ g }) => g.rules !== 'chess');
    expect(variants).toHaveLength(CAREERS[3000].variants);
    for (const { g, l } of variants) {
      expect(g.truth).toBeUndefined();
      const won = g.result === 1 ? 1 : -1;
      expect(mine(l).ratingDiff! * won).toBeGreaterThanOrEqual(1);
      expect(mine(l).ratingDiff! * won).toBeLessThanOrEqual(12);
      expect(theirs(l).ratingDiff! * -won).toBeGreaterThanOrEqual(1);
      expect(theirs(l).ratingDiff! * -won).toBeLessThanOrEqual(12);
    }
  });

  it('stands still in a casual game, which has no change to show', () => {
    const casual = both('3000').filter(({ g }) => !g.rated);
    expect(casual.length).toBeGreaterThan(20);
    for (const { g, l } of casual) {
      expect(mine(l).user).toEqual({ name: ME.username, id: ME.id });
      expect(mine(l).rating).toBe(g.ratingAfter);
      expect('ratingDiff' in mine(l)).toBe(false);
      expect(theirs(l).rating).toBe(g.opponent.ratingAfter);
      expect('ratingDiff' in theirs(l)).toBe(false);
    }
  });
});

describe('how fast a game is', () => {
  it("follows Lichess's rule: the starting time and 40 increments, against 30, 180, 480 and 1,500 seconds", () => {
    expect(lichessSpeed(15, 0)).toBe('ultraBullet');
    expect(lichessSpeed(29, 0)).toBe('ultraBullet');
    expect(lichessSpeed(30, 0)).toBe('bullet');
    expect(lichessSpeed(0, 1)).toBe('bullet');
    expect(lichessSpeed(179, 0)).toBe('bullet');
    expect(lichessSpeed(180, 0)).toBe('blitz');
    expect(lichessSpeed(60, 3)).toBe('blitz');
    expect(lichessSpeed(479, 0)).toBe('blitz');
    expect(lichessSpeed(480, 0)).toBe('rapid');
    expect(lichessSpeed(300, 5)).toBe('rapid');
    expect(lichessSpeed(1499, 0)).toBe('rapid');
    expect(lichessSpeed(1500, 0)).toBe('classical');
    expect(lichessSpeed(900, 15)).toBe('classical');
  });

  it('is right for every time control in the fixtures', () => {
    const met = new Set<string>();
    for (const name of NAMES)
      for (const { g, l } of both(name)) {
        met.add(g.timeControl);
        expect(l.speed, g.timeControl).toBe(SPEED[g.timeControl]);
        expect(lichessGameSpeed(g)).toBe(l.speed);
      }
    expect([...met].sort()).toEqual(Object.keys(SPEED).sort());
  });

  it('differs from chess.com for two of them: 5 minutes with 5 seconds a move, and 30 minutes', () => {
    const differ = new Map<string, string>();
    for (const name of NAMES)
      for (const { g, a, l } of both(name)) {
        const same = a.time_class === 'daily' ? l.speed === 'correspondence' : l.speed === a.time_class;
        if (!same) differ.set(g.timeControl, `${a.time_class} on chess.com, ${l.speed} on Lichess`);
      }
    expect([...differ].sort()).toEqual([
      ['1800', 'rapid on chess.com, classical on Lichess'],
      ['300+5', 'blitz on chess.com, rapid on Lichess'],
    ]);
  });

  it('comes with the clock in seconds, or with the days for a move and no clock at all', () => {
    for (const { g, l } of both('3000')) {
      if (g.timeClass === 'daily') {
        expect(l.daysPerTurn).toBe(g.timeControl === '1/86400' ? 1 : 3);
        expect(l.clock).toBeUndefined();
        expect(l.clocks).toBeUndefined();
        continue;
      }
      const [initial, increment = 0] = g.timeControl.split('+').map(Number);
      expect(l.clock).toEqual({ initial, increment, totalTime: initial + 40 * increment });
      expect(l.daysPerTurn).toBeUndefined();
    }
  });

  it('is what the rating is kept under, except in a variant, which has a rating of its own', () => {
    const perfs = new Set<string>();
    for (const { g, l } of both('3000')) {
      expect(l.perf).toBe(lichessPerf(g));
      perfs.add(`${l.variant} ${l.perf}`);
      if (g.rules === 'chess') {
        expect(l.variant).toBe('standard');
        expect(l.perf).toBe(l.speed);
      } else {
        expect(l.perf).toBe(l.variant);
        // A variant game still has a speed, from its clock.
        expect(l.speed).toBe(SPEED[g.timeControl]);
      }
    }
    expect([...perfs].sort()).toEqual([
      'chess960 chess960',
      'kingOfTheHill kingOfTheHill',
      'standard blitz',
      'standard bullet',
      'standard classical',
      'standard correspondence',
      'standard rapid',
      'threeCheck threeCheck',
    ]);
  });
});

describe('a game as the fixtures write it for Lichess', () => {
  const all = both('3000');

  it("has the fields of Lichess's own example, in its order", () => {
    for (const { g, l } of all) {
      const expected = ['id', 'rated', 'variant', 'speed', 'perf', 'createdAt', 'lastMoveAt', 'status'];
      expected.push('source', 'players');
      if (g.rules === 'chess960') expected.push('initialFen');
      if (g.result !== 0.5) expected.push('winner');
      if (g.named && g.line >= 0) expected.push('opening');
      expected.push('moves');
      if (g.timeClass !== 'daily') expected.push('clocks');
      else expected.push('daysPerTurn');
      if (g.timeClass !== 'daily') expected.push('clock');
      expected.push('lastFen');
      expect(Object.keys(l), `game ${g.index}`).toEqual(expected);
      for (const side of [l.players.white, l.players.black]) {
        const keys = ['user', 'rating'];
        if (g.rated) keys.push('ratingDiff');
        if (g.accuracies) keys.push('analysis');
        expect(Object.keys(side)).toEqual(keys);
        if (side.analysis)
          expect(Object.keys(side.analysis)).toEqual([
            'inaccuracy',
            'mistake',
            'blunder',
            'acpl',
            'accuracy',
          ]);
      }
    }
  });

  it('says how each game was arranged: quick pairing if rated with a clock, a friend if casual', () => {
    for (const { g, l } of all)
      expect(l.source).toBe(
        !g.rated ? 'friend' : g.rules === 'chess' && g.timeClass !== 'daily' ? 'pool' : 'lobby',
      );
    expect(new Set(all.map(({ l }) => l.source))).toEqual(new Set(['pool', 'friend', 'lobby']));
  });

  it('leaves out what the export gives only when asked: clocks, opening, analysis, final position', () => {
    for (const g of CAREERS[300].games) {
      const plain = game(g, on());
      expect(plain.moves).toBeDefined();
      for (const field of ['clocks', 'opening', 'lastFen', 'pgn'] as const)
        expect(plain[field]).toBeUndefined();
      expect(plain.players.white.analysis).toBeUndefined();
      expect(plain.clock !== undefined).toBe(g.timeClass !== 'daily');
    }
  });

  it('obeys each switch on its own', () => {
    const g = CAREERS[3000].games.find((x) => x.accuracies && x.named && x.timeClass === 'blitz')!;
    const plain = game(g, on());
    const full = game(g, on(EVERYTHING));
    expect(game(g, on({ moves: false }))).toEqual({ ...plain, moves: undefined });
    expect(game(g, on({ clocks: true }))).toEqual({ ...plain, clocks: full.clocks });
    expect(game(g, on({ opening: true }))).toEqual({ ...plain, opening: full.opening });
    expect(game(g, on({ lastFen: true }))).toEqual({ ...plain, lastFen: full.lastFen });
    expect(game(g, on({ accuracy: true }))).toEqual({ ...plain, players: full.players });
    expect(game(g, on({ pgnInJson: true }))).toEqual({ ...plain, pgn: renderLichessPgn(g, on()) });
    expect(full.clocks).toHaveLength(g.plies);
    expect(full.opening).toBeDefined();
    expect(full.players.white.analysis).toBeDefined();
  });

  it('makes up the rest of an analysis from the accuracy: no more mistakes than moves, more where it is lower', () => {
    const sides: { accuracy: number; acpl: number }[] = [];
    for (const { g, l } of both('20000')) {
      if (!g.accuracies) continue;
      for (const white of [true, false]) {
        const an = l.players[white ? 'white' : 'black'].analysis!;
        const made = white ? Math.ceil(g.plies / 2) : Math.floor(g.plies / 2);
        for (const n of [an.inaccuracy, an.mistake, an.blunder]) {
          expect(Number.isInteger(n)).toBe(true);
          expect(n).toBeGreaterThanOrEqual(0);
          expect(n).toBeLessThanOrEqual(made);
        }
        expect(an.acpl).toBeGreaterThanOrEqual(4);
        sides.push({ accuracy: an.accuracy!, acpl: an.acpl });
      }
    }
    const mean = (xs: number[]): number => xs.reduce((a, x) => a + x, 0) / xs.length;
    const loss = (from: number, to: number): number =>
      mean(sides.filter((s) => s.accuracy >= from && s.accuracy < to).map((s) => s.acpl));
    expect(loss(55, 65)).toBeGreaterThan(loss(75, 85) + 20);
    expect(loss(75, 85)).toBeGreaterThan(loss(90, 96) + 20);
  });

  it('gives the same answer every time', () => {
    for (const g of CAREERS[300].games)
      expect(renderLichessGame(g, on(EVERYTHING))).toEqual(renderLichessGame(g, on(EVERYTHING)));
  });
});

describe('times', () => {
  const g = CAREERS[3000].games.find((x) => x.timeClass === 'blitz')!;

  it('are in milliseconds, and not on the whole second', () => {
    const parts = new Set<number>();
    for (const { l } of both('3000')) {
      parts.add(l.createdAt % 1000);
      parts.add(l.lastMoveAt % 1000);
    }
    // Lichess keeps the millisecond. A reader that takes a time for a whole second is found out.
    expect(parts.size).toBeGreaterThan(900);
    expect(lichessTimes(g, { shift: 0 })).toEqual({
      createdAt: game(g, on()).createdAt,
      endsAt: game(g, on()).lastMoveAt,
    });
  });

  it('move by the shift they are given, and nothing else does', () => {
    const week = 7 * 86400;
    const a = game(g, on(EVERYTHING));
    const b = game(g, on({ ...EVERYTHING, shift: 3 * week }));
    expect(b).toEqual({
      ...a,
      createdAt: a.createdAt + 3 * week * 1000,
      lastMoveAt: a.lastMoveAt + 3 * week * 1000,
    });
  });
});

describe('game ids', () => {
  it('are eight letters and digits, and no two games of a career share one', () => {
    for (const name of NAMES) {
      const ids = both(name).map(({ l }) => l.id);
      for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9]{8}$/);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it('are the same on every run, and are made from the player and the place in the career', () => {
    const g = CAREERS[3000].games[1234];
    expect(game(g, on()).id).toBe(lichessGameId(ME.id, 1234));
    expect(lichessGameId(ME.id, 1234)).toBe(lichessGameId(ME.id, 1234));
    expect(lichessGameId(ME.id, 1234)).not.toBe(lichessGameId(ME.id, 1235));
  });

  it('differ between two accounts that are given the same career', () => {
    const one = new Set(CAREERS[3000].games.map((g) => lichessGameId('synthetic-one', g.index)));
    const shared = CAREERS[3000].games.filter((g) => one.has(lichessGameId('synthetic-two', g.index)));
    expect(shared).toHaveLength(0);
  });

  it('cannot repeat within a career: the second half takes a different value for every game', () => {
    // The comment in lichess.ts gives the number of strings of four.
    expect(62 ** 4).toBe(14_776_336);
    for (const player of ['a', 'b', ME.id, 'synthetic-lichess-3000-games']) {
      const halves = new Set<string>();
      for (let i = 0; i < 200_000; i++) halves.add(lichessGameId(player, i).slice(4));
      expect(halves.size).toBe(200_000);
    }
  });

  it('walk through the second halves in a step that shares no factor with their number, whoever the player is', () => {
    // 14,776,336 is 62 to the fourth, and 62 is 2 times 31. A step that is odd and no multiple
    // of 31 comes back to where it began only after every string of four has been used.
    const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    const place = (half: string): number => [...half].reduce((n, c) => n * 62 + letters.indexOf(c), 0);
    const steps = new Set<number>();
    for (let p = 0; p < 2000; p++) {
      const player = `synthetic-player-${p}`;
      const at = (index: number): number => place(lichessGameId(player, index).slice(4));
      const step = (at(1) - at(0) + 62 ** 4) % 62 ** 4;
      expect(step % 2, player).toBe(1);
      expect(step % 31, player).not.toBe(0);
      // The same step from every game to the next.
      expect((at(1000) - at(999) + 62 ** 4) % 62 ** 4, player).toBe(step);
      steps.add(step);
    }
    // And a step of its own for nearly every player.
    expect(steps.size).toBeGreaterThan(1990);
  });
});

describe('the opening of a game', () => {
  it('is named as Lichess names one: a family, and after a colon the variation where there is one', () => {
    expect(lichessOpeningName('Scotch-Game-Schmidt-Variation')).toBe('Scotch Game: Schmidt Variation');
    expect(lichessOpeningName('Sicilian-Defense-Closed')).toBe('Sicilian Defense: Closed');
    expect(lichessOpeningName('London-System')).toBe('London System');
    expect(lichessOpeningName('Queens-Pawn-Opening-Accelerated-London-System')).toBe(
      "Queen's Pawn Opening: Accelerated London System",
    );
    // "Accepted" and "Declined" belong to the family.
    expect(lichessOpeningName('Queens-Gambit-Declined-Modern-Variation')).toBe(
      "Queen's Gambit Declined: Modern Variation",
    );
    expect(lichessOpeningName('Kings-Gambit-Accepted-Kings-Knights-Gambit')).toBe(
      "King's Gambit Accepted: King's Knight's Gambit",
    );
    expect(lichessOpeningName('Sicilian-Defense-Smith-Morra-Gambit-Accepted')).toBe(
      'Sicilian Defense: Smith-Morra Gambit Accepted',
    );
  });

  it('drops the moves chess.com ends some names with', () => {
    expect(lichessOpeningName('Sicilian-Defense-Old-Sicilian-Open-3...cxd4-4.Nxd4')).toBe(
      'Sicilian Defense: Old Sicilian Open',
    );
    expect(lichessOpeningName('Queens-Pawn-Opening-Zukertort-Variation-2...Bf5')).toBe(
      "Queen's Pawn Opening: Zukertort Variation",
    );
    expect(lichessOpeningName('Colle-System-3...e6-4.Bd3-c5-5.c3')).toBe('Colle System');
  });

  it('has the apostrophes, hyphens and accents that an address cannot carry', () => {
    expect(lichessOpeningName('Petrovs-Defense-Classical-Attack')).toBe("Petrov's Defense: Classical Attack");
    expect(lichessOpeningName('Caro-Kann-Defense-Advance-Variation')).toBe(
      'Caro-Kann Defense: Advance Variation',
    );
    expect(lichessOpeningName('Semi-Slav-Defense')).toBe('Semi-Slav Defense');
    expect(lichessOpeningName('Nimzowitsch-Larsen-Attack-Modern-Variation')).toBe(
      'Nimzowitsch-Larsen Attack: Modern Variation',
    );
    expect(lichessOpeningName('English-Opening-Anglo-Indian-Defense')).toBe(
      'English Opening: Anglo-Indian Defense',
    );
    expect(lichessOpeningName('Grunfeld-Defense-Exchange-Variation')).toBe(
      'Grünfeld Defense: Exchange Variation',
    );
    expect(lichessOpeningName('Scandinavian-Defense-Mieses-Kotrc-Variation')).toBe(
      'Scandinavian Defense: Mieses-Kotrč Variation',
    );
    expect(lichessOpeningName('Reti-Opening')).toBe('Réti Opening');
    expect(lichessOpeningName('Van-t-Kruijs-Opening')).toBe("Van 't Kruijs Opening");
    // Four knights are four knights, and not one knight's.
    expect(lichessOpeningName('Four-Knights-Game-Spanish-Variation')).toBe(
      'Four Knights Game: Spanish Variation',
    );
  });

  it('gives every line of the book a name of that shape, and no two lines the same one', () => {
    const names = BOOK.map((line) => lichessOpeningName(line.slug));
    expect(new Set(names).size).toBe(BOOK.length);
    for (const name of names) {
      expect(name).toMatch(/^[^:\d]+(: [^:\d]+)?$/);
      expect(name).toBe(name.trim());
      expect(name).not.toMatch(/ {2}|-$|^-/);
    }
    // The family is what stands before the colon, and it ends as a family does.
    for (const name of names)
      expect(name.split(': ')[0]).toMatch(
        /(Game|Opening|Defense|Attack|System|Gambit)( Accepted| Declined)?$/,
      );
    expect(names.filter((n) => n.includes(': ')).length).toBeGreaterThan(50);
    expect(names.filter((n) => !n.includes(': ')).length).toBeGreaterThan(10);
  });

  it("comes with the book's own ECO code and the number of plies the line has, which the game follows", () => {
    let named = 0;
    for (const { g, l } of both('3000')) {
      if (!l.opening) continue;
      named++;
      const line = BOOK[g.line];
      expect(l.opening).toEqual({
        eco: line.eco,
        name: lichessOpeningName(line.slug),
        ply: line.moves.split(' ').length,
      });
      expect(l.moves!.split(' ').slice(0, l.opening.ply).join(' ')).toBe(line.moves);
    }
    expect(named).toBeGreaterThan(2900);
    // The book has a code for every line, so none had to be made up.
    for (const line of BOOK) expect(line.eco).toMatch(/^[A-E]\d\d$/);
  });

  it('is missing from the games chess.com leaves unnamed, and from every variant game', () => {
    let unnamed = 0;
    for (const { g, a, l } of both('3000')) {
      expect(l.opening !== undefined, `game ${g.index}`).toBe(a.eco !== undefined);
      if (g.rules !== 'chess') expect(l.opening).toBeUndefined();
      else if (!l.opening) unnamed++;
    }
    expect(unnamed).toBeGreaterThan(5);
  });
});

describe('a game still being played', () => {
  const g = CAREERS[3000].games.find((x) => x.timeClass === 'blitz' && x.plies > 60 && x.accuracies)!;
  const { createdAt, endsAt } = lichessTimes(g, { shift: 0 });
  const done = game(g, on(EVERYTHING));
  const half = game(g, on({ ...EVERYTHING, now: Math.round((createdAt + endsAt) / 2) }));

  it('is "started", has no winner, and has changed no rating yet', () => {
    expect(half.status).toBe('started');
    expect(half.winner).toBeUndefined();
    expect(done.winner).toBeDefined();
    for (const side of ['white', 'black'] as const) {
      expect(half.players[side].rating).toBe(done.players[side].rating);
      expect(half.players[side].ratingDiff).toBeUndefined();
      expect(half.players[side].analysis).toBeUndefined();
    }
    expect(half.id).toBe(done.id);
    expect(half.createdAt).toBe(done.createdAt);
  });

  it('has the moves and the clocks made so far, and the position they lead to', () => {
    const made = half.moves!.split(' ');
    expect(made).toHaveLength(Math.floor(g.plies / 2));
    expect(done.moves!.startsWith(half.moves + ' ')).toBe(true);
    expect(half.clocks).toEqual(done.clocks!.slice(0, made.length));
    expect(half.lastMoveAt).toBeGreaterThan(half.createdAt);
    expect(half.lastMoveAt).toBeLessThanOrEqual(Math.round((createdAt + endsAt) / 2));
    const chess = new Chess();
    for (const san of made) chess.move(san);
    expect(half.lastFen).toBe(chess.fen());
  });

  it('always has a move to make yet, and has made none at the moment it begins', () => {
    const last = game(g, on({ now: endsAt - 1 }));
    expect(last.status).toBe('started');
    expect(last.moves!.split(' ')).toHaveLength(g.plies - 1);
    const first = game(g, on({ ...EVERYTHING, now: createdAt }));
    expect(first.status).toBe('started');
    expect(first.moves).toBe('');
    expect(first.clocks).toEqual([]);
    expect(first.lastMoveAt).toBe(first.createdAt);
    // It has not reached the end of its opening, so it has no name yet.
    expect(first.opening).toBeUndefined();
    expect(half.opening).toEqual(done.opening);
  });

  it('has ended once its end has come, and reads as it always will', () => {
    expect(game(g, on({ ...EVERYTHING, now: endsAt }))).toEqual(done);
    expect(game(g, on({ ...EVERYTHING, now: endsAt + 1 }))).toEqual(done);
  });

  it('can be given a later end than the career gives it, and is still being played until then', () => {
    const later = endsAt + 600_000;
    const ends = new Map([[g.index, later]]);
    expect(lichessTimes(g, { shift: 0, ends })).toEqual({ createdAt, endsAt: later });
    expect(game(g, on({ now: endsAt + 1, ends })).status).toBe('started');
    expect(game(g, on({ ...EVERYTHING, now: later, ends }))).toEqual({ ...done, lastMoveAt: later });
    // No other game is touched.
    const other = CAREERS[3000].games[g.index + 1];
    expect(game(other, on({ ...EVERYTHING, ends }))).toEqual(game(other, on(EVERYTHING)));
  });
});

describe('the last clock reading', () => {
  // Lichess's documentation does not say how many readings `clocks` has. Its source code seems
  // to record one more than there are plies when a game ends in the middle of a turn. A reader
  // is tested against both, so the fixtures can write both.
  const withFinal = (g: SimGame): LichessGame => game(g, on({ clocks: true, finalClock: true }));

  it('is the last ply, unless one more reading is asked for', () => {
    for (const { g, l } of both('300')) if (l.clocks) expect(l.clocks).toHaveLength(g.plies);
  });

  it('is not in a PGN, which has a clock beside each move and nowhere else', () => {
    for (const { g } of both('300'))
      expect(renderLichessPgn(g, on({ clocks: true, finalClock: true }))).toBe(
        renderLichessPgn(g, on({ clocks: true })),
      );
  });

  it('always has a move by the same side before it: no game of a career is shorter than two plies', () => {
    for (const name of NAMES)
      expect(Math.min(...CAREERS[name].games.map((g) => g.plies)), name).toBeGreaterThanOrEqual(2);
  });

  it('is then one more for a game that ended in the middle of a turn, and not for one a move ended', () => {
    // Mate, stalemate, and the two draws Lichess declares by itself.
    const onAMove = new Set(['checkmated', 'stalemate', 'insufficient', '50move']);
    const seen = new Set<string>();
    for (const { g, l } of both('20000')) {
      if (!l.clocks) continue;
      const more = withFinal(g).clocks!;
      seen.add(g.termination);
      // A whole number of hundredths, the last one too.
      expect(
        more.every((centis) => Number.isInteger(centis) && centis >= 0),
        `game ${g.index}`,
      ).toBe(true);
      expect(more.slice(0, g.plies), `game ${g.index}`).toEqual(l.clocks);
      expect(more.length - g.plies, `game ${g.index}, ${g.termination}`).toBe(
        onAMove.has(g.termination) ? 0 : 1,
      );
    }
    expect([...seen].sort()).toEqual(Object.keys(STATUS).sort());
  });

  it('is nothing for the side whose flag fell, and otherwise up to 15 seconds less than after its last move', () => {
    let flags = 0;
    let others = 0;
    for (const { g, l } of both('3000')) {
      if (!l.clocks) continue;
      const more = withFinal(g).clocks!;
      if (more.length === g.plies) continue;
      const final = more[g.plies];
      if (l.status === 'outoftime') {
        expect(final).toBe(0);
        // The reading belongs to the side to move, and that is the side that ran out of time:
        // the loser, where the game has one.
        if (l.winner) expect(l.winner, `game ${g.index}`).toBe(g.plies % 2 === 0 ? 'black' : 'white');
        flags++;
      } else {
        // The side to move made its last move two plies ago.
        expect(final).toBeLessThanOrEqual(more[g.plies - 2]);
        expect(final).toBeGreaterThanOrEqual(Math.max(0, more[g.plies - 2] - 1500));
        others++;
      }
    }
    expect(flags).toBeGreaterThan(500);
    expect(others).toBeGreaterThan(500);
  });
});

describe('a game as PGN', () => {
  const pgn = (g: SimGame, extra: Partial<LichessOptions> = {}): string =>
    renderLichessPgn(g, on({ clocks: true, opening: true, ...extra }));
  const tagNames = (text: string): string[] =>
    [...text.split('\n\n')[0].matchAll(/^\[(\w+) "/gm)].map((m) => m[1]);

  it('has the tags Lichess writes, in its order, and they agree with the JSON', () => {
    for (const { g, l } of both('3000')) {
      const text = pgn(g);
      const expected = ['Event', 'Site', 'Date', 'White', 'Black', 'Result', 'UTCDate', 'UTCTime'];
      expected.push('WhiteElo', 'BlackElo');
      if (g.rated) expected.push('WhiteRatingDiff', 'BlackRatingDiff');
      expected.push('Variant', 'TimeControl', 'ECO', 'Opening', 'Termination');
      if (g.rules === 'chess960') expected.push('FEN', 'SetUp');
      expect(tagNames(text), `game ${g.index}`).toEqual(expected);
      expect(tag(text, 'Site')).toBe(`${SITE}/${l.id}`);
      expect(tag(text, 'White')).toBe(l.players.white.user!.name);
      expect(tag(text, 'Black')).toBe(l.players.black.user!.name);
      expect(tag(text, 'WhiteElo')).toBe(String(l.players.white.rating));
      expect(tag(text, 'BlackElo')).toBe(String(l.players.black.rating));
      expect(tag(text, 'Result')).toBe(
        l.winner === 'white' ? '1-0' : l.winner === 'black' ? '0-1' : '1/2-1/2',
      );
      expect(text.endsWith(` ${tag(text, 'Result')}\n`)).toBe(true);
      const at = Date.parse(`${tag(text, 'UTCDate')!.replace(/\./g, '-')}T${tag(text, 'UTCTime')!}Z`);
      expect(at).toBe(Math.floor(l.createdAt / 1000) * 1000);
      expect(tag(text, 'Date')).toBe(tag(text, 'UTCDate'));
      expect(tag(text, 'ECO')).toBe(l.opening?.eco ?? '?');
      expect(tag(text, 'Opening')).toBe(l.opening?.name ?? '?');
      expect(tag(text, 'FEN')).toBe(l.initialFen);
    }
  });

  it('writes the kind of game, the variant, the clock and the ending as Lichess words them', () => {
    const seen = new Set<string>();
    const events = new Set<string>();
    for (const { g, l } of both('20000')) {
      const text = pgn(g);
      const kind = { chess960: 'Chess960', kingOfTheHill: 'King of the Hill', threeCheck: 'Three-check' };
      const variant = l.variant === 'standard' ? 'Standard' : kind[l.variant as keyof typeof kind];
      expect(tag(text, 'Variant')).toBe(variant);
      // The speed with a capital, or the variant in its place.
      const named = l.variant === 'standard' ? l.speed[0].toUpperCase() + l.speed.slice(1) : variant;
      expect(tag(text, 'Event')).toBe(`${l.rated ? 'Rated' : 'Casual'} ${named} game`);
      events.add(tag(text, 'Event')!);
      expect(tag(text, 'TimeControl')).toBe(l.clock ? `${l.clock.initial}+${l.clock.increment}` : '-');
      // A flag fall and a player who left are one thing in a PGN, and the fixtures have no game
      // that was called off, which is what "Abandoned" would mean.
      expect(tag(text, 'Termination')).toBe(
        l.status === 'outoftime' || l.status === 'timeout' ? 'Time forfeit' : 'Normal',
      );
      seen.add(`${tag(text, 'Event')} / ${tag(text, 'Termination')}`);
    }
    expect(seen.has('Rated Blitz game / Normal')).toBe(true);
    expect(seen.has('Casual Rapid game / Time forfeit')).toBe(true);
    expect(seen.has('Rated Correspondence game / Normal')).toBe(true);
    expect(seen.has('Rated Chess960 game / Normal')).toBe(true);
    // Every kind of game the career has, written out by hand.
    expect([...events].sort()).toEqual([
      'Casual Blitz game',
      'Casual Bullet game',
      'Casual Classical game',
      'Casual Correspondence game',
      'Casual Rapid game',
      'Rated Blitz game',
      'Rated Bullet game',
      'Rated Chess960 game',
      'Rated Classical game',
      'Rated Correspondence game',
      'Rated King of the Hill game',
      'Rated Rapid game',
      'Rated Three-check game',
    ]);
  });

  it('writes the change in each rating with its sign, and leaves it out of a casual game', () => {
    const signs = new Set<string>();
    for (const { g, l } of both('3000')) {
      const text = pgn(g);
      for (const [name, side] of [
        ['WhiteRatingDiff', l.players.white],
        ['BlackRatingDiff', l.players.black],
      ] as const) {
        const written = tag(text, name);
        if (side.ratingDiff === undefined) expect(written).toBeUndefined();
        else {
          expect(written).toMatch(/^[+-]\d+$/);
          expect(Number(written)).toBe(side.ratingDiff);
          signs.add(written![0] + (side.ratingDiff === 0 ? '0' : ''));
        }
      }
    }
    expect([...signs].sort()).toEqual(['+', '+0', '-']);
  });

  it('reads back to the same moves, and to the same clocks to the second', () => {
    for (const { g, l } of both('3000')) {
      const read = moves(pgn(g), true);
      expect(read.san.join(' '), `game ${g.index}`).toBe(l.moves);
      expect(read.n).toBe(g.plies);
      if (!l.clocks) {
        expect(pgn(g)).not.toContain('%clk');
        continue;
      }
      for (let i = 0; i < g.plies; i++)
        expect(read.clk[i], `game ${g.index} ply ${i}`).toBe(Math.round(l.clocks[i] / 100));
    }
  });

  it('is a PGN a chess library reads: the same moves, legal, with a clock comment on each', () => {
    for (const { g, l } of both('3000').filter((_, i) => i % 9 === 0)) {
      const chess = new Chess();
      chess.loadPgn(pgn(g));
      expect(chess.history().join(' '), `game ${g.index}`).toBe(l.moves);
      expect(chess.fen()).toBe(l.lastFen);
      expect(chess.isCheckmate()).toBe(l.status === 'mate');
      expect(chess.isStalemate()).toBe(l.status === 'stalemate');
      // The library keeps the spaces inside the braces.
      const comments = chess.getComments().map((c) => c.comment.trim());
      if (l.clocks) {
        expect(comments).toHaveLength(g.plies);
        for (const c of comments) expect(c).toMatch(/^\[%clk \d+:\d\d:\d\d\]$/);
      } else expect(comments).toHaveLength(0);
    }
  });

  it('numbers Black moves only after a comment, and has comments only when clocks are asked for', () => {
    const g = CAREERS[3000].games.find((x) => x.timeClass === 'blitz' && x.timeControl === '180')!;
    const s = moves(pgn(g), true).san;
    expect(pgn(g).split('\n\n')[1].startsWith(`1. ${s[0]} { [%clk 0:0`)).toBe(true);
    expect(pgn(g).split('\n\n')[1]).toContain(`} 1... ${s[1]} { [%clk 0:0`);
    const plain = pgn(g, { clocks: false });
    expect(plain).not.toContain('{');
    expect(plain.split('\n\n')[1].startsWith(`1. ${s[0]} ${s[1]} 2. ${s[2]} ${s[3]} 3. `)).toBe(true);
    expect(moves(plain, true).san).toEqual(s);
  });

  it('writes a clock in whole seconds, rounded', () => {
    const g = CAREERS[3000].games.find((x) => x.timeControl === '1800')!;
    const l = game(g, on({ clocks: true }));
    const written = [...pgn(g).matchAll(/%clk (\d+):(\d\d):(\d\d)/g)].map(
      (m) => +m[1] * 3600 + +m[2] * 60 + +m[3],
    );
    expect(written).toEqual(l.clocks!.map((c) => Math.round(c / 100)));
    // Half an hour is written with its hour.
    expect(pgn(g)).toMatch(/%clk 0:(29|30):\d\d\]/);
  });

  it('leaves out the tags or the moves when told to, and the opening name unless asked', () => {
    const g = CAREERS[3000].games.find((x) => x.timeClass === 'blitz' && x.named)!;
    const full = pgn(g);
    expect(pgn(g, { tags: false })).toBe(full.split('\n\n')[1]);
    expect(pgn(g, { moves: false })).toBe(`${full.split('\n\n')[0]}\n\n${tag(full, 'Result')}\n`);
    const unasked = pgn(g, { opening: false });
    expect(tagNames(unasked)).not.toContain('Opening');
    // The code is there whether the name is asked for or not.
    expect(tag(unasked, 'ECO')).toBe(tag(full, 'ECO'));
  });

  it('writes a game still being played as unfinished', () => {
    const g = CAREERS[3000].games.find((x) => x.timeClass === 'blitz' && x.rated)!;
    const { createdAt, endsAt } = lichessTimes(g, { shift: 0 });
    const text = pgn(g, { now: Math.round((createdAt + endsAt) / 2) });
    expect(tag(text, 'Result')).toBe('*');
    expect(tag(text, 'Termination')).toBe('Unterminated');
    expect(tagNames(text)).not.toContain('WhiteRatingDiff');
    expect(text.endsWith(' *\n')).toBe(true);
    expect(moves(text, true).n).toBe(Math.floor(g.plies / 2));
  });

  it('escapes a quote or a backslash in a tag, as PGN asks', () => {
    const g = CAREERS[3000].games.find((x) => x.color === 'w')!;
    const text = pgn(g, { username: 'Synthetic "Quoted" \\ Player' });
    expect(text).toContain('[White "Synthetic \\"Quoted\\" \\\\ Player"]\n');
    // Nothing else in a career needs it.
    for (const { g: other } of both('3000')) expect(pgn(other).split('\n\n')[0]).not.toMatch(/\\/);
  });

  it("writes the player's title, when the player has one", () => {
    const g = CAREERS[3000].games.find((x) => x.color === 'b' && x.rated)!;
    const text = pgn(g, { title: 'NM' });
    expect(tag(text, 'BlackTitle')).toBe('NM');
    expect(tag(text, 'WhiteTitle')).toBeUndefined();
    expect(tagNames(text).indexOf('BlackTitle')).toBe(tagNames(text).indexOf('BlackRatingDiff') + 1);
    expect(game(g, on({ title: 'NM' })).players.black.user).toEqual({
      name: ME.username,
      title: 'NM',
      id: ME.id,
    });
  });
});

describe('the profile', () => {
  /** What a reader would work out from the games themselves. */
  function expected(career: Career, games: LichessGame[]) {
    const perfs = new Map<string, { games: number; rating: number; diffs: number[] }>();
    // In the order the career ended them.
    for (const l of games) {
      const diff = mine(l).ratingDiff;
      if (diff === undefined) continue;
      const p = perfs.get(l.perf) ?? { games: 0, rating: 0, diffs: [] };
      perfs.set(l.perf, { games: p.games + 1, rating: after(mine(l)), diffs: [...p.diffs, diff] });
    }
    const won = (l: LichessGame): boolean => l.winner !== undefined && l.players[l.winner].user!.id === ME.id;
    return {
      perfs,
      win: games.filter(won).length,
      draw: games.filter((l) => !l.winner).length,
      seenAt: Math.max(...games.map((l) => l.lastMoveAt)),
      played: games
        .filter((l) => l.clock)
        .reduce((a, l) => a + Math.floor((l.lastMoveAt - l.createdAt) / 1000), 0),
      joined: career.joined * 1000,
    };
  }

  it.each(NAMES)(
    'counts the games of the %s-game career, and says when it began and was last seen',
    (name) => {
      const career = CAREERS[name];
      const games = both(name).map(({ l }) => l);
      const user = renderLichessUser(career, on());
      const e = expected(career, games);
      expect(user.id).toBe(ME.id);
      expect(user.username).toBe(ME.username);
      expect(user.url).toBe(`${SITE}/@/${ME.username}`);
      expect(user.count).toEqual({
        all: games.length,
        rated: games.filter((l) => l.rated).length,
        ai: 0,
        draw: e.draw,
        drawH: e.draw,
        loss: games.length - e.win - e.draw,
        lossH: games.length - e.win - e.draw,
        win: e.win,
        winH: e.win,
        bookmark: 0,
        playing: 0,
        import: 0,
        me: 0,
      });
      expect(user.createdAt).toBe(e.joined);
      expect(user.createdAt).toBeLessThan(Math.min(...games.map((l) => l.createdAt)));
      expect(user.seenAt).toBe(e.seenAt);
      expect(user.playTime).toEqual({ total: e.played, tv: 0 });
      expect(user.playing).toBeUndefined();
      expect(user.title).toBeUndefined();
      expect(user.disabled).toBeUndefined();
    },
  );

  it.each(NAMES)(
    'gives each kind of game of the %s-game career its rated games and its rating now',
    (name) => {
      const user = renderLichessUser(CAREERS[name], on());
      const e = expected(
        CAREERS[name],
        both(name).map(({ l }) => l),
      );
      expect(Object.keys(user.perfs!).sort()).toEqual([...e.perfs.keys()].sort());
      for (const [perf, p] of e.perfs) {
        const given = (user.perfs as Record<string, LichessPerf>)[perf];
        expect(given.games, perf).toBe(p.games);
        expect(given.rating, perf).toBe(p.rating);
        // What the last twelve rated games did to it.
        expect(PROG_GAMES).toBe(12);
        expect(given.prog, perf).toBe(p.diffs.slice(-12).reduce((a, x) => a + x, 0));
        // The uncertainty is made up: it falls as games are played, to 45 at the least.
        expect(given.rd).toBeGreaterThanOrEqual(45);
        expect(given.rd).toBeLessThan(500);
        expect(given.prov, perf).toBe(given.rd > 110 ? true : undefined);
      }
      const rds = [...e.perfs.entries()]
        .sort((a, b) => a[1].games - b[1].games)
        .map(([perf]) => (user.perfs as Record<string, LichessPerf>)[perf].rd);
      expect(rds).toEqual([...rds].sort((a, b) => b - a));
      expect(rds[0]).toBeGreaterThan(rds[rds.length - 1]);
    },
  );

  it('lists the five speeds whether they were played or not, and a variant only once it was', () => {
    // A career with no daily games and no variant games.
    const career = careerOf(nullFixture('c', 2500, 4).spec);
    const user = renderLichessUser(career, on());
    expect(Object.keys(user.perfs!)).toEqual(['bullet', 'blitz', 'rapid', 'classical', 'correspondence']);
    expect(user.perfs!.correspondence).toEqual({ games: 0, rating: 1500, rd: 500, prog: 0, prov: true });
    expect(user.perfs!.blitz!.games).toBeGreaterThan(500);
    expect(Object.keys(renderLichessUser(CAREERS[3000], on()).perfs!)).toEqual(
      expect.arrayContaining(['chess960', 'kingOfTheHill', 'threeCheck']),
    );
  });

  it('counts only what has ended by the moment it is looked at, and names a game still being played', () => {
    const career = CAREERS[3000];
    const g = career.games[2000];
    const { createdAt, endsAt } = lichessTimes(g, { shift: 0 });
    const now = Math.round((createdAt + endsAt) / 2);
    const times = career.games.map((x) => lichessTimes(x, { shift: 0 }));
    const ended = times.filter((t) => t.endsAt <= now).length;
    const playing = times.filter((t) => t.createdAt <= now && now < t.endsAt).length;
    const user = renderLichessUser(career, on({ now }));
    expect(ended).toBeGreaterThan(1900);
    expect(ended).toBeLessThan(2100);
    expect(playing).toBeGreaterThanOrEqual(1);
    expect(user.count!.all).toBe(ended);
    expect(user.count!.win + user.count!.draw + user.count!.loss).toBe(ended);
    expect(user.count!.playing).toBe(playing);
    // The game that began last, of those still going.
    const newest = career.games
      .filter((_, i) => times[i].createdAt <= now && now < times[i].endsAt)
      .sort((a, b) => b.start - a.start)[0];
    expect(user.playing).toBe(
      `${SITE}/${lichessGameId(ME.id, newest.index)}/${newest.color === 'w' ? 'white' : 'black'}`,
    );
    expect(user.seenAt).toBeLessThanOrEqual(now);
    expect(user.seenAt).toBeGreaterThan(now - 3_600_000);
  });

  it('carries a title when the player has one, and moves with the shift', () => {
    const week = 7 * 86400;
    const plain = renderLichessUser(CAREERS[300], on());
    const moved = renderLichessUser(CAREERS[300], on({ title: 'NM', shift: 2 * week }));
    expect(moved.title).toBe('NM');
    expect(Object.keys(moved)).toEqual([
      'id',
      'username',
      'perfs',
      'title',
      'createdAt',
      'seenAt',
      'playTime',
      'url',
      'count',
    ]);
    expect(moved).toEqual({
      ...plain,
      title: 'NM',
      createdAt: plain.createdAt! + 2 * week * 1000,
      seenAt: plain.seenAt! + 2 * week * 1000,
    });
  });
});
