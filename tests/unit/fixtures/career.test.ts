// The synthetic careers: that they are what they claim to be, that the effects planted in
// them are really there, and that a career with nothing planted really has nothing in it.

import { describe, expect, it } from 'vitest';
import { collect, parseGame, sessions, type GameRecord } from '../../../src/core/index.ts';
import { BOOK } from '../../../src/fixtures/book.ts';
import {
  BAND_PLIES,
  DRAW_RATE,
  TIMEOUT_RATE,
  WHITE_EDGE,
  bandOfPlies,
  expectedScore,
  ratingStep,
  simulate,
  type Career,
  type SimGame,
} from '../../../src/fixtures/career.ts';
import { loadPool } from '../../../src/fixtures/pool.ts';
import { hashSeed } from '../../../src/fixtures/prng.ts';
import { archiveMonths, renderMonth } from '../../../src/fixtures/render.ts';
import {
  FIXTURES,
  FIXTURE_NOW,
  PLANTED,
  careerOf,
  nullFixture,
  seededFixture,
  type Fixture,
} from '../../../src/fixtures/standard.ts';
import { lastClocks, timeUsed } from '../../support/archive-clocks.ts';
import { download, fixturePlayer } from '../../support/archives.ts';

const SIZES = [300, 3000, 20000] as const;
const pool = loadPool();
const standard = (c: Career): SimGame[] => c.games.filter((g) => g.rules === 'chess');
const DRAWS = new Set(['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient']);
/** Endings that are played out to the pool game's last move. */
const WHOLE = new Set(['checkmated', 'repetition', 'stalemate', 'insufficient', '50move']);

/** The fixture's games as the site reads them: parsed, put together and numbered into sittings. */
function asTheSiteSeesIt(f: Fixture) {
  const career = careerOf(f.spec);
  const o = { ...f, api: 'https://api.chess.com/pub', shift: 0 };
  const months: GameRecord[][] = [];
  let variants = 0;
  for (const ym of archiveMonths(career, o)) {
    const recs: GameRecord[] = [];
    for (const g of renderMonth(career, ym, o).games) {
      const r = parseGame(g, f.user);
      if (r) recs.push(r);
      else if (r === 0) variants++;
    }
    months.push(recs);
  }
  return { career, games: sessions(collect(months)).games, variants };
}

/** Mean and standard error of a list of numbers that each vary about as much as a game result does. */
function meanOf(xs: number[]): { n: number; mean: number; se: number } {
  const n = xs.length;
  const mean = xs.reduce((a, x) => a + x, 0) / n;
  const variance = xs.reduce((a, x) => a + (x - mean) ** 2, 0) / Math.max(1, n - 1);
  return { n, mean, se: Math.sqrt(variance / n) };
}

