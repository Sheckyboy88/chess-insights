// The numbers as sentences: which are said, in what words, and in what order.
// Every threshold here is today's. Step 4 of the playbook replaces them with graded evidence.

import { describe, expect, it } from 'vitest';
import { agg } from '../../../src/core/agg.ts';
import { findings } from '../../../src/core/findings.ts';
import type { Agg, OpeningSide, Stats } from '../../../src/core/types.ts';
import { clock, noOpenings, plain, rating, scoring } from '../../support/numbers.ts';

const said = (S: Stats): string[] => findings(S).map((f) => f.t);
const kinds = (S: Stats): string[] => findings(S).map((f) => f.k);

describe('with nothing to remark on', () => {
  it('says the overall score', () => {
    expect(findings(plain())).toEqual([{ w: 0, k: 'base', t: 'You score 50.0% across 100 games.' }]);
  });
});

describe('colour', () => {
  it('is remarked on from three points of difference and thirty games each', () => {
    const S = plain({ col: { w: scoring(100, 0.56), b: scoring(100, 0.5) } });
    expect(said(S)).toEqual(['You score 56.0% with White but 50.0% with Black.']);
    expect(findings(S)[0].w).toBeCloseTo(6, 10);
  });

  it('is worded the other way round when Black does better', () => {
    const S = plain({ col: { w: scoring(100, 0.45), b: scoring(100, 0.55) } });
    expect(said(S)).toEqual(['You score 55.0% with Black but only 45.0% with White.']);
  });

  it('is left alone under three points, or with fewer than thirty games of a colour', () => {
    expect(kinds(plain({ col: { w: scoring(100, 0.52), b: scoring(100, 0.5) } }))).toEqual(['base']);
    expect(kinds(plain({ col: { w: scoring(29, 1), b: scoring(100, 0.5) } }))).toEqual(['base']);
  });
});

describe('the clock', () => {
  it('is remarked on when losses are well behind on time at move 30', () => {
    const S = plain({ clock: clock({ rows: [{ res: 0, mv: 30, my: 49, op: 130, n: 20 }] }) });
    expect(said(S)).toEqual([
      "In your 5|0 losses you're down to 0:49 by move 30, while your opponent still has 2:10.",
    ]);
    // The gap as a share of the starting time, times fifty.
    expect(findings(S)[0].w).toBeCloseTo((81 / 300) * 50, 10);
  });

  it('falls back on move 20 when too few losses reached move 30', () => {
    const S = plain({
      clock: clock({
        rows: [
          { res: 0, mv: 20, my: 100, op: 150, n: 25 },
          { res: 0, mv: 30, my: 10, op: 200, n: 19 },
        ],
      }),
    });
    expect(said(S)[0]).toMatch(/by move 20/);
  });

  it('is left alone when the gap is under eight hundredths of the starting time, or the row is of wins', () => {
    expect(kinds(plain({ clock: clock({ rows: [{ res: 0, mv: 30, my: 100, op: 123, n: 50 }] }) }))).toEqual([
      'base',
    ]);
    expect(kinds(plain({ clock: clock({ rows: [{ res: 1, mv: 30, my: 10, op: 200, n: 50 }] }) }))).toEqual([
      'base',
    ]);
  });

  it('is remarked on when a quarter of thirty or more losses are on time', () => {
    const S = plain({ clock: clock({ L: 30, onTime: 0.43 }) });
    expect(said(S)).toEqual(['43% of your 5|0 losses are on time.']);
    expect(kinds(plain({ clock: clock({ L: 29, onTime: 0.9 }) }))).toEqual(['base']);
    expect(kinds(plain({ clock: clock({ L: 300, onTime: 0.24 }) }))).toEqual(['base']);
  });
});

describe('game length', () => {
  const len = (short: Agg, long: Agg): Agg[] => [short, agg(), agg(), agg(), long];

  it('is a strength when long games score five points above the rest', () => {
    const S = plain({ len: len(agg(), scoring(40, 0.6)) });
    expect(said(S)).toEqual(['Long games are your strength: you score 60.0% once a game passes move 60.']);
  });

  it('is a weakness when they score five points below', () => {
    const S = plain({ len: len(agg(), scoring(40, 0.4)) });
    expect(said(S)).toEqual(['You fade in long games: 40.0% once a game passes move 60.']);
  });

  it('is remarked on when quick games go badly', () => {
    const S = plain({ len: len(scoring(40, 0.4), agg()) });
    expect(said(S)).toEqual(['Quick games go badly: you score 40.0% in games over by move 20.']);
    // Quick games that go well are not remarked on.
    expect(kinds(plain({ len: len(scoring(40, 0.9), agg()) }))).toEqual(['base']);
  });

  it('needs thirty games in the band', () => {
    expect(kinds(plain({ len: len(scoring(29, 0), scoring(29, 1)) }))).toEqual(['base']);
  });
});

