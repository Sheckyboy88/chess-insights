// The fixtures' document, `src/fixtures/README.md`, against the code. Every figure in its two
// tables and in the notes under them is worked out again here, from what the site downloads
// and from the truth kept beside each game, and so is the one figure about a fixture that
// `docs/DATA.md` gives. When a fixture changes, these tests fail, and each failure shows the
// line the document should have.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  MON,
  N,
  P,
  findings,
  merge,
  sc,
  stats,
  type Agg,
  type SessionGame,
} from '../../../src/core/index.ts';
import { PAUSE_MS } from '../../../src/data/breaker.ts';
import { syncChessCom } from '../../../src/data/chesscom.ts';
import { LICHESS_POLICY } from '../../../src/data/client.ts';
import { syncLichess } from '../../../src/data/lichess.ts';
import { BOOK } from '../../../src/fixtures/book.ts';
import { devMockLichess, lichessPlayers, mockPlayers } from '../../../src/fixtures/dev-server.ts';
import { createMockApi } from '../../../src/fixtures/mock-api.ts';
import { createMockLichess, type LichessPlayer } from '../../../src/fixtures/mock-lichess.ts';
import { TIMEOUT_RATE, simulate, type SimGame } from '../../../src/fixtures/career.ts';
import { loadPool } from '../../../src/fixtures/pool.ts';
import { FIXTURE_NOW, FIXTURES, PLANTED, careerOf, nullFixture } from '../../../src/fixtures/standard.ts';
import { lastClocks, timeUsed } from '../../support/archive-clocks.ts';
import { download, fixturePlayer, loadNew, standardPlayer, type Download } from '../../support/archives.ts';
import { CHESS_COM, LICHESS_SITE, ended, standIns, told } from '../../support/stand-ins.ts';

const README = readFileSync(
  fileURLToPath(new URL('../../../src/fixtures/README.md', import.meta.url)),
  'utf8',
);
/** What the site asks of chess.com and Lichess. It gives one figure about a fixture. */
const DATA = readFileSync(fileURLToPath(new URL('../../../docs/DATA.md', import.meta.url)), 'utf8');
const SIZES = [300, 3000, 20000] as const;
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** What the site downloads for a player, and the games it makes of it. */
function read(d: Download): { d: Download; games: SessionGame[]; variants: number } {
  const loaded = loadNew(d);
  return { d, games: loaded.games, variants: loaded.variants };
}
const fixtures = SIZES.map((size) => ({ size, ...read(download(standardPlayer(size))) }));
/** The career with nothing planted that the document's second table has as its last column. */
const NOTHING = nullFixture('c', 2500, 4);
const nothing = read(download(fixturePlayer(NOTHING)));

/**
 * The chance that a normal value lies more than `z` standard errors from its mean, on either
 * side. The error function by Abramowitz and Stegun's formula 7.1.26, good to seven places.
 */
const twoSided = (z: number): number => {
  const x = z / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const poly =
    t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429))));
  return poly * Math.exp(-x * x);
};
const mean = (xs: number[]): number => xs.reduce((a, x) => a + x, 0) / xs.length;
/** The standard error of a mean. */
const se = (xs: number[]): number => {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1) / xs.length);
};
/** A difference between two scores, in points: hundredths of a game, to one decimal place. */
const points = (x: number): string => (Math.abs(x) * 100).toFixed(1);
/** A score and the number of games it is over. */
const cell = (a: Agg): string => `${P(sc(a))} (${N(a.n)})`;
const against = (a: Agg, b: Agg): string => `${cell(a)} against ${cell(b)}`;

