// The report as markup: each card's title and contents for numbers written by hand.
// Whole reports on whole careers are compared with the old page elsewhere
// (tests/characterisation/page-report.test.ts); these tests say what each piece is for.
// A report drawn while games are still arriving, and one of a career on more than one site,
// had no old page to be compared with: what they say is written down here.

import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { agg } from '../../../src/core/agg.ts';
import { defaultFilters } from '../../../src/core/filters.ts';
import { readPgn } from '../../../src/core/pgn-file.ts';
import { fromPgn } from '../../../src/core/record.ts';
import { sessions } from '../../../src/core/sessions.ts';
import { filePool } from '../../../src/core/stats.ts';
import type { Agg, GameRecord, OpeningRow, Stats } from '../../../src/core/types.ts';
import {
  clockCard,
  colorCard,
  endCard,
  engineCard,
  engineLosses,
  lengthCard,
  noGamesHtml,
  openingCard,
  PARTIAL_HEADLINE,
  ratingCard,
  ratingWhere,
  reportView,
  scoreRow,
  sessionCard,
  wdl,
} from '../../../src/ui/report-html.ts';
import { download, loadNew, standardPlayer } from '../../support/archives.ts';
import { clock, noOpenings, plain, rating, scoring } from '../../support/numbers.ts';
import { placed, record } from '../../support/records.ts';

const a = (w: number, d: number, l: number): Agg => ({ n: w + d + l, w, d, l });
const title = (card: string): string => /<h3>(.*?)<\/h3>/.exec(card)![1];
const desc = (card: string): string => /<p class="desc">(.*?)<\/p>/.exec(card)?.[1] ?? '';

describe('a score row', () => {
  it('is nothing when there are no games', () => {
    expect(scoreRow('1st game', agg(), 0.5)).toBe('');
  });

  it('shows the score as a bar, a percentage and a count, with a mark at the overall score', () => {
    const h = scoreRow('1st game', a(30, 0, 10), 0.5);
    expect(h).toBe(
      '<div class="srow"><div class="lab">1st game</div><div class="trk" role="img" aria-label="1st game: 75.0% over 40 games"><i style="width:75.00%"></i><b style="left:50.00%"></b></div><div class="val">75.0%</div><div class="cnt">40</div></div>',
    );
  });

  it('counts a draw as half a point', () => {
    expect(scoreRow('x', a(1, 2, 1), 0.5)).toContain('<div class="val">50.0%</div>');
  });

  it('fades a row with fewer than 15 games', () => {
    expect(scoreRow('x', a(7, 0, 7), 0.5)).toContain('<div class="srow low">');
    expect(scoreRow('x', a(8, 0, 7), 0.5)).toContain('<div class="srow">');
  });

  it('leaves the mark out when there is no overall score to mark', () => {
    expect(scoreRow('x', a(8, 0, 8), NaN)).not.toContain('<b style');
  });

  it('escapes the label, and takes the small print as markup', () => {
    const h = scoreRow('vs 1.<e4>', a(8, 0, 8), 0.5, '<em>few</em>');
    expect(h).toContain('<div class="lab">vs 1.&lt;e4&gt;<small><em>few</em></small></div>');
    expect(h).toContain('aria-label="vs 1.&lt;e4&gt;: 50.0% over 16 games"');
  });
});

describe('a win, draw and loss bar', () => {
  it('is nothing when there are no games', () => {
    expect(wdl(agg())).toBe('');
  });

  it('has a part for each result that happened, as wide as its share', () => {
    expect(wdl(a(6, 1, 3))).toBe(
      '<div class="wdl" role="img" aria-label="60% wins, 10% draws, 30% losses"><i class="w" style="flex:6 1 0">60%</i><i class="d" style="flex:1 1 0"></i><i class="l" style="flex:3 1 0">30%</i></div>',
    );
  });

  it('leaves out a result that never happened', () => {
    expect(wdl(a(5, 0, 5))).toBe(
      '<div class="wdl" role="img" aria-label="50% wins, 50% losses"><i class="w" style="flex:5 1 0">50%</i><i class="l" style="flex:5 1 0">50%</i></div>',
    );
  });

  it('writes the share inside a part from 12% up, where there is room for it', () => {
    expect(wdl(a(88, 0, 12))).toContain('<i class="l" style="flex:12 1 0">12%</i>');
    expect(wdl(a(89, 0, 11))).toContain('<i class="l" style="flex:11 1 0"></i>');
  });
});

