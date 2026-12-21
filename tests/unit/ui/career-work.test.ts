// What the career section's worker answers (src/ui/career/work.ts), on its own: the games as the
// worker that loads games writes them, the report's filters, and what comes back.

import { describe, expect, it } from 'vitest';
import { filterGames } from '../../../src/core/filters.ts';
import type { RatingPool } from '../../../src/core/stats.ts';
import type { Filters, GameRecord } from '../../../src/core/types.ts';
import { gameRows } from '../../../src/data/protocol.ts';
import type { ToCareer } from '../../../src/ui/career/protocol.ts';
import { careerWork } from '../../../src/ui/career/work.ts';
import { download, loadNew, standardPlayer } from '../../support/archives.ts';
import { record } from '../../support/records.ts';

const GAMES = loadNew(download(standardPlayer(300))).games;
const ALL: Filters = { cls: 'all', tc: 'all', per: 'all', rated: false };
const NOW = Math.max(...GAMES.map((g) => g.t)) * 1000 + 86_400_000;
const UTC = (): number => 0;
const DAY = 86_400;

/** What the page hands the worker: the games as the worker that loads games writes them, each with its site. */
const ask = (
  games: readonly GameRecord[],
  over: Partial<ToCareer> = {},
  site: (g: GameRecord) => RatingPool = () => 'chess.com',
): ToCareer => ({
  type: 'show',
  seq: 1,
  games: gameRows(games, site),
  f: ALL,
  now: NOW,
  main: null,
  site: null,
  paid: false,
  preview: false,
  sold: false,
  sample: false,
  ...over,
});
/** The number of games the section's heading counts. */
const heading = (top: string): number =>
  Number(/<h2 id="cr-h">([\d,]+) games?,/.exec(top)?.[1].replace(/,/g, '') ?? NaN);

describe('the career section’s worker', () => {
  it('works the career out from the games the filters keep, counting from the report’s clock', () => {
    const work = careerWork(UTC);
    const all = work(ask(GAMES, { seq: 4 }));
    if (all.type !== 'shown') throw new Error(JSON.stringify(all));
    expect(all.seq).toBe(4);
    expect(heading(all.data.top)).toBe(GAMES.length);
    expect(all.data.months).toHaveLength(GAMES.length);

    const f = { ...ALL, per: '3m' };
    const some = work(ask(GAMES, { seq: 5, f }));
    if (some.type !== 'shown') throw new Error(JSON.stringify(some));
    const kept = filterGames(GAMES, f, NOW / 1000).length;
    expect(kept).toBeGreaterThan(0);
    expect(kept).toBeLessThan(GAMES.length);
    expect(heading(some.data.top)).toBe(kept);
  });

  it('reads the games again when they change, and not only the filters', () => {
    const work = careerWork(UTC);
    work(ask(GAMES));
    const fewer = GAMES.slice(0, 100);
    const a = work(ask(fewer, { seq: 2 }));
    if (a.type !== 'shown') throw new Error(JSON.stringify(a));
    expect(heading(a.data.top)).toBe(100);
    const b = work(ask(GAMES, { seq: 3 }));
    if (b.type !== 'shown') throw new Error(JSON.stringify(b));
    expect(heading(b.data.top)).toBe(GAMES.length);
  });

  it('writes the part the pass unlocks only when asked to', () => {
    const work = careerWork(UTC);
    const free = work(ask(GAMES));
    const paid = work(ask(GAMES, { paid: true }));
    if (free.type !== 'shown' || paid.type !== 'shown') throw new Error('Not shown.');
    expect(free.data.open).toBe('');
    expect(paid.data.open).not.toBe('');
    expect(paid.data.top).toBe(free.data.top);
  });

  it('takes each game’s site from the worker that loads games, whatever its address says', () => {
    const about = (games: readonly GameRecord[], site?: (g: GameRecord) => RatingPool): string => {
      const a = careerWork(UTC)(ask(games, {}, site));
      if (a.type !== 'shown') throw new Error(JSON.stringify(a));
      return a.data.about;
    };
    expect(about(GAMES)).toContain('Ratings are as chess.com recorded them after each game.');
    // The sample's games link nowhere, and are chess.com's all the same.
    const nowhere = GAMES.map((g, i) => ({ ...g, u: `sample:game/${i}` }));
    expect(about(nowhere)).toContain('Ratings are as chess.com recorded them after each game.');
    expect(about(GAMES, () => 'file')).toContain('Ratings are as the PGN files give them');
    // Half the games on Lichess.
    const half = new Set<GameRecord>(GAMES.filter((_, i) => i % 2));
    expect(about(GAMES, (g) => (half.has(g) ? 'Lichess' : 'chess.com'))).toContain(
      "a site's are compared only with its own",
    );
  });

  it('numbers sittings over every game, and not only those the filters keep', () => {
    // Three games, each begun 15 minutes after the one before ended: one sitting. The middle one is
    // unrated, and without it the other two are 35 minutes apart.
    const t = Date.UTC(2026, 10, 2, 18) / 1000;
    const three = [0, 1, 2].map((i) =>
      record({ s: t + i * 1200, t: t + i * 1200 + 300, ra: i !== 1, me: 1500 + i }),
    );
    const sitting = (f: Filters): string => {
      const a = careerWork(UTC)(ask(three, { f, now: (t + DAY) * 1000, paid: true }));
      if (a.type !== 'shown') throw new Error(JSON.stringify(a));
      return /data-rec="sitting".*?<p class="cr-v"><b>(\d+)<\/b>/.exec(a.data.open)?.[1] ?? 'none';
    };
    expect(sitting(ALL)).toBe('3');
    // Rated games only: two of the sitting's games, and still one sitting.
    expect(sitting({ ...ALL, rated: true })).toBe('2');
  });

  it('shows the peak of the rating card’s site, as the page names it', () => {
    // Two blitz games on chess.com, and one on Lichess rated far higher.
    const t = Date.UTC(2026, 10, 2, 18) / 1000;
    const games = [1500, 1550, 2100].map((me, i) => record({ t: t + i * 3600, k: 'blitz', me }));
    const site = (g: GameRecord): RatingPool => (g.me === 2100 ? 'Lichess' : 'chess.com');
    const peak = (named: string | null): string => {
      const a = careerWork(UTC)(ask(games, { main: 'blitz', site: named, now: (t + DAY) * 1000 }, site));
      if (a.type !== 'shown') throw new Error(JSON.stringify(a));
      return /data-rec="peak".*?<p class="cr-v"><b>([\d,]+)<\/b> <span>([^<]*)<\/span>/
        .exec(a.data.top)!
        .slice(1)
        .join(' ');
    };
    expect(peak('Lichess')).toBe('2,100 blitz rating on Lichess');
    // Named by no card, it is the site with the most games in the class.
    expect(peak(null)).toBe('1,550 blitz rating on chess.com');
  });

  it('says why when the games cannot be read, and goes on answering', () => {
    const work = careerWork(UTC);
    const bad = work({ ...ask(GAMES), seq: 7, games: '[[' });
    expect(bad).toMatchObject({ type: 'failed', seq: 7 });
    if (bad.type !== 'failed') throw new Error('Not failed.');
    expect(bad.message).not.toBe('');
    const good = work(ask(GAMES, { seq: 8 }));
    expect(good).toMatchObject({ type: 'shown', seq: 8 });
  });
});