describe('the table of the three standard fixtures', () => {
  it.each(fixtures)('has the $size-game fixture as the code builds it', ({ size, d, games, variants }) => {
    const months = d.months.filter((m) => m.games.length);
    expect(months).toHaveLength(d.months.length);
    const [y0, m0] = months[0].ym.split('/').map(Number);
    const [y1, m1] = months[months.length - 1].ym.split('/').map(Number);
    const span =
      y0 === y1
        ? `${MONTHS[m0 - 1]} to ${MONTHS[m1 - 1]} ${y1}`
        : `${MONTHS[m0 - 1]} ${y0} to ${MONTHS[m1 - 1]} ${y1}`;
    // The rating as the site's rating card reads it.
    const blitz = games.filter((g) => g.k === 'blitz' && g.me > 0);
    const rating = stats(games, { cls: 'blitz', tc: 'all' }).rating!;
    expect(rating.now).toBe(blitz[blitz.length - 1].me);
    expect(rating.peak.v).toBe(Math.max(...blitz.map((g) => g.me)));
    const profile = d.profile.avatar
      ? 'has a picture'
      : d.profile.name
        ? `has a real name, "${d.profile.name}"`
        : 'nothing extra';
    expect(games).toHaveLength(size);
    expect(README).toContain(
      `| \`${d.user}\` | ${N(size)} | ${variants} | ${span} | ${months.length} | ${blitz[0].me}, ${rating.peak.v}, ${rating.now} | ${profile} |`,
    );
  });

  it.each(fixtures)('says what every fixture holds, and the $size-game fixture holds it', ({ d, games }) => {
    expect(README).toContain(
      'Every fixture has bullet, blitz, rapid and daily games, eleven or twelve time controls, about 2% unrated games, 4% to 6% draws, under 1% of games with no opening name, and accuracy scores on about 13% of games.',
    );
    expect([...new Set(games.map((g) => g.k))].sort()).toEqual(['blitz', 'bullet', 'daily', 'rapid']);
    expect([11, 12]).toContain(new Set(games.map((g) => g.tc)).size);
    const share = (n: number): number => n / games.length;
    expect(share(games.filter((g) => !g.ra).length)).toBeGreaterThan(0.015);
    expect(share(games.filter((g) => !g.ra).length)).toBeLessThan(0.025);
    expect(share(games.filter((g) => g.r === 0.5).length)).toBeGreaterThanOrEqual(0.04);
    expect(share(games.filter((g) => g.r === 0.5).length)).toBeLessThanOrEqual(0.06);
    const unnamed = games.filter((g) => !g.e).length;
    expect(unnamed).toBeGreaterThan(0);
    expect(share(unnamed)).toBeLessThan(0.01);
    // Accuracy scores are on variant games too, so this share is of every game in the archive.
    const all = d.months.flatMap((m) => m.games);
    const scored = all.filter((g) => g.accuracies).length / all.length;
    expect(scored).toBeGreaterThan(0.115);
    expect(scored).toBeLessThan(0.145);
  });

  it('says when they end, and they do', () => {
    expect(README).toContain('All end by the evening of 10 December 2026.');
    for (const { games } of fixtures) {
      const last = Math.max(...games.map((g) => g.t));
      expect(last).toBeLessThan(Date.UTC(2026, 11, 10, 22) / 1000);
      expect(last).toBeGreaterThan(Date.UTC(2026, 11, 3) / 1000);
    }
  });
});