describe('the rating card', () => {
  it('is left out when there is no rating to show', () => {
    expect(ratingCard(plain())).toBe('');
  });

  it('leads with the peak and where the rating is now', () => {
    const card = ratingCard(plain({ rating: rating({}) }));
    expect(title(card)).toBe('Peak 1540 in Jun 2026, now 1493');
    expect(card).toContain('<article class="card wide" id="c-rating">');
    expect(card).toContain('<svg role="img" aria-label="blitz rating by month"></svg>');
    expect(card).toContain('<div class="tip" id="rtip"></div>');
  });

  it('says so when the rating is at its peak now', () => {
    const card = ratingCard(plain({ rating: rating({ now: 1540 }) }));
    expect(title(card)).toBe('At your peak: 1540');
  });

  it('names the best year-end, the earliest of them when years tie', () => {
    const years = new Map([
      [2024, 1400],
      [2025, 1510],
      [2026, 1510],
    ]);
    expect(desc(ratingCard(plain({ rating: rating({ years }) })))).toBe(
      'Your blitz rating after each game, by month: the line is where each month ended, the band its low to high. Best year-end: 1510 in 2025.',
    );
    expect(desc(ratingCard(plain({ rating: rating({}) })))).not.toContain('Best year-end');
  });

  it('escapes the kind of game, which comes from the archive', () => {
    // As the old page did here. The tile above the cards is where it did not: see "the whole report".
    const card = ratingCard(plain({ rating: rating({ cls: '<b>"x"' }) }));
    expect(card).toContain('Your &lt;b&gt;&quot;x&quot; rating after each game');
    expect(card).toContain('aria-label="&lt;b&gt;&quot;x&quot; rating by month"');
    expect(card).not.toContain('<b>"x"');
  });

  it('says whose rating it is when the games come from more than one site, and why it draws only one', () => {
    const card = ratingCard(plain({ rating: rating({ site: 'chess.com' }) }));
    expect(title(card)).toBe('Peak 1540 in Jun 2026, now 1493');
    expect(desc(card)).toBe(
      'Your blitz rating on chess.com after each game, by month: the line is where each month ended, the band its low to high. Each site rates on a scale of its own, so this is the one with the most blitz games here.',
    );
    expect(card).toContain('aria-label="blitz rating on chess.com by month"');
    expect(desc(ratingCard(plain({ rating: rating({ site: 'Lichess' }) })))).toMatch(
      /^Your blitz rating on Lichess after each game/,
    );
    expect(desc(ratingCard(plain({ rating: rating({ site: 'file' }) })))).toMatch(
      /^Your blitz rating in the PGN files after each game/,
    );
  });

  it('names no site when the games come from one', () => {
    expect(ratingWhere(rating({}))).toBe('');
    expect(desc(ratingCard(plain({ rating: rating({}) })))).not.toContain('scale');
  });

  it('escapes the kind of game where it says why it draws one site', () => {
    const card = ratingCard(plain({ rating: rating({ cls: '<b>', site: 'Lichess' }) }));
    expect(desc(card)).toContain('the one with the most &lt;b&gt; games here.');
  });

  it('names no kind of game when the games have none, as a file from over the board, and leaves no blank where one goes', () => {
    const card = ratingCard(plain({ rating: rating({ cls: '' }) }));
    expect(desc(card)).toBe(
      'Your rating after each game, by month: the line is where each month ended, the band its low to high.',
    );
    expect(card).toContain('<svg role="img" aria-label="rating by month"></svg>');
    expect(title(ratingCard(plain({ rating: rating({ cls: '' }) }), true))).toBe('Your rating by month');
    const two = ratingCard(plain({ rating: rating({ cls: '', site: 'file' }) }));
    expect(desc(two)).toBe(
      'Your rating in the PGN files after each game, by month: the line is where each month ended, the band its low to high. Each site rates on a scale of its own, so this is the one with the most games here.',
    );
    expect(two).toContain('aria-label="rating in the PGN files by month"');
  });
});

describe('a card while games are still arriving', () => {
  // Its title states what it shows: a conclusion drawn from part of a career could turn round
  // when the rest arrives. Everything under the title is as it will be.
  const body = (card: string): string => card.replace(/<h3>.*?<\/h3>/, '');
  const cases: [string, (quiet: boolean) => string, string, string][] = [
    [
      'the rating card',
      (q) => ratingCard(plain({ rating: rating({}) }), q),
      'Peak 1540 in Jun 2026, now 1493',
      'Your blitz rating by month',
    ],
    [
      'the rating card of a career on more than one site',
      (q) => ratingCard(plain({ rating: rating({ site: 'Lichess' }) }), q),
      'Peak 1540 in Jun 2026, now 1493',
      'Your blitz rating on Lichess by month',
    ],
    [
      'the colour card',
      (q) => colorCard(plain({ col: { w: scoring(100, 0.56), b: scoring(100, 0.5) } }), q),
      '6.0 points better with White',
      'Results by color',
    ],
    [
      'the endings card',
      (q) => endCard(plain({ end: { 1: {}, 0.5: {}, 0: { timeout: 5, resigned: 15 } } }), q),
      '25% of your losses are on time',
      'How games end',
    ],
    [
      'the clock card',
      (q) =>
        clockCard(
          plain({
            clock: clock({ rows: [{ res: 0, mv: 30, my: 72, op: 143, n: 120 }] }),
          }),
          { tc: 'all' },
          q,
        ),
      'In losses you fall 1:11 behind on the clock by move 30',
      'Clock: you vs your opponents',
    ],
    [
      'the openings card',
      (q) =>
        openingCard(
          plain({
            openings: {
              w: { ...noOpenings(), best: { name: 'Italian Game', ...scoring(80, 0.6) } },
              b: noOpenings(),
            },
          }),
          q,
        ),
      'Best opening: Italian Game as White, 60.0%',
      'Openings',
    ],
    [
      'the game length card',
      (q) => lengthCard(plain({ len: [0.4, 0.45, 0.5, 0.55, 0.6].map((x) => scoring(100, x)) }), q),
      'The longer the game, the better you score',
      'Score by game length',
    ],
    [
      'the sessions card',
      (q) =>
        sessionCard(
          plain({
            ses: [scoring(100, 0.55), agg(), agg(), agg(), agg(), scoring(100, 0.5)],
            tilt: { start: agg(), win: agg(), draw: agg(), l1: agg(), l2: agg(), l3: agg() },
            nSess: 100,
          }),
          q,
        ),
      'Long sessions cost you points',
      'Sessions and streaks',
    ],
  ];

  it.each(cases)(
    '%s states what it shows, and keeps everything under its title',
    (_card, draw, loud, quiet) => {
      expect(title(draw(false))).toBe(loud);
      expect(title(draw(true))).toBe(quiet);
      expect(body(draw(true))).toBe(body(draw(false)));
    },
  );

  it('the engine card says that it opens once every game is in, and offers nothing to run', () => {
    const losses = Array.from({ length: 25 }, () => placed({ r: 0, n: 40 }));
    const card = engineCard(losses, true);
    expect(title(card)).toBe('Engine check');
    expect(card).toContain('<p class="empty">The engine check opens once every game is in.</p>');
    expect(card).not.toContain('id="eng-go"');
    expect(desc(card)).toBe(desc(engineCard(losses)));
  });
});

