// The rules of chess: which moves are legal, how a move is written, and how a game stood when it
// ended. Three referees that share none of the module's code say what is right: the published
// counts of every line of play from five positions, a chess library on random games, and the
// fixtures' pool of games, which that library wrote. The rest is worked out by hand.

import { Chess } from 'chess.js';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  type Move,
  movesOfTcn,
  Position,
  replaySan,
  replayTcn,
  START_FEN,
  tcnOf,
  uciOf,
} from '../../../src/core/chess.ts';
import { tcnDecode } from '../../../src/core/engine-math.ts';
import { Board } from '../../../src/fixtures/board.ts';
import { loadPool, movesOf, traceOf } from '../../../src/fixtures/pool.ts';
import { makeRng } from '../../../src/fixtures/prng.ts';
import { squareIndex, squareName, tcnEncode, tcnMove, tcnMoves } from '../../../src/fixtures/tcn.ts';

const KIWIPETE = 'r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1';
/** Both sides can castle both ways, and nothing else is on the board. */
const CASTLES = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';

/** A position that must be readable. */
function at(fen: string): Position {
  const pos = Position.fromFen(fen);
  if (!pos) throw new Error(`not a position: ${fen}`);
  return pos;
}

/** "e2e4" or "e7e8q" as a move, by the fixtures' numbering of the squares. */
function mv(uci: string): Move {
  const m: Move = { from: squareIndex(uci.slice(0, 2)), to: squareIndex(uci.slice(2, 4)) };
  if (uci[4]) m.promo = uci[4] as Move['promo'];
  return m;
}

/** The legal moves as SAN, in alphabetical order. */
const sans = (pos: Position): string[] =>
  pos
    .legalMoves()
    .map((m) => pos.san(m))
    .sort();

/** Play moves written as SAN. Each must be readable. */
function play(pos: Position, moves: string): Position {
  for (const san of moves.split(' ')) {
    const m = pos.fromSan(san);
    if (!m) throw new Error(`${san} is not a move at ${pos.fen()}`);
    pos.play(m);
  }
  return pos;
}

/** A replay that must have worked. */
function ok<T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> {
  if (!r.ok) throw new Error(`the replay stopped: ${JSON.stringify(r)}`);
  return r as Extract<T, { ok: true }>;
}

describe('counting every line of play', () => {
  function perft(pos: Position, depth: number): number {
    const moves = pos.legalMoves();
    if (depth === 1) return moves.length;
    let n = 0;
    for (const m of moves) {
      const next = pos.clone();
      next.play(m);
      n += perft(next, depth - 1);
    }
    return n;
  }

  // The published counts ("perft results") for the start and for four positions chosen to be
  // hard: castling with pieces attacking the squares between, en passant along a rank the king
  // stands on, promotions by capture, and checks that only some moves answer.
  it.each([
    ['the start', START_FEN, [20, 400, 8902, 197281]],
    ['"Kiwipete"', KIWIPETE, [48, 2039, 97862]],
    [
      'the rook ending with a pawn pinned along its rank',
      '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1',
      [14, 191, 2812, 43238],
    ],
    [
      'the position with a king in check and pawns about to promote',
      'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1',
      [6, 264, 9467],
    ],
    [
      'the position with a pawn on the seventh beside a king',
      'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8',
      [44, 1486, 62379],
    ],
  ])('%s has the published number of lines at every depth', (_name, fen, counts) => {
    const pos = at(fen);
    expect(counts.map((_, i) => perft(pos, i + 1))).toEqual(counts);
    // Counting changed nothing.
    expect(pos.fen()).toBe(fen);
  });
});

describe('against a chess library, on random games', () => {
  // The start, the five positions above and one more from the same list, and positions made to
  // bring about what random play from the start seldom reaches in a few moves: promotions of
  // every kind, en passant, many pieces of one kind that can reach one square, and bare endings.
  const STARTS = [
    START_FEN,
    KIWIPETE,
    '8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1',
    'r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1',
    'r2q1rk1/pP1p2pp/Q4n2/bbp1p3/Np6/1B3NBn/pPPP1PPP/R3K2R b KQ - 0 1',
    'rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8',
    'r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10',
    'rn2k1nr/1P4P1/8/8/8/8/1p4p1/RN2K1NR w KQkq - 0 1',
    '4k3/p1p1p1p1/8/1P1P1P1P/1p1p1p1p/8/P1P1P1P1/4K3 w - - 0 1',
    'rnbqkbnr/ppp1pppp/8/8/3pP3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 2',
    '8/8/8/8/k3p2Q/8/3P4/3K4 w - - 0 1',
    '8/8/8/3k4/8/8/8/KQ6 w - - 0 1',
    '8/8/3k4/8/2b5/8/1BN5/K7 w - - 0 1',
    '7k/8/2N1N3/1N3N2/8/1N3N2/2N1N3/K7 w - - 0 1',
    '7k/8/8/1Q1Q4/8/1Q1Q4/8/K7 w - - 0 1',
    '4k3/8/8/R6R/8/8/8/R3K2R w KQ - 0 1',
    '4k3/4r3/8/b7/8/2N5/4N3/4K3 w - - 0 1',
    '4k3/8/8/8/8/8/5b2/4KB2 w - - 0 1',
  ];
  const GAMES = 288;
  const PLIES = 14;

  /** What differed, by kind. One run of the games fills these, and each test reads its own. */
  const wrong = {
    moves: [] as string[],
    fen: [] as string[],
    state: [] as string[],
    read: [] as string[],
    played: [] as string[],
    squares: [] as string[],
    legal: [] as string[],
    again: [] as string[],
  };
  /** What the games came to hold, so that a change to them cannot quietly take the hard cases away. */
  const seen = {
    positions: 0,
    checks: 0,
    mates: 0,
    stalemates: 0,
    bare: 0,
    enPassantOffered: 0,
    enPassantTaken: 0,
    castledShort: 0,
    castledLong: 0,
    promoted: new Set<string>(),
    promotedTaking: 0,
    byFile: 0,
    byRank: 0,
    byBoth: 0,
    squares: 0,
  };

  /**
   * Every move the library lists here, with the squares it means: its SAN and its UCI are read
   * back to those squares.
   */
  function squaresAgree(chess: Chess, pos: Position): void {
    seen.squares++;
    const legal = new Set<string>();
    for (const v of chess.moves({ verbose: true })) {
      const uci = v.from + v.to + (v.promotion ?? '');
      legal.add(uci);
      for (const read of [pos.fromSan(v.san), pos.fromUci(v.lan)])
        if (!read || uciOf(read) !== uci)
          wrong.squares.push(
            `${v.san} at ${chess.fen()} is ${uci}, read as ${read ? uciOf(read) : 'nothing'}`,
          );
    }
    // And of every pair of squares, with and without a promotion, exactly those moves are legal.
    for (let from = 0; from < 64; from++)
      for (let to = 0; to < 64; to++)
        for (const promo of [undefined, 'q', 'r', 'b', 'n'] as const) {
          const m: Move = promo ? { from, to, promo } : { from, to };
          if (pos.isLegal(m) !== legal.has(uciOf(m))) wrong.legal.push(`${uciOf(m)} at ${chess.fen()}`);
        }
  }

  beforeAll(() => {
    for (let g = 0; g < GAMES; g++) {
      const rng = makeRng(`a random game ${g}`);
      const start = STARTS[g % STARTS.length];
      const chess = new Chess(start);
      const pos = at(start);
      for (let ply = 0; ; ply++) {
        seen.positions++;
        // chess.js 1.4.0 writes the en passant square by the rule this module follows, only when
        // the capture is legal, so the whole FEN is compared and nothing is set aside.
        const fen = chess.fen();
        if (pos.fen() !== fen) wrong.fen.push(`${pos.fen()} is not ${fen}`);
        const theirs = chess.moves().sort();
        const legal = pos.legalMoves();
        const mine = legal.map((m) => pos.san(m));
        if (mine.slice().sort().join(' ') !== theirs.join(' '))
          wrong.moves.push(`at ${fen}: ${mine.slice().sort().join(' ')} is not ${theirs.join(' ')}`);
        const state = [pos.inCheck(), pos.isCheckmate(), pos.isStalemate(), pos.insufficientMaterial()];
        const theirState = [
          chess.inCheck(),
          chess.isCheckmate(),
          chess.isStalemate(),
          chess.isInsufficientMaterial(),
        ];
        if (state.join() !== theirState.join() || pos.turn !== chess.turn())
          wrong.state.push(`at ${fen}: ${state.join()} is not ${theirState.join()}`);
        // Every SAN the library writes is read back to a legal move, and to the one that is written that way.
        const written = new Map(legal.map((m, i) => [uciOf(m), mine[i]]));
        for (const san of theirs) {
          const read = pos.fromSan(san);
          if (!read || written.get(uciOf(read)) !== san) wrong.read.push(`${san} at ${fen}`);
        }
        // The position can be written down and read again, and a copy of it is the same position.
        const again = Position.fromFen(pos.fen());
        if (
          again?.fen() !== fen ||
          pos.clone().fen() !== fen ||
          pos.key() !== fen.split(' ').slice(0, 4).join(' ')
        )
          wrong.again.push(fen);

        if (state[0]) seen.checks++;
        if (state[1]) seen.mates++;
        if (state[2]) seen.stalemates++;
        if (state[3]) seen.bare++;
        if (fen.split(' ')[3] !== '-') seen.enPassantOffered++;
        for (const san of theirs) {
          if (/^[NBRQ][a-h][1-8]x?[a-h][1-8]/.test(san)) seen.byBoth++;
          else if (/^[NBRQ][1-8]x?[a-h][1-8]/.test(san)) seen.byRank++;
          else if (/^[NBRQ][a-h]x?[a-h][1-8]/.test(san)) seen.byFile++;
        }

        // The library is slow to list every move with its squares, so it is asked where each of
        // the starts begins and where every third game ends.
        const over = !theirs.length || state[3] || ply === PLIES;
        if (ply === 0 ? g < STARTS.length : over && g % 3 === 0) squaresAgree(chess, pos);
        if (over) break;
        // The library is told the squares this module read from the SAN, and answers with the
        // SAN it writes for them.
        const san = theirs[rng.int(theirs.length)];
        const m = pos.fromSan(san);
        if (!m) break;
        const played = chess.move({ from: squareName(m.from), to: squareName(m.to), promotion: m.promo });
        if (played.san !== san)
          wrong.played.push(`${san} at ${fen} was read as ${uciOf(m)}, which is ${played.san}`);
        if (played.isEnPassant()) seen.enPassantTaken++;
        if (played.isKingsideCastle()) seen.castledShort++;
        if (played.isQueensideCastle()) seen.castledLong++;
        if (played.promotion) seen.promoted.add(played.promotion);
        if (played.promotion && played.isCapture()) seen.promotedTaking++;
        pos.play(m);
      }
    }
  });

  it('the games hold what is hard to get right, a few thousand positions of it', () => {
    expect(seen.positions).toBeGreaterThan(3500);
    expect(seen.checks).toBeGreaterThan(200);
    expect(seen.mates).toBeGreaterThan(3);
    expect(seen.stalemates).toBeGreaterThan(5);
    expect(seen.bare).toBeGreaterThan(5);
    expect(seen.enPassantOffered).toBeGreaterThan(50);
    expect(seen.enPassantTaken).toBeGreaterThan(3);
    expect(seen.castledShort).toBeGreaterThan(3);
    expect(seen.castledLong).toBeGreaterThan(3);
    expect([...seen.promoted].sort()).toEqual(['b', 'n', 'q', 'r']);
    expect(seen.promotedTaking).toBeGreaterThan(20);
    expect(seen.byFile).toBeGreaterThan(5000);
    expect(seen.byRank).toBeGreaterThan(1500);
    expect(seen.byBoth).toBeGreaterThan(300);
    expect(seen.squares).toBeGreaterThan(100);
  });

  it('the legal moves are the same at every ply, and are written the same way', () => {
    expect(wrong.moves).toEqual([]);
  });

  it('the position is written as the same FEN at every ply', () => {
    expect(wrong.fen).toEqual([]);
  });

  it('check, checkmate, stalemate, insufficient material and the side to move agree at every ply', () => {
    expect(wrong.state).toEqual([]);
  });

  it('every SAN the library writes is read back to the move that is written that way', () => {
    expect(wrong.read).toEqual([]);
  });

  it('the move read from a SAN is the move the library gives that SAN to', () => {
    expect(wrong.played).toEqual([]);
  });

  it('where the library also names the squares, SAN and UCI are read back to those squares', () => {
    expect(wrong.squares).toEqual([]);
  });

  it('of every pair of squares, the legal moves are exactly the ones the library lists', () => {
    expect(wrong.legal).toEqual([]);
  });

  it('a position read back from its own FEN, or copied, is the same position', () => {
    expect(wrong.again).toEqual([]);
  });
});