describe('the table of what a report shows', () => {
  const columns = [...fixtures.map((f) => f.games), nothing.games].map((games) => ({
    games,
    all: stats(games, null),
    fiveMinutes: stats(games, { cls: 'all', tc: '300' }).clock!,
  }));
  /** One row of the table: its label and a cell for each of the four careers. */
  const row = (label: string, cells: string[]): string => `| ${label} | ${cells.join(' | ')} |`;

  it('has four careers: the three fixtures, and 2,500 games with nothing planted', () => {
    expect(README).toContain("a career with **nothing** planted (`nullFixture('c', 2500, 4)`)");
    expect(README).toContain('| | 300 games | 3,000 games | 20,000 games | Nothing planted, 2,500 games |');
    expect(columns.map((c) => c.games.length)).toEqual([300, 3000, 20000, 2500]);
    expect(NOTHING.spec.effects).toBeNull();
    // The clock the report shows without being asked is the five-minute one, in all four.
    for (const c of columns) expect(c.all.clock!.tc).toBe('300');
  });

  it('gives the score after two or more losses beside the score after a win', () => {
    expect(README).toContain(
      row(
        'Score after two or more losses, against after a win',
        columns.map((c) => against(merge(c.all.tilt.l2, c.all.tilt.l3), c.all.tilt.win)),
      ),
    );
  });

  it('gives the sixth game of a sitting or later beside the first', () => {
    expect(README).toContain(
      row(
        'Sixth game or later, against the first',
        columns.map((c) => against(c.all.ses[5], c.all.ses[0])),
      ),
    );
  });

  it('gives the two planted openings beside the colour as a whole', () => {
    // The book has one line of each opening, so the opening's row in a report is the planted line.
    const opening = (c: (typeof columns)[number], color: 'w' | 'b', name: string): string => {
      const found = c.all.openings[color].rows.find((r) => r.name === name);
      return found ? against(found, c.all.col[color]) : 'not planted';
    };
    expect(PLANTED.strongWhite.slug).toBe('Scotch-Game-Schmidt-Variation');
    expect(PLANTED.weakBlack.slug).toBe('Philidor-Defense-Exchange-Variation');
    const white = columns.map((c) => opening(c, 'w', 'Scotch Game'));
    const black = columns.map((c) => opening(c, 'b', 'Philidor Defense'));
    expect(white[3]).toBe('not planted');
    expect(black[3]).toBe('not planted');
    expect(white.slice(0, 3)).not.toContain('not planted');
    expect(black.slice(0, 3)).not.toContain('not planted');
    expect(README).toContain(row('Scotch Game as White, against White overall', white));
    expect(README).toContain(row('Philidor Defense as Black, against Black overall', black));
  });

  it('gives games past move 60 beside all games', () => {
    expect(README).toContain(
      row(
        'Games past move 60, against all games',
        columns.map((c) => against(c.all.len[4], c.all.all)),
      ),
    );
  });

  it('gives how many five-minute losses ended on time, beside how many wins did', () => {
    expect(README).toContain(
      row(
        '5-minute losses that ended on time, against wins',
        columns.map(
          (c) =>
            `${P(c.fiveMinutes.onTime)} (of ${N(c.fiveMinutes.L)}) against ${P(c.fiveMinutes.wOnTime)} (of ${N(c.fiveMinutes.W)})`,
        ),
      ),
    );
  });
});