describe('the colour card', () => {
  const col = (w: Agg, b: Agg): Stats => plain({ col: { w, b } });

  it('says which colour scores better, and by how many points', () => {
    expect(title(colorCard(col(scoring(100, 0.56), scoring(100, 0.5))))).toBe('6.0 points better with White');
    expect(title(colorCard(col(scoring(200, 0.47), scoring(200, 0.525))))).toBe(
      '5.5 points better with Black',
    );
  });

  it('calls a difference under 2 points about even', () => {
    expect(title(colorCard(col(scoring(1000, 0.519), scoring(1000, 0.5))))).toBe(
      'About even with either color',
    );
    expect(title(colorCard(col(scoring(1000, 0.52), scoring(1000, 0.5))))).toBe(
      '2.0 points better with White',
    );
  });

  it('has a row for each colour that was played', () => {
    const card = colorCard(col(a(6, 1, 3), a(4, 0, 6)));
    expect(card).toContain(
      '<div class="crow"><div class="lab">White<small>10 games</small></div><div class="wdl" role="img" aria-label="60% wins, 10% draws, 30% losses">',
    );
    expect(card).toContain('<div class="val">65.0%</div>');
    expect(card).toContain('<div class="lab">Black<small>10 games</small></div>');
    expect(card).toContain('<div class="val">40.0%</div>');
  });

  it('compares nothing when one colour was never played', () => {
    const card = colorCard(col(a(6, 0, 4), agg()));
    expect(title(card)).toBe('Results by color');
    expect(card).toContain('<div class="lab">White');
    expect(card).not.toContain('<div class="lab">Black');
  });
});

describe('the endings card', () => {
  const ends = (
    win: Record<string, number>,
    draw: Record<string, number>,
    loss: Record<string, number>,
  ): Stats => plain({ end: { 1: win, 0.5: draw, 0: loss } });

  it('leads with losses on time when they are a quarter of the losses or more', () => {
    expect(title(endCard(ends({}, {}, { timeout: 5, resigned: 15 })))).toBe('25% of your losses are on time');
  });

  it('otherwise leads with how losses most often end', () => {
    expect(title(endCard(ends({}, {}, { timeout: 4, resigned: 10, checkmated: 6 })))).toBe(
      'Your losses most often end by resignation (50%)',
    );
    expect(title(endCard(ends({}, {}, { 'something-new': 30, resigned: 10 })))).toBe(
      'Your losses most often end by other (75%)',
    );
  });

  it('says nothing in particular with fewer than 20 losses', () => {
    expect(title(endCard(ends({}, {}, { timeout: 19 })))).toBe('How games end');
    expect(title(endCard(ends({}, {}, {})))).toBe('How games end');
  });

  it('lists how wins and losses end, most common first, as shares of each', () => {
    const card = endCard(ends({ resigned: 6, checkmated: 2, timeout: 12 }, {}, { checkmated: 5 }));
    expect(card).toContain('<h4>How you win <span class="empty">(20)</span></h4>');
    const wins = /How you win.*?<\/div><div><h4>/.exec(card)![0];
    expect(
      [...wins.matchAll(/<div class="lab">(.*?)<\/div>.*?<div class="val">(.*?)<\/div>/g)].map(
        (m) => `${m[1]} ${m[2]}`,
      ),
    ).toEqual(['Time 60%', 'Resignation 30%', 'Checkmate 10%']);
    expect(wins).toContain('<i style="width:60.00%;background:var(--win)"></i>');
    expect(card).toContain('<h4>How you lose <span class="empty">(5)</span></h4>');
    expect(card).toContain('<i style="width:100.00%;background:var(--loss)"></i>');
  });

  it('puts endings it has no name for together as "Other"', () => {
    const card = endCard(ends({ 'new-one': 3, 'new-two': 2, resigned: 5 }, {}, {}));
    expect(card.match(/<div class="lab">Other<\/div>/g)).toHaveLength(1);
    expect(card).toContain('<div class="lab">Other</div><div class="trk"><i style="width:50.00%;');
  });

  it('says so when there are no wins or no losses', () => {
    const card = endCard(ends({}, {}, { resigned: 3 }));
    expect(card).toContain('<div><h4>How you win</h4><p class="empty">None in this selection.</p></div>');
  });

  it('lists the draws in a line, most common first and ties as they came, or leaves the line out', () => {
    const card = endCard(ends({}, { agreed: 3, repetition: 7, stalemate: 1, '50move': 1, 'new-one': 1 }, {}));
    expect(card).toContain(
      '<p class="axisnote">Draws: Repetition 7 · Agreement 3 · Stalemate 1 · 50-move rule 1 · new-one 1</p>',
    );
    expect(endCard(ends({ resigned: 1 }, {}, {}))).not.toContain('Draws:');
  });

  it.each([
    ['insufficient', 'Insufficient material'],
    ['timevsinsufficient', 'Time vs. insufficient material'],
    ['abandoned', 'Abandoned'],
  ])('writes "%s" as "%s"', (code, words) => {
    expect(endCard(ends({ [code]: 1 }, { [code]: 1 }, {}))).toContain(`<div class="lab">${words}</div>`);
  });
});

