// What the engine check needs besides the engine.

import { describe, expect, it } from 'vitest';
import {
  BLUNDER_DROP,
  blunders,
  checkMoves,
  fixCastle,
  infoScore,
  sanDest,
  tcnDecode,
  wc,
  whiteView,
} from '../../../src/core/engine-math.ts';

describe("chess.com's move code", () => {
  it('is two characters a move: the square left and the square reached', () => {
    // a1 is "a", h1 is "h", a2 is "i", and so on up the board: e2 is "m", e4 is "C".
    expect(tcnDecode('mC')).toEqual(['e2e4']);
    expect(tcnDecode('mC0Kgv5Q')).toEqual(['e2e4', 'e7e5', 'g1f3', 'b8c6']);
    // The last two squares of the board are "!" and "?": g8 to f6.
    expect(tcnDecode('!T')).toEqual(['g8f6']);
  });

  it('writes a promotion as the piece and the direction', () => {
    // After the 64 squares come four pieces of three characters each: queen, knight, rook,
    // bishop. Within a piece the three are a capture towards the a-file, straight on, and a
    // capture towards the h-file. From b7 ("X"):
    expect(tcnDecode('X{')).toEqual(['b7a8q']);
    expect(tcnDecode('X~')).toEqual(['b7b8q']);
    expect(tcnDecode('X}')).toEqual(['b7c8q']);
    expect(tcnDecode('X(')).toEqual(['b7a8n']);
    expect(tcnDecode('X^')).toEqual(['b7b8n']);
    expect(tcnDecode('X)')).toEqual(['b7c8n']);
    expect(tcnDecode('X_')).toEqual(['b7b8r']);
    expect(tcnDecode('X#')).toEqual(['b7b8b']);
    // Black promotes downwards, from the second rank.
    expect(tcnDecode('j~')).toEqual(['b2b1q']);
    expect(tcnDecode('j}')).toEqual(['b2c1q']);
  });

  it('is refused when a character is not in the alphabet', () => {
    expect(tcnDecode('m ')).toBeNull();
    expect(tcnDecode('é4')).toBeNull();
    // A promotion code cannot be the square a move starts from.
    expect(tcnDecode('{a')).toBeNull();
  });

  it('ignores a last character that has no partner, and reads nothing from nothing', () => {
    expect(tcnDecode('mC0')).toEqual(['e2e4']);
    expect(tcnDecode('')).toEqual([]);
  });
});

describe('the square a move lands on', () => {
  it.each([
    ['e4', true, 'e4'],
    ['Nf3', true, 'f3'],
    ['Nbd7', false, 'd7'],
    ['R1e2', true, 'e2'],
    ['Qh4xe1+', false, 'e1'],
    ['exd8=Q#', true, 'd8'],
    ['O-O', true, 'g1'],
    ['O-O', false, 'g8'],
    ['O-O-O', true, 'c1'],
    ['O-O-O+', false, 'c8'],
    ['--', true, ''],
  ])('%s (white: %s) lands on %s', (san, white, square) => {
    expect(sanDest(san, white)).toBe(square);
  });
});

describe('castling in daily games', () => {
  it('is written king-takes-rook, and is put right for the engine', () => {
    const san = ['e4', 'e5', 'O-O', 'O-O-O'];
    const uci = ['e2e4', 'e7e5', 'e1h1', 'e8a8'];
    expect(fixCastle(uci, san)).toEqual(['e2e4', 'e7e5', 'e1g1', 'e8c8']);
    // The list that was handed in is not changed.
    expect(uci[2]).toBe('e1h1');
  });

  it('puts right only the moves it was given, when the game holds more', () => {
    // One move decoded, and the game's next move is castling: there is nothing there to put right.
    expect(fixCastle(['e2e4'], ['e4', 'O-O'])).toEqual(['e2e4']);
    expect(fixCastle([], ['O-O-O'])).toEqual([]);
  });

  it('leaves a list alone when there is no castling in it, and passes nothing on as nothing', () => {
    expect(fixCastle(['e2e4', 'e7e5'], ['e4', 'e5'])).toEqual(['e2e4', 'e7e5']);
    expect(fixCastle(null, ['e4'])).toBeNull();
  });
});

describe('checking the decoded moves against the game', () => {
  it('passes when every move lands where the game says', () => {
    expect(checkMoves(['e2e4', 'e7e5', 'e1g1'], ['e4', 'e5', 'O-O'])).toBe(true);
  });

  it('fails on a wrong square, a different number of moves, or no moves', () => {
    expect(checkMoves(['e2e4', 'e7e6'], ['e4', 'e5'])).toBe(false);
    expect(checkMoves(['e2e4'], ['e4', 'e5'])).toBe(false);
    expect(checkMoves(null, [])).toBe(false);
    // King-takes-rook castling fails until it has been put right.
    expect(checkMoves(['e1h1'], ['O-O'])).toBe(false);
  });
});

