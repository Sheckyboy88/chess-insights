// An archive written by hand to be awkward: games with fields missing, result codes the site
// does not know, clocks with holes, a duplicate, a game that is not the player's, lengths that
// sit on the edges of the length bands and gaps that sit on the edge of a sitting.
// Real archives have all of these somewhere. The careers the generator writes have none.

import type { ArchiveGame } from '../core/types.ts';
import { BOOK } from './book.ts';
import type { SimGame, Termination, TimeClass } from './career.ts';
import type { WrittenArchive } from './mock-api.ts';
import { loadPool, type Skeleton } from './pool.ts';
import { monthKey, renderGame, type RenderOptions } from './render.ts';

/** More than 25 characters, so it cannot be a chess.com username. */
export const AWKWARD_USER = 'synthetic-awkward-archive-1';
export const AWKWARD_USERNAME = 'Synthetic-Awkward-Archive-1';

interface Spec {
  /** A note on what is awkward about the game. */
  what: string;
  line?: number;
  plies?: number;
  /** Play the pool game to its end, whatever its length. */
  whole?: 'W' | 'B' | 'R';
  color?: 'w' | 'b';
  result?: 0 | 0.5 | 1;
  termination?: Termination;
  timeClass?: TimeClass;
  timeControl?: string;
  /** Seconds between the end of the game before and the start of this one. */
  gap?: number;
  /** How long a daily game lasts, in days. */
  days?: number;
  rated?: boolean;
  rating?: number;
  opponent?: string;
  named?: boolean;
  /** Changes made to the game after it is written. */
  edit?: (g: ArchiveGame) => void;
  /** File a second copy of the game in the month before. */
  twice?: boolean;
}

const stripClocks = (pgn: string, keep: (ply: number) => boolean): string => {
  let ply = -1;
  return pgn.replace(/(\d+\.(?:\.\.)? \S+) \{\[%clk [^\]]*\]\}/g, (all: string, move: string) => {
    ply++;
    return keep(ply) ? all : move;
  });
};
const dropTag = (pgn: string, name: string): string =>
  pgn.replace(new RegExp(`\\[${name} "[^"]*"\\]\\n`), '');
const edit = {
  pgn: (f: (pgn: string) => string) => (g: ArchiveGame) => {
    g.pgn = f(g.pgn!);
  },
};

