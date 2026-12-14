// Reading a chess.com PGN: the moves and the clock after each ply.

const TOK = /\{([^}]*)\}|\d+\.(?:\.\.)?|(1-0|0-1|1\/2-1\/2|\*)|([^\s{}]+)/g;
const CLK = /%clk ([\d:.]+)/;

/** "0:04:59.9" to seconds, rounded to a tenth. */
export function secs(s: string): number {
  let t = 0;
  for (const p of s.split(':')) t = t * 60 + (parseFloat(p) || 0);
  return Math.round(t * 10) / 10;
}

export interface Movetext {
  /** SAN moves. The first 8 plies only, unless `full` was asked for. */
  san: string[];
  /** Clock in seconds after each ply. Sparse: a ply with no clock comment leaves a hole. */
  clk: (number | undefined)[];
  /** Number of plies in the game. */
  n: number;
}

/** Movetext to SAN plies, the clock after each ply, and the ply count. */
export function moves(pgn: string, full?: boolean): Movetext {
  const i = pgn.indexOf('\n\n');
  const mt = i < 0 ? pgn : pgn.slice(i + 2);
  const san: string[] = [];
  const clk: (number | undefined)[] = [];
  let n = 0;
  let m: RegExpExecArray | null;
  TOK.lastIndex = 0;
  while ((m = TOK.exec(mt))) {
    if (m[1] !== undefined) {
      if (n) {
        const c = CLK.exec(m[1]);
        if (c) clk[n - 1] = secs(c[1]);
      }
    } else if (m[2] !== undefined) break;
    else if (m[3] !== undefined) {
      if (m[3].startsWith('$')) continue;
      if (full || n < 8) san.push(m[3].replace(/[!?]+$/, ''));
      n++;
    }
  }
  return { san, clk, n };
}
