// The pool is the only place the fixtures' moves come from, and the generator trusts it.
// These tests replay every pool game with a real chess library and hold the pool to
// everything the generator assumes about it.

import { Chess } from 'chess.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { checkMoves, fixCastle, tcnDecode } from '../../../src/core/index.ts';
import { Board, START_FEN } from '../../../src/fixtures/board.ts';
import { BOOK, LONGEST_AT_LEAST } from '../../../src/fixtures/book.ts';
import { BAND_PLIES, bandOfPlies } from '../../../src/fixtures/career.ts';
import { boardAfter, loadPool, movesOf, traceOf } from '../../../src/fixtures/pool.ts';

const pool = loadPool();
const VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

/** What went wrong, by kind. One replay of every game fills these, and each test reads its own. */
const wrong = {
  illegal: [] as string[],
  overEarly: [] as string[],
  drawnEarly: [] as string[],
  ending: [] as string[],
  uci: [] as string[],
  board: [] as string[],
  trace: [] as string[],
};

beforeAll(() => {
  for (const s of pool.all) {
    const chess = new Chess(s.fen ?? START_FEN);
    const board = new Board(s.fen);
    const moves = movesOf(s);
    const uci = fixCastle(tcnDecode(s.tcn), s.san);
    const trace = traceOf(s);
    if (board.fen() !== chess.fen()) wrong.board.push(`game ${s.id} at the start`);
    for (let i = 0; i <= s.plies; i++) {
      let material = 0;
      let whiteMen = 0;
      let blackMen = 0;
      for (const row of chess.board())
        for (const p of row)
          if (p && p.type !== 'k') {
            material += p.color === 'w' ? VALUE[p.type] : -VALUE[p.type];
            if (p.color === 'w') whiteMen++;
            else blackMen++;
          }
      if (
        trace.material[i] !== material ||
        (trace.bareW[i] === 1) !== (whiteMen === 0) ||
        (trace.bareB[i] === 1) !== (blackMen === 0)
      )
        wrong.trace.push(`game ${s.id} after ply ${i}`);
      if (i === s.plies) break;
      if (chess.isGameOver()) wrong.overEarly.push(`game ${s.id} is over before ply ${i}`);
      let m;
      try {
        m = chess.move(s.san[i]);
      } catch {
        wrong.illegal.push(`game ${s.id} ply ${i}: ${s.san[i]}`);
        break;
      }
      if (m.san !== s.san[i]) wrong.illegal.push(`game ${s.id} ply ${i}: ${s.san[i]} is written ${m.san}`);
      if (uci?.[i] !== m.from + m.to + (m.promotion ?? '')) wrong.uci.push(`game ${s.id} ply ${i}`);
      board.move(moves[i]);
      if (board.fen() !== chess.fen())
        wrong.board.push(
          `game ${s.id} after ply ${i + 1} (${s.san[i]}): ${board.fen()} is not ${chess.fen()}`,
        );
      // A cut game must be one that could still be going.
      if (i < s.plies - 1 && (chess.isDraw() || chess.isThreefoldRepetition()))
        wrong.drawnEarly.push(`game ${s.id} after ply ${i + 1}`);
    }
    const mate = chess.isCheckmate();
    const ok =
      s.end === 'W' || s.end === 'B'
        ? // The side to move has been mated, so the other side won.
          mate && chess.turn() === (s.end === 'W' ? 'b' : 'w')
        : !mate &&
          (s.end === 'R'
            ? chess.isThreefoldRepetition()
            : s.end === 'S'
              ? chess.isStalemate()
              : s.end === 'I'
                ? chess.isInsufficientMaterial()
                : chess.isDrawByFiftyMoves());
    if (!ok) wrong.ending.push(`game ${s.id} is labelled ${s.end}`);
  }
});

describe('the pool of legal games', () => {
  it('holds a few hundred games and every book line has some', () => {
    expect(pool.all.length).toBeGreaterThan(500);
    expect(pool.byLine).toHaveLength(BOOK.length);
    for (const games of pool.byLine) expect(games.length).toBeGreaterThanOrEqual(5);
    expect(pool.chess960.length).toBeGreaterThanOrEqual(4);
  });

  it('every move of every game is legal, and written as a chess library writes it', () => {
    expect(wrong.illegal).toEqual([]);
  });

  it('no game is over before its last move', () => {
    expect(wrong.overEarly).toEqual([]);
  });

  it('no game is a draw by repetition, stalemate or the fifty-move rule before its last move', () => {
    expect(wrong.drawnEarly).toEqual([]);
  });

  it('every game ends the way its label says: mate for that side, or that kind of draw', () => {
    expect(wrong.ending).toEqual([]);
  });

  it("the stored move codes say the same as the moves, by the site's own check and by the library", () => {
    for (const s of pool.all) {
      expect(s.tcn.length, `game ${s.id}`).toBe(s.plies * 2);
      expect(checkMoves(fixCastle(tcnDecode(s.tcn), s.san), s.san), `game ${s.id}`).toBe(true);
    }
    expect(wrong.uci).toEqual([]);
  });

  it('our small board reaches the same position as the chess library after every ply', () => {
    expect(wrong.board).toEqual([]);
    const s = pool.all[0];
    const chess = new Chess();
    for (const san of s.san) chess.move(san);
    expect(boardAfter(s, s.plies).fen()).toBe(chess.fen());
  });

  it('the material trace agrees with the pieces on the board after every ply', () => {
    expect(wrong.trace).toEqual([]);
  });

  it('every game of a line opens with that line', () => {
    BOOK.forEach((line, o) => {
      const book = line.moves.split(' ');
      for (const s of pool.byLine[o]) expect(s.san.slice(0, book.length), `game ${s.id}`).toEqual(book);
    });
  });

  it('every line can be cut to any length the generator may ask for', () => {
    BOOK.forEach((line, o) => {
      const longest = pool.byLine[o].reduce((a, s) => Math.max(a, s.plies), 0);
      expect(longest, line.slug).toBeGreaterThanOrEqual(LONGEST_AT_LEAST);
      // The longest band starts at 121 plies and a cut stops before the last move.
      expect(longest - 1, line.slug).toBeGreaterThanOrEqual(BAND_PLIES[4][0]);
      // The shortest cut must leave the book behind.
      expect(line.moves.split(' ').length + 2, line.slug).toBeLessThanOrEqual(BAND_PLIES[0][1]);
    });
  });

  it('much played lines have a mate for either side in every length band', () => {
    BOOK.forEach((line, o) => {
      if (line.pop < 3) return;
      for (const end of ['W', 'B'] as const)
        for (let band = 0; band < 5; band++)
          expect(
            pool.byLine[o].some((s) => s.end === end && bandOfPlies(s.plies) === band),
            `${line.slug}: ${end} mates in band ${band}`,
          ).toBe(true);
    });
  });

  it('the collapse ply, where a side starts to play badly, lies inside the game', () => {
    for (const s of pool.all) {
      expect(s.collapse).toBeGreaterThanOrEqual(-1);
      expect(s.collapse).toBeLessThan(s.plies);
    }
  });

  it('holds every ending the generator can ask for', () => {
    expect([...new Set(pool.all.map((s) => s.end))].sort()).toEqual(['B', 'F', 'I', 'R', 'S', 'W']);
  });

  it('Chess960 games start from another position and never castle', () => {
    for (const s of pool.chess960) {
      expect(s.fen).toBeDefined();
      expect(s.fen).not.toBe(START_FEN);
      expect(s.san.some((m) => m.startsWith('O-O'))).toBe(false);
    }
  });
});
