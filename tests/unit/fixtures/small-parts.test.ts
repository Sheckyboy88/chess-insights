// The small parts under the fixtures: the random numbers, the move codes and the opening book.

import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import { family, tcnDecode } from '../../../src/core/index.ts';
import { BOOK, firstMove, firstReply } from '../../../src/fixtures/book.ts';
import { planClocks } from '../../../src/fixtures/clocks.ts';
import { hashSeed, makeRng } from '../../../src/fixtures/prng.ts';
import { squareIndex, squareName, tcnEncode, tcnMove, tcnMoves } from '../../../src/fixtures/tcn.ts';

/** The first three numbers from the seed "chess-insights", times a billion, and the seed's hash. */
const PINNED = [186754361, 570750096, 800711484];
const PINNED_HASH = 2510920499;

describe('the seeded random numbers', () => {
  it('repeat for the same seed and differ for another', () => {
    const a = makeRng('seed');
    const b = makeRng('seed');
    const c = makeRng('seed2');
    const xs = Array.from({ length: 50 }, () => a.next());
    expect(Array.from({ length: 50 }, () => b.next())).toEqual(xs);
    expect(Array.from({ length: 50 }, () => c.next())).not.toEqual(xs);
  });

  it('are pinned: a change to the generator would change every fixture', () => {
    const r = makeRng('chess-insights');
    expect([r.next(), r.next(), r.next()].map((x) => Math.floor(x * 1e9))).toEqual(PINNED);
    expect(hashSeed('chess-insights')).toBe(PINNED_HASH);
    expect(hashSeed('')).toBe(hashSeed(''));
    expect(hashSeed('a')).not.toBe(hashSeed('b'));
  });

  it('stay in range and are evenly spread', () => {
    const r = makeRng('spread');
    const buckets = new Array<number>(10).fill(0);
    let sum = 0;
    for (let i = 0; i < 100_000; i++) {
      const x = r.next();
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
      buckets[Math.floor(x * 10)]++;
      sum += x;
    }
    expect(Math.abs(sum / 100_000 - 0.5)).toBeLessThan(0.004);
    for (const b of buckets) expect(Math.abs(b - 10_000)).toBeLessThan(400);
  });

  it('give whole numbers in the range asked for, ends included', () => {
    const r = makeRng('ints');
    const seen = new Set<number>();
    for (let i = 0; i < 2000; i++) {
      const x = r.between(3, 7);
      expect(Number.isInteger(x)).toBe(true);
      seen.add(x);
    }
    expect([...seen].sort()).toEqual([3, 4, 5, 6, 7]);
    for (let i = 0; i < 200; i++) expect(r.int(4)).toBeLessThan(4);
  });

  it('draw from the normal distribution with mean 0 and spread 1', () => {
    const r = makeRng('normal');
    let s = 0;
    let s2 = 0;
    const n = 100_000;
    for (let i = 0; i < n; i++) {
      const x = r.normal();
      s += x;
      s2 += x * x;
    }
    expect(Math.abs(s / n)).toBeLessThan(0.012);
    expect(Math.abs(s2 / n - 1)).toBeLessThan(0.02);
  });

  it('choose in proportion to the weights, and never a choice of weight 0', () => {
    const r = makeRng('weights');
    const count = [0, 0, 0, 0];
    for (let i = 0; i < 40_000; i++) count[r.weighted([1, 0, 3, 4])]++;
    expect(count[1]).toBe(0);
    expect(Math.abs(count[0] / 40_000 - 0.125)).toBeLessThan(0.01);
    expect(Math.abs(count[2] / 40_000 - 0.375)).toBeLessThan(0.01);
    expect(Math.abs(count[3] / 40_000 - 0.5)).toBeLessThan(0.01);
  });

  it('fork into generators that do not depend on how far the parent has run', () => {
    const a = makeRng('parent');
    const first = a.fork('child').next();
    a.next();
    a.next();
    expect(a.fork('child').next()).toBe(first);
    expect(a.fork('other').next()).not.toBe(first);
  });

  it('are true to chance: pick reaches every item', () => {
    const r = makeRng('pick');
    const seen = new Set<string>();
    for (let i = 0; i < 300; i++) seen.add(r.pick(['a', 'b', 'c']));
    expect(seen.size).toBe(3);
    expect(typeof r.chance(0.5)).toBe('boolean');
    expect(r.chance(0)).toBe(false);
    expect(r.chance(1)).toBe(true);
  });
});