const SPECS: Spec[] = [
  // ----- a first sitting: gaps on the edge of the 30-minute rule -----
  { what: 'an ordinary win, to start a sitting', result: 1, termination: 'resigned' },
  { what: 'starts exactly 30 minutes after the last ended: the same sitting', gap: 1800, result: 0 },
  {
    what: 'starts 30 minutes and a second after: a new sitting',
    gap: 1801,
    result: 0,
    termination: 'timeout',
  },
  { what: 'second loss in a row', gap: 20, result: 0, termination: 'checkmated', whole: 'W', color: 'b' },
  { what: 'after two losses', gap: 15, result: 0.5, termination: 'agreed' },
  { what: 'after a draw', gap: 15, result: 1, termination: 'timeout' },
  { what: 'after a win', gap: 15, result: 0, termination: 'abandoned' },
  { what: 'sixth game of the sitting', gap: 15, result: 0, termination: 'resigned' },
  { what: 'seventh game: two losses in a row before it', gap: 15, result: 0, termination: 'resigned' },
  {
    what: 'eighth game: three losses in a row before it',
    gap: 15,
    result: 1,
    termination: 'checkmated',
    whole: 'W',
    color: 'w',
  },

  // ----- lengths on the edges of the bands: 20, 21, 30, 31, 40, 41, 60 and 61 moves -----
  { what: '20 moves exactly (40 plies)', gap: 7200, plies: 40, line: 0, result: 1 },
  { what: '20 moves, White moved last (39 plies)', gap: 60, plies: 39, line: 0, result: 0 },
  { what: '21 moves (41 plies)', gap: 60, plies: 41, line: 0, result: 1 },
  { what: '30 moves (60 plies)', gap: 60, plies: 60, line: 1, result: 0 },
  { what: '31 moves (61 plies)', gap: 60, plies: 61, line: 1, result: 1 },
  { what: '40 moves (80 plies)', gap: 60, plies: 80, line: 3, result: 0 },
  { what: '41 moves (81 plies)', gap: 60, plies: 81, line: 3, result: 1 },
  { what: '60 moves (120 plies)', gap: 60, plies: 120, line: 0, result: 0.5, termination: 'agreed' },
  { what: '61 moves (121 plies)', gap: 60, plies: 121, line: 0, result: 1 },
  { what: 'fewer than 8 moves: too short for the engine check', gap: 60, plies: 14, line: 6, result: 0 },
  { what: 'exactly 8 moves: just long enough for it', gap: 60, plies: 16, line: 6, result: 0 },
  { what: 'under 10 moves: no clock reading at move 10', gap: 60, plies: 18, line: 6, result: 0 },
  { what: 'exactly 10 moves each', gap: 60, plies: 20, line: 6, result: 0, color: 'b' },

  // ----- time controls that tie, so that "the most played" depends on how ties fall -----
  { what: 'rapid 600', gap: 90000, timeClass: 'rapid', timeControl: '600', result: 1 },
  { what: 'rapid 600', gap: 30, timeClass: 'rapid', timeControl: '600', result: 0 },
  { what: 'rapid 900+10', gap: 30, timeClass: 'rapid', timeControl: '900+10', result: 1 },
  { what: 'rapid 900+10', gap: 30, timeClass: 'rapid', timeControl: '900+10', result: 0 },
  { what: 'bullet 60', gap: 30, timeClass: 'bullet', timeControl: '60', result: 1, plies: 50 },
  { what: 'bullet 60+1', gap: 30, timeClass: 'bullet', timeControl: '60+1', result: 0, plies: 50 },
  { what: 'blitz 180+2', gap: 30, timeControl: '180+2', result: 1 },
  { what: 'blitz 180+2', gap: 30, timeControl: '180+2', result: 0, termination: 'timeout' },
  {
    what: 'a control chess.com does not offer: ten seconds',
    gap: 30,
    timeControl: '10',
    timeClass: 'bullet',
    plies: 30,
  },
  { what: 'a control with a fraction in it', gap: 30, timeControl: '150', result: 1 },

  // ----- fields missing, or not what the site expects -----
  { what: 'no PGN at all', gap: 90000, result: 0, termination: 'timeout', edit: (g) => delete g.pgn },
  { what: 'no PGN, and a win', gap: 30, result: 1, termination: 'timeout', edit: (g) => delete g.pgn },
  {
    what: 'no start time in the PGN: the sitting rule falls back on the end time',
    gap: 30,
    edit: edit.pgn((p) => dropTag(dropTag(p, 'UTCDate'), 'UTCTime')),
  },
  { what: 'no eco field: the opening comes from the PGN tag', gap: 30, edit: (g) => delete g.eco },
  {
    what: 'no opening named anywhere',
    gap: 30,
    named: false,
  },
  {
    what: 'an eco field that is not an opening address, and no tag',
    gap: 30,
    named: false,
    edit: (g) => {
      g.eco = 'https://www.chess.com/explorer';
    },
  },
  {
    what: 'an opening name with characters that mean something in HTML',
    gap: 30,
    edit: (g) => {
      g.eco = 'https://www.chess.com/openings/Kings-<i>Gambit</i>-&-"Friends"';
    },
  },
  { what: 'no clocks anywhere', gap: 30, result: 0, edit: edit.pgn((p) => stripClocks(p, () => false)) },
  {
    what: "no clocks on the player's own moves",
    gap: 30,
    result: 0,
    color: 'w',
    edit: edit.pgn((p) => stripClocks(p, (ply) => ply % 2 === 1)),
  },
  {
    what: 'clocks stop after move 12',
    gap: 30,
    result: 1,
    edit: edit.pgn((p) => stripClocks(p, (ply) => ply < 24)),
  },
  {
    what: 'clocks only from move 15 on',
    gap: 30,
    result: 0,
    edit: edit.pgn((p) => stripClocks(p, (ply) => ply >= 28)),
  },
  {
    what: 'a result code the site has no name for',
    gap: 30,
    result: 0,
    edit: (g) => {
      const me = g.white!.username === AWKWARD_USERNAME ? g.white! : g.black!;
      me.result = 'lose';
    },
  },
  {
    what: 'another unknown result code, on a win',
    gap: 30,
    result: 1,
    edit: (g) => {
      const them = g.white!.username === AWKWARD_USERNAME ? g.black! : g.white!;
      them.result = 'bughousepartnerlose';
    },
  },
  { what: 'no rules field: taken for standard chess', gap: 30, edit: (g) => delete g.rules },
  {
    what: 'a variant: left out and counted',
    gap: 30,
    edit: (g) => {
      g.rules = 'chess960';
    },
  },
  {
    what: 'another variant',
    gap: 30,
    edit: (g) => {
      g.rules = 'crazyhouse';
    },
  },
  {
    what: "somebody else's game, filed here by mistake",
    gap: 30,
    edit: (g) => {
      g.white!.username = 'Somebody Else 1';
      g.black!.username = 'Somebody Else 2';
    },
  },
  {
    what: 'the username in capitals',
    gap: 30,
    edit: (g) => {
      const me = g.white!.username === AWKWARD_USERNAME ? g.white! : g.black!;
      me.username = AWKWARD_USERNAME.toUpperCase();
    },
  },
  {
    what: 'no White player object: the player is Black',
    gap: 30,
    color: 'b',
    result: 1,
    edit: (g) => delete g.white,
  },
  {
    what: 'aborted by the player',
    gap: 30,
    edit: (g) => {
      (g.white!.username === AWKWARD_USERNAME ? g.white! : g.black!).result = 'aborted';
    },
  },
  {
    what: 'aborted by the opponent',
    gap: 30,
    edit: (g) => {
      (g.white!.username === AWKWARD_USERNAME ? g.black! : g.white!).result = 'aborted';
    },
  },
  {
    what: 'ratings as text',
    gap: 30,
    edit: (g) => {
      g.white!.rating = String(g.white!.rating);
      g.black!.rating = String(g.black!.rating);
    },
  },
  {
    what: 'no rating for the player',
    gap: 30,
    edit: (g) => {
      delete (g.white!.username === AWKWARD_USERNAME ? g.white! : g.black!).rating;
    },
  },
  { what: 'no rated field', gap: 30, edit: (g) => delete g.rated },
  { what: 'unrated', gap: 30, rated: false },
  { what: 'no time class', gap: 30, edit: (g) => delete g.time_class },
  { what: 'no time control', gap: 30, edit: (g) => delete g.time_control },
  { what: 'no address: it can never be told from another game', gap: 30, edit: (g) => delete g.url },
  { what: 'a second game with no address: both are kept', gap: 30, edit: (g) => delete g.url },
  { what: 'filed in two months: counted once', gap: 30, result: 1, twice: true },
  {
    what: 'an opponent whose name means something in HTML',
    gap: 30,
    result: 0,
    opponent: '<b>Opp</b> & "Co"',
  },
  {
    what: 'annotations, glyphs and a comment in the moves',
    gap: 30,
    result: 0,
    edit: edit.pgn((p) =>
      p
        .replace('1. ', '{An opening comment.} 1. ')
        .replace(/ 2\.\.\. (\S+) /, ' 2... $1!? $6 ')
        .replace(/ 4\. (\S+) /, ' 4. $1?? {a comment with no clock} '),
    ),
  },
  {
    what: 'a game still marked unfinished',
    gap: 30,
    edit: edit.pgn((p) => p.replace(/ (1-0|0-1|1\/2-1\/2)\n$/, ' *\n')),
  },

  // ----- every ending, once more -----
  { what: 'stalemate', gap: 90000, result: 0.5, termination: 'stalemate' },
  { what: 'repetition', gap: 30, result: 0.5, termination: 'repetition', whole: 'R' },
  { what: 'insufficient material', gap: 30, result: 0.5, termination: 'insufficient' },
  { what: 'the fifty-move rule', gap: 30, result: 0.5, termination: '50move' },
  { what: 'time against insufficient material', gap: 30, result: 0.5, termination: 'timevsinsufficient' },

  // ----- the most recent live loss -----
  {
    what: 'a loss with no opponent object, at a control of its own: the engine check cannot say who won',
    gap: 30,
    color: 'w',
    result: 0,
    timeControl: '420',
    edit: (g) => delete g.black,
  },

  // ----- daily games -----
  { what: 'a daily game', gap: 90000, timeClass: 'daily', timeControl: '1/86400', result: 1 },
  {
    what: 'a daily game at three days a move, which ends in the month the tests call the present',
    gap: 30,
    timeClass: 'daily',
    timeControl: '1/259200',
    result: 0,
    days: 20,
  },
  { what: 'a daily control with no days in it', gap: 30, timeClass: 'daily', timeControl: '1/0', result: 0 },
  {
    what: 'a daily game with no end time: it sorts first, in 1970',
    gap: 30,
    timeClass: 'daily',
    timeControl: '1/86400',
    edit: (g) => delete g.end_time,
  },
];