describe.each(SIZES)('the %i-game fixture', (size) => {
  const f = FIXTURES[size];
  const career = careerOf(f.spec);
  const games = standard(career);

  it('has exactly that many standard games, and some variant games on top', () => {
    expect(career.standard).toBe(size);
    expect(games).toHaveLength(size);
    expect(career.variants).toBe(career.games.length - size);
    expect(career.variants).toBeGreaterThan(0);
    expect(career.variants / size).toBeGreaterThan(0.02);
    expect(career.variants / size).toBeLessThan(0.04);
  });

  it('is the same every time it is built', () => {
    const again = simulate(f.spec);
    expect(again.games).toEqual(career.games);
    expect(again.joined).toBe(career.joined);
  });

  it('lists its games in the order they ended, numbered from 0', () => {
    career.games.forEach((g, i) => {
      expect(g.index).toBe(i);
      if (i) expect(g.end).toBeGreaterThanOrEqual(career.games[i - 1].end);
    });
  });

  it('gives every game its own address number', () => {
    expect(new Set(career.games.map((g) => g.id)).size).toBe(career.games.length);
  });

  it('ends a few days before the moment the tests set the clock to, and starts when it says', () => {
    const last = career.games[career.games.length - 1];
    expect(last.end * 1000).toBeLessThan(FIXTURE_NOW);
    expect(FIXTURE_NOW - last.end * 1000).toBeLessThan(10 * 86400 * 1000);
    const begin = f.spec.end - f.spec.years * 365.25 * 86400;
    const first = career.games.reduce((a, g) => Math.min(a, g.start), Infinity);
    for (const g of career.games) {
      // Live games start inside the career. A daily game that ends early in it began before, by up to some months.
      if (g.timeClass !== 'daily') expect(g.start).toBeGreaterThanOrEqual(begin);
      else expect(g.start).toBeGreaterThanOrEqual(begin - 150 * 86400);
    }
    expect(career.joined).toBeLessThan(first);
    for (const g of career.games) expect(g.end).toBeGreaterThan(g.start);
  });

  it('never has the player in two live games at once', () => {
    const live = career.games.filter((g) => g.timeClass !== 'daily').sort((a, b) => a.start - b.start);
    for (let i = 1; i < live.length; i++) expect(live[i].start).toBeGreaterThan(live[i - 1].end);
  });

  it('cuts every game from a pool game of its own opening, at a length inside its band', () => {
    for (const g of games) {
      const s = pool.all[g.skeleton];
      expect(s.o).toBe(g.line);
      expect(g.plies).toBeLessThanOrEqual(s.plies);
      // The book moves are always played out.
      expect(g.plies).toBeGreaterThanOrEqual(BOOK[g.line].moves.split(' ').length + 2);
      expect(bandOfPlies(g.plies)).toBe(g.truth!.band);
      // A mate or a draw on the board is the pool game played to its end. Anything else stops short,
      // at a length drawn from the band.
      if (WHOLE.has(g.termination)) expect(g.plies).toBe(s.plies);
      else {
        const [lo, hi] = BAND_PLIES[g.truth!.band];
        expect(g.plies).toBeLessThan(s.plies);
        expect(g.plies).toBeGreaterThanOrEqual(lo);
        expect(g.plies).toBeLessThanOrEqual(hi);
      }
    }
  });

  it('ends every game in a way that fits its result', () => {
    for (const g of games) {
      const s = pool.all[g.skeleton];
      expect(DRAWS.has(g.termination)).toBe(g.result === 0.5);
      const winner = g.result === 1 ? g.color : g.color === 'w' ? 'b' : 'w';
      if (g.termination === 'checkmated') expect(s.end).toBe(winner === 'w' ? 'W' : 'B');
      if (g.termination === 'repetition') expect(s.end).toBe('R');
      if (g.termination === 'stalemate') expect(s.end).toBe('S');
      if (g.termination === 'insufficient') expect(s.end).toBe('I');
      if (g.termination === '50move') expect(s.end).toBe('F');
      // A flag falls on the loser's own move: White is to move after an even number of plies.
      if (g.termination === 'timeout') expect(g.plies % 2 === 0 ? 'w' : 'b').toBe(winner === 'w' ? 'b' : 'w');
      // Daily games have no "time against insufficient material".
      if (g.timeClass === 'daily') expect(g.termination).not.toBe('timevsinsufficient');
    }
  });

  it('keeps ratings whole, and moves them only in rated games', () => {
    const last: Partial<Record<string, number>> = {};
    // Live games are played in the order they start, and daily games count when they end.
    const order = [...games].sort((a, b) =>
      a.timeClass === 'daily' || b.timeClass === 'daily' ? 0 : a.start - b.start,
    );
    for (const g of order) {
      const t = g.truth!;
      expect(Number.isInteger(g.ratingAfter)).toBe(true);
      expect(Number.isInteger(g.opponent.ratingAfter)).toBe(true);
      expect(Number.isInteger(t.ratingBefore)).toBe(true);
      expect(g.ratingAfter).toBeGreaterThanOrEqual(100);
      const prev = last[g.timeClass];
      if (prev !== undefined) expect(t.ratingBefore, `game ${g.index}`).toBe(prev);
      last[g.timeClass] = g.ratingAfter;
      if (!g.rated) {
        expect(g.ratingAfter).toBe(t.ratingBefore);
        expect(g.opponent.ratingAfter).toBe(t.opponentBefore);
      } else {
        const plain = expectedScore(t.ratingBefore - t.opponentBefore);
        // A rating moves towards the result and never by more than the largest step.
        const moved = g.ratingAfter - t.ratingBefore;
        expect(Math.abs(moved)).toBeLessThanOrEqual(ratingStep(0, 0));
        if (g.result === 1) expect(moved).toBeGreaterThanOrEqual(0);
        if (g.result === 0) expect(moved).toBeLessThanOrEqual(0);
        // "+ 0" turns a rounded -0 into 0.
        expect(g.opponent.ratingAfter - t.opponentBefore).toBe(Math.round(16 * (plain - g.result)) + 0);
      }
    }
  });

  it('keeps beside every game the chance its result was drawn from, and why', () => {
    for (const g of games) {
      const t = g.truth!;
      const elo = expectedScore(t.strength - t.opponentBefore + (g.color === 'w' ? WHITE_EDGE : -WHITE_EDGE));
      expect(t.elo).toBeCloseTo(elo, 12);
      const sum = Object.values(t.effects).reduce((a, v) => a + v, 0);
      const p = Math.min(1 - DRAW_RATE / 2 - 0.01, Math.max(DRAW_RATE / 2 + 0.01, elo + sum));
      expect(t.p).toBeCloseTo(p, 12);
      // Each effect is recorded exactly when its condition holds.
      const live = g.timeClass !== 'daily';
      expect('afterTwoLosses' in t.effects).toBe(live && t.session!.lossesBefore >= 2);
      expect('lateSession' in t.effects).toBe(live && t.session!.position >= 6);
      expect('strongWhite' in t.effects).toBe(
        g.color === 'w' && BOOK[g.line].slug === PLANTED.strongWhite.slug,
      );
      expect('weakBlack' in t.effects).toBe(g.color === 'b' && BOOK[g.line].slug === PLANTED.weakBlack.slug);
      expect('longGames' in t.effects).toBe(t.band === 4);
      expect(t.session === null).toBe(!live);
      if (t.effects.afterTwoLosses !== undefined)
        expect(t.effects.afterTwoLosses).toBe(PLANTED.afterTwoLosses);
      if (t.effects.lateSession !== undefined) expect(t.effects.lateSession).toBe(PLANTED.lateSession);
      if (t.effects.strongWhite !== undefined) expect(t.effects.strongWhite).toBe(PLANTED.strongWhite.add);
      if (t.effects.weakBlack !== undefined) expect(t.effects.weakBlack).toBe(PLANTED.weakBlack.add);
      if (t.effects.longGames !== undefined) expect(t.effects.longGames).toBe(PLANTED.longGames);
    }
  });

  it("is read by the site as the generator meant it: results, lengths, ratings and each game's place in a sitting", () => {
    const seen = asTheSiteSeesIt(f);
    expect(seen.games).toHaveLength(size);
    expect(seen.variants).toBe(career.variants);
    const byUrl = new Map(seen.games.map((g) => [g.u, g]));
    expect(byUrl.size).toBe(size);
    for (const g of games) {
      const r = byUrl.get(
        `https://www.chess.com/game/${g.timeClass === 'daily' ? 'daily' : 'live'}/${g.id}`,
      )!;
      expect(r, `game ${g.index}`).toBeDefined();
      expect(r.r).toBe(g.result);
      expect(r.c).toBe(g.color);
      expect(r.n).toBe(g.plies);
      expect(r.t).toBe(g.end);
      expect(r.s).toBe(g.start);
      expect(r.k).toBe(g.timeClass);
      expect(r.tc).toBe(g.timeControl);
      expect(r.ra).toBe(g.rated);
      expect(r.me).toBe(g.ratingAfter);
      expect(r.op).toBe(g.opponent.ratingAfter);
      expect(r.m).toBe(g.termination);
      expect(r.e).toBe(g.named ? BOOK[g.line].slug : '');
      const mv = Math.ceil(r.n / 2);
      expect(mv <= 20 ? 0 : mv <= 30 ? 1 : mv <= 40 ? 2 : mv <= 60 ? 3 : 4).toBe(g.truth!.band);
      if (g.truth!.session) {
        expect(r.sn, `game ${g.index} place in its sitting`).toBe(g.truth!.session.position);
        expect(r.lb, `game ${g.index} losses just before`).toBe(g.truth!.session.lossesBefore);
      } else expect(r.sn).toBe(0);
    }
  });
});

