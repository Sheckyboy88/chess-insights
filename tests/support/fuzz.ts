// Spoiling archive games at random, from a seed. Real archives are JSON written by somebody
// else's software: a field can be missing, null, or of a kind nobody expected. The old page
// did something with every such game, even if only by accident, and the new code must do the
// same thing. These edits make such games by the thousand.

import type { ArchiveGame } from '../../src/core/types.ts';
import type { Rng } from '../../src/fixtures/prng.ts';

type Loose = Record<string, unknown>;

/** Values of every kind JSON can carry. (JSON.parse reads 1e400 as Infinity.) */
const WEIRD: unknown[] = [
  null,
  '',
  0,
  1,
  -1,
  3.7,
  Infinity,
  -Infinity,
  'x',
  '12',
  true,
  false,
  [],
  {},
  ['a'],
  { a: 1 },
];
const CODES: unknown[] = [
  'win',
  'checkmated',
  'timeout',
  'resigned',
  'lose',
  'agreed',
  'stalemate',
  'abandoned',
  'kingofthehill',
  'threecheck',
  'bughousepartnerlose',
  'timevsinsufficient',
  '50move',
  'insufficient',
  'repetition',
  'aborted',
  'Win',
  '',
  null,
  5,
];
const CONTROLS: unknown[] = [
  '',
  '60',
  '120+1',
  '180',
  '180+2',
  '300',
  '300+5',
  '600',
  '900+10',
  '1800',
  '1/86400',
  '1/259200',
  '1/0',
  '10',
  '0',
  'abc',
  '5400+30',
  '+5',
  '300+',
  '/',
  '1/',
  '90',
  '45+0',
  300,
  null,
];
const CLASSES: unknown[] = ['bullet', 'blitz', 'rapid', 'daily', '', 'classical', 'Blitz', null, 7];
const ECOS: unknown[] = [
  '',
  'https://www.chess.com/openings/',
  '/openings/',
  'https://www.chess.com/openings/Sicilian-Defense/openings/Other',
  'https://www.chess.com/openings/Kings-Indian-Attack-1.Nf3-d5-2.g3',
  'https://www.chess.com/openings/Queens-Gambit-Declined-3.Nc3-Nf6',
  'https://www.chess.com/openings/Caro-Kann-Defense-Advance-Variation-3...Bf5',
  'https://www.chess.com/openings/Undefined',
  'https://www.chess.com/openings/-',
  'https://www.chess.com/openings/Jobava-London-System',
  'https://www.chess.com/openings/St-George-Defense',
  'https://www.chess.com/explorer',
  'Sicilian-Defense',
  null,
];
const CLOCKS = [
  '{[%clk abc]}',
  '{[%clk 1:2:3:4]}',
  '{[%clk ]}',
  '{[%clk 0:00:00]}',
  '{[%eval 0.3] [%clk 0:03:00]}',
  '{ [%clk 0:03:00.5] }',
  '{[%clk 99:59:59.9]}',
  '{[%clk 0:0:7]}',
  '{}',
  '{[%clk .5]}',
];

