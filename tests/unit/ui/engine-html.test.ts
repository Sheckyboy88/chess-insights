// The engine check's card: what it says while it runs, when it fails, and about what it found.

import { describe, expect, it } from 'vitest';
import { family } from '../../../src/core/openings.ts';
import type { BlunderReport, EngineMove } from '../../../src/core/types.ts';
import {
  engineErrorHtml,
  enginePhaseHtml,
  engineResultHtml,
  engineSummary,
  fmtEv,
  type CheckedGame,
} from '../../../src/ui/engine-html.ts';
import { record } from '../../support/records.ts';

/** One of the player's moves: the ply, the drop in winning chances, and the seconds left before it. */
const move = (i: number, drop: number, left: number, before = 50, after = -250): EngineMove => ({
  i,
  before,
  after,
  drop,
  left,
});
const report = (moves: EngineMove[], winning = false): BlunderReport => ({
  moves,
  winning,
  blunders: moves.filter((m) => m.drop >= 0.3),
});
/** A checked game, with its opening's family named as the worker names it (host.ts, moves). */
const checked = (an: BlunderReport, over: Partial<CheckedGame> = {}): CheckedGame => {
  const c = {
    g: record({ r: 0, c: 'w', t: Date.UTC(2026, 10, 9, 20) / 1000, e: 'Sicilian-Defense-Najdorf-Variation' }),
    san: Array.from({ length: 80 }, (_, i) => `M${i}`),
    opp: { username: 'Clever Rook 3313', rating: 1250 },
    an,
    ...over,
  };
  return { fam: family(c.g.e), ...c };
};

describe('an evaluation, as the card writes it', () => {
  it.each([
    [130, '+1.3'],
    [-40, '−0.4'],
    [0, '0.0'],
    [1234, '+12.3'],
    [8999, '+90.0'],
    [9000, 'mate'],
    [9970, 'mate'],
    [-9000, 'mated'],
    [-10000, 'mated'],
  ])('%d centipawns is "%s"', (cp, text) => {
    expect(fmtEv(cp)).toBe(text);
  });

  it('uses a real minus sign, not a hyphen', () => {
    expect(fmtEv(-100).charCodeAt(0)).toBe(0x2212);
  });

  it('keeps the sign of an edge too small to show, as the page always has', () => {
    expect(fmtEv(4)).toBe('+0.0');
    expect(fmtEv(-4)).toBe('−0.0');
  });
});

describe('while the check runs', () => {
  it('says what it is doing', () => {
    expect(enginePhaseHtml('Loading the engine…')).toBe('<p>Loading the engine…</p>');
    expect(enginePhaseHtml('Loading the engine…', null)).toBe('<p>Loading the engine…</p>');
  });

  it('shows a bar once there is progress to show, from nothing', () => {
    expect(enginePhaseHtml('Game 1 of 5', 0)).toBe(
      '<p>Game 1 of 5</p><div class="prog"><i style="width:0%"></i></div>',
    );
    expect(enginePhaseHtml('Game 3 of 5', 40)).toContain('<i style="width:40%"></i>');
  });
});

describe('when the check fails', () => {
  it('says why and offers to try again', () => {
    expect(engineErrorHtml('The engine took too long to load.')).toBe(
      '<div class="err"><p><b>Engine check stopped.</b> The engine took too long to load.</p></div><p><button class="btn" type="button" id="eng-go">Try again</button></p>',
    );
  });

  it('escapes the reason', () => {
    expect(engineErrorHtml("Cannot read properties of undefined (reading 'username') <x>")).toContain(
      'Cannot read properties of undefined (reading &#39;username&#39;) &lt;x&gt;',
    );
  });
});

