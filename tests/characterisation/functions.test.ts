// Every function the old analysis script hands to the page, one by one, old against new,
// on values chosen to sit on its edges and on thousands drawn from a seed.

import { describe, expect, it } from 'vitest';
import * as core from '../../src/core/index.ts';
import type { Agg, ArchiveGame, Color, OpeningSide, SessionGame, Stats } from '../../src/core/types.ts';
import { BOOK } from '../../src/fixtures/book.ts';
import { loadPool } from '../../src/fixtures/pool.ts';
import { makeRng } from '../../src/fixtures/prng.ts';
import { download, SUBJECTS } from '../support/archives.ts';
import { line, pretty } from '../support/canon.ts';
import { outcome } from '../support/fuzz.ts';
import { legacyCore } from '../support/legacy.ts';
import { clock, noOpenings, plain } from '../support/numbers.ts';
import { placed } from '../support/records.ts';

const old = legacyCore();

function same(actual: unknown, expected: unknown, what: string): void {
  if (line(actual) !== line(expected)) expect(pretty(actual), what).toBe(pretty(expected));
}

/** Call the old and the new function with the same arguments and compare what each did. */
function both<A extends unknown[]>(
  name: string,
  was: (...a: A) => unknown,
  is: (...a: A) => unknown,
  cases: readonly A[],
): void {
  let answered = 0;
  for (const args of cases) {
    const before = outcome(() => was(...structuredClone(args)));
    same(
      outcome(() => is(...structuredClone(args))),
      before,
      `${name}(${JSON.stringify(args).slice(1, 300)})`,
    );
    if ('value' in before) answered++;
  }
  // A comparison of two functions that only ever throw would prove nothing.
  expect(answered, `${name}: cases that gave a value`).toBeGreaterThan(cases.length / 2);
}

const NUMBERS = [
  0,
  -0,
  1,
  -1,
  0.5,
  0.05,
  0.005,
  0.0005,
  0.4995,
  0.5005,
  0.99949,
  0.9995,
  1.0005,
  0.125,
  0.375,
  2.5,
  59.4,
  59.5,
  59.999,
  60,
  3599.5,
  3600,
  86399.6,
  86400,
  1e6,
  1e9,
  1e21,
  -3.5,
  -59.5,
  NaN,
  Infinity,
  -Infinity,
];
const numbers = (seed: string, n: number, scale: number): number[] => {
  const rng = makeRng(seed);
  return [...NUMBERS, ...Array.from({ length: n }, () => (rng.next() - 0.2) * scale)];
};

const covered = new Set<string>();
const cover = (name: string): string => {
  covered.add(name);
  return name;
};