describe('winning chances', () => {
  it('run from -1 to +1, with an even position at 0', () => {
    expect(wc(0)).toBe(0);
    expect(wc(100)).toBeCloseTo(0.182, 3);
    expect(wc(200)).toBeCloseTo(0.3524, 3);
    expect(wc(-200)).toBeCloseTo(-0.3524, 3);
    expect(wc(600)).toBeCloseTo(0.802, 3);
  });

  it('stop growing at ten pawns', () => {
    expect(wc(1000)).toBeCloseTo(0.9509, 3);
    expect(wc(9990)).toBe(wc(1000));
    expect(wc(-9990)).toBe(wc(-1000));
  });
});

describe('judging the moves of a game', () => {
  it("looks at White's moves from White's side", () => {
    // Evaluations after 0, 1, 2, 3 and 4 plies, from White's view. White's second move drops three pawns.
    const r = blunders([20, 30, 250, -50, -40], 'w', [295, 290, 280, 270], 300);
    expect(r.moves.map((m) => [m.i, m.before, m.after, m.left])).toEqual([
      [0, 20, 30, 300],
      [2, 250, -50, 295],
    ]);
    expect(r.moves[1].drop).toBeCloseTo(wc(250) - wc(-50), 10);
    expect(r.blunders.map((m) => m.i)).toEqual([2]);
    expect(r.winning).toBe(true);
  });

  it("looks at Black's moves from Black's side", () => {
    // Black is three pawns up after White's first move and throws it away.
    const r = blunders([0, -300, 100, 90], 'b', [299, 298, 297], 300);
    expect(r.moves.map((m) => [m.i, m.before, m.after, m.left])).toEqual([[1, 300, -100, 300]]);
    expect(r.blunders).toHaveLength(1);
    expect(r.winning).toBe(true);
  });

  it('takes the time before a move from the clock after the move before it, and from the start for the first', () => {
    const r = blunders([0, 0, 0, 0, 0, 0, 0], 'b', [290, 280, 270, 260, 250, 240], 300);
    // Black's moves are plies 1, 3 and 5. Before ply 3, Black's clock was the reading after ply 1.
    expect(r.moves.map((m) => m.left)).toEqual([300, 280, 260]);
  });

  it('falls back on the starting time where a clock is missing', () => {
    const r = blunders([0, 0, 0, 0, 0], 'w', [], 600);
    expect(r.moves.map((m) => m.left)).toEqual([600, 600]);
  });

  it('calls a move a blunder from a drop of 0.3 in winning chances', () => {
    expect(BLUNDER_DROP).toBe(0.3);
    // Even to two pawns down is a drop of about 0.35. Even to a pawn and a half down is about 0.27.
    expect(blunders([0, -200], 'w', [], 300).blunders).toHaveLength(1);
    expect(blunders([0, -150], 'w', [], 300).blunders).toHaveLength(0);
  });

  it('says the player was winning only from two pawns up, before a move of their own', () => {
    expect(blunders([199, 199, 199], 'w', [], 300).winning).toBe(false);
    expect(blunders([200, 200, 200], 'w', [], 300).winning).toBe(true);
    // Two pawns up for White is not winning for Black.
    expect(blunders([200, 200, 200], 'b', [], 300).winning).toBe(false);
  });

  it('judges no move when there is nothing after it', () => {
    expect(blunders([0], 'w', [], 300)).toEqual({ moves: [], winning: false, blunders: [] });
    expect(blunders([0, 10], 'b', [], 300).moves).toEqual([]);
  });
});

describe("the engine's lines", () => {
  it('give a score in centipawns', () => {
    expect(infoScore('info depth 12 seldepth 17 multipv 1 score cp 34 nodes 9000 pv e2e4')).toBe(34);
    expect(infoScore('info depth 12 score cp -215 upperbound nodes 1')).toBe(-215);
  });

  it('give a mate as a large number that shrinks as the mate gets longer', () => {
    expect(infoScore('info depth 12 score mate 1 pv h5f7')).toBe(9990);
    expect(infoScore('info depth 12 score mate 5 pv h5f7')).toBe(9950);
    expect(infoScore('info depth 12 score mate -1')).toBe(-9990);
    expect(infoScore('info depth 12 score mate -3')).toBe(-9970);
    // Mated on the board: no move to make.
    expect(infoScore('info depth 0 score mate 0')).toBe(-10000);
  });

  it('give nothing when a line has no score', () => {
    expect(infoScore('info depth 6 currmove e2e4 currmovenumber 1')).toBeUndefined();
    expect(infoScore('info string NNUE evaluation using nn.nnue')).toBeUndefined();
    expect(infoScore('bestmove e2e4 ponder e7e5')).toBeUndefined();
    expect(infoScore('info depth 3 score lowerbound')).toBeUndefined();
    // A score counts only as a word of its own, in a line that reports a search.
    expect(infoScore('bestmove e2e4 score cp 12')).toBeUndefined();
    expect(infoScore('info depth 3 hashscore cp 12')).toBeUndefined();
  });

  it("are from the side to move, and are turned to White's view", () => {
    expect(whiteView(34, 0)).toBe(34);
    expect(whiteView(34, 1)).toBe(-34);
    expect(whiteView(-9990, 7)).toBe(9990);
    expect(whiteView(20000, 2)).toBe(10000);
    expect(whiteView(-20000, 2)).toBe(-10000);
  });
});
