// Game records written by hand for unit tests.

import type { GameRecord, SessionGame } from '../../src/core/types.ts';

let n = 0;

/** A record with every field filled in. Give the fields the test is about. */
export function record(fields: Partial<GameRecord> = {}): GameRecord {
  n++;
  return {
    u: `https://www.chess.com/game/live/${n}`,
    t: 1_700_000_000 + n * 600,
    s: 0,
    c: 'w',
    r: 1,
    m: 'resigned',
    k: 'blitz',
    tc: '300',
    ra: true,
    me: 1200,
    op: 1200,
    e: 'Italian-Game',
    p: 'e4 e5 Nf3 Nc6 Bc4 Bc5 c3 Nf6',
    n: 60,
    ck: [-1, -1, -1, -1, -1, -1, -1, -1],
    ...fields,
  };
}

/** A record with its place in a sitting. By default it opens a sitting of its own. */
export function placed(fields: Partial<SessionGame> = {}): SessionGame {
  return { ...record(fields), sn: 1, pv: -1, lb: 0, ...fields };
}
