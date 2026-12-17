// The rules of standard chess: which moves are legal, how a move is written, and how a game stood
// when it ended. The worker uses it to turn the moves of a PGN file or of a Lichess game into
// chess.com's move code ("tcn") and a final position, and to turn a stored move code back into SAN
// for display and UCI for the engine.
//
// Chess960 is not here, as the site leaves variants out: castling is a king on e1 or e8 with a rook
// in its corner. A game that starts from another position and castles that way, or not at all, is
// read like any other.

/** 0 to 63: a1 is 0, h1 is 7, a8 is 56. The same numbering as chess.com's tcn. */
export type Square = number;

export interface Move {
  from: Square;
  to: Square;
  promo?: 'q' | 'r' | 'b' | 'n';
}

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

// A piece is a number: its kind, plus 8 when it is Black's. An empty square is 0.
const [PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING] = [1, 2, 3, 4, 5, 6];
/** The letter of each piece in a FEN, at the piece's own number. An empty square is a space. */
const LETTERS = ' PNBRQK  pnbrqk';
const FILES = 'abcdefgh';
/** One step of a rook each way, then one of a bishop. A queen and a king take all eight. */
const STEPS = [1, -1, 8, -8, 7, -7, 9, -9];
const JUMPS = [6, -6, 10, -10, 15, -15, 17, -17];
/**
 * chess.com's alphabet: the 64 squares from a1, then the twelve ways to promote. Queen, knight, rook
 * and bishop have three each: taking towards the a-file, straight on, taking towards the h-file.
 */