describe.each(SIZES)('the clocks of the %i-game fixture, as its archive shows them', (size) => {
  const clocks = lastClocks(download(fixturePlayer(FIXTURES[size])));

  it('show the player using more time than the opponents, by less than the planted pace', () => {
    // The planted pace of 1.2 is how much faster the player's budget of thinking time is
    // drawn than the opponent's. A clock cannot go below zero, and a long game takes both
    // sides near it, so over all live games the player has used about 1.07 times what the
    // opponents have, and never the whole 1.2.
    const used = timeUsed(clocks);
    expect(used.games).toBeGreaterThan(size * 0.9);
    expect(used.mine / used.theirs).toBeGreaterThan(1.04);
    expect(used.mine / used.theirs).toBeLessThan(1.12);
    expect(PLANTED.clockUse).toBe(1.2);
  });

  it('leave the side that lost on time a little on its clock after its last move, and never nothing', () => {
    // The archive shows a clock after each move. The side that ran out made its last move
    // with a little left, and the flag fell while it thought about the next.
    const lost = clocks.filter((g) => g.flag);
    expect(lost.length).toBeGreaterThan(size * 0.25);
    for (const g of lost) {
      const left = g.flag === 'mine' ? g.mine : g.theirs;
      expect(left, g.url).toBeGreaterThan(0);
      expect(left, g.url).toBeLessThan(0.1 * g.start);
    }
  });

  it('are read by the site as nothing left for the side that lost on time, and as written for the other', () => {
    // The old page wrote a zero over the last reading of a side that lost on time, and so does the site.
    for (const g of clocks) {
      expect(g.site[0], g.url).toBe(g.flag === 'mine' ? 0 : g.mine);
      expect(g.site[1], g.url).toBe(g.flag === 'theirs' ? 0 : g.theirs);
    }
  });
});

