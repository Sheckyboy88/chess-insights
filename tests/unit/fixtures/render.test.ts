// The archive JSON the fixtures write: the shape chess.com gives a game, and that every part
// of a game agrees with every other part.

import { Chess } from 'chess.js';
import { describe, expect, it } from 'vitest';
import { checkMoves, family, fixCastle, moves, tcnDecode } from '../../../src/core/index.ts';
import type { ArchiveGame } from '../../../src/core/types.ts';
import { BOOK } from '../../../src/fixtures/book.ts';
import type { SimGame } from '../../../src/fixtures/career.ts';
import {
  DAILY_CLOCKS_FROM,
  archiveMonths,
  clockText,
  monthKey,
  renderArchives,
  renderGame,
  renderMonth,
  renderProfile,
} from '../../../src/fixtures/render.ts';
import { FIXTURES, careerOf } from '../../../src/fixtures/standard.ts';

const API = 'https://api.chess.com/pub';
const options = (size: 300 | 3000 | 20000) => ({ ...FIXTURES[size], api: API, shift: 0 });
const tag = (pgn: string, name: string): string | undefined =>
  new RegExp(`\\[${name} "([^"]*)"\\]`).exec(pgn)?.[1];
const seconds = (clock: string): number => clock.split(':').reduce((a, p) => a * 60 + parseFloat(p), 0);

/** Every game of a fixture, as written, beside the facts it was written from. */
function written(size: 300 | 3000 | 20000): { g: SimGame; a: ArchiveGame }[] {
  const career = careerOf(FIXTURES[size].spec);
  const o = options(size);
  return career.games.map((g) => ({ g, a: renderGame(g, o) }));
}

