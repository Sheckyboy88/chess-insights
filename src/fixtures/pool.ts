// The pool of legal games, read from the data file that tools/build-pool.ts writes.
// The generator cuts every synthetic game from one of these.

import { Board } from './board.ts';
import { BOOK } from './book.ts';
import { POOL_DATA } from './pool.data.ts';
import { tcnMoves, type TcnMove } from './tcn.ts';

/** How a pool game ends when it is played to its last move. */
export type PoolEnd =
  /** White mates. */
  | 'W'
  /** Black mates. */
  | 'B'
  /** Threefold repetition. */
  | 'R'
  /** Stalemate. */
  | 'S'
  /** Insufficient material. */
  | 'I'
  /** The fifty-move rule. */
  | 'F';

export interface Skeleton {
  id: number;
  /** Index of the opening line in the book, or -1 for a Chess960 game. */
  o: number;
  end: PoolEnd;
  /** The ply from which one side plays badly, or -1. Before it the game is roughly level. */
  collapse: number;
  san: string[];
  /** Two characters per ply. Castling is written as the king's two-square move. */
  tcn: string;
  plies: number;
  /** Number of moves: half the plies, rounded up. */
  moves: number;
  /** The start position, for Chess960 games only. */
  fen?: string;
}

export interface Pool {
  all: Skeleton[];
  /** The games of each book line. */
  byLine: Skeleton[][];
  chess960: Skeleton[];
}

let pool: Pool | undefined;

export function loadPool(): Pool {
  if (pool) return pool;
  const all: Skeleton[] = [];
  const byLine: Skeleton[][] = BOOK.map(() => []);
  const chess960: Skeleton[] = [];
  for (const entry of POOL_DATA) {
    const [o, end, collapse, san, tcn, fen] = entry.split(';');
    const moves = san.split(' ');
    const s: Skeleton = {
      id: all.length,
      o: +o,
      end: end as PoolEnd,
      collapse: +collapse,
      san: moves,
      tcn,
      plies: moves.length,
      moves: Math.ceil(moves.length / 2),
      ...(fen ? { fen } : {}),
    };
    all.push(s);
    if (s.o >= 0) byLine[s.o].push(s);
    else chess960.push(s);
  }
  pool = { all, byLine, chess960 };
  return pool;
}

const parsed = new Map<number, TcnMove[]>();
/** A pool game's moves as squares. */
export function movesOf(s: Skeleton): TcnMove[] {
  let m = parsed.get(s.id);
  if (!m) parsed.set(s.id, (m = tcnMoves(s.tcn)));
  return m;
}

/** The position after `plies` plies of a pool game. */
export function boardAfter(s: Skeleton, plies: number): Board {
  const b = new Board(s.fen);
  const m = movesOf(s);
  for (let i = 0; i < plies; i++) b.move(m[i]);
  return b;
}

export interface Trace {
  /** Material after each ply, White's minus Black's, in pawns. Index 0 is the start. */
  material: Int8Array;
  /** 1 where White has only a king left after that ply. */
  bareW: Uint8Array;
  bareB: Uint8Array;
}

const traces = new Map<number, Trace>();
/** What the generator needs to know about every position of a pool game. */
export function traceOf(s: Skeleton): Trace {
  let t = traces.get(s.id);
  if (t) return t;
  const b = new Board(s.fen);
  const m = movesOf(s);
  t = {
    material: new Int8Array(s.plies + 1),
    bareW: new Uint8Array(s.plies + 1),
    bareB: new Uint8Array(s.plies + 1),
  };
  for (let i = 0; ; i++) {
    t.material[i] = b.material();
    t.bareW[i] = b.bare(true) ? 1 : 0;
    t.bareB[i] = b.bare(false) ? 1 : 0;
    if (i === s.plies) break;
    b.move(m[i]);
  }
  traces.set(s.id, t);
  return t;
}