describe('openings', () => {
  const side = (
    best: [string, number, number] | null,
    worst: [string, number, number] | null,
  ): OpeningSide => ({
    ...noOpenings(),
    best: best && { name: best[0], ...scoring(best[1], best[2]) },
    worst: worst && { name: worst[0], ...scoring(worst[1], worst[2]) },
  });

  it('are named when the best or the worst is eight points from the score with that colour', () => {
    const S = plain({
      openings: {
        w: side(['Scotch Game', 100, 0.68], ['Van t Kruijs Opening', 40, 0.4]),
        b: side(['Ruy Lopez Opening', 50, 0.64], null),
      },
    });
    expect(said(S)).toEqual([
      'Best opening as White: Scotch Game, 68.0% in 100 games.',
      'Best opening as Black: Ruy Lopez Opening, 64.0% in 50 games.',
      'Weakest opening as White: Van t Kruijs Opening, 40.0% in 40 games.',
    ]);
  });

  it('are left alone when they are within eight points', () => {
    const S = plain({ openings: { w: side(['A', 100, 0.57], ['B', 100, 0.43]), b: noOpenings() } });
    expect(kinds(S)).toEqual(['base']);
  });
});

describe('tilt', () => {
  it('is remarked on when games after two losses score four points below games after a win', () => {
    const S = plain({
      tilt: {
        start: agg(),
        win: scoring(200, 0.533),
        draw: agg(),
        l1: agg(),
        l2: scoring(20, 0.45),
        l3: scoring(20, 0.5),
      },
    });
    expect(said(S)).toEqual([
      'After two or more losses in a row you score 47.5%, against 53.5% right after a win.',
    ]);
  });

  it('needs thirty games of each kind, with two losses and three or more counted together', () => {
    const tilt = (l2: Agg, l3: Agg, win: Agg): Stats =>
      plain({ tilt: { start: agg(), win, draw: agg(), l1: agg(), l2, l3 } });
    expect(kinds(tilt(scoring(15, 0), scoring(14, 0), scoring(200, 1)))).toEqual(['base']);
    expect(kinds(tilt(scoring(15, 0), scoring(15, 0), scoring(29, 1)))).toEqual(['base']);
    expect(kinds(tilt(scoring(15, 0), scoring(15, 0), scoring(30, 1)))).toEqual(['tilt']);
  });
});

describe('long sittings', () => {
  it('are remarked on when the sixth game and later score four points below the first', () => {
    const ses = [scoring(700, 0.563), agg(), agg(), agg(), agg(), scoring(650, 0.463)];
    expect(said(plain({ ses }))).toEqual([
      'Your score drops to 46.3% from the 6th game of a session, from 56.3% in the first.',
    ]);
  });

  it('are left alone when later games score better', () => {
    const ses = [scoring(100, 0.4), agg(), agg(), agg(), agg(), scoring(100, 0.6)];
    expect(kinds(plain({ ses }))).toEqual(['base']);
  });
});

describe('a difference that is exactly on a threshold', () => {
  // Each threshold is "at least". These numbers are on the line and not a hair over it, which
  // the first expectation of each case checks. tests/characterisation/functions.test.ts holds
  // the same cases against the old page's code.
  const a = (n: number, w: number): Agg => ({ n, w, d: 0, l: n - w });
  const score = (x: Agg): number => x.w / x.n;
  const tilt = (win: Agg, l2: Agg, l3: Agg): Stats['tilt'] => ({
    start: agg(),
    win,
    draw: agg(),
    l1: agg(),
    l2,
    l3,
  });

  it('is said: three points between the colours', () => {
    expect(score(a(100, 3)) - score(a(100, 0))).toBe(0.03);
    expect(kinds(plain({ col: { w: a(100, 3), b: a(100, 0) } }))).toEqual(['color']);
    expect(kinds(plain({ col: { w: a(100, 0), b: a(100, 3) } }))).toEqual(['color']);
  });

  it('is said: a clock gap of eight hundredths of the starting time', () => {
    expect(124 - 100).toBe(300 * 0.08);
    const rows = [{ res: 0 as const, mv: 30, my: 100, op: 124, n: 20 }];
    expect(kinds(plain({ clock: clock({ rows }) }))).toEqual(['clock']);
  });

  it('is said: a quarter of the losses on time', () => {
    expect(kinds(plain({ clock: clock({ L: 30, onTime: 0.25 }) }))).toEqual(['time']);
  });

  it('is said: five points between long or quick games and the rest', () => {
    expect(score(a(40, 4)) - score(a(200, 10))).toBe(0.05);
    expect(score(a(200, 20)) - score(a(40, 2))).toBe(0.05);
    const len = (short: Agg, long: Agg): Agg[] => [short, agg(), agg(), agg(), long];
    expect(said(plain({ all: a(200, 10), len: len(agg(), a(40, 4)) }))[0]).toMatch(/^Long games are your/);
    expect(said(plain({ all: a(200, 20), len: len(agg(), a(40, 2)) }))[0]).toMatch(/^You fade in long/);
    expect(said(plain({ all: a(200, 20), len: len(a(40, 2), agg()) }))[0]).toMatch(/^Quick games go/);
  });

  it('is said: eight points between an opening and the score with that colour', () => {
    expect(score(a(50, 8)) - score(a(100, 8))).toBe(0.08);
    expect(score(a(100, 16)) - score(a(50, 4))).toBe(0.08);
    const best: OpeningSide = { ...noOpenings(), best: { name: 'Scotch Game', ...a(50, 8) } };
    const worst: OpeningSide = { ...noOpenings(), worst: { name: 'Scotch Game', ...a(50, 4) } };
    expect(
      said(plain({ col: { w: a(100, 8), b: a(100, 8) }, openings: { w: best, b: noOpenings() } }))[0],
    ).toMatch(/^Best opening as White/);
    expect(
      said(plain({ col: { w: a(100, 16), b: a(100, 16) }, openings: { w: noOpenings(), b: worst } }))[0],
    ).toMatch(/^Weakest opening as Black/);
  });

  it('is said: four points after two losses, and four points by the sixth game of a sitting', () => {
    expect(score(a(100, 8)) - score(a(50, 2))).toBe(0.04);
    expect(kinds(plain({ tilt: tilt(a(100, 8), a(25, 1), a(25, 1)) }))).toEqual(['tilt']);
    expect(kinds(plain({ ses: [a(100, 8), agg(), agg(), agg(), agg(), a(50, 2)] }))).toEqual(['ses']);
  });
});