/**
 * Friday 13 November 2026, 19:00 UTC: the first game starts here. The tests set the clock a
 * month later, so the archive has two finished months and one game in the current month.
 */
const FIRST = Date.UTC(2026, 10, 13, 19, 0, 0) / 1000;

const written = new Map<string, { archive: WrittenArchive; games: ArchiveGame[] }>();

/** The archive, written once for each address the API is served at. */
export const awkwardArchive = (api: string): WrittenArchive => write(api).archive;

/** The archive's games in the order of `awkwardNotes`, each once. */
export const awkwardGames = (api: string): ArchiveGame[] => write(api).games;

function write(api: string): { archive: WrittenArchive; games: ArchiveGame[] } {
  const kept = written.get(api);
  if (kept) return kept;
  const pool = loadPool();
  const o: RenderOptions = {
    api,
    shift: 0,
    user: AWKWARD_USER,
    username: AWKWARD_USERNAME,
    naming: 'fixture',
  };
  const months = new Map<string, ArchiveGame[]>();
  const inOrder: ArchiveGame[] = [];
  const file = (ym: string, g: ArchiveGame): void => {
    const list = months.get(ym);
    if (list) list.push(g);
    else months.set(ym, [g]);
  };
  let t = FIRST;
  let rating = 1200;
  SPECS.forEach((s, i) => {
    const line = s.line ?? (i * 7) % BOOK.length;
    const games = pool.byLine[line];
    const color = s.color ?? (i % 2 ? 'b' : 'w');
    const result = s.result ?? (i % 3 === 0 ? 1 : 0);
    let skeleton: Skeleton;
    let plies: number;
    if (s.whole) {
      skeleton = pool.all.find((x) => x.end === s.whole && x.plies < 110 && x.o >= 0)!;
      plies = skeleton.plies;
    } else {
      // The line's longest game, cut to the length asked for.
      skeleton = games.reduce((a, x) => (x.plies > a.plies ? x : a));
      plies = s.plies ?? 44 + ((i * 11) % 50);
    }
    const termination: Termination = s.termination ?? (result === 0.5 ? 'agreed' : 'resigned');
    if (termination === 'timeout') {
      // The flag falls on the loser's own move.
      const loser = (result === 1) === (color === 'w') ? 'b' : 'w';
      if ((plies % 2 === 0) !== (loser === 'w')) plies++;
    }
    const timeClass = s.timeClass ?? 'blitz';
    const start = t + (s.gap ?? 30);
    const duration = timeClass === 'daily' ? (s.days ?? 5) * 86400 + i * 3600 : 300 + ((i * 53) % 400);
    const end = start + duration;
    t = timeClass === 'daily' ? start + 600 : end;
    rating += result === 1 ? 8 : result === 0 ? -8 : 0;
    const game: SimGame = {
      index: i,
      id: (timeClass === 'daily' ? 810_000_000_000_000 : 910_000_000_000_000) + i,
      rules: 'chess',
      timeClass,
      timeControl: s.timeControl ?? '300',
      rated: s.rated ?? true,
      color,
      start,
      end,
      result,
      termination,
      skeleton: skeleton.id,
      plies,
      line: skeleton.o,
      named: s.named ?? true,
      opponent: { name: s.opponent ?? `Awkward Opponent ${i + 1}`, ratingAfter: 1190 + ((i * 37) % 60) },
      ratingAfter: s.rating ?? rating,
      clockSeed: `awkward:${i}`,
      useW: 1,
      useB: 1,
    };
    const g = renderGame(game, o);
    s.edit?.(g);
    inOrder.push(g);
    file(monthKey(end), g);
    if (s.twice) {
      const d = new Date(end * 1000);
      file(monthKey(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 15) / 1000), g);
    }
  });
  const archive: WrittenArchive = {
    profile: {
      player_id: 900_999_001,
      '@id': `${api}/player/${AWKWARD_USER}`,
      // Not a chess.com address, so the report must not link to it.
      url: 'https://example.com/member/someone',
      username: AWKWARD_USER,
      name: 'A <Name> & Co',
      title: 'NM',
      // Not https, so the report must not load it.
      avatar: 'http://images.example.com/avatar.png',
      joined: FIRST - 400 * 86400,
      status: 'premium',
    },
    months,
  };
  const out = { archive, games: inOrder };
  written.set(api, out);
  return out;
}

/** What each game of the awkward archive is there for, in the order they were written. */
export const awkwardNotes = (): string[] => SPECS.map((s) => s.what);