describe('the clock card', () => {
  const rows = (lossMy: number, lossOp: number): Stats =>
    plain({
      clock: clock({
        n: 420,
        rows: [
          { res: 1, mv: 10, my: 250, op: 240, n: 200 },
          { res: 1, mv: 20, my: 180, op: 170, n: 180 },
          { res: 0, mv: 10, my: 240, op: 250, n: 190 },
          { res: 0, mv: 20, my: 150, op: 190, n: 170 },
          { res: 0, mv: 30, my: lossMy, op: lossOp, n: 120 },
        ],
        lessT: 0.71,
        under: 0.4,
        onTime: 0.33,
        wOnTime: 0.2,
      }),
    });
  const all = { tc: 'all' };

  it('says daily games have no clock when the selection is daily', () => {
    const card = clockCard(plain(), all);
    expect(title(card)).toBe('Clock');
    expect(card).toContain(
      '<p class="empty">No clock data for this selection (daily games have no clock).</p>',
    );
  });

  it('says only that there is no clock data when live games have none', () => {
    const card = clockCard(plain({ clock: clock({ rows: [] }) }), all);
    expect(card).toContain('<p class="empty">No clock data for this selection.</p>');
  });

  it('says daily games have no clock only of daily games, and not of games that have no time control', () => {
    const empty = (S: Stats, f = all): string => /<p class="empty">(.*?)<\/p>/.exec(clockCard(S, f))![1];
    const DAILY = 'No clock data for this selection (daily games have no clock).';
    const NONE = 'No clock data for this selection.';
    // Daily games, as chess.com writes their time control, chosen or the most played.
    expect(empty(plain({ tcN: { '1/86400': 40, '300': 10 }, clsN: { daily: 40, blitz: 10 } }))).toBe(DAILY);
    expect(empty(plain({ tcN: { '300': 40, '1/259200': 10 } }), { tc: '1/259200' })).toBe(DAILY);
    // Lichess's correspondence games with no limit, which have no time control but are daily games.
    expect(empty(plain({ tcN: { '': 40 }, clsN: { daily: 40 } }))).toBe(DAILY);
    // A file from over the board: no time control, and no kind of game.
    expect(empty(plain({ tcN: { '': 60 }, clsN: { '': 60 } }))).toBe(NONE);
    expect(empty(plain({ tcN: { '': 60, '300': 5 }, clsN: { '': 60, blitz: 5 } }))).toBe(NONE);
  });

  it('leads with how far behind the player falls in losses, from 8% of the starting time', () => {
    // 5 minutes to start with: 8% is 24 seconds.
    expect(title(clockCard(rows(72, 143), all))).toBe(
      'In losses you fall 1:11 behind on the clock by move 30',
    );
    expect(title(clockCard(rows(100, 124), all))).toBe(
      'In losses you fall 0:24 behind on the clock by move 30',
    );
    expect(title(clockCard(rows(100, 123), all))).toBe('Clock: you vs your opponents');
  });

  it('says so when the player keeps more time even in losses', () => {
    expect(title(clockCard(rows(124, 100), all))).toBe(
      'You keep more time than your opponents, even in losses',
    );
    expect(title(clockCard(rows(123, 100), all))).toBe('Clock: you vs your opponents');
  });

  it('goes by move 20 when no loss reached move 30', () => {
    const S = rows(72, 143);
    S.clock!.rows.pop();
    expect(title(clockCard(S, all))).toBe('In losses you fall 0:40 behind on the clock by move 20');
  });

  it('says which time control the numbers are for, and how it was chosen', () => {
    expect(desc(clockCard(rows(72, 143), all))).toBe(
      'Average time left on each clock in your 420 5|0 games (your most played control; pick another above).',
    );
    expect(desc(clockCard(rows(72, 143), { tc: '300' }))).toBe(
      'Average time left on each clock in your 420 5|0 games.',
    );
  });

  it('draws wins and losses apart, each row with both clocks', () => {
    const card = clockCard(rows(72, 143), all);
    expect(card).toContain(
      '<div class="grp">Wins <span class="empty">(200 games reached move 10)</span></div>',
    );
    expect(card).toContain(
      '<div class="grp">Losses <span class="empty">(190 games reached move 10)</span></div>',
    );
    expect(card).toContain('aria-label="Move 30: you 1:12, opponent 2:23, 120 games"');
    expect(card.match(/<div class="db">/g)).toHaveLength(5);
  });

  it('places each clock as a share of the longest time on the card, with a little room to spare', () => {
    const card = clockCard(rows(72, 143), all);
    // The starting time, 300 seconds, is the longest: the scale ends at 306.
    const row = /aria-label="Move 30:.*?<\/div><\/div>/.exec(card)![0];
    expect(row).toContain(`<i class="dot you" style="left:${((72 / 306) * 100).toFixed(2)}%"></i>`);
    expect(row).toContain(`<i class="dot opp" style="left:${((143 / 306) * 100).toFixed(2)}%"></i>`);
    expect(row).toContain(
      `<i class="seg" style="left:${((72 / 306) * 100).toFixed(2)}%;width:${((71 / 306) * 100).toFixed(2)}%"></i>`,
    );
    // The lower clock's label sits to its left, the higher one's to its right.
    expect(row).toContain(
      `<span class="tag" style="right:${(100 - (72 / 306) * 100).toFixed(2)}%">1:12</span>`,
    );
    expect(row).toContain(`<span class="tag" style="left:${((143 / 306) * 100).toFixed(2)}%">2:23</span>`);
  });

  it('lists four facts about losses and wins, leaving out any that cannot be worked out', () => {
    const card = clockCard(rows(72, 143), all);
    expect(card).toContain('<li><b>71%</b>of losses ended with you on less time than your opponent</li>');
    expect(card).toContain('<li><b>40%</b>of losses ended with you under 0:30</li>');
    expect(card).toContain('<li><b>33%</b>of losses were on time</li>');
    expect(card).toContain('<li><b>20%</b>of wins came on time</li>');
    const S = rows(72, 143);
    S.clock = { ...S.clock!, lessT: NaN, under: NaN };
    expect(clockCard(S, all).match(/<li>/g)).toHaveLength(2);
  });
});