describe('the rating', () => {
  it('is said last, after twenty rated games', () => {
    const S = plain({ col: { w: scoring(100, 0.6), b: scoring(100, 0.5) }, rating: rating({}) });
    expect(said(S)).toEqual([
      'You score 60.0% with White but 50.0% with Black.',
      "Your blitz peak was 1540 in Jun 2026; you're at 1493 now.",
    ]);
  });

  it('is worded differently at the peak', () => {
    const S = plain({ rating: rating({ now: 1540 }) });
    expect(said(S)).toContain("You're at your blitz peak right now: 1540.");
  });

  it('never opens the report: the overall score is said first when the rating is all there is', () => {
    expect(kinds(plain({ rating: rating({}) }))).toEqual(['base', 'rating']);
    expect(kinds(plain({ rating: rating({ n: 19 }) }))).toEqual(['base']);
  });

  it('says whose rating it is when the games come from more than one site, as the rating card does', () => {
    expect(said(plain({ rating: rating({ site: 'chess.com' }) }))).toContain(
      "On chess.com, your blitz peak was 1540 in Jun 2026; you're at 1493 now.",
    );
    expect(said(plain({ rating: rating({ site: 'Lichess', now: 1540 }) }))).toContain(
      "On Lichess, you're at your blitz peak right now: 1540.",
    );
    expect(said(plain({ rating: rating({ site: 'file' }) }))).toContain(
      "In the PGN files, your blitz peak was 1540 in Jun 2026; you're at 1493 now.",
    );
  });

  it('names no kind of game when the games have none, as a file from over the board, and leaves no blank where one goes', () => {
    expect(said(plain({ rating: rating({ cls: '' }) }))).toContain(
      "Your peak was 1540 in Jun 2026; you're at 1493 now.",
    );
    expect(said(plain({ rating: rating({ cls: '', now: 1540 }) }))).toContain(
      "You're at your peak right now: 1540.",
    );
    expect(said(plain({ rating: rating({ cls: '', site: 'file', now: 1540 }) }))).toContain(
      "In the PGN files, you're at your peak right now: 1540.",
    );
  });

  it('weighs and places a rating that names its site as it does any other', () => {
    expect(kinds(plain({ rating: rating({ site: 'Lichess' }) }))).toEqual(['base', 'rating']);
    expect(kinds(plain({ rating: rating({ site: 'Lichess', n: 19 }) }))).toEqual(['base']);
  });
});

describe('the order', () => {
  it('is by weight, strongest first, and the first is the headline', () => {
    const S = plain({
      // Ten points between the colours: weight 10.
      col: { w: scoring(100, 0.6), b: scoring(100, 0.5) },
      // 43% of losses on time: weight 10.75.
      clock: clock({ L: 100, onTime: 0.43 }),
      // Long games fifteen points up: weight 15.
      len: [agg(), agg(), agg(), agg(), scoring(40, 0.65)],
      rating: rating({}),
    });
    expect(kinds(S)).toEqual(['len', 'time', 'color', 'rating']);
    const weights = findings(S).map((f) => f.w);
    expect(weights[0]).toBeCloseTo(15, 10);
    expect(weights[1]).toBeCloseTo(10.75, 10);
    expect(weights[2]).toBeCloseTo(10, 10);
    expect(weights[3]).toBe(0);
  });
});