const TCN = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!?{~}(^)[_]@#$';
const PROMO = ['q', 'n', 'r', 'b'] as const;
/** What fromSan reads: a move or castling, then any marks. It allows more than san() writes. */
const SAN =
  /^(?:([NBRQK]?)([a-h]?)([1-8]?)x?([a-h])([1-8])=?([QRBNqrbn]?)|([O0]-[O0])(-[O0])?)(?:\s*e\.p\.|[+#!?])*$/;
const FEN = /^\s*(\S+)\s+([wb])\s+(-|[KQkq]+)\s+(-|[a-h][36])(?:\s+(\d+))?(?:\s+(\d+))?\s*$/;

/** Does a step from `at` to `to` stay on the board? One that leaves by a side lands files away. */
const on = (to: number, at: number): boolean => (to & ~63) === 0 && Math.abs((to & 7) - (at & 7)) < 3;
const squareOf = (file: string, rank: string): Square => FILES.indexOf(file) + 8 * (+rank - 1);
const name = (s: Square): string => `${FILES[s & 7]}${(s >> 3) + 1}`;
/** The castling rights that end when a piece leaves this square or is taken on it: a rook's or a king's. */
const rightsAt = (s: Square): number =>
  s === 7 ? 1 : s === 0 ? 2 : s === 4 ? 3 : s === 63 ? 4 : s === 56 ? 8 : s === 60 ? 12 : 0;

export class Position {
  /** The 64 squares, a1 first. */
  private b: Int8Array;
  /** 0 when White is to move, 1 when Black is. */
  private side: number;
  /** Castling rights, a bit each: 1 and 2 for White's king's side and queen's side, 4 and 8 for Black's. */
  private rights: number;
  /** The square a pawn has just jumped over, or -1. Whether it can be taken there is asked when needed. */
  private ep: number;
  private half: number;
  private full: number;

  private constructor(b: Int8Array, side: number, rights: number, ep: number, half: number, full: number) {
    this.b = b;
    this.side = side;
    this.rights = rights;
    this.ep = ep;
    this.half = half;
    this.full = full;
  }

  static start(): Position {
    return Position.fromFen(START_FEN)!;
  }

  /** null when the text is not a position this module can play from. */
  static fromFen(fen: string): Position | null {
    const f = FEN.exec(fen);
    // Eight rows of eight squares, the eighth rank first.
    const rows = f ? f[1].replace(/[1-8]/g, (n) => ' '.repeat(+n)).split('/') : [];
    if (!f || rows.length !== 8 || rows.some((row) => row.length !== 8)) return null;
    const side = f[2] === 'w' ? 0 : 1;
    const p = new Position(new Int8Array(64), side, 0, -1, +(f[5] || 0), +(f[6] || 1));
    const b = p.b;
    for (let s = 0; s < 64; s++) b[s] = LETTERS.indexOf(rows[7 - (s >> 3)][s & 7]);
    // Every letter is a piece. The rules count on one king a side, and on a pawn always having a
    // square ahead of it.
    const kings = f[1].split('K').length === 2 && f[1].split('k').length === 2;
    if (b.includes(-1) || !kings || /[Pp]/.test(rows[0] + rows[7])) return null;
    const them = (side ^ 1) << 3;
    // Nor can the side that has just moved have left its king to be taken.
    if (p.attacked(b.indexOf(KING | them), side)) return null;
    // A castling right or an en passant square that the board contradicts is dropped, and the rest
    // is played from. So is castling that is not from e1 or e8 with a rook in its corner.
    for (let i = 0; i < 4; i++) if (f[3].includes('KQkq'[i])) p.rights |= 1 << i;
    for (const s of [0, 4, 7, 56, 60, 63])
      if (b[s] !== (((s & 7) === 4 ? KING : ROOK) | (s > 7 ? 8 : 0))) p.rights &= ~rightsAt(s);
    const ep = f[4] === '-' ? -1 : squareOf(f[4][0], f[4][1]);
    const fwd = side ? -8 : 8;
    const jumped = ep >> 3 === (side ? 2 : 5) && !b[ep] && !b[ep + fwd] && b[ep - fwd] === (PAWN | them);
    if (jumped) p.ep = ep;
    return p;
  }

  clone(): Position {
    return new Position(this.b.slice(), this.side, this.rights, this.ep, this.half, this.full);
  }

  get turn(): 'w' | 'b' {
    return this.side ? 'b' : 'w';
  }

  /** The fifty-move counter, in plies. */
  get halfmoves(): number {
    return this.half;
  }

  /** Full FEN. The en passant square is written only when a pawn can legally capture there. */
  fen(): string {
    return `${this.key()} ${this.half} ${this.full}`;
  }

  /**
   * Board, side to move, castling rights and en passant square (same rule as fen): equal exactly for
   * positions that count as a repetition.
   */
  key(): string {
    let board = '';
    for (let s = 56; s >= 0; s -= 8) {
      for (let f = 0; f < 8; f++) board += LETTERS[this.b[s + f]];
      if (s) board += '/';
    }
    // The empty squares are spaces so far. A FEN counts each run of them.
    board = board.replace(/ +/g, (gap) => String(gap.length));
    let rights = '';
    for (let i = 0; i < 4; i++) if (this.rights & (1 << i)) rights += 'KQkq'[i];
    const ep = this.ep >= 0 && this.origins(this.ep, PAWN).some((from) => this.safe(from, this.ep));
    return `${board} ${this.turn} ${rights || '-'} ${ep ? name(this.ep) : '-'}`;
  }

  legalMoves(): Move[] {
    const out: Move[] = [];
    for (let to = 0; to < 64; to++)
      for (const from of this.origins(to)) {
        if (!this.safe(from, to)) continue;
        if (this.promotes(from, to)) for (const promo of PROMO) out.push({ from, to, promo });
        else out.push({ from, to });
      }
    return out;
  }

  isLegal(m: Move): boolean {
    const p = this.b[m.from];
    // A square off the board holds nothing, not even the 0 of an empty one.
    if (!(p > 0) || p >> 3 !== this.side || !(this.b[m.to] >= 0)) return false;
    if ((m.promo !== undefined) !== this.promotes(m.from, m.to)) return false;
    return this.origins(m.to, p & 7).includes(m.from) && this.safe(m.from, m.to);
  }

  /** Play a legal move. Castling is a king move of two squares (e1g1). */
  play(m: Move): void {
    const { b, side } = this;
    const { from, to } = m;
    const p = b[from];
    const kind = p & 7;
    const fwd = side ? -8 : 8;
    this.half = kind === PAWN || b[to] ? 0 : this.half + 1;
    b[from] = 0;
    b[to] = m.promo ? (LETTERS.indexOf(m.promo) & 7) | (side << 3) : p;
    // En passant: the pawn that is taken stands beside the one that takes, not where it lands.
    if (kind === PAWN && to === this.ep) b[to - fwd] = 0;
    if (kind === KING && Math.abs(to - from) === 2) {
      // Castling: the rook comes from its corner to the square the king crossed.
      const corner = to > from ? to + 1 : to - 2;
      b[(from + to) >> 1] = b[corner];
      b[corner] = 0;
    }
    this.rights &= ~(rightsAt(from) | rightsAt(to));
    this.ep = kind === PAWN && to - from === 2 * fwd ? from + fwd : -1;
    this.full += side;
    this.side = side ^ 1;
  }

  /**
   * SAN of a legal move, asked before it is played: piece letter, the least disambiguation the
   * standard asks for (file, else rank, else both), x, =Q, O-O / O-O-O, and + or #.
   */
  san(m: Move): string {
    const next = this.clone();
    next.play(m);
    const mark = next.inCheck() ? (next.stuck() ? '#' : '+') : '';
    const kind = this.b[m.from] & 7;
    if (kind === KING && Math.abs(m.to - m.from) === 2) return (m.to > m.from ? 'O-O' : 'O-O-O') + mark;
    // Only a pawn can land on the square another pawn jumped over, and only by taking it.
    const takes = this.b[m.to] || (kind === PAWN && m.to === this.ep) ? 'x' : '';
    const from = name(m.from);
    let who = LETTERS[kind];
    if (kind === PAWN) who = takes ? from[0] : '';
    else {
      // Other pieces of the same kind that could go there too. One that is pinned does not count.
      const rivals = this.origins(m.to, kind).filter((s) => s !== m.from && this.safe(s, m.to));
      const sameFile = rivals.some((s) => (s & 7) === (m.from & 7));
      const sameRank = rivals.some((s) => s >> 3 === m.from >> 3);
      if (rivals.length) who += !sameFile ? from[0] : !sameRank ? from[1] : from;
    }
    return who + takes + name(m.to) + (m.promo ? '=' + m.promo.toUpperCase() : '') + mark;
  }

  /**
   * The one legal move a SAN names, or null. Tolerant in what it reads: trailing + # ! ?, "0-0" and
   * "0-0-0" for castling, "e.p.", a missing or extra "x", a missing "=" before a promotion piece,
   * lower-case promotion piece, more disambiguation than needed ("Nbd2" when only one knight can go
   * there, "Qd1d2").
   */
  fromSan(san: string): Move | null {
    const r = SAN.exec(san);
    if (!r) return null;
    if (r[7]) {
      const from = this.side * 56 + 4;
      const m = { from, to: from + (r[8] ? -2 : 2) };
      // Another piece on the king's square could have a move of its own between those two squares.
      return (this.b[from] & 7) === KING && this.isLegal(m) ? m : null;
    }
    const kind = LETTERS.indexOf(r[1] || 'P');
    const to = squareOf(r[4], r[5]);
    // A pawn that names no file of its own stays on its file: "d5" is never a capture.
    const file = r[2] || (kind === PAWN ? r[4] : '');
    const found = this.origins(to, kind).filter(
      (s) => (!file || FILES[s & 7] === file) && (!r[3] || s >> 3 === +r[3] - 1) && this.safe(s, to),
    );
    const promo = r[6].toLowerCase() as '' | NonNullable<Move['promo']>;
    if (found.length !== 1 || (promo !== '') !== this.promotes(found[0], to)) return null;
    return promo ? { from: found[0], to, promo } : { from: found[0], to };
  }

  /**
   * "e2e4", "e7e8q". Castling is accepted as the king's two-square move (e1g1) and as
   * king-takes-own-rook (e1h1), which is how chess.com's daily games write it. null when the move is
   * not legal.
   */
  fromUci(uci: string): Move | null {
    const r = /^([a-h])([1-8])([a-h])([1-8])([qrbn]?)$/.exec(uci);
    if (!r) return null;
    const from = squareOf(r[1], r[2]);
    let to = squareOf(r[3], r[4]);
    // A king never goes three squares one way or four the other. From its own square that is where
    // its rooks stand, and the king taking one of them can only mean castling.
    const d = to === from + 3 ? 2 : to === from - 4 ? -2 : 0;
    if (d && (this.b[from] & 7) === KING) to = from + d;
    const m: Move = r[5] ? { from, to, promo: r[5] as Move['promo'] } : { from, to };
    return this.isLegal(m) ? m : null;
  }

  inCheck(): boolean {
    return this.attacked(this.b.indexOf(KING | (this.side << 3)), this.side ^ 1);
  }

  isCheckmate(): boolean {
    return this.inCheck() && this.stuck();
  }

  isStalemate(): boolean {
    return !this.inCheck() && this.stuck();
  }

  /**
   * Neither side can ever mate: K v K, K+B v K, K+N v K, and K+B v K+B with both bishops on the same
   * colour of square. So too with more bishops, as long as every one of them stands on that colour.
   */
  insufficientMaterial(): boolean {
    let knights = 0;
    let shades = 0;
    for (let s = 0; s < 64; s++) {
      const kind = this.b[s] & 7;
      if (kind === KNIGHT) knights++;
      else if (kind === BISHOP) shades |= 1 << ((s ^ (s >> 3)) & 1);
      else if (kind && kind !== KING) return false;
    }
    return knights ? knights === 1 && !shades : shades !== 3;
  }

  /** The side to move has no legal move. */
  private stuck(): boolean {
    const { b, side } = this;
    const king = b.indexOf(KING | (side << 3));
    // Most often the king itself has a square to go to, and that is quick to find.
    for (const d of STEPS) {
      const free = on(king + d, king) && (!b[king + d] || b[king + d] >> 3 !== side);
      if (free && this.safe(king, king + d)) return false;
    }
    for (let to = 0; to < 64; to++) if (this.origins(to).some((from) => this.safe(from, to))) return false;
    return true;
  }

  /** The move takes a pawn to the far rank. */
  private promotes(from: Square, to: Square): boolean {
    return (this.b[from] & 7) === PAWN && to >> 3 === (this.side ? 0 : 7);
  }

  /**
   * The squares from which the side to move has a piece that can go to `to` as the pieces move,
   * before asking whether the king is left attacked. `kind` keeps one kind of piece. A SAN is read
   * and written from these few squares, without listing every move.
   */
  private origins(to: Square, kind = 0): Square[] {
    const { b, side } = this;
    if (b[to] && b[to] >> 3 === side) return [];
    const pawn = PAWN | (side << 3);
    const back = side ? 8 : -8;
    // A piece goes where it bears. A pawn goes sideways only to take, en passant included,
    const out = this.bearers(to, side, kind, b[to] !== 0 || to === this.ep);
    // and straight on only to an empty square: one, or two at once from where it starts.
    if (!b[to] && (!kind || kind === PAWN) && on(to + back, to)) {
      if (b[to + back] === pawn) out.push(to + back);
      else if (!b[to + back] && to >> 3 === (side ? 4 : 3) && b[to + 2 * back] === pawn)
        out.push(to + 2 * back);
    }
    // Castling. A right says that the king and that rook have not moved. The squares between them
    // must be empty, and the king may not be in check or cross an attacked square. The square it
    // lands on is tested as every other move's is.
    const home = side * 56 + 4;
    const d = to > home ? 1 : -1;
    const right = (d > 0 ? 1 : 2) << (2 * side);
    const clear = !b[to] && !b[home + d] && (d > 0 || !b[home - 3]);
    if ((!kind || kind === KING) && Math.abs(to - home) === 2 && this.rights & right && clear)
      if (!this.attacked(home, side ^ 1) && !this.attacked(home + d, side ^ 1)) out.push(home);
    return out;
  }

  /**
   * The squares from which a piece of one side (0 for White, 1 for Black) bears on a square: it
   * attacks it, and could take what stands there. `kind` keeps one kind of piece, and `pawns` false
   * leaves the pawns out.
   */
  private bearers(to: Square, by: number, kind = 0, pawns = true): Square[] {
    const b = this.b;
    const out: Square[] = [];
    if (!kind || kind === KNIGHT)
      for (const d of JUMPS) if (on(to + d, to) && b[to + d] === (KNIGHT | (by << 3))) out.push(to + d);
    // Only the lines that kind of piece moves along need to be looked down.
    const first = kind === BISHOP || kind === PAWN ? 4 : 0;
    const last = kind === KNIGHT ? 0 : kind === ROOK ? 4 : 8;
    for (let i = first; i < last; i++) {
      const d = STEPS[i];
      for (let at = to, s = to + d; on(s, at); at = s, s += d) {
        const k = b[s] & 7;
        if (!k) continue;
        // A king and a pawn reach one square only, and a pawn only forwards and to the side.
        const near = at === to && (k === KING || (k === PAWN && pawns && i > 3 && d < 0 === !by));
        const fits = k === QUEEN || k === (i < 4 ? ROOK : BISHOP) || near;
        if (b[s] >> 3 === by && (!kind || k === kind) && fits) out.push(s);
        break;
      }
    }
    return out;
  }

  private attacked(sq: Square, by: number): boolean {
    return this.bearers(sq, by).length > 0;
  }

  /** Does the move leave the mover's own king out of attack? The board is changed and put back. */
  private safe(from: Square, to: Square): boolean {
    const { b, side } = this;
    const p = b[from];
    // The man taken stands on the square moved to, except en passant.
    const at = (p & 7) === PAWN && to === this.ep ? to + (side ? 8 : -8) : to;
    const taken = b[at];
    b[at] = 0;
    b[from] = 0;
    b[to] = p;
    const ok = !this.attacked(b.indexOf(KING | (side << 3)), side ^ 1);
    b[from] = p;
    b[to] = 0;
    b[at] = taken;
    return ok;
  }
}

export function uciOf(m: Move): string {
  return name(m.from) + name(m.to) + (m.promo || '');
}

/**
 * chess.com's tcn: two characters a move. A promotion's second character says the piece and which
 * way the pawn went, in place of the square it reached.
 */
export function tcnOf(moves: readonly Move[]): string {
  let out = '';
  for (const m of moves)
    out += TCN[m.from] + TCN[m.promo ? 65 + 3 * PROMO.indexOf(m.promo) + (m.to & 7) - (m.from & 7) : m.to];
  return out;
}

/** The move at one place in a move code, or null when it cannot be read. */
function tcnMove(tcn: string, i: number): Move | null {
  const from = TCN.indexOf(tcn.charAt(2 * i) || ' ');
  const code = TCN.indexOf(tcn.charAt(2 * i + 1) || ' ');
  if (from < 0 || from > 63 || code < 0) return null;
  if (code < 64) return { from, to: code };
  // A promotion: one rank on. A pawn on the second rank is Black's, and goes down the board.
  const to = from + (from < 16 ? -8 : 8) + ((code - 64) % 3) - 1;
  return on(to, from) ? { from, to, promo: PROMO[Math.floor((code - 64) / 3)] } : null;
}

/**
 * null when a character is outside the alphabet or the length is odd. Moves come back as written: a
 * king-takes-own-rook castling is not resolved here (replayTcn does that).
 */
export function movesOfTcn(tcn: string): Move[] | null {
  const out: Move[] = [];
  for (let i = 0; 2 * i < tcn.length; i++) {
    const m = tcnMove(tcn, i);
    if (!m) return null;
    out.push(m);
  }
  return out;
}

export interface Replay {
  /** The moves as played, castling as the king's two-square move. */
  moves: Move[];
  san: string[];
  uci: string[];
  tcn: string;
  /** The final position. */
  fen: string;
  /**
   * How the final position stands: 'checkmate', 'stalemate', 'insufficient', 'repetition' (the final
   * position has now occurred at least three times in the game), 'fifty' (the counter has reached
   * 100 plies), or '' for none of these. The first that applies, in that order.
   */
  end: 'checkmate' | 'stalemate' | 'insufficient' | 'repetition' | 'fifty' | '';
}

type Replayed = ({ ok: true } & Replay) | { ok: false; at: number };

function replay(count: number, read: (pos: Position, i: number) => Move | null, startFen?: string): Replayed {
  const start = Position.fromFen(startFen || START_FEN);
  // From a start that cannot be read, not even the first move can be played.
  if (!start) return { ok: false, at: 0 };
  const pos = start.clone();
  const moves: Move[] = [];
  const san: string[] = [];
  for (let i = 0; i < count; i++) {
    const m = read(pos, i);
    if (!m) return { ok: false, at: i };
    moves.push(m);
    san.push(pos.san(m));
    pos.play(m);
  }
  // A position cannot come back from before the last capture or pawn move, so the game is played
  // through again and only the plies since then are compared with its end.
  const key = pos.key();
  let seen = 1;
  for (let i = 0; pos.halfmoves >= 8 && i < count; i++) {
    if (i >= count - pos.halfmoves && start.key() === key) seen++;
    start.play(moves[i]);
  }
  let end: Replay['end'] = '';
  if (pos.isCheckmate()) end = 'checkmate';
  else if (pos.isStalemate()) end = 'stalemate';
  else if (pos.insufficientMaterial()) end = 'insufficient';
  else if (seen >= 3) end = 'repetition';
  else if (pos.halfmoves >= 100) end = 'fifty';
  return { ok: true, moves, san, uci: moves.map(uciOf), tcn: tcnOf(moves), fen: pos.fen(), end };
}

/**
 * Play SAN moves from a position (the usual start when no FEN is given). `at` is the index of the
 * first move that could not be read or was not legal.
 */
export function replaySan(san: readonly string[], startFen?: string): Replayed {
  return replay(san.length, (pos, i) => pos.fromSan(san[i]), startFen);
}

/**
 * The same from a tcn string. Castling written as king-takes-own-rook is accepted and comes back as
 * the two-square king move.
 */
export function replayTcn(tcn: string, startFen?: string): Replayed {
  const read = (pos: Position, i: number): Move | null => {
    const m = tcnMove(tcn, i);
    // Nearly every move is legal as it is written. One that is not may be that way of castling.
    return m && (pos.isLegal(m) ? m : pos.fromUci(uciOf(m)));
  };
  return replay(Math.ceil(tcn.length / 2), read, startFen);
}