describe('the notes under that table', () => {
  it('small samples lie: the 300-game fixture shows the planted drop after two losses as a rise', () => {
    const { tilt } = stats(fixtures[0].games, null);
    const after = merge(tilt.l2, tilt.l3);
    const gap = sc(after) - sc(tilt.win);
    expect(gap).toBeGreaterThan(0);
    expect(PLANTED.afterTwoLosses).toBe(-0.06);
    expect(README).toContain(
      `the planted "6 points worse after two losses" shows up as ${points(gap)} points *better*, over ${after.n} games.`,
    );
  });

  it('nothing planted is not nothing shown: the drop after two losses, and what the old findings make of it', () => {
    const S = stats(nothing.games, null);
    const after = merge(S.tilt.l2, S.tilt.l3);
    const gap = sc(after) - sc(S.tilt.win);
    // One standard error of a score over that many games, in points.
    const either = Math.sqrt(0.25 / after.n) * 100;
    expect(README).toContain(
      `still shows a ${points(gap)}-point drop after two losses. That is chance: ${after.n} games leave a score uncertain by about ${Math.round(either)} points either way.`,
    );
    expect(gap).toBeLessThan(0);
    const said = findings(S);
    expect(said.some((f) => f.k === 'tilt')).toBe(true);
    // 'They also name a "weakest opening" and a "best opening" in that career'.
    const openings = said.filter((f) => f.k === 'op').map((f) => f.t);
    expect(openings.some((t) => t.startsWith('Weakest opening as '))).toBe(true);
    expect(openings.some((t) => t.startsWith('Best opening as '))).toBe(true);
    expect(README).toContain(
      'They also name a "weakest opening" and a "best opening" in that career, which are chance too.',
    );
    for (const color of ['w', 'b'] as const) {
      expect(S.openings[color].best).not.toBeNull();
      expect(S.openings[color].worst).not.toBeNull();
    }
  });

  it('the rating leaves a mark of its own: with nothing planted, the chance of the next game leans against the last result', () => {
    // 200,000 games with nothing planted. `truth.elo` is the chance the result was drawn from.
    const games = simulate(nullFixture('long', 200_000, 60).spec).games;
    const groups = { first: [] as number[], win: [] as number[], losses: [] as number[] };
    let before: SimGame | null = null;
    for (const g of games) {
      const s = g.truth!.session!;
      if (s.position === 1) groups.first.push(g.truth!.elo);
      else if (s.lossesBefore >= 2) groups.losses.push(g.truth!.elo);
      else if (s.lossesBefore === 0 && before!.result === 1) groups.win.push(g.truth!.elo);
      before = g;
    }
    for (const xs of Object.values(groups)) expect(xs.length).toBeGreaterThan(20_000);
    expect(README).toContain(
      `the expected score is ${P(mean(groups.first))} in the first game of a sitting, ${P(mean(groups.win))} after a win and ${P(mean(groups.losses))} after two or more losses.`,
    );
    expect(mean(groups.win)).toBeLessThan(0.497);
    expect(mean(groups.losses)).toBeGreaterThan(0.505);
  });

  it('effects overlap, and chance is as large as either: the late games of the 3,000-game fixture', () => {
    const games = careerOf(FIXTURES[3000].spec).games.filter((g) => g.rules === 'chess' && g.truth!.session);
    const late = games.filter((g) => g.truth!.session!.position >= 6);
    const first = games.filter((g) => g.truth!.session!.position === 1);
    const gap = (of: (g: SimGame) => number): number => mean(late.map(of)) - mean(first.map(of));
    const shown = gap((g) => g.result);
    const planted = gap((g) => g.truth!.p - g.truth!.elo);
    const rating = gap((g) => g.truth!.elo);
    const chance = gap((g) => g.result - g.truth!.p);
    expect(shown).toBeCloseTo(planted + rating + chance, 10);
    // The report shows the same gap: its sittings are the generator's.
    const S = stats(fixtures[1].games, null);
    expect(sc(S.ses[5]) - sc(S.ses[0])).toBeCloseTo(shown, 10);
    const errors =
      chance /
      Math.sqrt(
        se(late.map((g) => g.result - g.truth!.p)) ** 2 + se(first.map((g) => g.result - g.truth!.p)) ** 2,
      );
    expect(PLANTED.lateSession).toBe(-0.03);
    expect(README).toContain(
      `scores ${points(shown)} points below the first game of a sitting, where 3 points were planted for late games. Of those ${points(shown)} points, ${points(planted)} were planted`,
    );
    expect(README).toContain(
      `${points(rating)} comes from the rating, and ${points(chance)} are chance: ${Math.abs(errors).toFixed(1)} standard errors, which is as far out as chance puts about one career in thirty.`,
    );
    // How often chance alone puts a career that far out, on either side: one in 25 to 35.
    const oneIn = 1 / twoSided(Math.abs(errors));
    expect(oneIn).toBeGreaterThan(25);
    expect(oneIn).toBeLessThan(35);
    expect(shown).toBeLessThan(0);
    expect(planted).toBeLessThan(0);
    expect(chance).toBeLessThan(0);
    // Of the late games, the share that are also games after two straight losses.
    const both = late.filter((g) => g.truth!.effects.afterTwoLosses !== undefined).length / late.length;
    expect(README).toContain(`${Math.round(both * 100)}% of them`);
  });

  it('the planted pace of the clock shows as far less in the time the two sides have used', () => {
    const ratios = fixtures.map(({ d }) => {
      const used = timeUsed(lastClocks(d));
      return (used.mine / used.theirs).toFixed(2);
    });
    expect(README).toContain(
      `| The player spends thinking time 1.2 times as fast as the opponents | Over a whole career the player has used ${ratios[0]}, ${ratios[1]} and ${ratios[2]} times the opponents' time in the three fixtures`,
    );
    for (const r of ratios) expect(Number(r)).toBeLessThan(1.1);
  });

  it('the planted sizes are the ones the first table of that section gives', () => {
    expect(PLANTED).toEqual({
      afterTwoLosses: -0.06,
      lateSession: -0.03,
      strongWhite: { slug: 'Scotch-Game-Schmidt-Variation', add: 0.06 },
      weakBlack: { slug: 'Philidor-Defense-Exchange-Variation', add: -0.06 },
      longGames: 0.05,
      clockUse: 1.2,
      lossesOnTime: 1.5,
    });
    expect(TIMEOUT_RATE).toBe(0.27);
    for (const line of [
      '| After two straight losses in a sitting | 6 points worse |',
      '| From the sixth game of a sitting | 3 points worse |',
      '| The Scotch Game (Schmidt Variation) as White | 6 points better |',
      '| The Philidor Defense (Exchange Variation) as Black | 6 points worse |',
      '| Games longer than 60 moves | 5 points better |',
      '| A lost game is 1.5 times as likely to end on time | 27% of decisive games end on time otherwise |',
    ])
      expect(README).toContain(line);
  });
});

