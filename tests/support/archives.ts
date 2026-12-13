// A player's archive as a visitor's browser receives it, and what the old and the new
// analysis each make of it. The games are read from the mock API's own JSON text, so a field
// that JSON cannot carry never reaches a test that the site itself would never see.

import { collect } from '../../src/core/collect.ts';
import { parseGame } from '../../src/core/parse.ts';
import { sessions } from '../../src/core/sessions.ts';
import type { ArchiveGame, GameRecord, Profile, SessionGame } from '../../src/core/types.ts';
import { AWKWARD_USER, AWKWARD_USERNAME, awkwardArchive } from '../../src/fixtures/awkward.ts';
import { mockPlayers } from '../../src/fixtures/dev-server.ts';
import { createMockApi, type MockPlayer, type MockResponse } from '../../src/fixtures/mock-api.ts';
import {
  careerOf,
  FIXTURES,
  nullFixture,
  seededFixture,
  type Fixture,
  type FixtureSize,
} from '../../src/fixtures/standard.ts';
import type { LegacyCore } from './legacy.ts';

export const API = 'https://api.chess.com/pub';

export interface Month {
  /** "YYYY/MM". */
  ym: string;
  url: string;
  games: ArchiveGame[];
}

export interface Download {
  /** The username in lower case, as the site asks for it. */
  user: string;
  profile: Profile;
  /** The months in the order the list of archives gives them: oldest first. */
  months: Month[];
}

export const fixturePlayer = (f: Fixture): MockPlayer => ({ ...f, career: careerOf(f.spec) });
export const standardPlayer = (size: FixtureSize): MockPlayer => fixturePlayer(FIXTURES[size]);
export const awkwardPlayer = (api = API): MockPlayer => ({
  user: AWKWARD_USER,
  username: AWKWARD_USERNAME,
  naming: 'fixture',
  written: awkwardArchive(api),
});

/** A copy of the 300-game career under another name: "synthetic-<name>". */
export const account = (name: string, extra: Partial<MockPlayer> = {}): MockPlayer => ({
  ...standardPlayer(300),
  user: `synthetic-${name}`,
  username: `Synthetic-${name}`,
  profile: undefined,
  ...extra,
});

/** The accounts the mock API always knows, and more beside them. */
export const withAccounts =
  (...extra: MockPlayer[]) =>
  (): MockPlayer[] => [...mockPlayers(API), ...extra];

/** An answer from the API with this JSON in it. */
export const json = (data: unknown, status = 200): MockResponse => ({
  status,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(data),
});

/** The players the characterisation tests go through, by a short name. */
export const SUBJECTS: Record<string, () => MockPlayer> = {
  'fixture-300': () => standardPlayer(300),
  'fixture-3000': () => standardPlayer(3000),
  'fixture-20000': () => standardPlayer(20000),
  awkward: () => awkwardPlayer(),
  // Careers from other seeds, so that nothing is true only of the three standard ones.
  'seed-a-1200': () => fixturePlayer(seededFixture('a', 1200, 2)),
  'seed-b-700': () => fixturePlayer(seededFixture('b', 700, 6)),
  // Nothing planted, no daily games, no variants, every game rated.
  'null-c-2500': () => fixturePlayer(nullFixture('c', 2500, 4)),
};

const downloads = new Map<string, Download>();

/** Everything the site downloads for a player. Built once for each player and kept. */
export function download(player: MockPlayer): Download {
  let d = downloads.get(player.user);
  if (d) return d;
  const mock = createMockApi(API, [player]);
  const get = <T>(url: string): T => {
    const r = mock(new URL(url).pathname);
    if (r === 'network' || r.status !== 200) throw new Error(`The mock API did not answer for ${url}.`);
    return JSON.parse(r.body) as T;
  };
  const profile = get<Profile>(`${API}/player/${player.user}`);
  const { archives } = get<{ archives: string[] }>(`${API}/player/${player.user}/games/archives`);
  d = {
    user: player.user,
    profile,
    months: archives.map((url) => ({
      ym: url.slice(-7),
      url,
      games: get<{ games: ArchiveGame[] }>(url).games,
    })),
  };
  downloads.set(player.user, d);
  return d;
}

/** What the page has in hand once a player's games are loaded. */
export interface Loaded {
  /** What `parseGame` made of every game of every month, in archive order. */
  parsed: (GameRecord | null | 0)[];
  /** The standard games, once each, in the order they ended, each with its place in a sitting. */
  games: SessionGame[];
  variants: number;
  sittings: number;
}

/**
 * The old page's way from archive to games. The steps between `parseGame` and `sessions`
 * are copied from the `load` function of the frozen page's app script, where they are
 * written inline. The page-level tests check that copy against the page itself.
 */
export function loadOld(core: LegacyCore, d: Download): Loaded {
  const parsed: (GameRecord | null | 0)[] = [];
  const results: GameRecord[][] = [];
  let variants = 0;
  for (const m of d.months) {
    const recs: GameRecord[] = [];
    for (const g of m.games || []) {
      const r = core.parseGame(g, d.user);
      // A copy, because the old `sessions` writes onto the records further down.
      parsed.push(r ? { ...r } : r);
      if (r) recs.push(r);
      else if (r === 0) variants++;
    }
    results.push(recs);
  }
  const seen = new Set<string>();
  const all: GameRecord[] = [];
  for (const arr of results)
    for (const g of arr || []) {
      if (g.u && seen.has(g.u)) continue;
      seen.add(g.u);
      all.push(g);
    }
  all.sort((a, b) => a.t - b.t);
  const sittings = core.sessions(all);
  return { parsed, games: all as SessionGame[], variants, sittings };
}

/** The new code's way from archive to games. */
export function loadNew(d: Download): Loaded {
  const parsed: (GameRecord | null | 0)[] = [];
  const results: GameRecord[][] = [];
  let variants = 0;
  for (const m of d.months) {
    const recs: GameRecord[] = [];
    for (const g of m.games || []) {
      const r = parseGame(g, d.user);
      parsed.push(r);
      if (r) recs.push(r);
      else if (r === 0) variants++;
    }
    results.push(recs);
  }
  const s = sessions(collect(results));
  return { parsed, games: s.games, variants, sittings: s.count };
}
