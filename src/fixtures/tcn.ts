// chess.com's "tcn": every move as two characters, the square it leaves and the square it reaches.
// A promotion replaces the second character with one that carries the piece and the direction.

const T64 = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!?{~}(^)[_]@#$,./&-*++=';
const PROMO = 'qnrb';

/** "e4" to 28: a1 is 0, h1 is 7, a8 is 56. */
export const squareIndex = (sq: string): number => sq.charCodeAt(0) - 97 + 8 * (sq.charCodeAt(1) - 49);
export const squareName = (i: number): string => 'abcdefgh'[i % 8] + (Math.floor(i / 8) + 1);

/** One move to its two characters. `promo` is q, n, r or b. */
export function tcnMove(from: number, to: number, promo?: string): string {
  if (!promo) return T64[from] + T64[to];
  const df = (to % 8) - (from % 8);
  return T64[from] + T64[64 + 3 * PROMO.indexOf(promo) + df + 1];
}

/** UCI moves ("e2e4", "e7e8q") to tcn. */
export function tcnEncode(uci: readonly string[]): string {
  let out = '';
  for (const m of uci) out += tcnMove(squareIndex(m.slice(0, 2)), squareIndex(m.slice(2, 4)), m[4]);
  return out;
}

export interface TcnMove {
  from: number;
  to: number;
  promo?: string;
}

/** tcn back to moves. */
export function tcnMoves(tcn: string): TcnMove[] {
  const out: TcnMove[] = [];
  for (let i = 0; i + 1 < tcn.length; i += 2) {
    const from = T64.indexOf(tcn[i]);
    let to = T64.indexOf(tcn[i + 1]);
    let promo: string | undefined;
    if (to > 63) {
      promo = PROMO[Math.floor((to - 64) / 3)];
      to = from + (from < 16 ? -8 : 8) + ((to - 1) % 3) - 1;
    }
    out.push(promo ? { from, to, promo } : { from, to });
  }
  return out;
}