describe('the summary of a check', () => {
  it('counts blunders, games with one, and games that were winning', () => {
    const s = engineSummary([
      checked(report([move(20, 0.5, 100), move(30, 0.4, 50), move(40, 0.1, 20)], true)),
      checked(report([move(10, 0.31, 200)])),
      checked(report([move(12, 0.29, 200)], true)),
    ]);
    expect([s.nB, s.withB, s.win]).toEqual([3, 2, 2]);
  });

  it('gives the middle move number of the first blunders', () => {
    // First blunders on plies 20, 10 and 58: moves 11, 6 and 30.
    const s = engineSummary([
      checked(report([move(20, 0.5, 100), move(22, 0.5, 90)])),
      checked(report([move(10, 0.5, 100)])),
      checked(report([move(58, 0.5, 100)])),
      checked(report([move(8, 0.1, 100)])),
    ]);
    expect(s.med).toBe(11);
  });

  it('gives the later of the two middle ones when their number is even', () => {
    const s = engineSummary([checked(report([move(10, 0.5, 100)])), checked(report([move(58, 0.5, 100)]))]);
    expect(s.med).toBe(30);
  });

  it('counts a black move by its own move number', () => {
    // Ply 21 is Black's 11th move.
    expect(engineSummary([checked(report([move(21, 0.5, 100)]))]).med).toBe(11);
  });

  it('has no middle move when no game had a blunder', () => {
    const s = engineSummary([checked(report([move(10, 0.1, 100)]))]);
    expect(s.med).toBeNull();
    expect([s.nB, s.withB]).toEqual([0, 0]);
  });

  it('sorts moves by the time that was left, a limit belonging to the bucket above it', () => {
    const s = engineSummary([
      checked(
        report([
          move(0, 0.5, 300),
          move(2, 0, 120),
          move(4, 0.5, 119.9),
          move(6, 0, 60),
          move(8, 0.5, 59),
          move(10, 0, 30),
          move(12, 0.3, 29),
          move(14, 0, 0),
        ]),
      ),
    ]);
    expect(s.buckets).toEqual([
      { l: '2 min or more', m: 2, bl: 1 },
      { l: '1 to 2 min', m: 2, bl: 1 },
      { l: '30 to 60 sec', m: 2, bl: 1 },
      { l: 'Under 30 sec', m: 2, bl: 1 },
    ]);
  });

  it('leaves daily games out of the time buckets, where a clock means days', () => {
    const daily = checked(report([move(10, 0.5, 86_000)]), {
      g: record({ r: 0, k: 'daily', tc: '1/86400' }),
    });
    const s = engineSummary([daily]);
    expect(s.nB).toBe(1);
    expect(s.buckets.every((b) => b.m === 0)).toBe(true);
  });

  it('scales the bars to the highest rate, and to 5% at least', () => {
    const low = engineSummary([
      checked(report([move(0, 0.5, 200), ...Array.from({ length: 99 }, (_, i) => move(2 + 2 * i, 0, 200))])),
    ]);
    expect(low.maxRate).toBe(0.05);
    const high = engineSummary([checked(report([move(0, 0.5, 10), move(2, 0, 10), move(4, 0.5, 200)]))]);
    expect(high.maxRate).toBe(1);
  });
});