describe('a game as the fixtures write it', () => {
  const all = written(3000);

  it('has the fields of a chess.com archive game, in the order chess.com gives them', () => {
    for (const { g, a } of all) {
      const expected = ['url', 'pgn', 'time_control', 'end_time', 'rated'];
      if (g.accuracies) expected.push('accuracies');
      expected.push('tcn', 'uuid', 'initial_setup', 'fen');
      if (g.timeClass === 'daily') expected.push('start_time');
      expected.push('time_class', 'rules', 'white', 'black');
      if (g.named && g.line >= 0) expected.push('eco');
      expect(Object.keys(a)).toEqual(expected);
      for (const side of [a.white!, a.black!])
        expect(Object.keys(side)).toEqual(['rating', 'result', '@id', 'username', 'uuid']);
    }
  });

  it('names the player once, as White or as Black, and the opponent with a name no account can have', () => {
    for (const { g, a } of all) {
      const me = g.color === 'w' ? a.white! : a.black!;
      const them = g.color === 'w' ? a.black! : a.white!;
      expect(me.username).toBe('Synthetic-Player-3000-Games');
      expect(me.rating).toBe(g.ratingAfter);
      expect(them.rating).toBe(g.opponent.ratingAfter);
      // chess.com usernames have no spaces.
      expect(them.username).toMatch(/^[A-Z][a-z]+ [A-Z][a-z]+ \d{2,4}$/);
    }
  });

  it('gives result codes that agree with the result', () => {
    const draws = new Set([
      'agreed',
      'repetition',
      'stalemate',
      'insufficient',
      '50move',
      'timevsinsufficient',
    ]);
    for (const { g, a } of all) {
      const me = g.color === 'w' ? a.white! : a.black!;
      const them = g.color === 'w' ? a.black! : a.white!;
      if (g.result === 1) {
        expect(me.result).toBe('win');
        expect(them.result).toBe(g.termination);
      } else if (g.result === 0) {
        expect(them.result).toBe('win');
        expect(me.result).toBe(g.termination);
      } else {
        expect(draws.has(me.result!)).toBe(true);
        expect(them.result).toBe(me.result);
      }
      const result = tag(a.pgn!, 'Result');
      expect(result).toBe(a.white!.result === 'win' ? '1-0' : a.black!.result === 'win' ? '0-1' : '1/2-1/2');
      expect(a.pgn!.trimEnd().endsWith(' ' + result)).toBe(true);
    }
  });

  it('writes the PGN tags chess.com writes, and they agree with the JSON beside them', () => {
    for (const { g, a } of all) {
      const pgn = a.pgn!;
      const names = [...pgn.split('\n\n')[0].matchAll(/^\[(\w+) "/gm)].map((m) => m[1]);
      const expected = ['Event', 'Site', 'Date', 'Round', 'White', 'Black', 'Result'];
      if (g.rules !== 'chess') expected.push('Variant');
      if (g.rules === 'chess960') expected.push('SetUp', 'FEN');
      expected.push('CurrentPosition', 'Timezone');
      if (a.eco) expected.push('ECO', 'ECOUrl');
      expected.push('UTCDate', 'UTCTime', 'WhiteElo', 'BlackElo', 'TimeControl', 'Termination');
      expected.push('StartTime', 'EndDate', 'EndTime', 'Link');
      expect(names).toEqual(expected);
      expect(tag(pgn, 'White')).toBe(a.white!.username);
      expect(tag(pgn, 'Black')).toBe(a.black!.username);
      expect(tag(pgn, 'WhiteElo')).toBe(String(a.white!.rating));
      expect(tag(pgn, 'BlackElo')).toBe(String(a.black!.rating));
      expect(tag(pgn, 'TimeControl')).toBe(a.time_control);
      expect(tag(pgn, 'Link')).toBe(a.url);
      expect(tag(pgn, 'CurrentPosition')).toBe(a.fen);
      expect(tag(pgn, 'ECOUrl')).toBe(a.eco);
      const at = (date: string, time: string): number =>
        Date.parse(`${date.replace(/\./g, '-')}T${time}Z`) / 1000;
      expect(at(tag(pgn, 'UTCDate')!, tag(pgn, 'UTCTime')!)).toBe(g.start);
      expect(at(tag(pgn, 'EndDate')!, tag(pgn, 'EndTime')!)).toBe(g.end);
      expect(a.end_time).toBe(g.end);
      if (g.timeClass === 'daily') expect(a.start_time).toBe(g.start);
    }
  });

  it('files the time control under the time class chess.com would', () => {
    for (const { a } of all) {
      const tc = a.time_control!;
      if (tc.includes('/')) expect(a.time_class).toBe('daily');
      else {
        const [base, inc] = tc.split('+').map(Number);
        const length = base + 40 * (inc || 0);
        expect(a.time_class).toBe(length < 180 ? 'bullet' : length < 600 ? 'blitz' : 'rapid');
      }
    }
  });

  it("writes moves the site reads back in full, with move codes that pass the site's own check", () => {
    for (const { g, a } of all) {
      const mv = moves(a.pgn!, true);
      expect(mv.n).toBe(g.plies);
      expect(mv.san).toHaveLength(g.plies);
      const uci = fixCastle(tcnDecode(a.tcn!), mv.san);
      expect(a.tcn).toHaveLength(g.plies * 2);
      expect(checkMoves(uci, mv.san), `game ${g.index}`).toBe(true);
    }
  });

  it('writes daily castling as the king taking its own rook, as chess.com does', () => {
    let seen = 0;
    for (const { g, a } of all) {
      if (g.timeClass !== 'daily') continue;
      const mv = moves(a.pgn!, true);
      const raw = tcnDecode(a.tcn!)!;
      mv.san.forEach((san, i) => {
        if (!san.startsWith('O-O')) return;
        seen++;
        const rank = i % 2 ? '8' : '1';
        expect(raw[i]).toBe(`e${rank}${san.startsWith('O-O-O') ? 'a' : 'h'}${rank}`);
      });
    }
    expect(seen).toBeGreaterThan(50);
  });

  it('ends on the position the moves lead to', () => {
    for (const { g, a } of all.filter((_, i) => i % 9 === 0)) {
      const chess = g.rules === 'chess960' ? new Chess(a.initial_setup) : new Chess();
      for (const san of moves(a.pgn!, true).san) chess.move(san);
      expect(a.fen, `game ${g.index}`).toBe(chess.fen());
      if (g.termination === 'checkmated') expect(chess.isCheckmate()).toBe(true);
      else expect(chess.isCheckmate(), `game ${g.index} (${g.termination})`).toBe(false);
      if (g.termination === 'stalemate') expect(chess.isStalemate()).toBe(true);
      if (g.termination === 'insufficient') expect(chess.isInsufficientMaterial()).toBe(true);
      if (g.termination === 'timevsinsufficient') {
        // The side that is not to move has a bare king, and the side to move ran out of time.
        const side = chess.turn() === 'w' ? 'b' : 'w';
        const men = chess
          .board()
          .flat()
          .filter((p) => p?.color === side && p.type !== 'k');
        expect(men).toHaveLength(0);
      }
    }
  });

  it('gives live games a clock after every move, running down as clocks do', () => {
    for (const { g, a } of all) {
      if (g.timeClass === 'daily') continue;
      const mv = moves(a.pgn!, true);
      const [base, inc = 0] = g.timeControl.split('+').map(Number);
      const last = [base, base];
      for (let i = 0; i < g.plies; i++) {
        const c = mv.clk[i];
        expect(c, `game ${g.index} ply ${i}`).toBeDefined();
        expect(c!).toBeGreaterThanOrEqual(0);
        // A clock goes down by the thinking time and up by the increment, never by more.
        expect(c!).toBeLessThanOrEqual(last[i % 2] + inc + 1e-9);
        last[i % 2] = c!;
      }
      if (g.termination === 'timeout') {
        // The loser's flag fell: their last reading is next to nothing.
        const loser = (g.result === 1) === (g.color === 'w') ? 1 : 0;
        if (g.plies > 2) expect(last[loser]).toBeLessThanOrEqual(Math.max(1, base * 0.05) + inc);
      }
    }
  });

  it('lasts as long as its clocks say, give or take the time the moves take to arrive', () => {
    for (const { g, a } of all) {
      if (g.timeClass === 'daily' || g.termination === 'timeout' || g.termination === 'timevsinsufficient')
        continue;
      const mv = moves(a.pgn!, true);
      const [base, inc = 0] = g.timeControl.split('+').map(Number);
      let used = 0;
      for (const side of [0, 1]) {
        let prev = base;
        for (let i = side; i < g.plies; i += 2) {
          used += prev + inc - mv.clk[i]!;
          prev = mv.clk[i]!;
        }
      }
      const lasted = g.end - g.start - (g.termination === 'abandoned' ? 75 : 0);
      expect(lasted, `game ${g.index}`).toBeGreaterThanOrEqual(used - 76);
      expect(lasted, `game ${g.index}`).toBeLessThanOrEqual(used + g.plies * 0.3 + 80);
    }
  });

  it('names the opening by address, except for the few games that carry none', () => {
    let unnamed = 0;
    for (const { g, a } of all) {
      if (g.rules !== 'chess') continue;
      if (!g.named) {
        unnamed++;
        expect(a.eco).toBeUndefined();
        expect(a.pgn).not.toContain('ECOUrl');
        continue;
      }
      expect(a.eco).toBe(`https://www.chess.com/openings/${BOOK[g.line].slug}`);
      expect(tag(a.pgn!, 'ECO')).toBe(BOOK[g.line].eco);
      expect(family(BOOK[g.line].slug).length).toBeGreaterThan(3);
    }
    expect(unnamed).toBeGreaterThan(5);
    expect(unnamed).toBeLessThan(80);
  });

  it('marks variant games as variants, so the site leaves them out', () => {
    const variants = all.filter(({ g }) => g.rules !== 'chess');
    expect(variants.length).toBe(careerOf(FIXTURES[3000].spec).variants);
    const kinds = new Set(variants.map(({ a }) => a.rules));
    expect([...kinds].sort()).toEqual(['chess960', 'kingofthehill', 'threecheck']);
    for (const { a } of variants) {
      expect(tag(a.pgn!, 'Variant')).toBeDefined();
      if (a.rules === 'chess960') expect(a.initial_setup).toBe(tag(a.pgn!, 'FEN'));
    }
  });

  it('carries accuracy scores on some games only, as real archives do', () => {
    const withScores = all.filter(({ a }) => a.accuracies);
    expect(withScores.length / all.length).toBeGreaterThan(0.08);
    expect(withScores.length / all.length).toBeLessThan(0.2);
    for (const { a } of withScores) {
      expect(a.accuracies!.white).toBeGreaterThanOrEqual(55);
      expect(a.accuracies!.black).toBeLessThanOrEqual(95);
    }
  });
});

describe('daily games', () => {
  const daily = written(20000).filter(({ g }) => g.timeClass === 'daily');

  it('carry clock comments from 2016 on and none before, so the site meets both', () => {
    const before = daily.filter(({ g }) => g.end < DAILY_CLOCKS_FROM);
    const after = daily.filter(({ g }) => g.end >= DAILY_CLOCKS_FROM);
    expect(before.length).toBeGreaterThan(100);
    expect(after.length).toBeGreaterThan(100);
    for (const { a } of before) expect(a.pgn).not.toContain('%clk');
    for (const { g, a } of after) {
      const mv = moves(a.pgn!, true);
      const allowed = Number(g.timeControl.split('/')[1]);
      for (let i = 0; i < g.plies; i++) {
        expect(mv.clk[i]).toBeDefined();
        expect(mv.clk[i]!).toBeGreaterThanOrEqual(60);
        expect(mv.clk[i]!).toBeLessThan(allowed);
      }
    }
  });

  it('are written without move numbers on Black moves when there are no clocks', () => {
    const one = daily.find(({ g }) => g.end < DAILY_CLOCKS_FROM)!;
    expect(one.a.pgn!.split('\n\n')[1]).toMatch(/^1\. \S+ \S+ 2\. \S+ \S+ /);
  });

  it('use the daily game address and a days-per-move control', () => {
    for (const { a } of daily) {
      expect(a.url).toMatch(/^https:\/\/www\.chess\.com\/game\/daily\/8\d{14}$/);
      expect(a.time_control).toMatch(/^1\/(86400|259200)$/);
      expect(tag(a.pgn!, 'Event')).toBe("Let's Play!");
    }
  });
});

describe('clock text', () => {
  it('is written as chess.com writes it', () => {
    expect(clockText(299.9)).toBe('0:04:59.9');
    expect(clockText(300)).toBe('0:05:00');
    expect(clockText(0.3)).toBe('0:00:00.3');
    expect(clockText(3725)).toBe('1:02:05');
    expect(clockText(259140)).toBe('71:59:00');
    expect(seconds('71:59:00')).toBe(259140);
  });
});

describe('the months and the profile', () => {
  const career = careerOf(FIXTURES[3000].spec);
  const o = options(3000);

  it('files every game once, in the month it ended', () => {
    const months = archiveMonths(career, o);
    expect(months).toEqual([...months].sort());
    expect(new Set(months).size).toBe(months.length);
    let total = 0;
    for (const ym of months) {
      const { games } = renderMonth(career, ym, o);
      expect(games.length).toBeGreaterThan(0);
      for (const g of games) expect(monthKey(g.end_time!)).toBe(ym);
      total += games.length;
    }
    expect(total).toBe(career.games.length);
    expect(renderMonth(career, '1999/01', o).games).toEqual([]);
  });

  it('lists the archives as chess.com does: one address per month, oldest first', () => {
    const { archives } = renderArchives(career, o);
    expect(archives).toEqual(
      archiveMonths(career, o).map((ym) => `${API}/player/synthetic-player-3000-games/games/${ym}`),
    );
    expect(archives[0]).toMatch(/\/games\/2022\/\d\d$/);
    expect(archives[archives.length - 1]).toMatch(/\/games\/2026\/12$/);
  });

  it('gives a profile with the fields the report reads', () => {
    const p = renderProfile(career, o);
    expect(p.username).toBe('synthetic-player-3000-games');
    expect(p.url).toBe('https://www.chess.com/member/Synthetic-Player-3000-Games');
    expect(p.name).toBe('Synthetic Player');
    expect(p.joined).toBe(career.joined);
    expect(p.avatar).toBeUndefined();
    expect(renderProfile(careerOf(FIXTURES[300].spec), options(300)).avatar).toMatch(/^https:\/\//);
  });

  it('moves every time by the shift it is given, and nothing else', () => {
    const week = 7 * 86400;
    const g = career.games.find((x) => x.rules === 'chess' && x.timeClass === 'blitz')!;
    const a = renderGame(g, o);
    const b = renderGame(g, { ...o, shift: 3 * week });
    expect(b.end_time).toBe(a.end_time! + 3 * week);
    expect(b.tcn).toBe(a.tcn);
    expect(b.pgn!.split('\n\n')[1]).toBe(a.pgn!.split('\n\n')[1]);
    expect(tag(b.pgn!, 'UTCTime')).toBe(tag(a.pgn!, 'UTCTime'));
    expect(tag(b.pgn!, 'UTCDate')).not.toBe(tag(a.pgn!, 'UTCDate'));
  });
});