describe('move codes', () => {
  it('number the squares from a1', () => {
    expect(squareIndex('a1')).toBe(0);
    expect(squareIndex('h1')).toBe(7);
    expect(squareIndex('e4')).toBe(28);
    expect(squareIndex('h8')).toBe(63);
    for (let i = 0; i < 64; i++) expect(squareIndex(squareName(i))).toBe(i);
  });

  it("write moves the site's decoder reads back", () => {
    const uci = ['e2e4', 'e7e5', 'g1f3', 'b8c6', 'e1g1', 'a7a8q', 'b2a1n', 'g7h8r', 'c2c1b', 'h7g8q'];
    expect(tcnDecode(tcnEncode(uci))).toEqual(uci);
    expect(tcnEncode(['e2e4'])).toBe('mC');
    expect(tcnMove(squareIndex('e2'), squareIndex('e4'))).toBe('mC');
  });

  it('read their own writing', () => {
    const uci = ['e2e4', 'd7d5', 'e4d5', 'a7a8q', 'b2a1n'];
    expect(
      tcnMoves(tcnEncode(uci)).map((m) => squareName(m.from) + squareName(m.to) + (m.promo ?? '')),
    ).toEqual(uci);
  });

  it('cover every promotion, straight and capturing either way, for both sides', () => {
    for (const piece of ['q', 'n', 'r', 'b'])
      for (const [from, tos] of [
        ['d7', ['c8', 'd8', 'e8']],
        ['d2', ['c1', 'd1', 'e1']],
      ] as const)
        for (const to of tos) expect(tcnDecode(tcnEncode([from + to + piece]))).toEqual([from + to + piece]);
  });
});

describe('the opening book', () => {
  it('holds 75 lines, each legal, each named once', () => {
    expect(BOOK).toHaveLength(75);
    expect(new Set(BOOK.map((l) => l.slug)).size).toBe(75);
    expect(new Set(BOOK.map((l) => l.moves)).size).toBe(75);
    for (const line of BOOK) {
      const chess = new Chess();
      for (const san of line.moves.split(' ')) expect(chess.move(san).san, line.slug).toBe(san);
      expect(line.eco).toMatch(/^[A-E]\d\d$/);
      expect(line.pop).toBeGreaterThan(0);
      expect(line.slug).toMatch(/^[A-Za-z0-9.-]+$/);
      expect(firstMove(line)).toBe(line.moves.split(' ')[0]);
      expect(firstReply(line)).toBe(line.moves.split(' ')[1]);
    }
  });

  it("walks through every branch of the site's opening names, the known defects included", () => {
    const names = new Map<string, number>();
    for (const l of BOOK) names.set(family(l.slug), (names.get(family(l.slug)) ?? 0) + 1);
    // Several lines fold into one family.
    expect(names.get('Sicilian Defense')).toBeGreaterThanOrEqual(5);
    expect(names.get("King's Pawn Opening")).toBe(3);
    // The special cases.
    for (const special of [
      'London System',
      'Colle System',
      'Torre Attack',
      'Trompowsky Attack',
      'Veresov Attack',
    ])
      expect(names.has(special), special).toBe(true);
    expect(names.has("King's Indian Attack")).toBe(true);
    // Accepted and Declined stay apart.
    expect(names.has("King's Gambit Accepted")).toBe(true);
    expect(names.has("King's Gambit Declined")).toBe(true);
    expect(names.has("Queen's Gambit Accepted")).toBe(true);
    // Possessives and hyphens are put back.
    for (const n of ["Petrov's Defense", "Alekhine's Defense", "Owen's Defense", "Bird's Opening"])
      expect(names.has(n), n).toBe(true);
    for (const n of ['Caro-Kann Defense', 'Nimzo-Indian Defense', 'Bogo-Indian Defense', 'Semi-Slav Defense'])
      expect(names.has(n), n).toBe(true);
    // Defects that are on the roadmap, pinned here as they stand today.
    expect(names.has('Giuoco Piano Game')).toBe(true);
    expect(names.get('Italian Game')).toBe(2);
    expect(names.has('Nimzowitsch Larsen Attack')).toBe(true);
    expect(names.has('Van t Kruijs Opening')).toBe(true);
    expect(names.has('Grunfeld Defense')).toBe(true);
    // A slug with a move number in it stops at the number.
    expect(family('Sicilian-Defense-Old-Sicilian-Open-3...cxd4-4.Nxd4')).toBe('Sicilian Defense');
    expect(family('Colle-System-3...e6-4.Bd3-c5-5.c3')).toBe('Colle System');
  });

  it('covers every first move a player commonly meets', () => {
    const firsts = new Set(BOOK.map(firstMove));
    for (const m of ['e4', 'd4', 'c4', 'Nf3', 'f4', 'b3', 'g3']) expect(firsts.has(m), m).toBe(true);
  });
});