describe('the results of a check', () => {
  const two = [
    checked(report([move(20, 0.5, 100, 130, -250), move(31, 0.4, 20, -250, -9990)], true)),
    checked(report([move(12, 0.1, 200)]), {
      g: record({ r: 0, c: 'b', m: 'timeout', t: Date.UTC(2026, 9, 3) / 1000, e: 'Italian-Game', u: 'x' }),
      opp: { username: '<b>Odd</b>' },
    }),
  ];
  const html = engineResultHtml(two);

  it('leads with blunders per game, games that were winning, the usual move and how many had one', () => {
    expect(html).toContain('<li><b>1.0</b>blunders per game (2 in 2 losses)</li>');
    expect(html).toContain('<li><b>1 of 2</b>losses where you were up two pawns or more at some point</li>');
    expect(html).toContain('<li><b>Move 11</b>is when the first blunder usually came</li>');
    expect(html).toContain('<li><b>1 of 2</b>losses had at least one blunder</li>');
  });

  it('leaves the usual move out when no game had a blunder', () => {
    expect(engineResultHtml([checked(report([move(12, 0.1, 200)]))])).not.toContain(
      'is when the first blunder',
    );
  });

  it('shows a bar for each time bucket that has moves, as a share of the highest rate', () => {
    // 2 min or more: 1 move, no blunder. 1 to 2 min: 1 move, a blunder. Under 30 sec: 1 move, a blunder.
    expect(html).toContain(
      '<div class="lab">2 min or more</div><div class="trk"><i style="width:0.00%;background:var(--loss)"></i></div><div class="val">0.0%</div><div class="cnt">1 moves</div>',
    );
    expect(html).toContain(
      '<div class="lab">1 to 2 min</div><div class="trk"><i style="width:100.00%;background:var(--loss)"></i></div><div class="val">100.0%</div><div class="cnt">1 moves</div>',
    );
    expect(html).not.toContain('30 to 60 sec');
    expect(html).toContain('<div class="lab">Under 30 sec</div>');
  });

  it('names each game: the opponent and their rating, the day, the colour, the opening and how it ended', () => {
    expect(html).toContain(
      '<b>vs Clever Rook 3313</b> (1250) <span class="m">· Nov 9, 2026 · White · Sicilian Defense · resigned</span>',
    );
    expect(html).toContain(
      '<b>vs &lt;b&gt;Odd&lt;/b&gt;</b> (?) <span class="m">· Oct 3, 2026 · Black · Italian Game · lost on time</span>',
    );
  });

  it.each([
    ['checkmated', 'checkmated'],
    ['resigned', 'resigned'],
    ['timeout', 'lost on time'],
    ['abandoned', 'abandoned'],
    ['something-new', 'lost'],
  ])('writes an ending of "%s" as "%s"', (m, words) => {
    const h = engineResultHtml([checked(report([]), { g: record({ r: 0, m }) })]);
    expect(h).toContain(` · ${words}</span>`);
  });

  it('writes each blunder with its move number, the evaluation before and after, and the time left', () => {
    // Ply 20 is White's 11th move, ply 31 is Black's 16th.
    expect(html).toContain('<span>11.M20 +1.3 → −2.5, 1:40 left</span>');
    expect(html).toContain('<span>16…M31 −2.5 → mated, 0:20 left</span>');
    expect(html).toContain('<span>Was +2 or better at some point</span>');
  });

  it('says so when a game had no blunder', () => {
    expect(html).toContain('<div class="bl"><span>No blunders found</span></div>');
  });

  it('shows four blunders of a game and counts the rest', () => {
    const six = checked(report(Array.from({ length: 6 }, (_, i) => move(10 + 2 * i, 0.5, 100))));
    const h = engineResultHtml([six]);
    expect(h.match(/ left<\/span>/g)).toHaveLength(4);
    expect(h).toContain('<span>+2 more</span>');
  });

  it('links to the game only when its address is on www.chess.com', () => {
    expect(html.match(/Open game/g)).toHaveLength(1);
    expect(html).toMatch(
      /<a href="https:\/\/www\.chess\.com\/game\/live\/\d+" target="_blank" rel="noopener">Open game<\/a>/,
    );
  });

  it('escapes a move it is given', () => {
    const odd = checked(report([move(0, 0.5, 100)]), { san: ['<i>e4</i>'] });
    expect(engineResultHtml([odd])).toContain('<span>1.&lt;i&gt;e4&lt;/i&gt; ');
  });

  it.each([5, 10, 20])('offers to run again, with %d losses chosen when that many were checked', (n) => {
    const h = engineResultHtml(Array.from({ length: n }, () => checked(report([]))));
    expect(h).toContain('<button class="btn" type="button" id="eng-go">Run again</button>');
    expect(h.match(/<option( selected)?>\d+<\/option>/g)).toEqual(
      [5, 10, 20].map((k) => `<option${k === n ? ' selected' : ''}>${k}</option>`),
    );
  });

  it('chooses none of the three when another number of losses was checked', () => {
    const h = engineResultHtml(Array.from({ length: 3 }, () => checked(report([]))));
    expect(h).not.toContain('<option selected>');
    expect(h).toContain('(0 in 3 losses)');
  });
});
