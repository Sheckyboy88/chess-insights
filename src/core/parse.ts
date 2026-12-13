// One game of a chess.com monthly archive to the compact record the site keeps.

import { moves } from './pgn.ts';
import type { ArchiveGame, ArchivePlayer, GameRecord, Result } from './types.ts';

const DRAW = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient']);
const RX_D = /\[UTCDate "(\d{4})\.(\d\d)\.(\d\d)"\]/;
const RX_T = /\[UTCTime "(\d\d):(\d\d):(\d\d)"\]/;
const RX_E = /\[ECOUrl "[^"]*\/openings\/([^"]*)"\]/;

/**
 * One archive game to a compact record.
 * Returns null when the game is not this player's or was aborted, and 0 when it is a variant.
 * `me` is the player's username in lower case.
 */
export function parseGame(g: ArchiveGame, me: string): GameRecord | null | 0 {
  const w: ArchivePlayer = g.white || {};
  const b: ArchivePlayer = g.black || {};
  const c =
    (w.username || '').toLowerCase() === me ? 'w' : (b.username || '').toLowerCase() === me ? 'b' : null;
  if (!c) return null;
  if (g.rules && g.rules !== 'chess') return 0;
  const my = c === 'w' ? w : b;
  const op = c === 'w' ? b : w;
  if (my.result === 'aborted' || op.result === 'aborted') return null;
  const r: Result = my.result === 'win' ? 1 : DRAW.has(my.result || '') ? 0.5 : 0;
  const pgn = g.pgn || '';
  let s = 0;
  const d = RX_D.exec(pgn);
  const t = RX_T.exec(pgn);
  if (d && t) s = Date.UTC(+d[1], +d[2] - 1, +d[3], +t[1], +t[2], +t[3]) / 1000;
  const e = (g.eco || '').split('/openings/')[1] || (RX_E.exec(pgn) || [])[1] || '';
  const mv = pgn ? moves(pgn) : { san: [], clk: [], n: 0 };
  const off = c === 'w' ? 0 : 1;
  const ck: number[] = [];
  const at = (i: number): number => {
    const v = mv.clk[i];
    return v === undefined ? -1 : v;
  };
  for (const N of [10, 20, 30]) ck.push(at(2 * N - 2 + off));
  for (const N of [10, 20, 30]) ck.push(at(2 * N - 1 - off));
  let myF = -1;
  let opF = -1;
  for (let i = mv.n - 1; i >= 0 && (myF < 0 || opF < 0); i--) {
    const v = mv.clk[i];
    if (v === undefined) continue;
    if (i % 2 === off) {
      if (myF < 0) myF = v;
    } else if (opF < 0) opF = v;
  }
  if (r === 0 && my.result === 'timeout') myF = 0;
  if (r === 1 && op.result === 'timeout') opF = 0;
  ck.push(myF, opF);
  return {
    u: g.url || '',
    t: g.end_time || 0,
    s,
    c,
    r,
    m: r === 1 ? op.result || '' : my.result || '',
    k: g.time_class || '',
    tc: g.time_control || '',
    ra: !!g.rated,
    me: Number(my.rating) || 0,
    op: Number(op.rating) || 0,
    e,
    p: mv.san.join(' '),
    n: mv.n,
    ck,
  };
}