describe("the fixtures' pool of games", () => {
  const pool = loadPool().all;
  const END = {
    W: 'checkmate',
    B: 'checkmate',
    R: 'repetition',
    S: 'stalemate',
    I: 'insufficient',
    F: 'fifty',
  };
  const byTcn = pool.map((s) => ok(replayTcn(s.tcn, s.fen)));
  const bySan = pool.map((s) => ok(replaySan(s.san, s.fen)));

  it('holds 672 games, a few from other starting positions', () => {
    expect(pool).toHaveLength(672);
    expect(pool.filter((s) => s.fen).length).toBeGreaterThan(4);
  });

  it('every game replays from its move code and from its SAN to the same end', () => {
    pool.forEach((s, i) => expect(byTcn[i], `game ${s.id}`).toEqual(bySan[i]));
  });

  it('every move is written as the chess library wrote it into the pool', () => {
    pool.forEach((s, i) => expect(bySan[i].san, `game ${s.id}`).toEqual(s.san));
  });

  it("gives back the move code that was stored, as both of the site's other readers have it", () => {
    pool.forEach((s, i) => {
      const r = byTcn[i];
      expect(r.tcn, `game ${s.id}`).toBe(s.tcn);
      expect(r.moves, `game ${s.id}`).toEqual(movesOf(s));
      expect(movesOfTcn(s.tcn), `game ${s.id}`).toEqual(tcnMoves(s.tcn));
      expect(tcnOf(movesOf(s) as Move[]), `game ${s.id}`).toBe(s.tcn);
      expect(tcnEncode(r.uci), `game ${s.id}`).toBe(s.tcn);
      expect(tcnDecode(r.tcn), `game ${s.id}`).toEqual(r.uci);
    });
  });

  it('every game ends the way its label says', () => {
    pool.forEach((s, i) => {
      expect(byTcn[i].end, `game ${s.id}`).toBe(END[s.end]);
      // The side that was mated is the side to move.
      if (s.end === 'W' || s.end === 'B')
        expect(byTcn[i].fen.split(' ')[1], `game ${s.id}`).toBe(s.end === 'W' ? 'b' : 'w');
    });
  });

  it('one move before its end, no game has ended', () => {
    for (const s of pool) expect(ok(replayTcn(s.tcn.slice(0, -2), s.fen)).end, `game ${s.id}`).toBe('');
  });

  it("follows every game ply by ply as the fixtures' board does, with no ending on the way", () => {
    // That board trusts the moves it is given. It writes the en passant square when a pawn stands
    // beside the one that jumped, legal or not, and no game in the pool has such a pawn pinned.
    const differs: string[] = [];
    for (const s of pool) {
      const pos = at(s.fen ?? START_FEN);
      const board = new Board(s.fen);
      const trace = traceOf(s);
      movesOf(s).forEach((m, i) => {
        const done =
          pos.isCheckmate() || pos.isStalemate() || pos.insufficientMaterial() || pos.halfmoves >= 100;
        if (done || !pos.isLegal(m as Move)) differs.push(`game ${s.id} before ply ${i}`);
        pos.play(m as Move);
        board.move(m);
        if (pos.fen() !== board.fen()) differs.push(`game ${s.id} after ply ${i}: ${pos.fen()}`);
        // Two bare kings are the plainest case of a game nobody can win.
        if (trace.bareW[i + 1] && trace.bareB[i + 1] && !pos.insufficientMaterial())
          differs.push(`game ${s.id} after ply ${i}: bare kings`);
      });
    }
    expect(differs).toEqual([]);
  });

  it('reads castling written as king takes rook, as daily games have it, to the same game', () => {
    let castles = 0;
    pool.forEach((s, i) => {
      let daily = '';
      s.san.forEach((san, ply) => {
        const rank = ply % 2 ? '8' : '1';
        if (!san.startsWith('O-O')) daily += s.tcn.slice(2 * ply, 2 * ply + 2);
        else
          daily += tcnMove(
            squareIndex('e' + rank),
            squareIndex((san.startsWith('O-O-O') ? 'a' : 'h') + rank),
          );
        if (san.startsWith('O-O')) castles++;
      });
      expect(replayTcn(daily, s.fen), `game ${s.id}`).toEqual(byTcn[i]);
    });
    expect(castles).toBeGreaterThan(500);
  });
});