describe('the openings card', () => {
  const row = (name: string, n: number, score: number, line?: string): OpeningRow => ({
    name,
    line,
    ...scoring(n, score),
  });
  const S = plain({
    col: { w: scoring(200, 0.5), b: scoring(200, 0.5) },
    openings: {
      w: {
        rows: [
          row('Italian Game', 80, 0.55, 'e4 e5 Nf3 Nc6 Bc4'),
          row('London System', 50, 0.52, 'd4 d5 Bf4'),
        ],
        more: 3,
        best: row('Italian Game', 80, 0.55),
        worst: row('London System', 50, 0.52),
        firsts: [
          { mv: 'e4', ...scoring(150, 0.52) },
          { mv: 'd4', ...scoring(50, 0.44) },
        ],
        min: 5,
      },
      b: {
        rows: [row('Sicilian Defense', 90, 0.6, 'e4 c5'), row("King's Indian <Defense>", 30, 0.4)],
        more: 0,
        best: row('Sicilian Defense', 90, 0.6),
        worst: row("King's Indian <Defense>", 30, 0.4),
        firsts: [{ mv: 'e4', ...scoring(120, 0.55) }],
        min: 5,
      },
    },
  });
  const card = openingCard(S);

  it('leads with the best opening of either colour', () => {
    expect(title(card)).toBe('Best opening: Sicilian Defense as Black, 60.0%');
  });

  it('prefers White when the best of each colour score the same', () => {
    const tie = plain({
      openings: {
        w: { ...noOpenings(), best: row('Italian Game', 80, 0.6) },
        b: { ...noOpenings(), best: row('Sicilian Defense', 90, 0.6) },
      },
    });
    expect(title(openingCard(tie))).toBe('Best opening: Italian Game as White, 60.0%');
  });

  it('has no best opening to name when no opening has enough games', () => {
    const none = openingCard(plain());
    expect(title(none)).toBe('Openings');
    expect(none).toContain('<p class="empty">Not enough White games here.</p>');
    expect(none).toContain('<p class="empty">Not enough Black games here.</p>');
  });

  it('lists each opening with its usual moves, games, score and results', () => {
    expect(card).toContain(
      '<tr><td class="nm"><b>Italian Game</b><span class="mv">1.e4 e5 2.Nf3 Nc6 3.Bc4</span></td><td class="num" data-l="Games">80</td><td class="num" data-l="Score">55.0%<span class="delta up">+5.0</span></td><td data-l="Results">',
    );
  });

  it('compares each score with the overall score for that colour, from 3 points apart', () => {
    expect(card).toContain('data-l="Score">52.0%</td>');
    expect(card).toContain('data-l="Score">60.0%<span class="delta up">+10.0</span>');
    expect(card).toContain('data-l="Score">40.0%<span class="delta dn">−10.0</span>');
  });

  it('says how many more openings there are, when there are more', () => {
    expect(card).toContain(
      '<p class="axisnote">3 more openings with at least 5 games aren\'t shown. Green and red numbers compare with your 50.0% overall as White.</p>',
    );
    expect(card).toContain(
      '<p class="axisnote">Green and red numbers compare with your 50.0% overall as Black.</p>',
    );
  });

  it('lists first moves under each colour, in its own words', () => {
    expect(card).toContain('<h4>Your first move</h4><div class="srow"><div class="lab">1.e4</div>');
    expect(card).toContain('<div class="lab">1.d4</div>');
    expect(card).toContain(
      '<h4>Against White\'s first move</h4><div class="srow"><div class="lab">vs 1.e4</div>',
    );
  });

  it('escapes the name of an opening, in the table and in the title', () => {
    expect(card).toContain('<b>King&#39;s Indian &lt;Defense&gt;</b>');
    const top = plain({
      openings: { w: noOpenings(), b: { ...noOpenings(), best: row('<Odd> & Co', 50, 0.7) } },
    });
    expect(title(openingCard(top))).toBe('Best opening: &lt;Odd&gt; &amp; Co as Black, 70.0%');
  });
});

describe('the game length card', () => {
  const len = (...scores: [number, number][]): Stats => plain({ len: scores.map(([n, s]) => scoring(n, s)) });

  it('says the longer the better when the score rises through the lengths', () => {
    expect(title(lengthCard(len([100, 0.4], [100, 0.45], [100, 0.5], [100, 0.55], [100, 0.6])))).toBe(
      'The longer the game, the better you score',
    );
  });

  it('says the longer the worse when it falls', () => {
    expect(title(lengthCard(len([100, 0.6], [100, 0.55], [100, 0.5], [100, 0.45], [100, 0.4])))).toBe(
      'The longer the game, the worse you score',
    );
  });

  it('names the best length when the score neither rises nor falls', () => {
    expect(title(lengthCard(len([100, 0.5], [100, 0.6], [100, 0.45], [100, 0.5], [100, 0.5])))).toBe(
      'You score best in games of 21 to 30 moves',
    );
    expect(title(lengthCard(len([100, 0.5], [100, 0.5], [100, 0.45], [100, 0.5], [100, 0.62])))).toBe(
      'You score best in games past move 60',
    );
  });

  it('says length makes little difference when the best and worst are under 5 points apart', () => {
    expect(title(lengthCard(len([100, 0.5], [100, 0.51], [100, 0.52], [100, 0.53], [100, 0.54])))).toBe(
      'Game length makes little difference',
    );
  });

  it('goes only by lengths with 30 games or more', () => {
    // The 29 games at 90% are shown, faded or not, but do not make the headline.
    expect(title(lengthCard(len([29, 0.9], [100, 0.5], [100, 0.5], [100, 0.5], [100, 0.5])))).toBe(
      'Game length makes little difference',
    );
  });

  it('has a row for each length that has games, against the score over all of them', () => {
    const card = lengthCard(len([100, 0.4], [100, 0.6], [0, 0], [50, 0.5], [0, 0]));
    expect([...card.matchAll(/<div class="lab">(.*?)<\/div>/g)].map((m) => m[1])).toEqual([
      '20 moves or fewer',
      '21 to 30',
      '41 to 60',
    ]);
    expect(card).toContain('<b style="left:50.00%"></b>');
    expect(card).toContain('The dark line marks your overall 50.0%. Faded rows have fewer than 15 games.');
  });
});