describe('the clocks of a synthetic game', () => {
  const plan = (over: Partial<Parameters<typeof planClocks>[1]> = {}) =>
    planClocks(makeRng('clock'), { base: 300, inc: 0, plies: 60, flagged: null, useW: 1, useB: 1, ...over });

  it('give a reading after every ply, to a tenth of a second, never below zero', () => {
    const { clk } = plan();
    expect(clk).toHaveLength(60);
    for (const c of clk) {
      expect(c).toBeGreaterThanOrEqual(0);
      expect(Math.round(c * 10) / 10).toBe(c);
    }
  });

  it('run a flagged side down to almost nothing', () => {
    const { clk } = plan({ flagged: 'b', plies: 61 });
    expect(clk[59]).toBeLessThan(15);
    expect(clk[60]).toBeGreaterThan(15);
  });

  it('make a slower side use more of its time', () => {
    let slow = 0;
    let usual = 0;
    for (let i = 0; i < 200; i++) {
      const c = planClocks(makeRng('pace' + i), {
        base: 300,
        inc: 0,
        plies: 60,
        flagged: null,
        useW: 1.2,
        useB: 1,
      }).clk;
      slow += c[58];
      usual += c[59];
    }
    expect(slow).toBeLessThan(usual);
  });

  it('add the increment after each move: a clock can rise, but never by more than the increment', () => {
    const { clk } = plan({ base: 180, inc: 2, plies: 80 });
    let rises = 0;
    for (let i = 2; i < clk.length; i++) {
      expect(clk[i] - clk[i - 2]).toBeLessThanOrEqual(2);
      if (clk[i] > clk[i - 2]) rises++;
    }
    expect(rises).toBeGreaterThan(0);
    // Without an increment a clock only goes down.
    const plain = plan({ base: 180, inc: 0, plies: 80 }).clk;
    for (let i = 2; i < plain.length; i++) expect(plain[i]).toBeLessThan(plain[i - 2]);
  });

  it('say how long the game lasted, which is at least the time both sides used', () => {
    const { clk, duration } = plan();
    const used = 300 - clk[58] + (300 - clk[59]);
    expect(duration).toBeGreaterThanOrEqual(Math.floor(used));
    expect(duration).toBeLessThan(used + 30);
  });

  it('handle a game with no moves and a game with one', () => {
    expect(
      planClocks(makeRng('none'), { base: 60, inc: 0, plies: 0, flagged: null, useW: 1, useB: 1 }).clk,
    ).toEqual([]);
    expect(
      planClocks(makeRng('one'), { base: 60, inc: 0, plies: 1, flagged: null, useW: 1, useB: 1 }).clk,
    ).toHaveLength(1);
  });
});