/** Spoil the movetext or the tags of a PGN. */
function spoilPgn(pgn: string, rng: Rng): string {
  switch (rng.int(18)) {
    case 0:
      return pgn.slice(0, rng.int(pgn.length + 1));
    case 1:
      return pgn.replace('\n\n', '\n');
    case 2:
      return pgn.replace(/\n/g, '\r\n');
    case 3: {
      const every = rng.between(1, 5);
      let i = 0;
      return pgn.replace(/ \{\[%clk [^\]]*\]\}/g, (all) => (i++ % every === 0 ? '' : all));
    }
    case 4: {
      const at = rng.between(0, 70);
      let i = 0;
      const bad = rng.pick(CLOCKS);
      return pgn.replace(/\{\[%clk [^\]]*\]\}/g, (all) => (i++ === at ? bad : all));
    }
    case 5: {
      const at = rng.between(0, 30);
      let i = 0;
      const extra = rng.pick([
        ' ( 1... c5 2. Nf3 )',
        ' $1',
        ' $146',
        ' {a remark}',
        ' {a remark} $2 {another}',
      ]);
      return pgn.replace(/\{\[%clk [^\]]*\]\}/g, (all) => (i++ === at ? all + extra : all));
    }
    case 6: {
      const at = rng.between(0, 30);
      let i = 0;
      const mark = rng.pick(['!', '?', '!!', '??', '!?', '?!', '+', '#', '+!', '=Q', '=Q+']);
      return pgn.replace(/(\d+\.(?:\.\.)? )(\S+)/g, (all, num: string, mv: string) =>
        i++ === at ? num + mv + mark : all,
      );
    }
    case 7:
      return pgn.replace(/ (1-0|0-1|1\/2-1\/2)\n$/, rng.pick([' *\n', ' 1/2-1/2\n', '\n', ' 1-0', '']));
    case 8:
      return pgn.replace(
        /\[UTCDate "[^"]*"\]/,
        rng.pick([
          '[UTCDate "2024.13.45"]',
          '[UTCDate "????.??.??"]',
          '',
          '[UTCDate "2024-03-05"]',
          '[UTCDate "0000.00.00"]',
        ]),
      );
    case 9:
      return pgn.replace(
        /\[UTCTime "[^"]*"\]/,
        rng.pick(['[UTCTime "25:61:61"]', '[UTCTime "1:02:03"]', '', '[UTCTime "12:00"]']),
      );
    case 10:
      return pgn.replace(
        /\[ECOUrl "[^"]*"\]/,
        rng.pick([
          '',
          '[ECOUrl ""]',
          '[ECOUrl "https://www.chess.com/openings/"]',
          '[ECOUrl "https://www.chess.com/openings/Dutch-Defense/openings/x"]',
          '[ECOUrl "Something-Else"]',
        ]),
      );
    case 11:
      return '﻿' + pgn;
    case 12:
      return rng.pick([
        '',
        ' ',
        '\n\n',
        '*',
        '1. e4 e5 2. Nf3 *',
        '[Event "x"]',
        '[Event "x"]\n\n',
        '1.e4 e5 2.Nf3 Nc6 1-0',
      ]);
    case 13:
      // Lichess writes "1. e4 e5": Black's move has no number of its own.
      return pgn.replace(/ \d+\.\.\. /g, ' ');
    case 14:
      return pgn.replace(/(\d+)\. /g, '$1.');
    case 15: {
      // The moves only, with no tags and no blank line.
      const i = pgn.indexOf('\n\n');
      return i < 0 ? pgn : pgn.slice(i + 2);
    }
    case 16: {
      // The result in the middle of the moves.
      const at = rng.between(0, 40);
      let i = 0;
      return pgn.replace(/\{\[%clk [^\]]*\]\}/g, (all) => (i++ === at ? all + ' 1-0' : all));
    }
    default:
      return pgn.toUpperCase();
  }
}

/** One edit to one game, in place. `others` are games an address can be borrowed from. */
function spoil(g: Loose, rng: Rng, others: readonly ArchiveGame[]): void {
  const keys = Object.keys(g);
  const side = (): Loose | null => {
    const p = g[rng.chance(0.5) ? 'white' : 'black'];
    return p && typeof p === 'object' ? (p as Loose) : null;
  };
  switch (rng.int(16)) {
    case 0:
      if (keys.length) delete g[rng.pick(keys)];
      break;
    case 1:
      if (keys.length) g[rng.pick(keys)] = rng.pick(WEIRD);
      break;
    case 2: {
      const p = side();
      if (p) p.result = rng.pick(CODES);
      break;
    }
    case 3: {
      const p = side();
      const k = rng.pick(['username', 'rating', 'result']);
      if (p) {
        if (rng.chance(0.4)) delete p[k];
        else p[k] = rng.pick(WEIRD);
      }
      break;
    }
    case 4:
      [g.white, g.black] = [g.black, g.white];
      break;
    case 5: {
      const p = side();
      if (p && typeof p.username === 'string')
        p.username = rng.chance(0.5) ? p.username.toUpperCase() : ` ${p.username} `;
      break;
    }
    case 6:
    case 7:
    case 8:
      if (typeof g.pgn === 'string') g.pgn = spoilPgn(g.pgn, rng);
      break;
    case 9:
      g.time_control = rng.pick(CONTROLS);
      break;
    case 10:
      g.time_class = rng.pick(CLASSES);
      break;
    case 11:
      g.end_time = rng.pick([0, -5, 1.7e12, 1765000000.5, '1765000000', Infinity, null, 86400 * 365 * 40]);
      break;
    case 12:
      g.eco = rng.pick(ECOS);
      break;
    case 13:
      g.rules = rng.pick(['chess', 'chess960', '', 'Chess', 'bughouse', null, 0]);
      break;
    case 14:
      g.rated = rng.pick([true, false, 'true', 'false', 0, 1, null]);
      break;
    default:
      g.url = rng.chance(0.6) ? rng.pick(others).url : rng.pick(['', null, 7, 'x']);
  }
}

/** A spoiled copy of a game: one to four edits. The original is left alone. */
export function spoiled(game: ArchiveGame, rng: Rng, others: readonly ArchiveGame[]): ArchiveGame {
  const g = structuredClone(game) as Loose;
  const edits = rng.between(1, 4);
  for (let i = 0; i < edits; i++) spoil(g, rng, others);
  return g;
}

/**
 * What a call did: the value it gave, or the error it threw, by its kind and its words. The
 * words count: where the page shows an error at all, it shows the browser's own text.
 */
export function outcome(f: () => unknown): { value: unknown } | { threw: string } {
  try {
    return { value: f() };
  } catch (e) {
    return {
      threw: e instanceof Error ? `${e.constructor.name}: ${e.message}` : `${typeof e}: ${String(e)}`,
    };
  }
}