describe('what is planted in the fixtures', () => {
  const career = careerOf(FIXTURES[20000].spec);
  const games = standard(career);

  it('results follow the stated chances: in no group do they stray from them by more than chance allows', () => {
    const groups = new Map<string, number[]>();
    const put = (k: string, x: number): void => {
      const list = groups.get(k);
      if (list) list.push(x);
      else groups.set(k, [x]);
    };
    for (const g of games) {
      const t = g.truth!;
      const x = g.result - t.p;
      put('all', x);
      put('colour ' + g.color, x);
      put('class ' + g.timeClass, x);
      put('band ' + t.band, x);
      put(g.rated ? 'rated' : 'unrated', x);
      const keys = Object.keys(t.effects);
      for (const k of keys) put('with ' + k, x);
      if (!keys.length) put('with nothing planted', x);
    }
    for (const [k, xs] of groups) {
      const m = meanOf(xs);
      expect(Math.abs(m.mean), `${k}: ${m.mean.toFixed(4)} over ${m.n} games`).toBeLessThan(3.5 * m.se);
    }
  });

  it('each planted effect shows at its planted size where it acts alone', () => {
    // Result minus what the strength, the opponent and the colour alone would give.
    const alone: Record<string, number[]> = {};
    for (const g of games) {
      const keys = Object.keys(g.truth!.effects);
      if (keys.length === 1) (alone[keys[0]] ??= []).push(g.result - g.truth!.elo);
    }
    const planted: Record<string, number> = {
      afterTwoLosses: PLANTED.afterTwoLosses,
      lateSession: PLANTED.lateSession,
      strongWhite: PLANTED.strongWhite.add,
      weakBlack: PLANTED.weakBlack.add,
      longGames: PLANTED.longGames,
    };
    for (const [k, size] of Object.entries(planted)) {
      const m = meanOf(alone[k]);
      expect(m.n, k).toBeGreaterThan(300);
      expect(Math.abs(m.mean - size), `${k}: ${m.mean.toFixed(4)} over ${m.n} games`).toBeLessThan(
        3.5 * m.se,
      );
    }
  });

  it("the playbook's example is in the data: about six points worse after two straight losses", () => {
    const after = meanOf(
      games
        .filter((g) => g.truth!.session && g.truth!.session.lossesBefore >= 2)
        .map((g) => g.result - g.truth!.elo),
    );
    const rest = meanOf(
      games
        .filter((g) => g.truth!.session && g.truth!.session.lossesBefore < 2)
        .map((g) => g.result - g.truth!.elo),
    );
    expect(after.n).toBeGreaterThan(1500);
    // Late games of a sitting overlap with these, which is why the gap is not exactly six points.
    expect(after.mean - rest.mean).toBeLessThan(-0.04);
    expect(after.mean - rest.mean).toBeGreaterThan(-0.1);
  });

  it('the planted openings are played often enough to show', () => {
    const count = (slug: string, color: 'w' | 'b'): number =>
      games.filter((g) => g.color === color && BOOK[g.line].slug === slug).length;
    expect(count(PLANTED.strongWhite.slug, 'w')).toBeGreaterThan(600);
    expect(count(PLANTED.weakBlack.slug, 'b')).toBeGreaterThan(600);
  });

  it('losses end on time more often than wins, by the planted factor', () => {
    const live = games.filter((g) => g.timeClass !== 'daily' && g.result !== 0.5);
    const share = (result: number): number => {
      const xs = live.filter((g) => g.result === result);
      return xs.filter((g) => g.termination === 'timeout').length / xs.length;
    };
    expect(share(1)).toBeGreaterThan(TIMEOUT_RATE - 0.02);
    expect(share(1)).toBeLessThan(TIMEOUT_RATE + 0.02);
    expect(share(0)).toBeGreaterThan(TIMEOUT_RATE * PLANTED.lossesOnTime - 0.02);
    expect(share(0)).toBeLessThan(TIMEOUT_RATE * PLANTED.lossesOnTime + 0.02);
  });

  it('the rating follows the hidden strength, never far behind', () => {
    const gaps = games
      .filter((g) => g.timeClass === 'blitz')
      .map((g) => g.truth!.strength - g.truth!.ratingBefore);
    const m = meanOf(gaps);
    expect(Math.abs(m.mean)).toBeLessThan(40);
    expect(Math.max(...gaps.map(Math.abs))).toBeLessThan(250);
  });
});

