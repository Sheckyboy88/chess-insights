// Reading a chess.com game: the movetext, and the compact record made from an archive entry.

import { describe, expect, it } from 'vitest';
import { parseGame } from '../../../src/core/parse.ts';
import { moves, secs } from '../../../src/core/pgn.ts';
import type { ArchiveGame, GameRecord } from '../../../src/core/types.ts';

describe('a clock reading', () => {
  it.each([
    ['0:04:59.9', 299.9],
    ['0:05:00', 300],
    ['1:00:00', 3600],
    ['0:00:00.1', 0.1],
    ['23:59:59', 86399],
    ['4:59', 299],
    ['7', 7],
  ])('%s is %d seconds', (text, seconds) => {
    expect(secs(text)).toBe(seconds);
  });

  it('counts a part that is not a number as nothing', () => {
    expect(secs('0:xx:30')).toBe(30);
    expect(secs('')).toBe(0);
  });
});

const HEAD = '[Event "Live Chess"]\n[White "A"]\n[Black "B"]\n\n';

describe('the movetext', () => {
  it('gives the moves, the clock after each and the number of plies', () => {
    const m = moves(
      HEAD + '1. e4 {[%clk 0:02:59.9]} 1... e5 {[%clk 0:02:58]} 2. Nf3 {[%clk 0:02:55.3]} 1-0\n',
    );
    expect(m.san).toEqual(['e4', 'e5', 'Nf3']);
    expect(m.clk).toEqual([179.9, 178, 175.3]);
    expect(m.n).toBe(3);
  });

  it('keeps the first eight plies unless all are asked for, and counts every ply either way', () => {
    const text = HEAD + '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 1/2-1/2';
    const short = moves(text);
    expect(short.san).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6']);
    expect(short.n).toBe(12);
    const full = moves(text, true);
    expect(full.san).toHaveLength(12);
    expect(full.san[8]).toBe('O-O');
    expect(full.n).toBe(12);
  });

  it('leaves a hole where a ply has no clock', () => {
    const m = moves(HEAD + '1. e4 {[%clk 0:05:00]} 1... e5 2. Nf3 {[%clk 0:04:50]} *');
    expect(m.clk[0]).toBe(300);
    expect(m.clk[1]).toBeUndefined();
    expect(m.clk[2]).toBe(290);
    expect(m.n).toBe(3);
  });

  it('drops the marks an annotator leaves: !, ?, and $ numbers', () => {
    const m = moves(HEAD + '1. e4! e5?? 2. Nf3!? $1 Nc6 $14 *');
    expect(m.san).toEqual(['e4', 'e5', 'Nf3', 'Nc6']);
    expect(m.n).toBe(4);
  });

  it('keeps check, mate, capture and promotion marks, which are part of the move', () => {
    const m = moves(HEAD + '1. exd8=Q+ Kxd8 2. Qh7# 1-0');
    expect(m.san).toEqual(['exd8=Q+', 'Kxd8', 'Qh7#']);
  });

  it('stops at the result', () => {
    for (const result of ['1-0', '0-1', '1/2-1/2', '*'])
      expect(moves(`${HEAD}1. e4 e5 ${result} 2. Nf3`).n).toBe(2);
  });

  it('takes a comment before the first move for no ply', () => {
    const m = moves(HEAD + '{A comment [%clk 0:01:00]} 1. e4 {[%clk 0:00:59]} *');
    expect(m.clk).toEqual([59]);
  });

  it('reads movetext with no headers in front of it, and an empty game', () => {
    expect(moves('1. d4 d5 *').san).toEqual(['d4', 'd5']);
    expect(moves(HEAD + '*')).toEqual({ san: [], clk: [], n: 0 });
    expect(moves('')).toEqual({ san: [], clk: [], n: 0 });
  });
});