describe('what the document says beside its tables', () => {
  it('the size of the pool of legal games, and of the book it is played out from', () => {
    const pool = loadPool();
    expect(README).toContain(
      `Every game is cut from a pool of ${pool.all.length} legal games (\`pool.data.ts\`), played out once by \`tools/build-pool.ts\` with a chess library from a book of ${BOOK.length} named opening lines (\`book.ts\`).`,
    );
  });

  it('how long the account with two months that fail takes to load', async () => {
    // A month that answers 500 every time is asked for again after each of the client's waits,
    // and then left out. The site asks for one month at a time, so the two months' waits follow
    // one another, and the loading takes the sum of them. Here an answer takes no time at all.
    const s = standIns({ chessCom: createMockApi(CHESS_COM, mockPlayers(CHESS_COM)), latency: 0 });
    const { value, at } = await ended(
      s.clock,
      syncChessCom(
        'synthetic-two-months-fail',
        CHESS_COM,
        new Map(),
        s.env(),
        new AbortController().signal,
        told(),
      ),
    );
    expect(value).toEqual({ end: 'done' });
    const waited = at! - FIXTURE_NOW;
    expect(waited).toBe(s.waits.reduce((a, b) => a + b, 0));
    expect(README).toContain(
      `| \`synthetic-two-months-fail\` | Two months answer 500 every time, so the report says games are missing. Loading takes ${Math.round(waited / 1000)} seconds of retries. |`,
    );
  });

  it('how many requests a first visit to each fixture sends, here and in docs/DATA.md', async () => {
    // A browser that has nothing kept asks for the profile, the list of months and every month
    // once. The tests' clock is in the fixtures' last month, so that month is asked for too.
    const sent: number[] = [];
    for (const { d } of fixtures) {
      const s = standIns({ chessCom: createMockApi(CHESS_COM, mockPlayers(CHESS_COM)), latency: 0 });
      const { value } = await ended(
        s.clock,
        syncChessCom(d.user, CHESS_COM, new Map(), s.env(), new AbortController().signal, told()),
      );
      expect(value).toEqual({ end: 'done' });
      expect(s.requests.every((r) => r.status === 200)).toBe(true);
      expect(s.requests).toHaveLength(2 + d.months.length);
      sent.push(s.requests.length);
    }
    expect(README).toContain(
      `A first visit to a fixture sends ${sent[0]} requests to the stand-in for the 300-game fixture, ${sent[1]} for the 3,000-game one and ${N(sent[2])} for the 20,000-game one: the profile, the list of months, and then each month once.`,
    );
    expect(DATA).toContain(
      `(${N(sent[2])} for the ${N(fixtures[2].d.months.length)} months of the 20,000-game fixture)`,
    );
  });

  it.each([
    ['synthetic-rate-limited-once', 'Every month answers 429 once and then succeeds.'],
    ['synthetic-connection-drops', "Every month's first request is cut off. The second succeeds."],
  ])('how long %s takes to load', async (name, what) => {
    // Each month waits once, the first of the client's waits for its kind of trouble, and then loads.
    const s = standIns({ chessCom: createMockApi(CHESS_COM, mockPlayers(CHESS_COM)), latency: 0 });
    const { value, at } = await ended(
      s.clock,
      syncChessCom(name, CHESS_COM, new Map(), s.env(), new AbortController().signal, told()),
    );
    expect(value).toEqual({ end: 'done' });
    expect(s.waits).toHaveLength(fixtures[0].d.months.length);
    const waited = at! - FIXTURE_NOW;
    expect(waited).toBe(s.waits.reduce((a, b) => a + b, 0));
    expect(README).toContain(
      `| \`${name}\` | ${what} Loading takes ${Math.round(waited / 1000)} seconds of retries. |`,
    );
  });

  it('how long the account that never answers is asked, and how long the site then leaves chess.com alone', async () => {
    // The profile gets no answer, after each of the client's waits too. Then the site asks its own
    // server, which answers: the silence is chess.com's, and chess.com is paused.
    const s = standIns({
      chessCom: createMockApi(CHESS_COM, mockPlayers(CHESS_COM)),
      latency: 0,
      probe: () => Promise.resolve(true),
    });
    const { value, at } = await ended(
      s.clock,
      syncChessCom(
        'synthetic-never-answers',
        CHESS_COM,
        new Map(),
        s.env(),
        new AbortController().signal,
        told(),
      ),
    );
    expect(value).toMatchObject({ end: 'trouble', why: 'no-answer', pause: { why: 'no-answer' } });
    expect(s.requests.map((r) => [r.url, r.status])).toEqual(
      Array.from({ length: 4 }, () => [`${CHESS_COM}/player/synthetic-never-answers`, 0]),
    );
    const waited = at! - FIXTURE_NOW;
    expect(waited).toBe(s.waits.reduce((a, b) => a + b, 0));
    const pause = (value as { pause: { until: number } }).pause;
    expect(pause.until - at!).toBe(PAUSE_MS['no-answer']);
    expect(README).toContain(
      `| \`synthetic-never-answers\` | Every request is cut off, the profile's included, every time. After ${Math.round(waited / 1000)} seconds of retries the site asks its own server, which answers, so it says chess.com stopped answering, and then asks chess.com nothing for ${PAUSE_MS['no-answer'] / MINUTE} minutes, for any account, unless the visitor presses "Try now". |`,
    );
  });

  it('how long the site leaves chess.com alone once every month is refused', () => {
    expect(PAUSE_MS.blocked).toBe(HOUR);
    expect(README).toContain(
      '| `synthetic-archives-refused` | Every month is refused with the 403 and the text chess.com sends to cloud machines. The site stops at the first month and then asks chess.com nothing for an hour, for any account, unless the visitor presses "Try now". |',
    );
  });
});

