// A small board that follows a game it is told the moves of. It does not know the rules:
// it trusts that the moves are legal, which the pool's test checks with a real chess library.
// It exists so that the fixtures can give each game its final position without that library.

import type { TcnMove } from './tcn.ts';

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

export class Board {
  /** 64 squares, a1 first. '' is empty, upper case is White. */
  sq: string[] = new Array<string>(64).fill('');
  white = true;
  castle = '';
  /** The square a pawn just jumped over, or -1. */
  ep = -1;
  half = 0;
  full = 1;

  constructor(fen: string = START_FEN) {
    const [place, turn, castle, , half, full] = fen.split(' ');
    let r = 7;
    let f = 0;
    for (const ch of place) {
      if (ch === '/') {
        r--;
        f = 0;
      } else if (ch >= '1' && ch <= '8') f += +ch;
      else this.sq[r * 8 + f++] = ch;
    }
    this.white = turn !== 'b';
    this.castle = castle === '-' ? '' : castle;
    this.half = +half || 0;
    this.full = +full || 1;
  }

  /** Play one move. A king moving two files is castling, and a pawn taking onto an empty square is en passant. */
  move({ from, to, promo }: TcnMove): void {
    const p = this.sq[from];
    const kind = p.toLowerCase();
    const capture = this.sq[to] !== '';
    this.sq[from] = '';
    let ep = -1;
    if (kind === 'p') {
      if (from % 8 !== to % 8 && !capture) this.sq[to + (this.white ? -8 : 8)] = '';
      if (Math.abs(to - from) === 16) ep = (from + to) / 2;
    }
    if (kind === 'k' && Math.abs((to % 8) - (from % 8)) === 2) {
      const rank = from - (from % 8);
      const short = to % 8 === 6;
      const rookFrom = rank + (short ? 7 : 0);
      this.sq[rank + (short ? 5 : 3)] = this.sq[rookFrom];
      this.sq[rookFrom] = '';
    }
    this.sq[to] = promo ? (this.white ? promo.toUpperCase() : promo) : p;
    if (this.castle) {
      const lose = (chars: string): void => {
        for (const c of chars) this.castle = this.castle.replace(c, '');
      };
      if (kind === 'k') lose(this.white ? 'KQ' : 'kq');
      for (const s of [from, to]) {
        if (s === 0) lose('Q');
        else if (s === 7) lose('K');
        else if (s === 56) lose('q');
        else if (s === 63) lose('k');
      }
    }
    this.ep = ep;
    this.half = kind === 'p' || capture ? 0 : this.half + 1;
    if (!this.white) this.full++;
    this.white = !this.white;
  }

  /**
   * The position as FEN. The en passant square is written only when a pawn stands ready to
   * take, which is how chess.com and current chess libraries write it.
   */
  fen(): string {
    let place = '';
    for (let r = 7; r >= 0; r--) {
      let gap = 0;
      for (let f = 0; f < 8; f++) {
        const p = this.sq[r * 8 + f];
        if (!p) gap++;
        else {
          if (gap) place += gap;
          gap = 0;
          place += p;
        }
      }
      if (gap) place += gap;
      if (r) place += '/';
    }
    let ep = '-';
    if (this.ep >= 0) {
      const pawn = this.white ? 'P' : 'p';
      const rank = this.ep + (this.white ? -8 : 8);
      const f = this.ep % 8;
      if ((f > 0 && this.sq[rank - 1] === pawn) || (f < 7 && this.sq[rank + 1] === pawn))
        ep = 'abcdefgh'[f] + (Math.floor(this.ep / 8) + 1);
    }
    return `${place} ${this.white ? 'w' : 'b'} ${this.castle || '-'} ${ep} ${this.half} ${this.full}`;
  }

  /** Material, White's minus Black's, in pawns. */
  material(): number {
    let m = 0;
    for (const p of this.sq) if (p) m += p === p.toUpperCase() ? VALUE[p.toLowerCase()] : -VALUE[p];
    return m;
  }

  /** True when the side has nothing but its king. */
  bare(white: boolean): boolean {
    for (const p of this.sq)
      if (p && p.toLowerCase() !== 'k' && (p === p.toUpperCase()) === white) return false;
    return true;
  }

  /** The square the side's king stands on. */
  king(white: boolean): number {
    return this.sq.indexOf(white ? 'K' : 'k');
  }
}
