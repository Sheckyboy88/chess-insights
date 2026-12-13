// What the engine check needs besides the engine: decoding chess.com's move codes and judging a drop.

import type { BlunderReport, Color, EngineMove } from './types.ts';

const T64 = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!?{~}(^)[_]@#$,./&-*++=';

/** chess.com's two-characters-per-move code ("tcn") to UCI moves. null when a character is not in the alphabet. */
export function tcnDecode(s: string): string[] | null {
  const out: string[] = [];
  for (let i = 0; i + 1 < s.length; i += 2) {
    const o = T64.indexOf(s[i]);
    let c = T64.indexOf(s[i + 1]);
    let pr = '';
    if (o < 0 || c < 0 || o > 63) return null;
    if (c > 63) {
      pr = 'qnrb'[Math.floor((c - 64) / 3)] || '';
      c = o + (o < 16 ? -8 : 8) + ((c - 1) % 3) - 1;
    }
    out.push(T64[o % 8] + (Math.floor(o / 8) + 1) + T64[c % 8] + (Math.floor(c / 8) + 1) + pr);
  }
  return out;
}

/** The square a SAN move lands on. Castling gives the king's square. */
export function sanDest(san: string, white: boolean): string {
  if (/^O-O-O/.test(san)) return white ? 'c1' : 'c8';
  if (/^O-O/.test(san)) return white ? 'g1' : 'g8';
  const m = san.match(/[a-h][1-8]/g);
  return m ? m[m.length - 1] : '';
}

/**
 * Daily games write castling as king-takes-rook (e1h1); engines want e1g1.
 * Returns a corrected copy and leaves the list it was given alone.
 */
export function fixCastle(uci: readonly string[] | null, san: readonly string[]): string[] | null {
  if (!uci) return null;
  const out = uci.slice();
  for (let i = 0; i < Math.min(out.length, san.length); i++)
    if (/^O-O/.test(san[i])) out[i] = out[i].slice(0, 2) + sanDest(san[i], i % 2 === 0);
  return out;
}

/** The UCI list must agree with the SAN moves, square by square. */
export function checkMoves(uci: readonly string[] | null, san: readonly string[]): boolean {
  if (!uci || uci.length !== san.length) return false;
  for (let i = 0; i < san.length; i++) if (uci[i].slice(2, 4) !== sanDest(san[i], i % 2 === 0)) return false;
  return true;
}

/** Centipawns to winning chances, from -1 (lost) to +1 (won). */
export const wc = (cp: number): number =>
  2 / (1 + Math.exp(-0.00368208 * Math.max(-1000, Math.min(1000, cp)))) - 1;

/** A move that cuts the winning chances by this much is a blunder. */
export const BLUNDER_DROP = 0.3;

/**
 * Judge each of the player's moves.
 * `evals` holds White-view centipawns for the position after i plies (index 0 is the start),
 * `clk` the clock after each ply, and `b` the starting time, used before the player's first move.
 */
export function blunders(
  evals: readonly number[],
  c: Color,
  clk: readonly (number | undefined)[],
  b: number,
): BlunderReport {
  const off = c === 'w' ? 0 : 1;
  const res: EngineMove[] = [];
  let winning = false;
  for (let i = off; i + 1 < evals.length; i += 2) {
    const sg = c === 'w' ? 1 : -1;
    const before = evals[i] * sg;
    const after = evals[i + 1] * sg;
    if (before >= 200) winning = true;
    const prev = i >= 2 ? clk[i - 2] : undefined;
    const left = prev !== undefined ? prev : b;
    res.push({ i, before, after, drop: wc(before) - wc(after), left });
  }
  return { moves: res, winning, blunders: res.filter((x) => x.drop >= BLUNDER_DROP) };
}

/**
 * The score in one line of engine output, from the side to move's view: centipawns,
 * or a mate turned into a large number that shrinks as the mate gets longer.
 * undefined when the line carries no score.
 */
export function infoScore(line: string): number | undefined {
  if (!line.startsWith('info') || !line.includes(' score ')) return undefined;
  const m = /score (cp|mate) (-?\d+)/.exec(line);
  if (!m) return undefined;
  const v = +m[2];
  return m[1] === 'cp' ? v : v > 0 ? 10000 - v * 10 : -10000 - v * 10;
}

/** A side-to-move score to White's view, after `plies` plies, held within 10,000 either way. */
export const whiteView = (score: number, plies: number): number =>
  (plies % 2 ? -1 : 1) * Math.max(-10000, Math.min(10000, score));