describe('the accounts of the stand-in for Lichess', () => {
  const players = lichessPlayers();
  const named = (id: string): LichessPlayer => players.find((p) => p.id === id)!;
  const row = (id: string, what: string): string => `| \`${id}\` | ${what} |`;

  it('has a career of its own, and the career of the 3,000-game fixture', () => {
    const own = named('synthetic-lichess-800-games').career;
    const standard = own.games.filter((g) => g.rules === 'chess').length;
    const ends = own.games.map((g) => g.end);
    expect(Math.max(...ends) - Math.min(...ends)).toBeLessThanOrEqual(3 * 365 * 86400);
    expect(README).toContain(
      row(
        'synthetic-lichess-800-games',
        `A career of its own: ${standard} standard games and ${own.games.length - standard} variant games, all ended within three years.`,
      ),
    );
    expect(named('synthetic-lichess-3000-games').career).toBe(careerOf(FIXTURES[3000].spec));
    expect(README).toContain(
      row(
        'synthetic-lichess-3000-games',
        'The career of `synthetic-player-3000-games`, so the two stand-ins can be compared.',
      ),
    );
  });

  it('has the two accounts told to slow down, and says how long the site waits for each', () => {
    const once = named('synthetic-lichess-limited-once').fault!;
    expect([once('games', 1), once('games', 2), once('user', 1)]).toEqual([429, null, null]);
    expect(LICHESS_POLICY.slowDown).toEqual([MINUTE]);
    expect(README).toContain(
      row(
        'synthetic-lichess-limited-once',
        'The first request for games answers 429, and every later one succeeds. The site waits the minute Lichess asks for, then loads.',
      ),
    );
    const always = named('synthetic-lichess-rate-limited').fault!;
    expect([always('games', 1), always('games', 2), always('user', 1)]).toEqual([429, 429, null]);
    expect(PAUSE_MS['slow-down']).toBe(10 * MINUTE);
    expect(README).toContain(
      row(
        'synthetic-lichess-rate-limited',
        `Every request for games answers 429, and the profile still loads. After one minute's wait the site stops, and then asks Lichess nothing for ten minutes, for any account, unless the visitor presses "Try now".`,
      ),
    );
  });

  it('has the account whose first export is cut off, and says when the site asks again', async () => {
    const name = 'synthetic-lichess-stream-cut';
    const cut = named(name).fault!('games', 1) as { cutAfter: number; midLine?: boolean };
    expect(cut.midLine).toBe(true);
    expect(named(name).fault!('games', 2)).toBeNull();
    const s = standIns({ lichess: createMockLichess(LICHESS_SITE, players), latency: 0 });
    const { value } = await ended(
      s.clock,
      syncLichess(name, LICHESS_SITE, new Map(), s.env(), new AbortController().signal, told()),
    );
    expect(value).toEqual({ end: 'done' });
    const exports = s.requests.filter((r) => r.url.includes('/api/games/user/'));
    expect(exports).toHaveLength(2);
    expect(exports[1].at - exports[0].done!).toBe(1000);
    expect(README).toContain(
      row(
        name,
        `The first request for games is cut off after ${cut.cutAfter} games, halfway through the next one. The site asks again a second later, from the month it had reached, and the second request completes.`,
      ),
    );
  });

  it('has the account with games still being played, the closed one, and five on one career', () => {
    expect(named('synthetic-lichess-two-playing').playing).toBe(2);
    expect(README).toContain(
      row(
        'synthetic-lichess-two-playing',
        'The two newest games are still being played. In development they never end, so their month stays open and is asked for again on the next visit.',
      ),
    );
    expect(named('synthetic-lichess-closed').closed).toBe(true);
    expect(README).toContain(row('synthetic-lichess-closed', 'A closed account.'));
    const small = careerOf(FIXTURES[300].spec);
    expect(players.slice(2).map((p) => p.career)).toEqual(Array<typeof small>(5).fill(small));
    expect(README).toContain(
      `The last five are the ${small.games.length} games of \`synthetic-player-300-games\` under other names.`,
    );
    // Every account in the table, and no other.
    const listed = [...README.matchAll(/^\| `(synthetic-lichess-[a-z0-9-]+)` \|/gm)].map((m) => m[1]);
    expect(listed).toEqual(players.map((p) => p.id));
  });

  it('starts its clock in development on the evening the last of those games ended, and sends at the pace it names', () => {
    const at = new Date(devMockLichess('http://localhost:8000/mock-lichess-document').now);
    expect(at.getUTCHours()).toBeGreaterThanOrEqual(18);
    expect(README).toContain(
      `on the evening of ${at.getUTCDate()} ${MONTHS[at.getUTCMonth()]} ${at.getUTCFullYear()}`,
    );
    const r = createMockLichess(
      LICHESS_SITE,
      players,
    )({
      method: 'GET',
      url: `${LICHESS_SITE}/api/games/user/synthetic-lichess-800-games`,
      headers: { Accept: 'application/x-ndjson' },
    });
    expect(r !== 'network' && r.gamesPerSecond).toBe(25);
    expect(README).toContain('how fast Lichess would send it: 25 games a second,');
  });
});

// `MON` is the site's own list of month names, three letters each. The document writes them in full.
it('the month names used above are the months the site means', () => {
  expect(MONTHS.map((m) => m.slice(0, 3))).toEqual(MON);
});