describe('each function of the old analysis script, against the module that replaced it', () => {
  it(cover('MON'), () => {
    same(core.MON, old.MON, 'MON');
  });

  it(`${cover('P')}, ${cover('P0')} and ${cover('N')} write numbers the same way`, () => {
    const xs = numbers('percent', 3000, 1.3).map((x): [number] => [x]);
    both('P', old.P, core.P, xs);
    both('P0', old.P0, core.P0, xs);
    const ns = [...numbers('count', 500, 3e6), 999, 1000, 20000, 1234567.891].map((x): [number | string] => [
      x,
    ]);
    both('N', old.N, core.N, [...ns, ['12'], ['x'], ['']]);
  });

  it(`${cover('clockTxt')} and ${cover('monthTxt')} write times the same way`, () => {
    both(
      'clockTxt',
      old.clockTxt,
      core.clockTxt,
      numbers('clock', 3000, 9000).map((x): [number] => [x]),
    );
    const rng = makeRng('months');
    const ts = [
      0,
      -1,
      1,
      86400 * 31 - 1,
      86400 * 31,
      951782400,
      1735689599,
      1735689600,
      NaN,
      Infinity,
      8.64e12,
      8.64e12 + 1,
    ];
    for (let i = 0; i < 2000; i++) ts.push(Math.floor(rng.next() * 2.2e9));
    both(
      'monthTxt',
      old.monthTxt,
      core.monthTxt,
      ts.map((t): [number] => [t]),
    );
  });

  it(`${cover('side')}, ${cover('agg')}, ${cover('sc')} and ${cover('merge')} count the same way`, () => {
    both('side', old.side, core.side, [['w'], ['b'], ['x' as Color], ['' as Color]]);
    same(core.agg(), old.agg(), 'agg');
    const rng = makeRng('aggs');
    const one = (): Agg => {
      const w = rng.int(40);
      const d = rng.int(9);
      const l = rng.int(40);
      return rng.chance(0.1) ? { n: 0, w: 0, d: 0, l: 0 } : { n: w + d + l, w, d, l };
    };
    const aggs = Array.from({ length: 400 }, one);
    both('sc', old.sc, core.sc, [
      ...aggs.map((a): [Agg | null | undefined] => [a]),
      [null],
      [undefined],
      [{ n: 3, w: 1, d: 1, l: 1 }],
    ]);
    both('merge', old.merge, core.merge, [
      [],
      [aggs[0]],
      ...Array.from({ length: 200 }, () => Array.from({ length: rng.between(2, 6) }, () => rng.pick(aggs))),
    ]);
  });

  it(`${cover('base')} and ${cover('tcLabel')} read time controls the same way`, () => {
    const controls = [
      '',
      '0',
      '10',
      '30',
      '45',
      '60',
      '60+1',
      '90',
      '100',
      '120+1',
      '150',
      '180',
      '180+2',
      '300',
      '300+5',
      '600',
      '600+0',
      '900+10',
      '1800',
      '3600+45',
      '5400+30',
      '7',
      '1/86400',
      '1/259200',
      '1/1209600',
      '1/0',
      '1/43200',
      '1/129600',
      '1/',
      '/',
      '+5',
      '300+',
      'abc',
      '1e3',
      ' 300',
      '300+2+1',
      '-60',
      '0x10',
    ];
    both('base', old.base, core.base, [
      ...controls.map((c): [string | number] => [c]),
      [300],
      [0],
      [NaN],
      [null as unknown as string],
      [undefined as unknown as string],
    ]);
    both('tcLabel', old.tcLabel, core.tcLabel, [
      ...controls.map((c): [string] => [c]),
      [null as unknown as string],
      [undefined as unknown as string],
      [300 as unknown as string],
    ]);
  });

  it(`${cover('family')} names openings the same way`, () => {
    const slugs = new Set<string>(['', '-', '--', 'Opening', 'Undefined', 'A', 'a-b-c-d-e-f-g-h-i']);
    for (const b of BOOK) slugs.add(b.slug);
    for (const name of ['fixture-3000', 'awkward'])
      for (const m of download(SUBJECTS[name]()).months)
        for (const g of m.games) slugs.add((g.eco ?? '').split('/openings/')[1] ?? '');
    // Made-up slugs from the words the function looks for, in any order.
    const words = [
      'Queens',
      'Kings',
      'Bishops',
      'Petrovs',
      'Alekhines',
      'Owens',
      'Birds',
      'Larsens',
      'Caro',
      'Kann',
      'Nimzo',
      'Indian',
      'Larsen',
      'Bogo',
      'Semi',
      'Slav',
      'Richter',
      'Veresov',
      'Blackmar',
      'Diemer',
      'Van',
      'Geet',
      'St',
      'George',
      'Opening',
      'Defense',
      'Defence',
      'Game',
      'Gambit',
      'Attack',
      'System',
      'Countergambit',
      'Accepted',
      'Declined',
      'Variation',
      'Jobava',
      'London',
      'Colle',
      'Stonewall',
      'Torre',
      'Trompowsky',
      'Pawn',
      'Sicilian',
      '2.Nf3',
      '3...Bf5',
      '4.Nxd4',
      '',
      'e4',
      '1',
      '...',
      'Kingside',
      'Queenside',
    ];
    const rng = makeRng('slugs');
    for (let i = 0; i < 6000; i++)
      slugs.add(Array.from({ length: rng.between(1, 9) }, () => rng.pick(words)).join('-'));
    const cases = [...slugs].map((s): [string] => [s]);
    both('family', old.family, core.family, cases);
    // Once more, now that each side has remembered every name.
    both('family', old.family, core.family, cases);
    both('family', old.family, core.family, [[null as unknown as string], [undefined as unknown as string]]);
  });

  it(`${cover('fmtLine')} and ${cover('commonLine')} write opening moves the same way`, () => {
    const rng = makeRng('lines');
    const pool = loadPool().all;
    const first = (plies: number): string => rng.pick(pool).san.slice(0, plies).join(' ');
    const lines = [
      '',
      'e4',
      'e4 e5',
      'e4 e5 Nf3',
      ' ',
      'e4  e5',
      ...Array.from({ length: 300 }, () => first(rng.int(9))),
    ];
    both('fmtLine', old.fmtLine, core.fmtLine, [
      ...lines.map((l): [string | undefined] => [l]),
      [undefined],
      [null as unknown as string],
    ]);
    const groups: [{ p: string }[]][] = [
      [[]],
      [[{ p: '' }]],
      [[{ p: 'e4' }, { p: 'd4' }]],
      [[{ p: 'e4 e5' }, { p: 'e4 c5' }]],
      // Ten plies in common. A record keeps eight, and eight is as far as this looks.
      [[{ p: 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7' }, { p: 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7' }]],
      [
        [
          { p: 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7' },
          { p: 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O b5' },
          { p: 'd4' },
        ],
      ],
    ];
    for (let i = 0; i < 400; i++) {
      // A few lines repeated in random proportion, so that "at least half" is often a near thing.
      const some = Array.from({ length: rng.between(1, 4) }, () => first(rng.int(9)));
      groups.push([Array.from({ length: rng.between(1, 12) }, () => ({ p: rng.pick(some) }))]);
    }
    both('commonLine', old.commonLine, core.commonLine, groups);
  });

  it(`${cover('moves')} reads movetext the same way`, () => {
    const pgns = new Set<string>([
      '',
      '*',
      '1. e4 e5 *',
      '\n\n',
      '1. e4 {[%clk 0:03:00]} 1... e5 {[%clk 0:02:59.9]} 1-0',
    ]);
    for (const name of ['fixture-300', 'awkward'])
      for (const m of download(SUBJECTS[name]()).months) for (const g of m.games) if (g.pgn) pgns.add(g.pgn);
    const cases: [string, boolean?][] = [];
    for (const p of pgns) cases.push([p], [p, true], [p, false]);
    expect(cases.length).toBeGreaterThan(1000);
    both('moves', old.moves, core.moves, cases);
  });

  it(`${cover('tcnDecode')}, ${cover('sanDest')}, ${cover('fixCastle')} and ${cover('checkMoves')} read moves the same way`, () => {
    const rng = makeRng('tcn');
    const pool = loadPool().all;
    const T64 = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!?{~}(^)[_]@#$,./&-*++=';
    const codes: [string][] = [
      [''],
      ['a'],
      ['ab'],
      ['abc'],
      ['mC'],
      ['mC0K'],
      ['%%'],
      ['a%'],
      ['é4'],
      ['iq{'],
      ['+a'],
      ['a+'],
    ];
    for (const s of pool) codes.push([s.tcn]);
    // Every pair of characters once, so every promotion code and every square is seen.
    for (const a of T64) for (const b of T64) codes.push([a + b]);
    for (let i = 0; i < 500; i++)
      codes.push([
        Array.from({ length: rng.between(1, 40) }, () => (rng.chance(0.03) ? '%' : rng.pick([...T64]))).join(
          '',
        ),
      ]);
    both('tcnDecode', old.tcnDecode, core.tcnDecode, codes);

    const sans = new Set<string>([
      'O-O',
      'O-O-O',
      'O-O+',
      'O-O-O#',
      '0-0',
      '',
      'e4',
      'exd5',
      'e8=Q+',
      'Nbd7',
      'R1a3',
      'Qh4xe1',
      '--',
      'Z9',
    ]);
    for (const s of pool) for (const m of s.san) sans.add(m);
    const dest: [string, boolean][] = [];
    for (const s of sans) dest.push([s, true], [s, false]);
    both('sanDest', old.sanDest, core.sanDest, dest);

    const lists: [string[] | null, string[]][] = [
      [null, []],
      [null, ['e4']],
      [[], []],
      [['e2e4'], []],
      [[], ['e4']],
      [['e1h1'], ['O-O']],
      [['e1a1'], ['O-O-O']],
      [
        ['e2e4', 'e8h8'],
        ['e4', 'O-O'],
      ],
      [
        ['e2e4', 'e8a8'],
        ['e4', 'O-O-O+'],
      ],
      [['e1g1'], ['O-O']],
      [['e2e4', 'e7e5'], ['e4']],
      [['e2e4'], ['e4', 'e5']],
      [['e2e3'], ['e4']],
      // Fewer moves decoded than the game has, where the next move of the game is castling.
      [['e2e4'], ['e4', 'O-O']],
      [[], ['O-O-O']],
    ];
    for (const s of pool) {
      const uci = core.tcnDecode(s.tcn)!;
      lists.push([uci, s.san]);
      // The same game as a daily archive writes it: castling as the king taking its rook.
      lists.push([
        uci.map((u, i) =>
          s.san[i].startsWith('O-O') ? u.slice(0, 2) + (s.san[i].startsWith('O-O-O') ? 'a' : 'h') + u[3] : u,
        ),
        s.san,
      ]);
      // And with one move wrong, or one move short.
      const at = rng.int(uci.length);
      lists.push([uci.map((u, i) => (i === at ? u.slice(0, 2) + 'a1' : u)), s.san]);
      lists.push([uci.slice(0, -1), s.san]);
    }
    both('fixCastle', old.fixCastle, core.fixCastle, lists);
    both('checkMoves', old.checkMoves, core.checkMoves, lists);
    both(
      'checkMoves after fixCastle',
      (u, s) => old.checkMoves(old.fixCastle(u, s), s),
      (u, s) => core.checkMoves(core.fixCastle(u, s), s),
      lists,
    );
  });

  it('the new fixCastle leaves the list it was given alone, where the old one wrote on it', () => {
    const given = ['e2e4', 'e7e5', 'e1h1'];
    const san = ['e4', 'e5', 'O-O'];
    const fixed = core.fixCastle(given, san);
    expect(fixed).toEqual(['e2e4', 'e7e5', 'e1g1']);
    expect(given).toEqual(['e2e4', 'e7e5', 'e1h1']);
    const mine = given.slice();
    expect(old.fixCastle(mine, san)).toBe(mine);
    expect(mine).toEqual(fixed);
  });

  it(`${cover('wc')} and ${cover('blunders')} judge moves the same way`, () => {
    const rng = makeRng('engine');
    const cps = [...numbers('cp', 2000, 2400), 1000, -1000, 1000.0001, 200, 199.99, 9990, -10000];
    both(
      'wc',
      old.wc,
      core.wc,
      cps.map((x): [number] => [x]),
    );
    const cases: [number[], Color, (number | undefined)[], number][] = [
      [[], 'w', [], 300],
      [[30], 'w', [], 300],
      [[30], 'b', [], 300],
      [[30, 10], 'w', [], 300],
      [[30, 10], 'b', [], 300],
      [[200, -400, 199, 600], 'w', [299, 298], 300],
      [[-200, 400, -199, -600, 0], 'b', [299, undefined, 290], 0],
    ];
    for (let i = 0; i < 600; i++) {
      const n = rng.int(90);
      const swing = rng.pick([40, 150, 600, 3000]);
      const evals = Array.from({ length: n }, () =>
        rng.chance(0.05) ? rng.pick([10000, -10000, 9990, -9980]) : Math.round(rng.normal() * swing),
      );
      const clk: (number | undefined)[] = [];
      // Holes where a ply has no clock, as `moves` leaves them, and a list that may stop early.
      const clocked = rng.int(n + 2);
      for (let k = 0; k < clocked; k++) if (!rng.chance(0.1)) clk[k] = Math.round(rng.next() * 3000) / 10;
      cases.push([evals, rng.chance(0.5) ? 'w' : 'b', clk, rng.pick([0, 60, 180, 300, 600, 86400])]);
    }
    // structuredClone turns the holes of a sparse list into holes again, so the lists arrive as written.
    both('blunders', old.blunders, core.blunders, cases);
  });

  it(`${cover('sessions')} numbers the same sittings, and fails on the same lists in the same words`, () => {
    // The old function wrote onto the games it was given and returned a count. The new one
    // returns numbered copies with the count. core.test.ts compares the two on every fixture.
    // Here they meet lists that only a damaged cache could hold, because what the old one
    // did with those, the page showed to the visitor.
    const game = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
      k: 'blitz',
      s: 1000,
      t: 1300,
      r: 1,
      ...over,
    });
    const lists: unknown[][] = [
      [],
      [game()],
      // A gap of exactly half an hour stays in the sitting. One second more starts another.
      [game(), game({ s: 1300 + 1800, t: 3200, r: 0 }), game({ s: 3200 + 1801, t: 5100, r: 0 })],
      // Out of order, with a daily game between, a game with no start time and a draw.
      [
        game({ s: 9000, t: 9300, r: 0 }),
        game({ k: 'daily', s: 0, t: 9100 }),
        game({ s: 0, t: 9500, r: 0.5 }),
        game({ s: 8000, t: 8100, r: 0 }),
        game({ s: 8200, t: 8300, r: 0 }),
        game({ s: 8400, t: 8500, r: 0 }),
        game({ s: 8600, t: 8700, r: 0 }),
      ],
      // The same game twice, and times that are not numbers.
      [game(), game(), game({ s: 'soon', t: 'later' }), game({ s: null, t: undefined })],
      [{}],
      [{}, {}, { k: 'daily' }],
      [null],
      [undefined],
      ['a'],
      [5],
      [true],
      [game(), 'a'],
      [game(), null],
      [game(), game({ s: 1400, t: 1500 }), 0],
    ];
    const attempt = (f: () => unknown): unknown => {
      try {
        return { value: f() };
      } catch (e) {
        return { threw: `${(e as Error).name}: ${(e as Error).message}` };
      }
    };
    let answered = 0;
    for (const list of lists) {
      const mine = structuredClone(list);
      const before = attempt(() => {
        const count = old.sessions(mine as never);
        return { games: mine, count };
      });
      const copy = structuredClone(list);
      same(
        attempt(() => core.sessions(copy as never)),
        before,
        JSON.stringify(list),
      );
      // The new function leaves what it was given alone.
      expect(copy, JSON.stringify(list)).toEqual(list);
      if ((before as { value?: unknown }).value) answered++;
    }
    // Both kinds are here: lists it numbers and lists it fails on.
    expect(answered).toBeGreaterThanOrEqual(6);
    expect(lists.length - answered).toBeGreaterThanOrEqual(6);
  });

  // parseGame, stats and findings are compared on whole careers in core.test.ts and on spoiled
  // games in fuzz.test.ts. The three tests below are the cases neither of those reaches: a
  // clock that reads zero, and a difference that sits exactly on a threshold.

  it(`${cover('parseGame')} reads each side's last clock the same way when it is zero or under a second`, () => {
    // A game of the player's (White) in which the clocks are written for some plies only.
    // `null` is a ply with no clock comment, as in a game that was adjourned or cut short.
    const pgn = (clocks: (string | null)[], result = '1-0'): string =>
      '[Event "Live Chess"]\n[UTCDate "2026.03.05"]\n[UTCTime "18:30:07"]\n\n' +
      clocks
        .map((c, i) => {
          const no = Math.floor(i / 2) + 1;
          const move = `${i % 2 ? `${no}...` : `${no}.`} ${i % 2 ? 'Nf6' : 'Nf3'}`;
          return c === null ? move : `${move} {[%clk ${c}]}`;
        })
        .join(' ') +
      ` ${result}\n`;
    const game = (clocks: (string | null)[], over: Partial<ArchiveGame> = {}): ArchiveGame => ({
      url: `https://www.chess.com/game/live/${clocks.length}${clocks.join('').length}`,
      pgn: pgn(clocks),
      time_control: '300',
      end_time: 1772735407,
      rated: true,
      time_class: 'blitz',
      rules: 'chess',
      white: { username: 'Hero', rating: 1510, result: 'win' },
      black: { username: 'Villain', rating: 1490, result: 'resigned' },
      ...over,
    });
    const lost = {
      white: { username: 'Hero', rating: 1510, result: 'resigned' },
      black: { username: 'Villain', rating: 1490, result: 'win' },
    };
    const cases: [ArchiveGame][] = [
      // My last clock reads zero, and the other side's last two plies have none.
      [game(['0:00:05', null, '0:00:00', null])],
      [game(['0:00:05', null, '0:00:00', null], lost)],
      // My last clock is under a second.
      [game(['0:00:05', null, '0:00:00.4', null])],
      // The other side's last clock reads zero, or is under a second, and my last two plies have none.
      [game(['0:00:07', '0:00:09', null, '0:00:00', null])],
      [game(['0:00:07', '0:00:09', null, '0:00:00.4', null], lost)],
      // Zero for both, and no clock anywhere.
      [game(['0:00:00', '0:00:00'])],
      [game([null, null, null])],
      // A clock at zero on the very first ply, which the search reaches last.
      [game(['0:00:00', null, null, null])],
    ];
    both(
      'parseGame',
      (g) => old.parseGame(g, 'hero'),
      (g) => core.parseGame(g, 'hero'),
      cases,
    );
    // What the first of them says, so that this test cannot pass on two functions that both
    // look past a zero: my last clock is 0, and the other side has none.
    const first = core.parseGame(cases[0][0], 'hero');
    expect(first && first.ck.slice(6)).toEqual([0, -1]);
  });

  it(`${cover('stats')} counts a clock that reads zero the same way`, () => {
    // The clocks of a record: mine after moves 10, 20 and 30, the opponent's after theirs,
    // then each side's last. -1 is "no clock". 0 is a clock, and it reads zero.
    const games: SessionGame[] = [
      placed({ r: 1, ck: [0, 50, 40, 200, 150, 100, 30, 80] }),
      placed({ r: 1, ck: [120, 0, 40, 200, 150, 0, 30, 80] }),
      placed({ r: 0, m: 'resigned', ck: [100, 50, 0, 0, 60, 30, 5, 0] }),
      placed({ r: 0, m: 'checkmated', ck: [100, 50, 20, 150, 0, 30, 0, 12] }),
      placed({ r: 0, m: 'timeout', ck: [90, 40, 10, 140, 70, 20, 0, 0] }),
      placed({ r: 0.5, m: 'agreed', ck: [0, 0, 0, 0, 0, 0, 0, 0] }),
      placed({ r: 1, ck: [-1, -1, -1, -1, -1, -1, -1, -1] }),
    ];
    both(
      'stats',
      (F) => old.stats(F),
      (F) => core.stats(F),
      [[games], [games.slice(0, 3)], [games.slice(2, 5)], [games.slice(3)]],
    );
    // And what it comes to, so that this cannot pass on two functions that both skip a zero.
    const C = core.stats(games).clock!;
    expect(C.rows.map((r) => [r.res, r.mv, r.n])).toEqual([
      [1, 10, 2],
      [1, 20, 2],
      [1, 30, 2],
      [0, 10, 3],
      [0, 20, 3],
      [0, 30, 3],
    ]);
    // Three losses with both last clocks known. In one of them I had less than my opponent,
    // and in all three I was under the mark for "low on time".
    expect([C.L, C.lessT, C.under]).toEqual([3, 1 / 3, 1]);
  });

  it(`${cover('findings')} says a difference that sits exactly on its threshold`, () => {
    // Every threshold is "at least". Each case here is on the line and not a hair over it:
    // `gap` is the difference as the code computes it, and `line` is the threshold.
    const a = (n: number, w: number): Agg => ({ n, w, d: 0, l: n - w });
    const none = core.agg;
    const len = (short: Agg, long: Agg): Agg[] => [short, none(), none(), none(), long];
    const opening = (which: 'best' | 'worst', x: Agg): OpeningSide => ({
      ...noOpenings(),
      [which]: { name: 'Scotch Game', ...x },
    });
    const sc = core.sc;
    const cases: { kind: string; gap: number; line: number; S: Stats }[] = [
      {
        kind: 'color',
        gap: sc(a(100, 3)) - sc(a(100, 0)),
        line: 0.03,
        S: plain({ col: { w: a(100, 3), b: a(100, 0) } }),
      },
      {
        kind: 'color',
        gap: sc(a(100, 3)) - sc(a(100, 0)),
        line: 0.03,
        S: plain({ col: { w: a(100, 0), b: a(100, 3) } }),
      },
      {
        kind: 'clock',
        gap: 124 - 100,
        line: 300 * 0.08,
        S: plain({ clock: clock({ rows: [{ res: 0, mv: 30, my: 100, op: 124, n: 20 }] }) }),
      },
      { kind: 'time', gap: 0.25, line: 0.25, S: plain({ clock: clock({ L: 30, onTime: 0.25 }) }) },
      {
        kind: 'len',
        gap: sc(a(40, 4)) - sc(a(200, 10)),
        line: 0.05,
        S: plain({ all: a(200, 10), len: len(none(), a(40, 4)) }),
      },
      {
        kind: 'len',
        gap: sc(a(200, 20)) - sc(a(40, 2)),
        line: 0.05,
        S: plain({ all: a(200, 20), len: len(none(), a(40, 2)) }),
      },
      {
        kind: 'short',
        gap: sc(a(200, 20)) - sc(a(40, 2)),
        line: 0.05,
        S: plain({ all: a(200, 20), len: len(a(40, 2), none()) }),
      },
      {
        kind: 'op',
        gap: sc(a(50, 8)) - sc(a(100, 8)),
        line: 0.08,
        S: plain({
          col: { w: a(100, 8), b: a(100, 8) },
          openings: { w: opening('best', a(50, 8)), b: noOpenings() },
        }),
      },
      {
        kind: 'op',
        gap: sc(a(100, 16)) - sc(a(50, 4)),
        line: 0.08,
        S: plain({
          col: { w: a(100, 16), b: a(100, 16) },
          openings: { w: noOpenings(), b: opening('worst', a(50, 4)) },
        }),
      },
      {
        kind: 'tilt',
        gap: sc(a(100, 8)) - sc(core.merge(a(25, 1), a(25, 1))),
        line: 0.04,
        S: plain({
          tilt: { start: none(), win: a(100, 8), draw: none(), l1: none(), l2: a(25, 1), l3: a(25, 1) },
        }),
      },
      {
        kind: 'ses',
        gap: sc(a(100, 8)) - sc(a(50, 2)),
        line: 0.04,
        S: plain({ ses: [a(100, 8), none(), none(), none(), none(), a(50, 2)] }),
      },
    ];
    for (const c of cases) {
      expect(c.gap, `${c.kind}: the case is on the line`).toBe(c.line);
      // The old code says it, and says nothing else that this case was not built for.
      expect(
        old.findings(structuredClone(c.S)).map((f) => f.k),
        c.kind,
      ).toEqual([c.kind]);
    }
    both(
      'findings',
      old.findings,
      core.findings,
      cases.map((c): [Stats] => [c.S]),
    );
  });

  it('covers everything the old script handed to the page', () => {
    expect([...covered].sort()).toEqual(Object.keys(old).sort());
  });

  it('exports every one of those names from the new analysis too, except the ones that changed shape on purpose', () => {
    // `sessions` now returns the numbered games and leaves its input alone.
    for (const name of Object.keys(old)) expect(core, name).toHaveProperty(name);
  });
});
