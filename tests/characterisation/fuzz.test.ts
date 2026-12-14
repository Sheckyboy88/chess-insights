// Old analysis against new on games nobody would write on purpose: thousands of archive
// games, each spoiled at random from a seed. Whatever the old code made of a game, however
// odd, the new code must make the same of it, and fail in the same way where the old failed.

import { describe, expect, it } from 'vitest';
import { collect } from '../../src/core/collect.ts';
import { filterGames } from '../../src/core/filters.ts';
import { findings } from '../../src/core/findings.ts';
import { parseGame } from '../../src/core/parse.ts';
import { sessions } from '../../src/core/sessions.ts';
import { stats } from '../../src/core/stats.ts';
import type { ArchiveGame, Filters, GameRecord, SessionGame } from '../../src/core/types.ts';
import { makeRng } from '../../src/fixtures/prng.ts';
import { FIXTURE_NOW } from '../../src/fixtures/standard.ts';
import { download, SUBJECTS } from '../support/archives.ts';
import { line, pretty } from '../support/canon.ts';
import { outcome, spoiled } from '../support/fuzz.ts';
import { legacyCore, legacyFilter } from '../support/legacy.ts';

const NOW = FIXTURE_NOW / 1000;
const old = legacyCore();
const oldFilter = legacyFilter();

function same(actual: unknown, expected: unknown, what: string): void {
  if (line(actual) !== line(expected)) expect(pretty(actual), what).toBe(pretty(expected));
}

const ROUNDS = 300;
const GAMES = 90;

describe('games spoiled at random', () => {
  const sources = ['fixture-300', 'awkward', 'seed-b-700'].map((name) => download(SUBJECTS[name]()));
  const tally = { games: 0, kept: 0, variant: 0, dropped: 0, threw: 0, statsThrew: 0, selections: 0 };

  it('are read the same way, kept in the same order and counted into the same numbers', () => {
    for (let round = 0; round < ROUNDS; round++) {
      const rng = makeRng(`spoiled:${round}`);
      const source = rng.pick(sources);
      const pool = source.months.flatMap((m) => m.games);
      const from = rng.int(Math.max(1, pool.length - GAMES));
      const picked: ArchiveGame[] = [];
      for (let i = 0; i < GAMES; i++) {
        const g = pool[(from + i) % pool.length];
        // Most games are spoiled, and some are left as they are, so that the numbers stay
        // large enough for the findings to have something to say.
        picked.push(rng.chance(0.7) ? spoiled(g, rng, pool) : g);
      }
      const keptOld: GameRecord[] = [];
      const keptNew: GameRecord[] = [];
      picked.forEach((g, i) => {
        // Each side reads its own copy, in case reading a game ever changes it.
        const a = outcome(() => old.parseGame(structuredClone(g), source.user));
        const b = outcome(() => parseGame(structuredClone(g), source.user));
        same(b, a, `round ${round}, game ${i}: ${JSON.stringify(g).slice(0, 600)}`);
        tally.games++;
        if ('threw' in a) tally.threw++;
        else if (a.value === 0) tally.variant++;
        else if (a.value === null) tally.dropped++;
        else tally.kept++;
        if ('value' in a && a.value) keptOld.push(a.value as GameRecord);
        if ('value' in b && b.value) keptNew.push(b.value as GameRecord);
      });

      // The old page's own steps from records to games, as in tests/support/archives.ts.
      const seen = new Set<string>();
      const all: GameRecord[] = [];
      for (const g of keptOld) {
        if (g.u && seen.has(g.u)) continue;
        seen.add(g.u);
        all.push(g);
      }
      all.sort((a, b) => a.t - b.t);
      const sittings = old.sessions(all);
      const gamesOld = all as SessionGame[];
      const numbered = sessions(collect([keptNew]));
      expect(numbered.count).toBe(sittings);
      same(numbered.games, gamesOld, `round ${round}: the games after numbering`);

      const classes = ['all', 'all', ...new Set(gamesOld.map((g) => String(g.k)))];
      const controls = ['all', 'all', 'all', ...new Set(gamesOld.map((g) => String(g.tc)))];
      for (let k = 0; k < 4; k++) {
        const f: Filters = {
          cls: rng.pick(classes),
          tc: rng.pick(controls),
          per: rng.pick(['all', 'all', '12m', '3m', '2026', '1970', 'abc']),
          rated: rng.chance(0.25),
        };
        // Each side is filtered by its own code: the old page's filter bar, and the new module.
        const Fo = oldFilter(gamesOld, f, NOW);
        const Fn = filterGames(numbered.games, f, NOW);
        same(Fn, Fo, `round ${round}: the games ${JSON.stringify(f)} lets through`);
        const So = outcome(() => old.stats(Fo, f));
        const Sn = outcome(() => stats(Fn, f));
        same(Sn, So, `round ${round}: stats for ${JSON.stringify(f)}`);
        tally.selections++;
        if ('threw' in So) {
          tally.statsThrew++;
          continue;
        }
        if ('value' in Sn)
          same(
            outcome(() => findings(Sn.value as ReturnType<typeof stats>)),
            outcome(() => old.findings(So.value as ReturnType<typeof stats>)),
            `round ${round}: findings for ${JSON.stringify(f)}`,
          );
      }
    }
  });

  it('came in every kind: kept, left out as variants, not counted, and unreadable', () => {
    // If a change to the edits made the spoiled games all alike, the test above would prove little.
    expect(tally.games).toBe(ROUNDS * GAMES);
    expect(tally.kept).toBeGreaterThan(tally.games * 0.5);
    expect(tally.variant).toBeGreaterThan(200);
    expect(tally.dropped).toBeGreaterThan(500);
    expect(tally.threw).toBeGreaterThan(300);
    expect(tally.selections).toBe(ROUNDS * 4);
  });
});