describe('reading a position', () => {
  it('starts from the usual position', () => {
    expect(Position.start().fen()).toBe(START_FEN);
    expect(START_FEN).toBe('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    expect(Position.start().turn).toBe('w');
    expect(Position.start().halfmoves).toBe(0);
    expect(Position.start().legalMoves()).toHaveLength(20);
  });

  it('writes back the FEN it read', () => {
    for (const fen of [
      KIWIPETE,
      'rnbqkbnr/ppp1pppp/8/8/3pP3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 2',
      '8/5k2/8/8/8/2K5/8/8 b - - 57 114',
      'r3k2r/8/8/8/8/8/8/R3K2R b Kq - 3 40',
    ])
      expect(at(fen).fen()).toBe(fen);
  });

  it('says whose move it is and how long since a capture or a pawn move', () => {
    const pos = at('8/5k2/8/8/8/2K5/8/8 b - - 57 114');
    expect(pos.turn).toBe('b');
    expect(pos.halfmoves).toBe(57);
  });

  it('allows the two counters to be missing, and spaces to be doubled', () => {
    expect(at('4k3/8/8/8/8/8/8/4K3 w - -').fen()).toBe('4k3/8/8/8/8/8/8/4K3 w - - 0 1');
    expect(at('4k3/8/8/8/8/8/8/4K3 b - - 7').fen()).toBe('4k3/8/8/8/8/8/8/4K3 b - - 7 1');
    expect(at('  4k3/8/8/8/8/8/8/4K3   w  -  -  12   30 ').fen()).toBe('4k3/8/8/8/8/8/8/4K3 w - - 12 30');
  });

  it.each([
    ['nothing', ''],
    ['words', 'the start position'],
    ['a word before the position', 'fen rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'],
    ['a board alone', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR'],
    ['seven ranks', 'rnbqkbnr/pppppppp/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'],
    ['nine ranks', 'rnbqkbnr/pppppppp/8/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'],
    ['a rank of seven squares', 'rnbqkbnr/ppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'],
    ['a rank of nine squares', 'rnbqkbnr/pppppppp/9/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'],
    ['a rank that counts to nine', 'rnbqkbnr/pppppppp/45/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'],
    ['a rank of nine pieces', 'rnbqkbnrr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'],
    ['an empty rank written as nothing', 'rnbqkbnr/pppppppp//8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'],
    ['a zero', 'rnbqkbnr/pppppppp/08/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1'],
    ['a piece that does not exist', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBXKBNR w KQkq - 0 1'],
    ['no white king', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQ1BNR w kq - 0 1'],
    ['no black king', 'rnbq1bnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQ - 0 1'],
    ['a white king alone', '8/8/8/8/8/8/8/4K3 w - - 0 1'],
    ['a black king alone', '8/8/8/8/8/8/8/4k3 w - - 0 1'],
    ['two white kings', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBKKBNR w kq - 0 1'],
    ['two black kings', 'rnbkkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQ - 0 1'],
    ['a white pawn on the eighth rank', '3Pk3/8/8/8/8/8/8/4K3 w - - 0 1'],
    ['a white pawn on the first rank', '4k3/8/8/8/8/8/8/P3K3 w - - 0 1'],
    ['a black pawn on the first rank', '4k3/8/8/8/8/8/8/4K2p w - - 0 1'],
    ['a black pawn on the eighth rank', 'p3k3/8/8/8/8/8/8/4K3 w - - 0 1'],
    ['a side to move that is neither', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR x KQkq - 0 1'],
    ['a side to move in capitals', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR W KQkq - 0 1'],
    ['castling rights in Chess960 letters', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w HAha - 0 1'],
    ['an en passant square off the board', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq j3 0 1'],
    ['an en passant square on a rank no pawn jumps over', '4k3/8/8/8/4P3/8/8/4K3 b - e4 0 1'],
    ['a counter that is not a number', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - x 1'],
    ['a counter below zero', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - -1 1'],
    ['a seventh field', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1 0'],
    ['the side that has just moved left in check', '4k3/8/8/8/8/8/8/4K2r b - - 0 1'],
    ['Black left in check with White to move', '4k3/4R3/8/8/8/8/8/4K3 w - - 0 1'],
    ['the two kings side by side', '8/8/8/3kK3/8/8/8/8 w - - 0 1'],
  ])('does not read %s', (_what, fen) => {
    expect(Position.fromFen(fen)).toBeNull();
  });

  it('reads a position where the side to move is in check', () => {
    expect(at('4k3/8/8/8/8/8/8/4K2r w - - 0 1').inCheck()).toBe(true);
  });

  it('drops a castling right that the board contradicts', () => {
    // No rooks at all, a king that has left its square, and a rook missing from one corner.
    expect(at('4k3/8/8/8/8/8/8/4K3 w KQkq - 0 1').fen()).toBe('4k3/8/8/8/8/8/8/4K3 w - - 0 1');
    expect(at('r3k2r/8/8/8/8/8/8/R4K1R w KQkq - 0 1').fen()).toBe('r3k2r/8/8/8/8/8/8/R4K1R w kq - 0 1');
    expect(at('r4k1r/8/8/8/8/8/8/R3K2R b KQkq - 0 1').fen()).toBe('r4k1r/8/8/8/8/8/8/R3K2R b KQ - 0 1');
    expect(at('r3k3/8/8/8/8/8/8/4K2R w KQkq - 0 1').fen()).toBe('r3k3/8/8/8/8/8/8/4K2R w Kq - 0 1');
    // The other side's rook in the corner does not keep a right.
    expect(at('4k3/8/8/8/8/8/8/4KN1r w K - 0 1').fen()).toBe('4k3/8/8/8/8/8/8/4KN1r w - - 0 1');
    expect(at('4kn1R/8/8/8/8/8/8/4K3 b k - 0 1').fen()).toBe('4kn1R/8/8/8/8/8/8/4K3 b - - 0 1');
    // A Chess960 start, where castling would be the king and rook somewhere else.
    expect(at('bnrqkbnr/pppppppp/8/8/8/8/PPPPPPPP/BNRQKBNR w KQkq - 0 1').fen()).toBe(
      'bnrqkbnr/pppppppp/8/8/8/8/PPPPPPPP/BNRQKBNR w Kk - 0 1',
    );
    expect(sans(at('rkr5/8/8/8/8/8/8/RKR5 w KQkq - 0 1'))).not.toContain('O-O');
  });

  it('writes the castling rights in the usual order, whatever order they were read in', () => {
    expect(at('r3k2r/8/8/8/8/8/8/R3K2R w qkQK - 0 1').fen()).toBe(CASTLES);
  });

  it('drops an en passant square that no pawn has just jumped over', () => {
    // In each of these a pawn stands ready to take on the square. Were the square kept, it would be
    // written, and the pawn could take there.
    const dropped = [
      // Nothing stands in front of the square, or the pawn there is the mover's own.
      ['4k3/8/8/8/3p4/8/8/4K3 b - e3 0 1', 'dxe3'],
      ['4k3/8/8/8/3pp3/8/8/4K3 b - e3 0 1', 'dxe3'],
      // The pawn on e4 cannot have come from e2, where a knight stands. Or it never left e2.
      ['4k3/8/8/8/3pP3/8/4N3/4K3 b - e3 0 1', 'dxe3'],
      ['4k3/8/8/8/3p4/8/4P3/4K3 b - e3 0 1', 'dxe3'],
      // The square is on the mover's own side of the board, behind a pawn of the other side.
      ['4k3/8/8/8/8/8/3Pp3/4K3 w - e3 0 1', 'dxe3'],
      ['4k3/3pP3/8/8/8/8/8/4K3 b - e6 0 1', 'dxe6'],
    ];
    for (const [fen, taking] of dropped) {
      expect(at(fen).fen().split(' ')[3], fen).toBe('-');
      expect(sans(at(fen)), fen).not.toContain(taking);
    }
    // The square is not empty. The pawn takes what stands there, and nothing else with it.
    const knight = at('4k3/8/8/8/3pP3/4N3/8/4K3 b - e3 0 1');
    expect(knight.fen()).toBe('4k3/8/8/8/3pP3/4N3/8/4K3 b - - 0 1');
    expect(play(knight, 'dxe3').fen()).toBe('4k3/8/8/8/4P3/4p3/8/4K3 w - - 0 2');
    // A pawn that did jump, with no pawn beside it to take it: read, and not written.
    expect(at('4k3/8/8/8/4P3/8/8/4K3 b - e3 0 1').fen()).toBe('4k3/8/8/8/4P3/8/8/4K3 b - - 0 1');
  });

  it('keeps a copy apart from the position it was made from', () => {
    const pos = Position.start();
    const copy = pos.clone();
    play(copy, 'e4 e5 Ke2');
    expect(pos.fen()).toBe(START_FEN);
    expect(copy.fen()).toBe('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPPKPPP/RNBQ1BNR b kq - 1 2');
    play(pos, 'd4');
    expect(copy.fen()).toBe('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPPKPPP/RNBQ1BNR b kq - 1 2');
  });
});

describe('playing moves', () => {
  it('counts plies since a capture or a pawn move, and full moves after Black has moved', () => {
    const pos = Position.start();
    play(pos, 'Nf3');
    expect(pos.fen()).toBe('rnbqkbnr/pppppppp/8/8/8/5N2/PPPPPPPP/RNBQKB1R b KQkq - 1 1');
    expect(pos.turn).toBe('b');
    play(pos, 'Nc6');
    expect(pos.fen()).toBe('r1bqkbnr/pppppppp/2n5/8/8/5N2/PPPPPPPP/RNBQKB1R w KQkq - 2 2');
    play(pos, 'Nd4 Nxd4');
    expect(pos.halfmoves).toBe(0);
    play(pos, 'Rg1 Rb8 e3');
    expect(pos.fen()).toBe('1rbqkbnr/pppppppp/8/8/3n4/4P3/PPPP1PPP/RNBQKBR1 b Qk - 0 4');
  });

  it('moves the rook too when a king castles, on either side and for either colour', () => {
    expect(play(at(CASTLES), 'O-O').fen()).toBe('r3k2r/8/8/8/8/8/8/R4RK1 b kq - 1 1');
    expect(play(at(CASTLES), 'O-O-O').fen()).toBe('r3k2r/8/8/8/8/8/8/2KR3R b kq - 1 1');
    const black = 'r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1';
    expect(play(at(black), 'O-O').fen()).toBe('r4rk1/8/8/8/8/8/8/R3K2R w KQ - 1 2');
    expect(play(at(black), 'O-O-O').fen()).toBe('2kr3r/8/8/8/8/8/8/R3K2R w KQ - 1 2');
    // One after the other, with pawns to keep each rook that has castled from looking down its file.
    const sheltered = 'r3k2r/3p1p2/8/8/8/8/3P1P2/R3K2R w KQkq - 0 1';
    expect(play(at(sheltered), 'O-O O-O').fen()).toBe('r4rk1/3p1p2/8/8/8/8/3P1P2/R4RK1 w - - 2 2');
    expect(play(at(sheltered), 'O-O-O O-O-O').fen()).toBe('2kr3r/3p1p2/8/8/8/8/3P1P2/2KR3R w - - 2 2');
    // Without them, the rook that has castled looks at a square the black king would have to cross.
    expect(play(at(CASTLES), 'O-O').fromSan('O-O')).toBeNull();
    expect(play(at(CASTLES), 'O-O-O').fromSan('O-O-O')).toBeNull();
  });

  it('puts the chosen piece on the board when a pawn promotes', () => {
    const fen = '1n2k3/P7/8/8/8/8/1p6/N3K3 w - - 0 1';
    expect(play(at(fen), 'a8=Q').fen()).toBe('Qn2k3/8/8/8/8/8/1p6/N3K3 b - - 0 1');
    expect(play(at(fen), 'axb8=N').fen()).toBe('1N2k3/8/8/8/8/8/1p6/N3K3 b - - 0 1');
    expect(play(at(fen), 'a8=R b1=B').fen()).toBe('Rn2k3/8/8/8/8/8/8/Nb2K3 w - - 0 2');
    expect(play(at(fen), 'Kd2 bxa1=R').fen()).toBe('1n2k3/P7/8/8/8/8/3K4/r7 w - - 0 2');
  });

  it('a pinned knight cannot move', () => {
    // The knight on c3 is pinned by the bishop and the one on e2 by the rook.
    const pos = at('4k3/4r3/8/b7/8/2N5/4N3/4K3 w - - 0 1');
    expect(sans(pos)).toEqual(['Kd1', 'Kd2', 'Kf1', 'Kf2']);
    expect(pos.isLegal(mv('c3d5'))).toBe(false);
    expect(pos.fromSan('Nd4')).toBeNull();
    expect(pos.fromUci('e2g3')).toBeNull();
  });

  it('a pinned rook can move along the line it is pinned on, and nowhere else', () => {
    expect(sans(at('4k3/4r3/8/8/8/8/4R3/4K3 w - - 0 1')).filter((s) => s.startsWith('R'))).toEqual([
      'Re3',
      'Re4',
      'Re5',
      'Re6',
      'Rxe7+',
    ]);
  });

  it('in check, only a move that ends the check is legal', () => {
    // The bishop gives check. Nothing can take it or block it, and the king has one square.
    expect(sans(at('4k3/8/8/8/7b/8/3P4/3QKB2 w - - 0 1'))).toEqual(['Ke2']);
    // Checked by a rook: take it, block it, or step aside.
    expect(sans(at('4k3/8/8/8/8/2B5/8/r3K2R w K - 0 1'))).toEqual(['Bxa1', 'Kd2', 'Ke2', 'Kf2']);
    expect(sans(at('4k3/8/8/8/8/8/3N4/r3K3 w - - 0 1'))).toEqual(['Ke2', 'Kf2', 'Nb1']);
  });

  it('from two checks at once, only the king can move', () => {
    // The knight gives check from f3 and the rook down the file the knight has left. The pawn
    // could take the one and the queen could block the other, and neither answers both.
    const pos = at('4r1k1/8/8/8/8/5n2/3P2P1/3QK3 w - - 0 1');
    expect(pos.inCheck()).toBe(true);
    expect(sans(pos)).toEqual(['Kf1', 'Kf2']);
    expect(pos.isLegal(mv('g2f3'))).toBe(false);
    expect(pos.isLegal(mv('d1e2'))).toBe(false);
  });

  it('a king cannot stand next to the other king, or take a piece that is protected', () => {
    expect(sans(at('8/8/8/3k4/8/3K4/8/8 w - - 0 1'))).toEqual(['Kc2', 'Kc3', 'Kd2', 'Ke2', 'Ke3']);
    expect(sans(at('8/8/8/8/8/k7/3p4/3K4 w - - 0 1'))).toContain('Kxd2');
    expect(sans(at('8/8/8/8/8/2k5/3p4/3K4 w - - 0 1'))).toEqual(['Ke2']);
  });

  it('a king cannot step back along the line of the piece that checks it', () => {
    // The rook checks along the first rank, and the square behind the king is still on that line.
    expect(sans(at('4k3/8/8/8/8/8/8/r3K3 w - - 0 1'))).toEqual(['Kd2', 'Ke2', 'Kf2']);
  });

  it('a pawn moves two squares only from where it starts, and only over an empty square', () => {
    expect(sans(at('4k3/8/8/8/8/4P3/P1P4P/2n1K3 w - - 0 1'))).toEqual(
      ['Kd1', 'Kd2', 'Kf1', 'Kf2', 'a3', 'a4', 'c3', 'c4', 'e4', 'h3', 'h4'].sort(),
    );
    // Blocked one square ahead, and blocked two squares ahead.
    expect(sans(at('4k3/8/8/8/7n/n7/P6P/4K3 w - - 0 1')).filter((s) => /^[ah]/.test(s))).toEqual(['h3']);
    expect(sans(at('4k3/p6p/n7/7N/8/8/8/4K3 b - - 0 1')).filter((s) => /^[ah]/.test(s))).toEqual(['h6']);
  });

  it('a pawn takes one square forward and to the side, never straight on or backwards', () => {
    const pos = at('4k3/8/8/3p1n2/2bPp3/3P4/8/4K3 w - - 0 1');
    expect(sans(pos).filter((s) => s.startsWith('d'))).toEqual(['dxc4', 'dxe4']);
    const black = at('4k3/8/8/3p1n2/2bPp3/3P4/8/4K3 b - - 0 1');
    expect(sans(black).filter((s) => /^[de]/.test(s))).toEqual(['e3', 'exd3']);
  });

  it('pieces at the edge of the board do not come back on the other side', () => {
    // A knight on h4, a rook on h1 and a king on a1 with nothing in their way.
    expect(sans(at('4k3/8/8/8/7N/8/8/K6R w - - 0 1'))).toEqual(
      [
        ...['Ka2', 'Kb1', 'Kb2'],
        ...['Nf3', 'Nf5', 'Ng2', 'Ng6'],
        ...['Rb1', 'Rc1', 'Rd1', 'Re1+', 'Rf1', 'Rg1', 'Rh2', 'Rh3'],
      ].sort(),
    );
    // A bishop on a4, and a pawn on a5 with one on h5: numbered along the board, each pawn stands
    // where the other would take, a whole board's width away.
    expect(sans(at('6k1/8/8/P6p/B7/8/8/K7 w - - 0 1'))).toEqual(
      ['Bb3+', 'Bb5', 'Bc2', 'Bc6', 'Bd1', 'Bd7', 'Be8', 'Ka2', 'Kb1', 'Kb2', 'a6'].sort(),
    );
    expect(sans(at('6k1/8/8/P6p/B7/8/8/K7 b - - 0 1'))).toEqual(['Kf7', 'Kf8', 'Kg7', 'Kh7', 'Kh8', 'h4']);
  });
});

describe('castling', () => {
  const offered = (fen: string): string[] => sans(at(fen)).filter((s) => s.startsWith('O'));

  it('is offered both ways when nothing prevents it', () => {
    expect(offered(CASTLES)).toEqual(['O-O', 'O-O-O']);
    expect(offered('r3k2r/8/8/8/8/8/8/4K3 b kq - 0 1')).toEqual(['O-O', 'O-O-O']);
    expect(at(CASTLES).isLegal(mv('e1g1'))).toBe(true);
    expect(at(CASTLES).isLegal(mv('e1c1'))).toBe(true);
  });

  it('is not offered without the right, though king and rook stand where they should', () => {
    expect(offered('r3k2r/8/8/8/8/8/8/R3K2R w kq - 0 1')).toEqual([]);
    expect(offered('r3k2r/8/8/8/8/8/8/R3K2R w Kkq - 0 1')).toEqual(['O-O']);
    expect(offered('r3k2r/8/8/8/8/8/8/R3K2R w Qkq - 0 1')).toEqual(['O-O-O']);
    expect(offered('r3k2r/8/8/8/8/8/8/R3K2R b KQk - 0 1')).toEqual(['O-O']);
    expect(offered('r3k2r/8/8/8/8/8/8/R3K2R b KQq - 0 1')).toEqual(['O-O-O']);
    expect(at('r3k2r/8/8/8/8/8/8/R3K2R w kq - 0 1').isLegal(mv('e1g1'))).toBe(false);
  });

  it('is refused out of check', () => {
    expect(offered('4r1k1/8/8/8/8/8/8/R3K2R w KQ - 0 1')).toEqual([]);
  });

  it('is refused through an attacked square', () => {
    expect(offered('5rk1/8/8/8/8/8/8/R3K2R w KQ - 0 1')).toEqual(['O-O-O']);
    expect(offered('3r2k1/8/8/8/8/8/8/R3K2R w KQ - 0 1')).toEqual(['O-O']);
    expect(offered('r3k2r/8/8/8/8/8/8/3RKR2 b kq - 0 1')).toEqual([]);
  });

  it('is refused onto an attacked square', () => {
    expect(offered('6r1/1k6/8/8/8/8/8/R3K2R w KQ - 0 1')).toEqual(['O-O-O']);
    expect(offered('2r3k1/8/8/8/8/8/8/R3K2R w KQ - 0 1')).toEqual(['O-O']);
  });

  it('is allowed when only the rook is attacked, or a square that only the rook crosses', () => {
    expect(offered('1r4kr/8/8/8/8/8/8/R3K2R w KQ - 0 1')).toEqual(['O-O', 'O-O-O']);
    expect(offered('r5kr/8/8/8/8/8/8/R3K2R w KQ - 0 1')).toEqual(['O-O', 'O-O-O']);
  });

  it('is refused when a piece of either colour stands between king and rook', () => {
    expect(offered('6k1/8/8/8/8/8/8/RN2K1nR w KQ - 0 1')).toEqual([]);
    expect(offered('6k1/8/8/8/8/8/8/R1b1KB1R w KQ - 0 1')).toEqual([]);
    expect(offered('6k1/8/8/8/8/8/8/R2nK2R w KQ - 0 1')).toEqual(['O-O']);
    expect(offered('rn2k1Nr/8/8/8/8/8/8/4K3 b kq - 0 1')).toEqual([]);
  });

  it('gives check with the rook, and is written with the mark', () => {
    expect(sans(at('5k2/8/8/8/8/8/8/R3K2R w KQ - 0 1'))).toContain('O-O+');
    expect(sans(at('3k4/8/8/8/8/8/8/R3K2R w KQ - 0 1'))).toContain('O-O-O+');
  });

  it('is lost for good when the king moves', () => {
    const pos = play(at(CASTLES), 'Ke2 Kd8 Ke1 Ke8');
    expect(pos.fen()).toBe('r3k2r/8/8/8/8/8/8/R3K2R w - - 4 3');
    expect(sans(pos).filter((s) => s.startsWith('O'))).toEqual([]);
  });

  it('is lost on one side when that rook moves, even if it comes back', () => {
    const pos = play(at(CASTLES), 'Rg1 Rb8 Rh1 Ra8');
    expect(pos.fen()).toBe('r3k2r/8/8/8/8/8/8/R3K2R w Qk - 4 3');
    expect(sans(pos).filter((s) => s.startsWith('O'))).toEqual(['O-O-O']);
    expect(play(pos, 'Ra2 Rh7').fen()).toBe('r3k3/7r/8/8/8/8/R7/4K2R w - - 6 4');
  });

  it('is lost on one side when that rook is taken, even if another rook goes there', () => {
    const pos = play(at('r3k2r/8/8/8/8/8/6b1/R3K2R b KQkq - 0 1'), 'Bxh1');
    expect(pos.fen()).toBe('r3k2r/8/8/8/8/8/8/R3K2b w Qkq - 0 2');
    // A rook takes a rook in its corner: both sides lose that right.
    expect(play(at(CASTLES), 'Rxh8+').fen()).toBe('r3k2R/8/8/8/8/8/8/R3K3 b Qq - 0 1');
    expect(play(at(CASTLES), 'Rxa8+').fen()).toBe('R3k2r/8/8/8/8/8/8/4K2R b Kk - 0 1');
    const back = play(at('r3k2r/8/8/8/8/8/6b1/R3K2R b KQkq - 0 1'), 'Bxh1 Ra2 Bd5 Rh2 Bg8 Rh1 Bh7');
    expect(back.fen()).toBe('r3k2r/7b/8/8/8/8/8/4K2R w kq - 6 5');
    expect(sans(back)).not.toContain('O-O');
  });

  it('is not what a king does when it has already moved, or what another piece on e1 does', () => {
    expect(at('4k3/8/8/8/8/8/8/R2K3R w - - 0 1').fromSan('O-O')).toBeNull();
    // A rook on e1 can go to g1, and that is not castling.
    expect(at('3k4/8/8/8/8/8/3K4/4R3 w - - 0 1').fromSan('O-O')).toBeNull();
    expect(at('3k4/8/8/8/8/8/3K4/4R3 w - - 0 1').fromSan('Rg1')).toEqual(mv('e1g1'));
  });
});

describe('en passant', () => {
  it('takes the pawn that has just jumped, from the square beside it', () => {
    const pos = play(at('4k3/8/8/8/4p3/8/3P4/4K3 w - - 0 1'), 'd4');
    expect(pos.fen()).toBe('4k3/8/8/8/3Pp3/8/8/4K3 b - d3 0 1');
    expect(sans(pos)).toContain('exd3');
    expect(play(pos, 'exd3').fen()).toBe('4k3/8/8/8/8/3p4/8/4K3 w - - 0 2');
    // Black's pawn jumps, and either of two white pawns can take it.
    const white = play(at('4k3/3p4/8/2P1P3/8/8/8/4K3 b - - 0 1'), 'd5');
    expect(white.fen()).toBe('4k3/8/8/2PpP3/8/8/8/4K3 w - d6 0 2');
    expect(sans(white).filter((s) => s.includes('x'))).toEqual(['cxd6', 'exd6']);
    expect(play(white, 'cxd6').fen()).toBe('4k3/8/3P4/4P3/8/8/8/4K3 b - - 0 2');
  });

  it('is allowed only on the very next move', () => {
    const pos = play(at('4k3/8/8/8/4p3/8/3P4/4K3 w - - 0 1'), 'd4 Kd7 Kd1');
    expect(pos.fen()).toBe('8/3k4/8/8/3Pp3/8/8/3K4 b - - 2 2');
    expect(sans(pos)).not.toContain('exd3');
    expect(pos.isLegal(mv('e4d3'))).toBe(false);
  });

  it('is not open to a pawn that only moved one square, twice', () => {
    const pos = play(at('4k3/8/8/8/4p3/8/3P4/4K3 w - - 0 1'), 'd3 Kd7 d4');
    expect(pos.fen().split(' ')[3]).toBe('-');
    expect(sans(pos)).not.toContain('exd3');
  });

  it('is refused when it would expose the king along the rank both pawns leave', () => {
    // The two pawns are all that stands between the black king and the queen.
    const pos = play(at('8/8/8/8/k3p2Q/8/3P4/3K4 w - - 0 1'), 'd4');
    expect(sans(pos)).toEqual(['Ka3', 'Ka5', 'Kb3', 'Kb4', 'Kb5', 'e3']);
    expect(pos.isLegal(mv('e4d3'))).toBe(false);
    expect(pos.fromSan('exd3')).toBeNull();
    expect(pos.fromUci('e4d3')).toBeNull();
    // And the square is not written, since nothing can take there.
    expect(pos.fen()).toBe('8/8/8/8/k2Pp2Q/8/8/3K4 b - - 0 1');
  });

  it('is refused to a pawn that is pinned, and allowed along the line of the pin', () => {
    // The pawn on d4 is pinned on its file, and e3 is off that file.
    const file = play(at('3k4/8/8/8/3p4/8/4P3/3R3K w - - 0 1'), 'e4');
    expect(file.fen()).toBe('3k4/8/8/8/3pP3/8/8/3R3K b - - 0 1');
    expect(sans(file)).toEqual(['Kc7', 'Kc8', 'Kd7', 'Ke7', 'Ke8', 'd3']);
    // Pinned on the diagonal that e3 is on: taking stays on the line.
    const diagonal = play(at('8/8/8/2k5/3p4/8/4P3/6BK w - - 0 1'), 'e4');
    expect(diagonal.fen().split(' ')[3]).toBe('e3');
    expect(sans(diagonal)).toContain('dxe3');
  });

  it('can be the one move that ends a check, when the pawn that jumped gives it', () => {
    const pos = play(at('8/8/8/2k5/4p3/8/3P4/4K3 w - - 0 1'), 'd4+');
    expect(pos.inCheck()).toBe(true);
    expect(pos.fen().split(' ')[3]).toBe('d3');
    expect(sans(pos)).toContain('exd3');
  });

  it('is written in the FEN only when a pawn can legally take there', () => {
    // No pawn beside the one that jumped.
    expect(play(Position.start(), 'e4').fen()).toBe(
      'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
    );
    // A pawn beside it that can take.
    expect(play(Position.start(), 'a3 d5 a4 d4 e4').fen()).toBe(
      'rnbqkbnr/ppp1pppp/8/8/P2pP3/8/1PPP1PPP/RNBQKBNR b KQkq e3 0 3',
    );
    // A pawn two files away, and a piece beside it that is not a pawn.
    expect(play(at('4k3/8/8/8/2p2n2/8/4P3/4K3 w - - 0 1'), 'e4').fen().split(' ')[3]).toBe('-');
    // The pawn on the a-file jumps: the h-file of the rank below is not beside it.
    expect(play(at('4k3/8/8/8/7p/8/P7/4K3 w - - 0 1'), 'a4').fen().split(' ')[3]).toBe('-');
  });
});

describe('writing a move as SAN', () => {
  it('names the piece and the square, and a pawn by the square alone', () => {
    const pos = Position.start();
    expect(pos.san(mv('g1f3'))).toBe('Nf3');
    expect(pos.san(mv('e2e4'))).toBe('e4');
    expect(sans(pos)).toEqual('Na3 Nc3 Nf3 Nh3 a3 a4 b3 b4 c3 c4 d3 d4 e3 e4 f3 f4 g3 g4 h3 h4'.split(' '));
  });

  it('marks a capture, and names the file a pawn takes from', () => {
    const pos = at('4k3/8/8/3p1n2/4P3/8/8/4K3 w - - 0 1');
    expect(pos.san(mv('e4d5'))).toBe('exd5');
    expect(pos.san(mv('e4f5'))).toBe('exf5');
    expect(pos.san(mv('e4e5'))).toBe('e5');
    expect(at('4k3/8/8/3n4/8/8/8/3RK3 w - - 0 1').san(mv('d1d5'))).toBe('Rxd5');
  });

  it('writes en passant as any other pawn capture', () => {
    expect(at('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1').san(mv('e5d6'))).toBe('exd6');
  });

  it('writes a promotion with the piece, after the capture if there is one', () => {
    const pos = at('1n2k3/P7/8/8/8/8/8/4K3 w - - 0 1');
    expect(pos.san(mv('a7a8n'))).toBe('a8=N');
    expect(pos.san(mv('a7a8b'))).toBe('a8=B');
    expect(pos.san(mv('a7b8r'))).toBe('axb8=R+');
    expect(pos.san(mv('a7b8q'))).toBe('axb8=Q+');
  });

  it('marks check and mate, and mate only when nothing answers the check', () => {
    expect(at('4k3/8/8/8/8/8/8/R3K3 w - - 0 1').san(mv('a1a8'))).toBe('Ra8+');
    expect(at('7k/8/6K1/8/8/8/8/R7 w - - 0 1').san(mv('a1a8'))).toBe('Ra8#');
    // The same check, but a bishop can block it, a knight can take the rook, or the king has a square.
    expect(at('7k/3b4/6K1/8/8/8/8/R7 w - - 0 1').san(mv('a1a8'))).toBe('Ra8+');
    expect(at('7k/8/1n4K1/8/8/8/8/R7 w - - 0 1').san(mv('a1a8'))).toBe('Ra8+');
    expect(at('7k/8/5K2/8/8/8/8/R7 w - - 0 1').san(mv('a1a8'))).toBe('Ra8+');
    // A pawn jumps to give check, and the king has no square. It is mate, unless the pawn beside
    // it can take the one that jumped en passant.
    expect(at('1RB5/8/8/k7/8/2N5/1P6/7K w - - 0 1').san(mv('b2b4'))).toBe('b4#');
    expect(at('1RB5/8/8/k7/3p4/2N5/1P6/7K w - - 0 1').san(mv('b2b4'))).toBe('b4#');
    expect(at('1RB5/8/8/k7/2p5/2N5/1P6/7K w - - 0 1').san(mv('b2b4'))).toBe('b4+');
    const taken = play(at('1RB5/8/8/k7/2p5/2N5/1P6/7K w - - 0 1'), 'b4+');
    expect(taken.isCheckmate()).toBe(false);
    expect(sans(taken)).toEqual(['cxb3']);
  });

  it('tells two pieces apart by file where that is enough', () => {
    const pos = at('4k3/8/8/8/8/8/8/1N3N1K w - - 0 1');
    expect(pos.san(mv('b1d2'))).toBe('Nbd2');
    expect(pos.san(mv('f1d2'))).toBe('Nfd2');
    expect(pos.san(mv('b1a3'))).toBe('Na3');
    expect(at('3k4/8/8/8/8/8/8/R4RK1 w - - 0 1').san(mv('a1d1'))).toBe('Rad1+');
  });

  it('tells them apart by rank when they stand on one file', () => {
    const pos = at('4k3/R7/8/8/8/8/8/R3K3 w - - 0 1');
    expect(pos.san(mv('a1a4'))).toBe('R1a4');
    expect(pos.san(mv('a7a4'))).toBe('R7a4');
    expect(pos.san(mv('a7b7'))).toBe('Rb7');
    const knights = at('4k3/8/8/2N5/8/8/8/2N1K3 w - - 0 1');
    expect(knights.san(mv('c5d3'))).toBe('N5d3');
    expect(knights.san(mv('c1d3'))).toBe('N1d3');
    // Only the one on c5 can go to e4.
    expect(knights.san(mv('c5e4'))).toBe('Ne4');
  });

  it('names both file and rank only when neither alone is enough', () => {
    // Four queens around c4. Each shares a file with one of the others and a rank with another.
    const pos = at('7k/8/8/1Q1Q4/8/1Q1Q4/8/K7 w - - 0 1');
    expect(pos.san(mv('b5c4'))).toBe('Qb5c4');
    expect(pos.san(mv('d3c4'))).toBe('Qd3c4');
    // Only the two on the b-file can reach b4.
    expect(pos.san(mv('b5b4'))).toBe('Q5b4');
    expect(pos.san(mv('b3b4'))).toBe('Q3b4');
    // Three knights that can all go to d4. The one on c2 shares its file with one and its rank
    // with the other. For each of the others, one of the two is enough.
    const knights = at('7k/8/2N5/8/8/8/2N1N3/K7 w - - 0 1');
    expect(knights.san(mv('c2d4'))).toBe('Nc2d4');
    expect(knights.san(mv('c6d4'))).toBe('N6d4');
    expect(knights.san(mv('e2d4'))).toBe('Ned4');
    // The file is used whenever it is enough, even where the rank would be too.
    const apart = at('7k/8/8/1N6/8/8/2N1N3/K7 w - - 0 1');
    expect(apart.san(mv('b5d4'))).toBe('Nbd4');
    expect(apart.san(mv('c2d4'))).toBe('Ncd4');
    expect(apart.san(mv('e2d4'))).toBe('Ned4');
  });

  it('does not tell a piece apart from one that is pinned and cannot go there', () => {
    // The knight on e2 is pinned by the rook, so only the one on b1 can go to c3 or d2.
    const pos = at('4k3/4r3/8/8/8/8/4N3/1N2K3 w - - 0 1');
    expect(sans(pos)).toEqual(['Kd1', 'Kd2', 'Kf1', 'Kf2', 'Na3', 'Nc3', 'Nd2']);
  });

  it("does not tell a piece apart from the other side's, or from a piece of another kind", () => {
    expect(at('4k3/8/8/8/8/2n5/8/1N1BK3 w - - 0 1').san(mv('b1d2'))).toBe('Nd2');
    expect(at('4k3/8/8/8/8/8/8/R3KQ2 w - - 0 1').san(mv('a1d1'))).toBe('Rd1');
  });

  it('writes a move by its squares for the engine', () => {
    expect(uciOf(mv('e2e4'))).toBe('e2e4');
    expect(uciOf({ from: 0, to: 63 })).toBe('a1h8');
    expect(uciOf({ from: 52, to: 60, promo: 'q' })).toBe('e7e8q');
    expect(uciOf({ from: 9, to: 0, promo: 'n' })).toBe('b2a1n');
  });
});

describe('reading a move from SAN', () => {
  it('reads what it writes', () => {
    const pos = at(KIWIPETE);
    for (const m of pos.legalMoves()) expect(pos.fromSan(pos.san(m)), pos.san(m)).toEqual(m);
    expect(pos.fromSan('O-O')).toEqual(mv('e1g1'));
    expect(pos.fromSan('O-O-O')).toEqual(mv('e1c1'));
    expect(at('r3k2r/8/8/8/8/8/8/4K3 b kq - 0 1').fromSan('O-O')).toEqual(mv('e8g8'));
    expect(at('r3k2r/8/8/8/8/8/8/4K3 b kq - 0 1').fromSan('O-O-O')).toEqual(mv('e8c8'));
  });

  it('allows any marks after the move: + # ! ?', () => {
    const pos = Position.start();
    for (const san of ['e4+', 'e4#', 'e4!', 'e4?', 'e4!!', 'e4??', 'e4!?', 'e4?!', 'e4++', 'e4+!', 'e4#??'])
      expect(pos.fromSan(san), san).toEqual(mv('e2e4'));
    expect(pos.fromSan('Nf3+!?')).toEqual(mv('g1f3'));
    // And reads a move that gives check without its mark.
    expect(at('4k3/8/8/8/8/8/8/R3K3 w - - 0 1').fromSan('Ra8')).toEqual(mv('a1a8'));
    expect(at('7k/8/6K1/8/8/8/8/R7 w - - 0 1').fromSan('Ra8')).toEqual(mv('a1a8'));
  });

  it('allows castling written with zeros', () => {
    expect(at(CASTLES).fromSan('0-0')).toEqual(mv('e1g1'));
    expect(at(CASTLES).fromSan('0-0-0')).toEqual(mv('e1c1'));
    expect(at(CASTLES).fromSan('0-0-0+')).toEqual(mv('e1c1'));
    expect(at('r3k2r/8/8/8/8/8/8/4K3 b kq - 0 1').fromSan('0-0')).toEqual(mv('e8g8'));
    // But not with small letters, or without its dashes.
    expect(at(CASTLES).fromSan('o-o')).toBeNull();
    expect(at(CASTLES).fromSan('OO')).toBeNull();
    expect(at(CASTLES).fromSan('O-O-O-O')).toBeNull();
  });

  it('reads a king that goes two squares as castling, since it can be nothing else', () => {
    expect(at(CASTLES).fromSan('Kg1')).toEqual(mv('e1g1'));
    expect(at(CASTLES).fromSan('Kc1')).toEqual(mv('e1c1'));
    expect(at(CASTLES).fromSan('Ke1g1')).toEqual(mv('e1g1'));
    expect(at('r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1').fromSan('Kc8')).toEqual(mv('e8c8'));
    // And not where the king may not castle.
    expect(at('r3k2r/8/8/8/8/8/8/R3K2R w kq - 0 1').fromSan('Kg1')).toBeNull();
    expect(at('5rk1/8/8/8/8/8/8/R3K2R w KQ - 0 1').fromSan('Kg1')).toBeNull();
  });

  it('allows "e.p." after an en passant capture', () => {
    const pos = at('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 1');
    for (const san of ['exd6', 'exd6 e.p.', 'exd6e.p.', 'exd6 e.p.+', 'exd6+ e.p.', 'ed6 e.p.'])
      expect(pos.fromSan(san), san).toEqual(mv('e5d6'));
  });

  it('allows a capture without its x, and an x where nothing is taken', () => {
    const pos = at('4k3/8/8/3p4/4P3/4N3/2P5/4K3 w - - 0 1');
    expect(pos.fromSan('Nxd5')).toEqual(mv('e3d5'));
    expect(pos.fromSan('Nd5')).toEqual(mv('e3d5'));
    expect(pos.fromSan('exd5')).toEqual(mv('e4d5'));
    expect(pos.fromSan('ed5')).toEqual(mv('e4d5'));
    expect(pos.fromSan('Nc4')).toEqual(mv('e3c4'));
    expect(pos.fromSan('Nxc4')).toEqual(mv('e3c4'));
    expect(pos.fromSan('cxc3')).toEqual(mv('c2c3'));
  });

  it('never takes a pawn move without a file of its own for a capture', () => {
    // "d5" can only be a pawn on the d-file moving on, though the pawn on e4 could take there.
    const pos = at('4k3/8/8/3p4/4P3/8/8/4K3 w - - 0 1');
    expect(pos.fromSan('d5')).toBeNull();
    expect(pos.fromSan('exd5')).toEqual(mv('e4d5'));
    const two = at('4k3/8/8/4p3/3PP3/8/8/4K3 w - - 0 1');
    expect(two.fromSan('d5')).toEqual(mv('d4d5'));
    expect(two.fromSan('e5')).toBeNull();
    expect(two.fromSan('de5')).toEqual(mv('d4e5'));
  });

  it('allows a promotion without its =, and the piece in a small letter', () => {
    const pos = at('1n2k3/P7/8/8/8/8/1p6/N3K3 w - - 0 1');
    expect(pos.fromSan('a8=Q')).toEqual(mv('a7a8q'));
    expect(pos.fromSan('a8Q')).toEqual(mv('a7a8q'));
    expect(pos.fromSan('a8=q')).toEqual(mv('a7a8q'));
    expect(pos.fromSan('a8q')).toEqual(mv('a7a8q'));
    expect(pos.fromSan('a8=n')).toEqual(mv('a7a8n'));
    expect(pos.fromSan('a8R')).toEqual(mv('a7a8r'));
    expect(pos.fromSan('axb8=b')).toEqual(mv('a7b8b'));
    expect(pos.fromSan('axb8B+')).toEqual(mv('a7b8b'));
    expect(pos.fromSan('ab8n')).toEqual(mv('a7b8n'));
    // A pawn on the b-file promotes to a bishop: the small b is the piece, not a file.
    const black = at('1n2k3/P7/8/8/8/8/1p6/N3K3 b - - 0 1');
    expect(black.fromSan('b1b')).toEqual(mv('b2b1b'));
    expect(black.fromSan('b1=B')).toEqual(mv('b2b1b'));
    expect(black.fromSan('bxa1b')).toEqual(mv('b2a1b'));
  });

  it('wants a piece for a promotion, and none for any other move', () => {
    const pos = at('1n2k3/P7/8/8/8/8/1p6/N3K3 w - - 0 1');
    expect(pos.fromSan('a8')).toBeNull();
    expect(pos.fromSan('axb8')).toBeNull();
    expect(pos.fromSan('a8=K')).toBeNull();
    expect(pos.fromSan('a8=P')).toBeNull();
    expect(pos.fromSan('Kd2=Q')).toBeNull();
    expect(Position.start().fromSan('e4=Q')).toBeNull();
    expect(Position.start().fromSan('Nf3=Q')).toBeNull();
  });

  it('allows more of the starting square than is needed', () => {
    // Only the knight on b1 can go to d2.
    const pos = at('4k3/8/8/8/8/8/8/1N1QK3 w - - 0 1');
    for (const san of ['Nd2', 'Nbd2', 'N1d2', 'Nb1d2', 'Nb1xd2'])
      expect(pos.fromSan(san), san).toEqual(mv('b1d2'));
    expect(pos.fromSan('Qd1d2')).toEqual(mv('d1d2'));
    expect(pos.fromSan('Qdd2')).toEqual(mv('d1d2'));
    expect(pos.fromSan('Q1d2')).toEqual(mv('d1d2'));
    expect(pos.fromSan('Ke1e2')).toEqual(mv('e1e2'));
    // A pawn move with its starting square in full.
    expect(Position.start().fromSan('e2e4')).toEqual(mv('e2e4'));
  });

  it('does not read a starting square that is wrong', () => {
    const pos = at('4k3/8/8/8/8/8/8/1N1QK3 w - - 0 1');
    expect(pos.fromSan('Ngd2')).toBeNull();
    expect(pos.fromSan('N2d2')).toBeNull();
    expect(pos.fromSan('Nb2d2')).toBeNull();
    expect(pos.fromSan('Nc1d2')).toBeNull();
    expect(pos.fromSan('Qe1d2')).toBeNull();
    expect(Position.start().fromSan('e3e4')).toBeNull();
    expect(Position.start().fromSan('dxe4')).toBeNull();
  });

  it('does not read a move that two pieces could make, until it says which', () => {
    const pos = at('4k3/8/8/8/8/8/8/1N3N1K w - - 0 1');
    expect(pos.fromSan('Nd2')).toBeNull();
    expect(pos.fromSan('Nbd2')).toEqual(mv('b1d2'));
    expect(pos.fromSan('Nfd2')).toEqual(mv('f1d2'));
    // The rank does not tell these two apart.
    expect(pos.fromSan('N1d2')).toBeNull();
    const rooks = at('4k3/R7/8/8/8/8/8/R3K3 w - - 0 1');
    expect(rooks.fromSan('Ra4')).toBeNull();
    expect(rooks.fromSan('Raa4')).toBeNull();
    expect(rooks.fromSan('R7a4')).toEqual(mv('a7a4'));
    expect(rooks.fromSan('R1a4')).toEqual(mv('a1a4'));
  });

  it('reads a move that only one piece can make, when the other is pinned', () => {
    const pos = at('4k3/4r3/8/8/8/8/4N3/1N2K3 w - - 0 1');
    expect(pos.fromSan('Nc3')).toEqual(mv('b1c3'));
    expect(pos.fromSan('Nec3')).toBeNull();
  });

  it('does not read a move that is not legal, or text that is not a move', () => {
    const pos = Position.start();
    for (const san of [
      'e5',
      'Ke2',
      'Nd2',
      'Bc4',
      'Qh5',
      'Rh3',
      'O-O',
      'O-O-O',
      'exd3',
      'a1',
      'Ka1',
      'Nxf3?x',
    ])
      expect(pos.fromSan(san), san).toBeNull();
    for (const san of [
      '',
      ' ',
      'e9',
      'i4',
      'Zf3',
      'nf3',
      'Pe4',
      '1-0',
      '0-1',
      '1/2-1/2',
      '*',
      '--',
      'e4 ',
      ' e4',
      'e4e',
      'Nf3 Nf6',
      'e2-e4',
      '...',
    ])
      expect(pos.fromSan(san), `"${san}"`).toBeNull();
    // Black's move is not White's.
    expect(pos.fromSan('e6')).toBeNull();
    expect(play(Position.start(), 'e4').fromSan('e6')).toEqual(mv('e7e6'));
  });
});

describe('reading a move from UCI', () => {
  it('reads the two squares, and the piece of a promotion', () => {
    expect(Position.start().fromUci('e2e4')).toEqual(mv('e2e4'));
    expect(Position.start().fromUci('g1f3')).toEqual({ from: 6, to: 21 });
    const pos = at('1n2k3/P7/8/8/8/8/1p6/N3K3 w - - 0 1');
    expect(pos.fromUci('a7a8q')).toEqual({ from: 48, to: 56, promo: 'q' });
    expect(pos.fromUci('a7b8n')).toEqual({ from: 48, to: 57, promo: 'n' });
    expect(at('1n2k3/P7/8/8/8/8/1p6/N3K3 b - - 0 1').fromUci('b2a1r')).toEqual({
      from: 9,
      to: 0,
      promo: 'r',
    });
  });

  it('wants a piece for a promotion, and none for any other move', () => {
    const pos = at('1n2k3/P7/8/8/8/8/1p6/N3K3 w - - 0 1');
    expect(pos.fromUci('a7a8')).toBeNull();
    expect(pos.fromUci('a7a8k')).toBeNull();
    expect(pos.fromUci('a7a8Q')).toBeNull();
    expect(pos.fromUci('e1e2q')).toBeNull();
    expect(pos.isLegal({ from: 48, to: 56 })).toBe(false);
    expect(pos.isLegal({ from: 4, to: 12, promo: 'q' })).toBe(false);
  });

  it('does not read a move that is not legal, or text that is not a move', () => {
    const pos = Position.start();
    for (const uci of [
      'e2e5',
      'e1e2',
      'e7e5',
      'e3e4',
      'a1a1',
      'b1d2',
      'e1g1',
      '',
      'e2',
      'e2e',
      'e2e4e',
      'i2i4',
      'e0e4',
      'E2E4',
      'e2-e4',
      'e4',
      'Nf3',
      ' e2e4',
    ])
      expect(pos.fromUci(uci), `"${uci}"`).toBeNull();
  });

  it("reads castling as the king's move of two squares", () => {
    expect(at(CASTLES).fromUci('e1g1')).toEqual(mv('e1g1'));
    expect(at(CASTLES).fromUci('e1c1')).toEqual(mv('e1c1'));
    expect(at('r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1').fromUci('e8g8')).toEqual(mv('e8g8'));
    expect(at('r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1').fromUci('e8c8')).toEqual(mv('e8c8'));
  });

  it("reads castling written as the king taking its own rook, as chess.com's daily games write it", () => {
    expect(at(CASTLES).fromUci('e1h1')).toEqual(mv('e1g1'));
    expect(at(CASTLES).fromUci('e1a1')).toEqual(mv('e1c1'));
    expect(at('r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1').fromUci('e8h8')).toEqual(mv('e8g8'));
    expect(at('r3k2r/8/8/8/8/8/8/R3K2R b KQkq - 0 1').fromUci('e8a8')).toEqual(mv('e8c8'));
  });

  it('does not read king takes rook where castling is not legal', () => {
    // No right, a square between that is attacked, and a piece in the way.
    expect(at('r3k2r/8/8/8/8/8/8/R3K2R w kq - 0 1').fromUci('e1h1')).toBeNull();
    expect(at('5rk1/8/8/8/8/8/8/R3K2R w KQ - 0 1').fromUci('e1h1')).toBeNull();
    expect(at('6k1/8/8/8/8/8/8/RN2K2R w KQ - 0 1').fromUci('e1a1')).toBeNull();
    // A rook beside the king is not a rook to castle with, and nor is the other side's rook.
    expect(at('4k3/8/8/8/8/8/8/R2RK3 w Q - 0 1').fromUci('e1d1')).toBeNull();
    expect(at('4k3/8/8/8/8/8/8/R3KR2 w Q - 0 1').fromUci('e1f1')).toBeNull();
    expect(at('4k3/8/8/8/8/8/8/4K2r w - - 0 1').fromUci('e1h1')).toBeNull();
    // Nor is a rook anywhere but its corner, though the king could castle with the one that is there.
    const white = at('1k6/8/8/8/8/8/3RRR2/R3K2R w KQ - 0 1');
    for (const uci of ['e1d2', 'e1e2', 'e1f2']) expect(white.fromUci(uci), uci).toBeNull();
    expect(white.fromUci('e1h1')).toEqual(mv('e1g1'));
    expect(white.fromUci('e1a1')).toEqual(mv('e1c1'));
    const black = at('r3k2r/3rrr2/8/8/8/8/8/1K6 b kq - 0 1');
    for (const uci of ['e8d7', 'e8e7', 'e8f7']) expect(black.fromUci(uci), uci).toBeNull();
    expect(black.fromUci('e8h8')).toEqual(mv('e8g8'));
    expect(black.fromUci('e8a8')).toEqual(mv('e8c8'));
    // A rook on e1 that goes to h1 is a rook that goes to h1, and it cannot when a rook stands there.
    expect(at('3k4/8/8/8/8/8/3K4/4R3 w - - 0 1').fromUci('e1h1')).toEqual(mv('e1h1'));
    expect(at('3k4/8/8/8/8/8/3K4/4R2R w - - 0 1').fromUci('e1h1')).toBeNull();
    expect(at('3k4/8/8/8/8/8/3K4/R3R3 w - - 0 1').fromUci('e1a1')).toBeNull();
    // The king's move of two squares is not king takes rook: it stays a move that is not legal here.
    expect(at(CASTLES).isLegal(mv('e1h1'))).toBe(false);
    expect(at(CASTLES).isLegal(mv('e1a1'))).toBe(false);
  });

  it('says no to squares that are not on the board', () => {
    const pos = at('4k3/8/8/8/8/8/8/4K1N1 w - - 0 1');
    for (const m of [
      { from: 6, to: 64 },
      { from: 6, to: -4 },
      { from: 6, to: 70 },
      { from: -1, to: 5 },
      { from: 64, to: 4 },
      { from: 4, to: -5 },
      { from: 4, to: 3.5 },
      { from: 4, to: NaN },
    ])
      expect(pos.isLegal(m), JSON.stringify(m)).toBe(false);
    expect(pos.isLegal({ from: 6, to: 21 })).toBe(true);
  });
});

describe("chess.com's move code", () => {
  it('is two characters a move: the square left and the square reached', () => {
    expect(tcnOf([mv('e2e4'), mv('e7e5'), mv('g1f3'), mv('b8c6')])).toBe('mC0Kgv5Q');
    expect(movesOfTcn('mC0Kgv5Q')).toEqual([mv('e2e4'), mv('e7e5'), mv('g1f3'), mv('b8c6')]);
    expect(tcnOf([])).toBe('');
    expect(movesOfTcn('')).toEqual([]);
    // The last two squares of the board are "!" and "?".
    expect(tcnOf([mv('g8f6'), mv('h8g8')])).toBe('!T?!');
    expect(movesOfTcn('!T?!')).toEqual([mv('g8f6'), mv('h8g8')]);
  });

  it('writes a promotion as its piece and its direction, taking or not, and reads it back', () => {
    // From b7: taking towards the a-file, straight on, and taking towards the h-file.
    expect(tcnOf([mv('b7a8q'), mv('b7b8q'), mv('b7c8q')])).toBe('X{X~X}');
    expect(tcnOf([mv('b7a8n'), mv('b7b8n'), mv('b7c8n')])).toBe('X(X^X)');
    expect(tcnOf([mv('b7a8r'), mv('b7b8r'), mv('b7c8r')])).toBe('X[X_X]');
    expect(tcnOf([mv('b7a8b'), mv('b7b8b'), mv('b7c8b')])).toBe('X@X#X$');
    expect(movesOfTcn('X{X~X}')).toEqual([mv('b7a8q'), mv('b7b8q'), mv('b7c8q')]);
    expect(movesOfTcn('X(X^X)')).toEqual([mv('b7a8n'), mv('b7b8n'), mv('b7c8n')]);
    expect(movesOfTcn('X[X_X]')).toEqual([mv('b7a8r'), mv('b7b8r'), mv('b7c8r')]);
    expect(movesOfTcn('X@X#X$')).toEqual([mv('b7a8b'), mv('b7b8b'), mv('b7c8b')]);
    // Black promotes downwards, from the second rank.
    expect(tcnOf([mv('b2a1q'), mv('b2b1n'), mv('b2c1r')])).toBe('j{j^j]');
    expect(movesOfTcn('j{j^j]')).toEqual([mv('b2a1q'), mv('b2b1n'), mv('b2c1r')]);
  });

  it("agrees with the fixtures' writer and the engine check's reader for every move there can be", () => {
    const all: Move[] = [];
    for (let from = 0; from < 64; from++) for (let to = 0; to < 64; to++) all.push({ from, to });
    for (const promo of ['q', 'r', 'b', 'n'] as const)
      for (let file = 0; file < 8; file++)
        for (const side of [-1, 0, 1]) {
          if (file + side < 0 || file + side > 7) continue;
          all.push({ from: 48 + file, to: 56 + file + side, promo });
          all.push({ from: 8 + file, to: file + side, promo });
        }
    expect(all).toHaveLength(64 * 64 + 4 * 2 * 22);
    for (const m of all) {
      const tcn = tcnOf([m]);
      expect(tcn, uciOf(m)).toBe(tcnMove(m.from, m.to, m.promo));
      expect(tcnDecode(tcn), uciOf(m)).toEqual([uciOf(m)]);
      expect(movesOfTcn(tcn), uciOf(m)).toEqual([m]);
    }
    // And as one long code.
    expect(tcnOf(all)).toBe(tcnEncode(all.map(uciOf)));
    expect(movesOfTcn(tcnOf(all))).toEqual(all);
  });

  it('is not read when a character is outside the alphabet, or one is left over', () => {
    expect(movesOfTcn('mC0')).toBeNull();
    expect(movesOfTcn('m')).toBeNull();
    expect(movesOfTcn('m C0')).toBeNull();
    expect(movesOfTcn('mCé4')).toBeNull();
    expect(movesOfTcn('mC0K 5')).toBeNull();
    // The characters chess.com keeps for other kinds of chess, after the ones for promotions.
    for (const ch of ',./&-*+=') expect(movesOfTcn('m' + ch), ch).toBeNull();
    // A promotion cannot be the square a move starts from.
    expect(movesOfTcn('{a')).toBeNull();
    expect(movesOfTcn('$a')).toBeNull();
  });

  it('gives a move as it is written, legal or not, but no promotion off the side of the board', () => {
    // A king that takes its own rook is left as it is here.
    expect(movesOfTcn('eh')).toEqual([{ from: 4, to: 7 }]);
    // A "promotion" from the middle of the board goes one rank up, as the site's other reader has it.
    expect(movesOfTcn('C~')).toEqual([{ from: 28, to: 36, promo: 'q' }]);
    expect(tcnDecode('C~')).toEqual(['e4e5q']);
    // From the a-file towards the a-file, from the h-file towards the h-file, and off the first rank.
    expect(movesOfTcn('W{')).toBeNull();
    expect(movesOfTcn('3}')).toBeNull();
    expect(movesOfTcn('a~')).toBeNull();
    expect(movesOfTcn('W~')).toEqual([mv('a7a8q')]);
  });

  it("reads a promotion from any square as the site's other readers do, where it stays on the board", () => {
    const CODES = '{~}(^)[_]@#$';
    let read = 0;
    for (let from = 0; from < 64; from++)
      for (let c = 0; c < 12; c++) {
        // The fixtures' writer gives the character of the square the pawn leaves.
        const tcn = tcnMove(from, from)[0] + CODES[c];
        // Only a pawn on the second rank goes down the board. From anywhere else it goes up.
        const rank = (from >> 3) + (from < 16 ? -1 : 1);
        const file = (from & 7) + (c % 3) - 1;
        const moves = movesOfTcn(tcn);
        if (rank < 0 || rank > 7 || file < 0 || file > 7) expect(moves, tcn).toBeNull();
        else {
          expect(moves, tcn).toEqual([{ from, to: 8 * rank + file, promo: 'qnrb'[Math.floor(c / 3)] }]);
          expect(moves, tcn).toEqual(tcnMoves(tcn));
          expect(moves?.map(uciOf), tcn).toEqual(tcnDecode(tcn));
          read++;
        }
      }
    // Every square but the first and last ranks, less the codes that leave by the side of the board.
    expect(read).toBe(48 * 12 - 2 * 6 * 4);
  });
});

describe('replaying a game', () => {
  it('gives the moves in every form, and the position they end on', () => {
    const r = ok(replaySan(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Bxc6', 'dxc6', 'O-O']));
    expect(r.moves).toEqual(['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5', 'a7a6', 'b5c6', 'd7c6', 'e1g1'].map(mv));
    expect(r.san).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Bxc6', 'dxc6', 'O-O']);
    expect(r.uci).toEqual(['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5', 'a7a6', 'b5c6', 'd7c6', 'e1g1']);
    expect(r.tcn).toBe(tcnEncode(r.uci));
    expect(r.fen).toBe('r1bqkbnr/1pp2ppp/p1p5/4p3/4P3/5N2/PPPP1PPP/RNBQ1RK1 b kq - 1 5');
    expect(r.end).toBe('');
    expect(replayTcn(r.tcn)).toEqual(r);
  });

  it('writes the moves in standard form, however they were written', () => {
    const r = ok(replaySan(['e2e4', 'e5!', 'Ng1f3', 'Nb8c6?!', 'Bb5', 'a6', 'Bc6', 'dc6', '0-0']));
    expect(r.san).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Bxc6', 'dxc6', 'O-O']);
  });

  it('gives the start for no moves at all', () => {
    const none = { ok: true, moves: [], san: [], uci: [], tcn: '', fen: START_FEN, end: '' };
    expect(replaySan([])).toEqual(none);
    expect(replayTcn('')).toEqual(none);
    // A start that is not given, or is given as nothing, is the usual one.
    expect(replaySan([], undefined)).toEqual(none);
    expect(replaySan([], '')).toEqual(none);
    expect(replayTcn('', '')).toEqual(none);
  });

  it('starts from another position when it is given one', () => {
    const fen = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
    const r = ok(replaySan(['Nf3', 'Nc6'], fen));
    expect(r.fen).toBe('r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3');
    expect(replayTcn('gv5Q', fen)).toEqual(r);
    // Black moves first.
    const black = ok(replaySan(['e5', 'Nf3'], 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'));
    expect(black.fen).toBe('rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2');
    expect(black.uci).toEqual(['e7e5', 'g1f3']);
    // The same moves are not legal from the usual start.
    expect(replaySan(['e5', 'Nf3'])).toEqual({ ok: false, at: 0 });
  });

  it('says where a list of SAN moves stops being a game', () => {
    expect(replaySan(['e4', 'e5', 'Ke3'])).toEqual({ ok: false, at: 2 });
    expect(replaySan(['e4', 'e5', 'Ke2', 'Ke7', 'Ke1', 'Ke8', 'O-O'])).toEqual({ ok: false, at: 6 });
    expect(replaySan(['e4', 'what', 'Nf3'])).toEqual({ ok: false, at: 1 });
    expect(replaySan(['e5'])).toEqual({ ok: false, at: 0 });
    expect(replaySan(['f3', 'e5', 'g4', 'Qh4#', 'Kf2'])).toEqual({ ok: false, at: 4 });
    expect(replaySan(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Bxc6', 'dxc6', 'O-O', '1-0'])).toEqual({
      ok: false,
      at: 9,
    });
  });

  it('says where a move code stops being a game', () => {
    // e2e4 e7e5, and then e1e3.
    expect(replayTcn('mC0Keu')).toEqual({ ok: false, at: 2 });
    expect(replayTcn('0K')).toEqual({ ok: false, at: 0 });
    // A character outside the alphabet, in the second move.
    expect(replayTcn('mC0 gv')).toEqual({ ok: false, at: 1 });
    expect(replayTcn('mC,Kgv')).toEqual({ ok: false, at: 1 });
    // A character left over is a move that cannot be read: the one after the moves that can.
    expect(replayTcn('mC0Kg')).toEqual({ ok: false, at: 2 });
    expect(replayTcn('m')).toEqual({ ok: false, at: 0 });
    // A move that is not legal comes first when it comes first.
    expect(replayTcn('mCmCg')).toEqual({ ok: false, at: 1 });
    // A promotion where no pawn promotes, and a pawn that reaches the last rank without one.
    expect(replayTcn('mC0KC~')).toEqual({ ok: false, at: 2 });
    expect(replayTcn('W4', '4k3/P7/8/8/8/8/8/4K3 w - - 0 1')).toEqual({ ok: false, at: 0 });
    expect(ok(replayTcn('W~', '4k3/P7/8/8/8/8/8/4K3 w - - 0 1')).san).toEqual(['a8=Q+']);
  });

  it('plays nothing from a start it cannot read', () => {
    expect(replaySan(['e4'], 'not a position')).toEqual({ ok: false, at: 0 });
    expect(replaySan([], 'not a position')).toEqual({ ok: false, at: 0 });
    expect(replayTcn('mC', '8/8/8/8/8/8/8/8 w - - 0 1')).toEqual({ ok: false, at: 0 });
  });

  it("reads castling written as king takes rook in a move code, and gives it back as the king's move", () => {
    // 1. e4 e5 2. Nf3 Nf6 3. Be2 Be7 4. O-O O-O, the castling written e1h1 and e8h8.
    const daily = tcnEncode(['e2e4', 'e7e5', 'g1f3', 'g8f6', 'f1e2', 'f8e7', 'e1h1', 'e8h8']);
    expect(daily.slice(-4)).toBe('eh8?');
    const r = ok(replayTcn(daily));
    expect(r.san.slice(-2)).toEqual(['O-O', 'O-O']);
    expect(r.uci.slice(-2)).toEqual(['e1g1', 'e8g8']);
    expect(r.moves.slice(-2)).toEqual([mv('e1g1'), mv('e8g8')]);
    expect(r.tcn).toBe(tcnEncode(['e2e4', 'e7e5', 'g1f3', 'g8f6', 'f1e2', 'f8e7', 'e1g1', 'e8g8']));
    expect(r.fen).toBe('rnbq1rk1/ppppbppp/5n2/4p3/4P3/5N2/PPPPBPPP/RNBQ1RK1 w - - 6 5');
    // On the queen's side, for both colours.
    const sheltered = 'r3k2r/3p1p2/8/8/8/8/3P1P2/R3K2R w KQkq - 0 1';
    const long = ok(replayTcn(tcnEncode(['e1a1', 'e8a8']), sheltered));
    expect(long.san).toEqual(['O-O-O', 'O-O-O']);
    expect(long.uci).toEqual(['e1c1', 'e8c8']);
    expect(long.tcn).toBe(tcnEncode(['e1c1', 'e8c8']));
    expect(long.fen).toBe('2kr3r/3p1p2/8/8/8/8/3P1P2/2KR3R w - - 2 2');
    // And not where the king has moved before, or where the rook it is written to take is not in its corner.
    const moved = tcnEncode(['e1e2', 'e8e7', 'e2e1', 'e7e8', 'e1h1']);
    expect(replayTcn(moved, CASTLES)).toEqual({ ok: false, at: 4 });
    expect(replayTcn(tcnEncode(['e1e2']), '1k6/8/8/8/8/8/3RRR2/R3K2R w KQ - 0 1')).toEqual({
      ok: false,
      at: 0,
    });
  });
});

describe('how a game stood at its end', () => {
  it('says checkmate', () => {
    const r = ok(replaySan(['f3', 'e5', 'g4', 'Qh4#']));
    expect(r.end).toBe('checkmate');
    expect(r.san[3]).toBe('Qh4#');
    expect(at(r.fen).isCheckmate()).toBe(true);
    expect(at(r.fen).isStalemate()).toBe(false);
    expect(at(r.fen).legalMoves()).toEqual([]);
  });

  it('says stalemate', () => {
    // The shortest stalemate there is, from the start.
    const loyd = 'e3 a5 Qh5 Ra6 Qxa5 h5 h4 Rah6 Qxc7 f6 Qxd7+ Kf7 Qxb7 Qd3 Qxb8 Qh7 Qxc8 Kg6 Qe6';
    const r = ok(replaySan(loyd.split(' ')));
    expect(r.end).toBe('stalemate');
    expect(r.fen).toBe('5bnr/4p1pq/4Qpkr/7p/7P/4P3/PPPP1PP1/RNB1KBNR b KQ - 2 10');
    expect(at(r.fen).isStalemate()).toBe(true);
    expect(at(r.fen).isCheckmate()).toBe(false);
    expect(at(r.fen).inCheck()).toBe(false);
    expect(ok(replaySan(['Qf7'], '7k/8/6K1/8/8/8/8/5Q2 w - - 0 1')).end).toBe('stalemate');
  });

  it('says insufficient material when the last piece that could mate is gone', () => {
    const r = ok(replaySan(['Kxd2'], '8/8/8/8/8/k7/3p4/3K4 w - - 0 1'));
    expect(r.end).toBe('insufficient');
    // "Kd2" from e1 is that capture too, with its x left out. Stepping aside leaves the pawn.
    expect(ok(replaySan(['Kd2'], '8/8/8/8/8/k7/3p4/4K3 w - - 0 1')).end).toBe('insufficient');
    expect(ok(replaySan(['Ke2'], '8/8/8/8/8/k7/3p4/4K3 w - - 0 1')).end).toBe('');
  });

  it('says repetition when the last position has come up for the third time', () => {
    const dance = ['Nf3', 'Nf6', 'Ng1', 'Ng8'];
    expect(ok(replaySan([...dance, ...dance])).end).toBe('repetition');
    expect(ok(replaySan([...dance, ...dance].slice(0, 7))).end).toBe('');
    expect(ok(replaySan(dance)).end).toBe('');
    // The third time is counted wherever in the game the first two were.
    expect(ok(replaySan(['e4', 'e5', ...dance, 'Nc3', 'Nc6', 'Nb1', 'Nb8'])).end).toBe('repetition');
    expect(ok(replaySan(['e4', 'e5', ...dance, 'Nc3', 'Nc6', 'Nb1', 'Nb8', 'Nf3'])).end).toBe('');
    // A fourth time is still a repetition.
    expect(ok(replaySan([...dance, ...dance, ...dance])).end).toBe('repetition');
    expect(
      ok(replayTcn(tcnEncode(['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1', 'f6g8']))).end,
    ).toBe('repetition');
  });

  it('does not count a position from before a pawn moved or a piece was taken', () => {
    // The knights are back where they were, but the pawn is not.
    const dance = ['Nf3', 'Nf6', 'Ng1', 'Ng8'];
    expect(ok(replaySan([...dance, 'e4', 'e5', ...dance])).end).toBe('');
    expect(ok(replaySan([...dance, 'e4', 'e5', ...dance, ...dance])).end).toBe('repetition');
  });

  it('does not count a position in which castling was still allowed as the same one after', () => {
    // The rooks go out and back. The board is as at the start, but four rights have gone.
    const dance = ['Rg1', 'Rg8', 'Rh1', 'Rh8'];
    expect(ok(replaySan([...dance, ...dance], CASTLES)).end).toBe('');
    const r = ok(replaySan([...dance, ...dance, ...dance], CASTLES));
    expect(r.end).toBe('repetition');
    expect(r.fen).toBe('r3k2r/8/8/8/8/8/8/R3K2R w Qq - 12 7');
  });

  it('does not count a position in which a pawn could be taken en passant as the same one after', () => {
    const dance = ['Nf3', 'Nf6', 'Ng1', 'Ng8'];
    const fen = 'rnbqkbnr/pppp1ppp/8/4P3/8/8/PPPP1PPP/RNBQKBNR b KQkq - 0 2';
    // After ...d5 White may take on d6. Eight plies later the board is the same and White may not.
    expect(ok(replaySan(['d5', ...dance, ...dance], fen)).end).toBe('');
    expect(ok(replaySan(['d5', ...dance, ...dance, ...dance], fen)).end).toBe('repetition');
    // After ...a5 nothing can take, so that position is the same one each time.
    expect(ok(replaySan(['a5', ...dance, ...dance], fen)).end).toBe('repetition');
  });

  it('says fifty moves when a hundred plies have passed without a capture or a pawn move', () => {
    expect(ok(replaySan(['Rh2'], '4k3/8/8/8/8/8/8/4K2R w - - 99 80')).end).toBe('fifty');
    expect(ok(replaySan(['Rh2'], '4k3/8/8/8/8/8/8/4K2R w - - 98 80')).end).toBe('');
    expect(ok(replaySan(['Rh2', 'Kd8'], '4k3/8/8/8/8/8/8/4K2R w - - 99 80')).end).toBe('fifty');
    // A pawn move starts the count again.
    expect(ok(replaySan(['h4'], '4k3/8/8/8/8/8/7P/4K2R w - - 99 80')).end).toBe('');
    expect(ok(replaySan([], '4k3/8/8/8/8/8/8/4K2R w - - 100 80')).end).toBe('fifty');
  });

  it('names the first that applies: mate, stalemate, insufficient material, repetition, fifty moves', () => {
    // Mate on the hundredth ply.
    expect(ok(replaySan(['Ra8#'], '7k/8/6K1/8/8/8/8/R7 w - - 99 90')).end).toBe('checkmate');
    // Stalemate with a bishop and two kings on the board.
    expect(ok(replaySan(['Bc7'], 'k2B4/8/1K6/8/8/8/8/8 w - - 0 1')).end).toBe('stalemate');
    // A bishop and two kings on the hundredth ply.
    expect(ok(replaySan(['Bg2'], '4k3/8/8/8/8/8/8/4KB2 w - - 99 60')).end).toBe('insufficient');
    // A third repetition on the hundredth ply. Two knights are enough to play on.
    const dance = ['Nf3', 'Nf6', 'Ng1', 'Ng8'];
    const r = ok(replaySan([...dance, ...dance], '4k1n1/8/8/8/8/8/8/4K1N1 w - - 92 50'));
    expect(r.fen).toBe('4k1n1/8/8/8/8/8/8/4K1N1 w - - 100 54');
    expect(r.end).toBe('repetition');
    // A third repetition with a bishop and two kings on the board.
    const kings = ['Kd1', 'Kd8', 'Ke1', 'Ke8'];
    expect(ok(replaySan([...kings, ...kings], '4k3/8/8/8/8/8/8/4KB2 w - - 0 1')).end).toBe('insufficient');
  });

  it('says so of a start that is already over', () => {
    expect(ok(replaySan([], 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3')).end).toBe(
      'checkmate',
    );
    expect(ok(replayTcn('', '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1')).end).toBe('stalemate');
    expect(ok(replaySan([], '8/8/8/3k4/8/3K4/8/8 w - - 0 1')).end).toBe('insufficient');
  });
});

describe('material that cannot mate', () => {
  it.each([
    ['two kings', '8/8/8/3k4/8/3K4/8/8 w - - 0 1', true],
    ['a bishop', '8/8/8/3k4/8/3KB3/8/8 w - - 0 1', true],
    ['a knight', '8/8/8/3k4/8/3Kn3/8/8 w - - 0 1', true],
    ['a bishop each, on squares of one colour', '8/8/8/3kb3/8/3KB3/8/8 w - - 0 1', true],
    ['a bishop each, on squares of both colours', '8/8/8/3kb3/8/3K4/8/5B2 w - - 0 1', false],
    ['two bishops of one side on squares of one colour', '8/8/8/3k4/8/3KB1B1/8/8 w - - 0 1', true],
    ['two bishops of one side on squares of both colours', '8/8/8/3k4/8/3KB3/8/5B2 w - - 0 1', false],
    ['three bishops on squares of one colour', '8/6b1/8/3k4/8/3KB1B1/8/8 w - - 0 1', true],
    ['three bishops, one of them on the other colour', '8/8/6b1/3k4/8/3KB1B1/8/8 w - - 0 1', false],
    ['a knight each', '8/8/4n3/3k4/8/3K4/4N3/8 w - - 0 1', false],
    ['two knights', '8/8/8/3k4/8/3K4/4NN2/8 w - - 0 1', false],
    ['a bishop and a knight', '8/8/8/3k4/8/3KBN2/8/8 w - - 0 1', false],
    ['a bishop against a knight', '8/8/4n3/3k4/8/3KB3/8/8 w - - 0 1', false],
    ['a pawn', '8/8/8/3k4/8/3KP3/8/8 w - - 0 1', false],
    ['a black pawn', '8/8/8/3kp3/8/3K4/8/8 w - - 0 1', false],
    ['a rook', '8/8/8/3k4/8/3KR3/8/8 w - - 0 1', false],
    ['a queen', '8/8/8/3kq3/8/3K4/8/8 b - - 0 1', false],
    ['the whole army', START_FEN, false],
  ])('%s: %s', (_what, fen, cannot) => {
    expect(at(fen).insufficientMaterial()).toBe(cannot);
  });

  it('counts the colour of a square by file and rank, in every corner', () => {
    // a1 and h8 are dark, a8 and h1 are light.
    expect(at('7b/8/3k4/8/8/3K4/8/B7 w - - 0 1').insufficientMaterial()).toBe(true);
    expect(at('b7/8/3k4/8/8/3K4/8/7B w - - 0 1').insufficientMaterial()).toBe(true);
    expect(at('b7/8/3k4/8/8/3K4/8/B7 w - - 0 1').insufficientMaterial()).toBe(false);
    expect(at('7b/8/3k4/8/8/3K4/8/7B w - - 0 1').insufficientMaterial()).toBe(false);
  });
});

describe('the key of a position', () => {
  it('is the FEN without its two counters', () => {
    expect(Position.start().key()).toBe('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -');
    expect(at('4k3/8/8/8/3Pp3/8/8/4K3 b - d3 7 30').key()).toBe('4k3/8/8/8/3Pp3/8/8/4K3 b - d3');
  });

  it('is the same for the same position reached by other moves, and at another time', () => {
    const a = play(Position.start(), 'Nf3 Nf6 Nc3 Nc6');
    const b = play(Position.start(), 'Nc3 Nc6 Nf3 Nf6 Ng1 Ng8 Nf3 Nf6');
    expect(a.key()).toBe(b.key());
    expect(a.fen()).not.toBe(b.fen());
  });

  it('differs with the side to move, the castling rights, and an en passant capture there to make', () => {
    expect(at('4k3/8/8/8/8/8/8/4K2R w K - 0 1').key()).not.toBe(at('4k3/8/8/8/8/8/8/4K2R b K - 0 1').key());
    expect(at('4k3/8/8/8/8/8/8/4K2R w K - 0 1').key()).not.toBe(at('4k3/8/8/8/8/8/8/4K2R w - - 0 1').key());
    expect(at('4k3/8/8/8/3Pp3/8/8/4K3 b - d3 0 1').key()).not.toBe(
      at('4k3/8/8/8/3Pp3/8/8/4K3 b - - 0 1').key(),
    );
    // A square that was jumped over but cannot be taken on makes no difference.
    expect(at('4k3/8/8/8/3P4/8/8/4K3 b - d3 0 1').key()).toBe(at('4k3/8/8/8/3P4/8/8/4K3 b - - 0 1').key());
  });
});