describe('the sessions card', () => {
  const ses = (over: Partial<Stats> = {}): Stats =>
    plain({
      ses: [
        scoring(100, 0.5),
        scoring(80, 0.5),
        scoring(60, 0.5),
        scoring(40, 0.5),
        scoring(30, 0.5),
        scoring(50, 0.5),
      ],
      tilt: {
        start: scoring(100, 0.5),
        win: scoring(120, 0.5),
        draw: scoring(10, 0.5),
        l1: scoring(80, 0.5),
        l2: scoring(30, 0.5),
        l3: scoring(20, 0.5),
      },
      nSess: 1234,
      ...over,
    });

  it('says so when the selection has no live games', () => {
    const card = sessionCard(plain());
    expect(title(card)).toBe('Sessions');
    expect(card).toContain(
      '<p class="empty">Sessions only count live games, and this selection has none.</p>',
    );
  });

  it('says nothing in particular when nothing stands out', () => {
    const card = sessionCard(ses());
    expect(title(card)).toBe('Sessions and streaks');
    expect(desc(card)).toBe(
      'Score by game number within a sitting, and by what happened in the game before. 1,234 sessions in this selection.',
    );
  });

  it('leads with losing streaks when the score after two losses is 4 points under the score after a win', () => {
    const S = ses();
    S.tilt = { ...S.tilt, win: scoring(100, 0.54), l2: scoring(30, 0.5), l3: scoring(20, 0.5) };
    expect(title(sessionCard(S))).toBe('Losing streaks carry over into the next game');
    S.tilt.win = scoring(100, 0.53);
    expect(title(sessionCard(S))).toBe('Sessions and streaks');
  });

  it('needs 30 games after two losses or more, and 30 after a win, to say so', () => {
    const S = ses();
    S.tilt = { ...S.tilt, win: scoring(100, 0.6), l2: scoring(19, 0.4), l3: scoring(10, 0.4) };
    expect(title(sessionCard(S))).toBe('Sessions and streaks');
    S.tilt.l3 = scoring(11, 0.4);
    expect(title(sessionCard(S))).toBe('Losing streaks carry over into the next game');
    S.tilt.win = scoring(29, 0.6);
    expect(title(sessionCard(S))).toBe('Sessions and streaks');
  });

  it('leads with long sessions when the sixth game and later score 4 points under the first', () => {
    const S = ses();
    S.ses[0] = scoring(100, 0.55);
    S.ses[5] = scoring(100, 0.51);
    expect(title(sessionCard(S))).toBe('Long sessions cost you points');
    S.ses[5] = scoring(100, 0.52);
    expect(title(sessionCard(S))).toBe('Sessions and streaks');
  });

  it('has a row for each game number and for each thing that came before', () => {
    const card = sessionCard(ses());
    expect([...card.matchAll(/<div class="lab">(.*?)<\/div>/g)].map((m) => m[1])).toEqual([
      '1st game',
      '2nd',
      '3rd',
      '4th',
      '5th',
      '6th or later',
      'a win',
      'a draw',
      '1 loss',
      '2 losses in a row',
      '3+ losses in a row',
    ]);
    expect(card).toContain('<h4>Right after…</h4>');
  });
});

describe('the engine card', () => {
  const losses = (n: number): ReturnType<typeof placed>[] =>
    Array.from({ length: n }, () => placed({ r: 0, n: 40 }));
  const offered = (card: string): string[] =>
    [...card.matchAll(/<option( selected)?>(\d+)<\/option>/g)].map((m) => m[2] + (m[1] ? ' chosen' : ''));

  it('checks losses of 8 moves or more, and nothing else', () => {
    const F = [
      record({ r: 0, n: 16 }),
      record({ r: 0, n: 15 }),
      record({ r: 1, n: 60 }),
      record({ r: 0.5, n: 60 }),
      record({ r: 0, n: 90 }),
    ];
    expect(engineLosses(F)).toEqual([F[0], F[4]]);
  });

  it('says so when there is no such loss', () => {
    const card = engineCard([placed({ r: 1 }), placed({ r: 0, n: 10 })]);
    expect(title(card)).toBe('Engine check');
    expect(card).toContain('<p class="empty">No losses with at least 8 moves in this selection.</p>');
    expect(card).not.toContain('id="eng-go"');
  });

  it('offers to check 5, 10 or 20 losses, 10 to begin with', () => {
    const card = engineCard(losses(25));
    expect(title(card)).toBe('Where your losses turn: engine check');
    expect(offered(card)).toEqual(['5', '10 chosen', '20']);
    expect(card).toContain('<button class="btn pri" type="button" id="eng-go">Run engine check</button>');
    expect(card).toContain('<p class="axisnote">Ten losses take about a minute on a laptop.</p>');
  });

  it('offers no more losses than there are, but always 5', () => {
    expect(offered(engineCard(losses(1)))).toEqual(['5']);
    expect(offered(engineCard(losses(9)))).toEqual(['5']);
    expect(offered(engineCard(losses(10)))).toEqual(['5', '10 chosen']);
    expect(offered(engineCard(losses(19)))).toEqual(['5', '10 chosen']);
    expect(offered(engineCard(losses(20)))).toEqual(['5', '10 chosen', '20']);
  });

  it('says the engine runs on the device and how much it downloads', () => {
    expect(desc(engineCard(losses(5)))).toBe(
      'Stockfish replays your most recent losses in this selection and flags blunders: moves that throw away a big part of your winning chances. It runs on your device and downloads a 7 MB engine the first time.',
    );
  });
});