describe('a career with nothing planted', () => {
  // 200,000 games over 60 years: far more than any account, so that small effects would show.
  const spec = { ...nullFixture('long', 200_000, 60).spec };
  const career = simulate(spec);
  const games = standard(career);

  it('has no variants, no unrated and no daily games, and nothing recorded as planted', () => {
    expect(career.games).toHaveLength(200_000);
    expect(games).toHaveLength(200_000);
    for (const g of games) {
      expect(g.truth!.effects).toEqual({});
      expect(g.rated).toBe(true);
      expect(g.timeClass).not.toBe('daily');
    }
  });

  /** Result minus what strength, opponent and colour alone would give, by group. */
  const groups = new Map<string, number[]>();
  const put = (k: string, x: number): void => {
    const list = groups.get(k);
    if (list) list.push(x);
    else groups.set(k, [x]);
  };
  for (const g of games) {
    const t = g.truth!;
    const x = g.result - t.elo;
    put('all', x);
    put('colour ' + g.color, x);
    put('class ' + g.timeClass, x);
    put('control ' + g.timeControl, x);
    put('band ' + t.band, x);
    put('opening ' + BOOK[g.line].slug + ' as ' + g.color, x);
    put('place in sitting ' + Math.min(6, t.session!.position), x);
    put('losses just before ' + Math.min(3, t.session!.lossesBefore), x);
    // The conditions the standard fixtures plant an effect on.
    if (t.session!.lossesBefore >= 2) put('PLANTED after two losses', x);
    if (t.session!.position >= 6) put('PLANTED late in a sitting', x);
    if (t.band === 4) put('PLANTED long games', x);
    if (g.color === 'w' && BOOK[g.line].slug === PLANTED.strongWhite.slug) put('PLANTED strong opening', x);
    if (g.color === 'b' && BOOK[g.line].slug === PLANTED.weakBlack.slug) put('PLANTED weak opening', x);
  }

  it('shows nothing where the standard fixtures plant an effect', () => {
    const planted = [...groups].filter(([k]) => k.startsWith('PLANTED'));
    expect(planted).toHaveLength(5);
    for (const [k, xs] of planted) {
      const m = meanOf(xs);
      expect(m.n, k).toBeGreaterThan(1000);
      expect(Math.abs(m.mean), `${k}: ${m.mean.toFixed(4)} over ${m.n} games`).toBeLessThan(3 * m.se);
      // And three standard errors is under five points here: an effect of six points could not hide.
      expect(3 * m.se, k).toBeLessThan(0.05);
    }
  });

  it('shows nothing, across some 180 groups, beyond what chance gives', () => {
    const z: number[] = [];
    for (const [k, xs] of groups) {
      if (k.startsWith('PLANTED') || xs.length < 200) continue;
      const m = meanOf(xs);
      z.push(m.mean / m.se);
    }
    // "Some 180": the document says so too (src/fixtures/README.md).
    expect(z.length).toBeGreaterThan(170);
    expect(z.length).toBeLessThan(190);
    // If no group has an effect, the squared z-scores average 1.
    const spread = z.reduce((a, v) => a + v * v, 0) / z.length;
    expect(spread).toBeGreaterThan(0.7);
    expect(spread).toBeLessThan(1.3);
    // The worst of 180 groups lies three to four standard errors out by chance alone.
    expect(Math.max(...z.map(Math.abs))).toBeLessThan(5);
  });

  it('ends decisive games on time at the stated rate, the same for wins and losses', () => {
    const decisive = games.filter((g) => g.result !== 0.5);
    for (const result of [0, 1]) {
      const xs = decisive.filter((g) => g.result === result);
      const share = xs.filter((g) => g.termination === 'timeout').length / xs.length;
      expect(Math.abs(share - TIMEOUT_RATE), `result ${result}: ${share}`).toBeLessThan(0.006);
    }
  });

  it('draws at the stated rate and gives each colour half the games', () => {
    const draws = games.filter((g) => g.result === 0.5).length / games.length;
    expect(Math.abs(draws - DRAW_RATE)).toBeLessThan(0.002);
    const white = games.filter((g) => g.color === 'w').length / games.length;
    expect(Math.abs(white - 0.5)).toBeLessThan(0.004);
  });

  it('uses the clock at the same pace as the opponents', () => {
    for (const g of games.slice(0, 500)) {
      expect(g.useW).toBe(1);
      expect(g.useB).toBe(1);
    }
    // And so the clocks show it: over 20,000 games neither side has used more time than the other.
    const used = timeUsed(lastClocks(download(fixturePlayer(nullFixture('clock', 20_000, 16)))));
    expect(used.games).toBeGreaterThan(18_000);
    expect(Math.abs(used.mine / used.theirs - 1)).toBeLessThan(0.01);
  });
});

describe('other seeds', () => {
  it('a different seed gives a different career of the same size', () => {
    const a = careerOf(seededFixture('a', 500).spec);
    const b = careerOf(seededFixture('b', 500).spec);
    expect(a.standard).toBe(500);
    expect(b.standard).toBe(500);
    const digest = (c: Career): number => hashSeed(JSON.stringify(c.games));
    expect(digest(a)).not.toBe(digest(b));
  });

  it('a planted opening that is not in the book is refused', () => {
    const spec = {
      ...FIXTURES[300].spec,
      effects: { ...PLANTED, strongWhite: { slug: 'No-Such-Opening', add: 0.1 } },
    };
    expect(() => simulate(spec)).toThrow('A planted opening is not in the book.');
  });
});