/** A 31-move game in which White's clock falls two seconds a move and Black's three. */
function longGame(): string {
  const ply: string[] = [];
  for (let i = 0; i < 62; i++) {
    const move = Math.floor(i / 2) + 1;
    const white = i % 2 === 0;
    const left = 300 - (white ? 2 : 3) * move;
    const clock = `0:0${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    ply.push(`${white ? `${move}.` : `${move}...`} ${white ? 'Nf3' : 'Nf6'} {[%clk ${clock}]}`);
  }
  return (
    '[Event "Live Chess"]\n[UTCDate "2024.03.05"]\n[UTCTime "18:30:07"]\n' +
    '[ECOUrl "https://www.chess.com/openings/Reti-Opening-Kings-Indian-Attack"]\n\n' +
    ply.join(' ') +
    ' 1-0\n'
  );
}

const game = (over: Partial<ArchiveGame> = {}): ArchiveGame => ({
  url: 'https://www.chess.com/game/live/123',
  pgn: longGame(),
  time_control: '300',
  end_time: 1709665000,
  rated: true,
  time_class: 'blitz',
  rules: 'chess',
  eco: 'https://www.chess.com/openings/Italian-Game-Two-Knights-Defense',
  white: { username: 'Hero', rating: 1510, result: 'win' },
  black: { username: 'Villain', rating: 1490, result: 'resigned' },
  ...over,
});
const parsed = (over: Partial<ArchiveGame> = {}, me = 'hero'): GameRecord => {
  const r = parseGame(game(over), me);
  if (!r) throw new Error('The game did not parse.');
  return r;
};

describe('one game of an archive', () => {
  it('becomes a compact record', () => {
    expect(parsed()).toEqual({
      u: 'https://www.chess.com/game/live/123',
      t: 1709665000,
      s: Date.UTC(2024, 2, 5, 18, 30, 7) / 1000,
      c: 'w',
      r: 1,
      m: 'resigned',
      k: 'blitz',
      tc: '300',
      ra: true,
      me: 1510,
      op: 1490,
      e: 'Italian-Game-Two-Knights-Defense',
      p: 'Nf3 Nf6 Nf3 Nf6 Nf3 Nf6 Nf3 Nf6',
      n: 62,
      // My clock after my moves 10, 20 and 30, the opponent's after theirs, then each side's last.
      ck: [280, 260, 240, 270, 240, 210, 238, 207],
    });
  });

  it('is read from the other side of the board for Black', () => {
    const r = parsed({}, 'villain');
    expect(r.c).toBe('b');
    expect(r.r).toBe(0);
    expect(r.m).toBe('resigned');
    expect(r.me).toBe(1490);
    expect(r.op).toBe(1510);
    expect(r.ck).toEqual([270, 240, 210, 280, 260, 240, 207, 238]);
  });

  it('matches the username whatever its case', () => {
    expect(parsed({ white: { username: 'HERO', rating: 1, result: 'win' } }).c).toBe('w');
  });

  it("is passed over when it is not this player's, or was aborted", () => {
    expect(parseGame(game(), 'someone-else')).toBeNull();
    expect(parseGame(game({ white: { username: 'Hero', result: 'aborted' } }), 'hero')).toBeNull();
    expect(parseGame(game({ black: { username: 'Villain', result: 'aborted' } }), 'hero')).toBeNull();
    expect(parseGame({}, 'hero')).toBeNull();
  });

  it('is counted as a variant, and left out, when its rules are not chess', () => {
    expect(parseGame(game({ rules: 'chess960' }), 'hero')).toBe(0);
    expect(parseGame(game({ rules: 'bughouse' }), 'hero')).toBe(0);
    // A game that names no rules is taken for chess.
    expect(parseGame(game({ rules: undefined }), 'hero')).not.toBe(0);
  });

  it.each([
    ['win', 'checkmated', 1, 'checkmated'],
    ['win', 'timeout', 1, 'timeout'],
    ['win', 'abandoned', 1, 'abandoned'],
    ['checkmated', 'win', 0, 'checkmated'],
    ['resigned', 'win', 0, 'resigned'],
    ['timeout', 'win', 0, 'timeout'],
    ['agreed', 'agreed', 0.5, 'agreed'],
    ['repetition', 'repetition', 0.5, 'repetition'],
    ['stalemate', 'stalemate', 0.5, 'stalemate'],
    ['insufficient', 'insufficient', 0.5, 'insufficient'],
    ['50move', '50move', 0.5, '50move'],
    ['timevsinsufficient', 'timevsinsufficient', 0.5, 'timevsinsufficient'],
  ] as const)('reads my "%s" against their "%s" as %d, ended by %s', (mine, theirs, result, how) => {
    const r = parsed({
      white: { username: 'Hero', rating: 1500, result: mine },
      black: { username: 'Villain', rating: 1500, result: theirs },
    });
    expect(r.r).toBe(result);
    expect(r.m).toBe(how);
  });

  it('takes a result it does not know for a loss', () => {
    const r = parsed({ white: { username: 'Hero', result: 'kingofthehill' } });
    expect(r.r).toBe(0);
    expect(r.m).toBe('kingofthehill');
  });

  it("puts the loser's last clock at zero when the game was lost on time", () => {
    const lost = parsed({
      white: { username: 'Hero', result: 'timeout' },
      black: { username: 'Villain', result: 'win' },
    });
    expect(lost.ck.slice(6)).toEqual([0, 207]);
    const won = parsed({
      white: { username: 'Hero', result: 'win' },
      black: { username: 'Villain', result: 'timeout' },
    });
    expect(won.ck.slice(6)).toEqual([238, 0]);
  });

  it("takes a side's last clock for its last, even at zero or under a second", () => {
    // The other side's last two plies carry no clock, so the search goes on past my last one.
    // A clock of zero, or of less than a second, is still the last clock I had.
    const mine = (last: string): number[] =>
      parsed({
        pgn: HEAD + `1. e4 {[%clk 0:00:05]} 1... e5 2. Nf3 {[%clk ${last}]} 2... Nc6 1-0`,
      }).ck.slice(6);
    expect(mine('0:00:00')).toEqual([0, -1]);
    expect(mine('0:00:00.4')).toEqual([0.4, -1]);
    // And the same for the opponent's, when it is my last plies that carry none.
    const theirs = (last: string): number[] =>
      parsed({
        pgn:
          HEAD +
          `1. e4 {[%clk 0:00:07]} 1... e5 {[%clk 0:00:09]} 2. Nf3 2... Nc6 {[%clk ${last}]} 3. Bc4 1-0`,
      }).ck.slice(6);
    expect(theirs('0:00:00')).toEqual([7, 0]);
    expect(theirs('0:00:00.4')).toEqual([7, 0.4]);
  });

  it('takes the opening from the game, and from the PGN when the game has none', () => {
    expect(parsed().e).toBe('Italian-Game-Two-Knights-Defense');
    expect(parsed({ eco: undefined }).e).toBe('Reti-Opening-Kings-Indian-Attack');
    expect(parsed({ eco: undefined, pgn: '1. e4 e5 *' }).e).toBe('');
  });

  it('has no start time when the PGN gives no date and time', () => {
    expect(parsed({ pgn: '1. e4 e5 *' }).s).toBe(0);
  });

  it('marks a clock it cannot know with -1', () => {
    // A two-move game never reaches move 10.
    const r = parsed({
      pgn: HEAD + '1. e4 {[%clk 0:04:58]} 1... e5 {[%clk 0:04:57]} 2. Nf3 {[%clk 0:04:50]} 1-0',
    });
    expect(r.ck).toEqual([-1, -1, -1, -1, -1, -1, 290, 297]);
    expect(r.n).toBe(3);
    expect(r.p).toBe('e4 e5 Nf3');
    // A daily game has no clocks at all.
    expect(parsed({ pgn: HEAD + '1. e4 e5 2. Nf3 1-0' }).ck).toEqual([-1, -1, -1, -1, -1, -1, -1, -1]);
  });

  it('fills in what an entry leaves out', () => {
    const r = parseGame({ white: { username: 'hero' } }, 'hero');
    expect(r).toEqual({
      u: '',
      t: 0,
      s: 0,
      c: 'w',
      r: 0,
      m: '',
      k: '',
      tc: '',
      ra: false,
      me: 0,
      op: 0,
      e: '',
      p: '',
      n: 0,
      ck: [-1, -1, -1, -1, -1, -1, -1, -1],
    });
  });
});