describe('the whole report', () => {
  /** 40 games in sittings of their own: 24 wins, 16 losses of 30 moves, all 5-minute blitz. */
  const games = (): ReturnType<typeof placed>[] => {
    const G = Array.from({ length: 40 }, (_, i) =>
      record({
        t: Date.UTC(2026, 5, 1 + i, 12) / 1000,
        s: Date.UTC(2026, 5, 1 + i, 11, 50) / 1000,
        r: i % 5 < 3 ? 1 : 0,
        me: 1200 + i,
      }),
    );
    return sessions(G).games;
  };
  const view = (over: Partial<Parameters<typeof reportView>[0]> = {}): ReturnType<typeof reportView> =>
    reportView({ F: games(), f: defaultFilters(), variants: 0, failed: [], ...over });

  it('says so when no game passes the filters', () => {
    const v = view({ F: [] });
    expect(v.S).toBeNull();
    expect(v.html).toBe(noGamesHtml());
    expect(v.html).toBe('<p class="empty" style="padding:30px 0">No games match these filters.</p>');
  });

  it('leads with a headline and five tiles: games, score, results, rating now and peak', () => {
    const v = view();
    expect(v.S!.all).toEqual({ n: 40, w: 24, d: 0, l: 16 });
    expect(v.html).toMatch(/^<div class="lead"><h2 id="headline">[^<]+<\/h2><div class="kpis">/);
    expect(
      [...v.html.matchAll(/<div class="kpi"><b>(.*?)<\/b><span>(.*?)<\/span><\/div>/g)].map(
        (m) => `${m[1]} | ${m[2]}`,
      ),
    ).toEqual([
      '40 | games',
      '60.0% | score (wins + half of draws)',
      '60% won | 0% drawn, 40% lost',
      '1239 | blitz rating now',
      '1239 | peak, Jul 2026',
    ]);
  });

  it('says the peak is the peak so far while games arrive, and the peak once every game is in', () => {
    // The newest months arrive first, so the best of what is in can still be beaten.
    expect(view({ partial: true }).html).toContain(
      '<div class="kpi"><b>1239</b><span>peak so far, Jul 2026</span></div>',
    );
    expect(view().html).toContain('<div class="kpi"><b>1239</b><span>peak, Jul 2026</span></div>');
    expect(view().html).not.toContain('so far');
  });

  it('names no kind of game in the rating tile when the games have none, and leaves no blank where one goes', () => {
    const F = games().map((g) => ({ ...g, k: '' }));
    expect(view({ F }).html).toContain('<div class="kpi"><b>1239</b><span>rating now</span></div>');
  });

  it('escapes the kind of game in the rating tile, which the old page wrote as it came from the archive', () => {
    // The one place where the new page's markup differs from the old page's on the same games.
    const F = games().map((g) => ({ ...g, k: '<b>"x"' }));
    const html = view({ F }).html;
    expect(html).toContain(
      '<div class="kpi"><b>1239</b><span>&lt;b&gt;&quot;x&quot; rating now</span></div>',
    );
    expect(html).not.toContain('<b>"x"');
  });

  it('has the eight cards, in their order', () => {
    expect([...view().html.matchAll(/<article class="card[^"]*" id="([\w-]+)">/g)].map((m) => m[1])).toEqual([
      'c-rating',
      'c-color',
      'c-end',
      'c-clock',
      'c-open',
      'c-len',
      'c-ses',
      'c-eng',
    ]);
  });

  it('has no rating tiles and no rating card when no game carries a rating', () => {
    const F = games().map((g) => ({ ...g, me: 0 }));
    const v = view({ F });
    expect(v.S!.rating).toBeNull();
    expect(v.html.match(/<div class="kpi">/g)).toHaveLength(3);
    expect(v.html).not.toContain('id="c-rating"');
  });

  it('says nothing about missing games when none are missing', () => {
    expect(view().html).not.toContain('<p class="warn">');
  });

  it('says how many variant games were left out', () => {
    expect(view({ variants: 1086 }).html).toContain(
      '<p class="warn">1,086 variant games (like Chess960) are left out. </p>',
    );
  });

  it('names the months that could not be loaded, four of them at most', () => {
    expect(view({ failed: ['2024/03'] }).html).toContain(
      '<p class="warn">Couldn\'t load 1 month (2024/03), so those games are missing.</p>',
    );
    expect(view({ failed: ['2024/03', '2024/04'] }).html).toContain(
      "Couldn't load 2 months (2024/03, 2024/04), so those games are missing.",
    );
    expect(view({ failed: ['2024/01', '2024/02', '2024/03', '2024/04', '2024/05'] }).html).toContain(
      "Couldn't load 5 months (2024/01, 2024/02, 2024/03, 2024/04…), so those games are missing.",
    );
  });

  it('names the months chess.com no longer has, four of them at most, after the months that could not be loaded', () => {
    expect(view({ gone: ['2019/05'] }).html).toContain(
      '<p class="warn">chess.com no longer has 1 month (2019/05), so those games are missing.</p>',
    );
    expect(view({ gone: ['2019/05', '2019/06'] }).html).toContain(
      'chess.com no longer has 2 months (2019/05, 2019/06), so those games are missing.',
    );
    expect(view({ gone: ['2019/01', '2019/02', '2019/03', '2019/04', '2019/05'] }).html).toContain(
      'chess.com no longer has 5 months (2019/01, 2019/02, 2019/03, 2019/04…), so those games are missing.',
    );
    expect(
      view({ variants: 2, failed: ['2024/03'], gone: ['2019/05'], notes: ['One more.'] }).html,
    ).toContain(
      '<p class="warn">2 variant games (like Chess960) are left out. Couldn\'t load 1 month (2024/03), so those games are missing. chess.com no longer has 1 month (2019/05), so those games are missing. One more.</p>',
    );
    expect(view({ gone: ['<b>'] }).html).toContain('chess.com no longer has 1 month (&lt;b&gt;)');
  });

  it('says both in one note when both happened', () => {
    expect(view({ variants: 2, failed: ['2024/03'] }).html).toContain(
      '<p class="warn">2 variant games (like Chess960) are left out. Couldn\'t load 1 month (2024/03), so those games are missing.</p>',
    );
  });

  it('escapes what it is told about months', () => {
    expect(view({ failed: ['<b>'] }).html).toContain("Couldn't load 1 month (&lt;b&gt;)");
  });

  it('says how many games could not be read, one or more', () => {
    expect(view({ unreadable: 1 }).html).toContain(
      '<p class="warn">1 game couldn\'t be read, so it is left out. </p>',
    );
    expect(view({ unreadable: 1234 }).html).toContain(
      '<p class="warn">1,234 games couldn\'t be read, so they are left out. </p>',
    );
    expect(view({ variants: 2, unreadable: 3, failed: ['2024/03'] }).html).toContain(
      '<p class="warn">2 variant games (like Chess960) are left out. 3 games couldn\'t be read, so they are left out. Couldn\'t load 1 month (2024/03), so those games are missing.</p>',
    );
  });

  it('adds the notes it is given to that note, as text, a space between sentences', () => {
    expect(view({ notes: ['Lichess sent 200 games so far.', '<b>x</b>'] }).html).toContain(
      '<p class="warn">Lichess sent 200 games so far. &lt;b&gt;x&lt;/b&gt;</p>',
    );
    expect(view({ failed: ['2024/03'], notes: ['One more.'] }).html).toContain(
      "Couldn't load 1 month (2024/03), so those games are missing. One more.</p>",
    );
    expect(view({ variants: 2, notes: ['One more.'] }).html).toContain(
      '<p class="warn">2 variant games (like Chess960) are left out. One more.</p>',
    );
  });

  it('says in a note of its own, under the note of what is missing and above the cards, that this browser is not keeping the games, only when it is not', () => {
    const said =
      '<p class="warn" id="not-kept">This browser isn\'t keeping these games, so the next visit downloads them again.</p>';
    expect(view().html).not.toContain('not-kept');
    expect(view({ notKept: false, variants: 2 }).html).not.toContain('not-kept');
    expect(view({ notKept: true }).html).toContain(`</div>${said}<div class="grid">`);
    expect(view({ notKept: true, variants: 2 }).html).toContain(
      `<p class="warn">2 variant games (like Chess960) are left out. </p>${said}<div class="grid">`,
    );
    // While games arrive too: it is true of the whole visit.
    expect(view({ notKept: true, partial: true }).html).toContain(`</div>${said}<div class="grid">`);
    // With no game to show there is no report, and no note under it.
    expect(view({ notKept: true, F: [] }).html).toBe(noGamesHtml());
  });

  it('leads, while games are still arriving, with a headline that draws no conclusion, and lists no finding', () => {
    expect(PARTIAL_HEADLINE).toBe('Findings come once every game is in.');
    const partial = view({ partial: true }).html;
    expect(partial).toMatch(
      /^<div class="lead"><h2 id="headline">Findings come once every game is in\.<\/h2>/,
    );
    expect(partial).not.toContain('<ul class="finds">');
    // The same tiles, the same eight cards and the same numbers in them: only the sentences differ,
    // and the peak tile says it is the peak so far.
    const numbers = (html: string): string =>
      html
        .replace('<span>peak so far, ', '<span>peak, ')
        .replace(/<h2 id="headline">.*?<\/h2>/, '')
        .replace(/<ul class="finds">.*?<\/ul>/, '')
        .replace(/<h3>.*?<\/h3>/g, '')
        .replace(/<article class="card wide" id="c-eng">.*?<\/article>/, '');
    const whole = view().html;
    expect(whole).toContain('<ul class="finds">');
    expect(numbers(partial)).toBe(numbers(whole));
  });

  it('draws every card, while games are still arriving, as that card is drawn then', () => {
    // The 3,000-game fixture, whose planted patterns give nearly every card a finding, with its
    // losses run short of time so that the clock card has one too.
    const F = loadNew(download(standardPlayer(3000))).games.map((g) =>
      g.r === 0 && g.n >= 60 && g.ck[0] >= 0 ? { ...g, ck: [150, 90, 30, 200, 180, 160, 5, 120] } : g,
    );
    const f = defaultFilters();
    const cards = (html: string): string[] =>
      [...html.matchAll(/<article class="card[^"]*" id="c-[\w-]+">.*?<\/article>/gs)].map((m) => m[0]);
    const partial = reportView({ F, f, variants: 0, failed: [], partial: true });
    const S = partial.S!;
    const drawn = (quiet: boolean): string[] => [
      ratingCard(S, quiet),
      colorCard(S, quiet),
      endCard(S, quiet),
      clockCard(S, f, quiet),
      openingCard(S, quiet),
      lengthCard(S, quiet),
      sessionCard(S, quiet),
      engineCard(F, quiet),
    ];
    expect(cards(partial.html)).toEqual(drawn(true));
    expect(cards(reportView({ F, f, variants: 0, failed: [] }).html)).toEqual(drawn(false));
    // Every one of them is drawn differently once every game is in, so none can be drawn wrong unseen.
    expect(drawn(true).filter((card, i) => card === drawn(false)[i])).toEqual([]);
  });

  it('draws the rating of one site, and says which in the tile, when the games are from more than one', () => {
    // The first 25 games were played on chess.com and the last 15 on Lichess.
    const F = games().map((g, i) => ({
      ...g,
      u: i < 25 ? `https://www.chess.com/game/live/${i}` : `https://lichess.org/game${i}`,
      me: i < 25 ? 1200 + i : 1800 + i,
    }));
    const v = view({ F, pool: (g) => filePool(g.u) });
    expect(v.S!.rating).toMatchObject({ site: 'chess.com', n: 25, now: 1224 });
    expect(v.html).toContain('<div class="kpi"><b>1224</b><span>blitz rating now on chess.com</span></div>');
    expect(v.html).toContain('aria-label="blitz rating on chess.com by month"');
    // Without a pool, every game's rating is one site's, as it was before step 3.
    expect(view({ F }).S!.rating).toMatchObject({ n: 40, now: 1839 });
    expect(view({ F }).S!.rating!.site).toBeUndefined();
  });
});

describe('the report of a PGN file from over the board: dates and ratings, but no clock and no time control', () => {
  // From the review of the page: such a report said "You're at your  peak right now" and
  // "1859 rating now", and that its games were daily games.
  const report = (): Document => {
    let pgn = '';
    for (let i = 0; i < 60; i++) {
      const date = `2025.${String(1 + (i % 12)).padStart(2, '0')}.${String(1 + Math.floor(i / 12)).padStart(2, '0')}`;
      const res = i % 3 === 0 ? '0-1' : i % 3 === 1 ? '1-0' : '1/2-1/2';
      pgn += `[Event "Club"]\n[Date "${date}"]\n[White "Me Player"]\n[Black "Opp ${i}"]\n[Result "${res}"]\n[WhiteElo "${1800 + i}"]\n[BlackElo "1800"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 6. Re1 b5 7. Bb3 d6 8. c3 O-O ${res}\n\n`;
    }
    const kept: GameRecord[] = [];
    for (const g of readPgn(pgn)) {
      const k = fromPgn(g, 'me player');
      if (typeof k !== 'string') kept.push(k.rec);
    }
    expect(kept).toHaveLength(60);
    const view = reportView({ F: sessions(kept).games, f: defaultFilters(), variants: 0, failed: [] });
    return new JSDOM(view.html).window.document;
  };

  it('names the kind of game whose rating it gives, and never leaves a blank where it goes', () => {
    const doc = report();
    const said = [
      ...[...doc.querySelectorAll('.finds li, .kpi')].map((x) => x.textContent ?? ''),
      doc.querySelector('#c-rating .desc')?.textContent ?? '',
    ];
    expect(said.join(' ')).toContain('peak');
    for (const s of said) expect(s).not.toMatch(/your {2}peak|Your {2}rating|^\d+ rating now/);
  });

  it('does not say the games are daily games when they have no clock for another reason', () => {
    expect(report().querySelector('#c-clock')?.textContent).toBe('ClockNo clock data for this selection.');
  });
});
