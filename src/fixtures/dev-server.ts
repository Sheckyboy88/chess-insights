// The players the mock API knows when it runs behind the development server and the
// end-to-end tests: the three fixtures, and accounts that fail in the ways chess.com can.

import { AWKWARD_USER, AWKWARD_USERNAME, awkwardArchive } from './awkward.ts';
import { createMockApi, type MockApi, type MockPlayer } from './mock-api.ts';
import { careerOf, FIXTURES, type Fixture } from './standard.ts';

const player = (f: Fixture, extra: Partial<MockPlayer> = {}): MockPlayer => ({
  ...f,
  career: careerOf(f.spec),
  ...extra,
});

/** A copy of the 300-game career under another name, to be made to misbehave. */
const troubled = (name: string, extra: Partial<MockPlayer>): MockPlayer =>
  player(FIXTURES[300], {
    user: `synthetic-${name}`,
    username: `Synthetic-${name[0].toUpperCase()}${name.slice(1)}`,
    profile: undefined,
    ...extra,
  });

/**
 * Every account the mock answers for. Any other name is "not found", as on chess.com.
 *
 *   synthetic-player-300-games, -3000-games, -20000-games   the fixtures
 *   synthetic-no-games-yet        a profile with no archives
 *   synthetic-two-months-fail     two months answer 500 every time, so the report says games are missing
 *   synthetic-archives-refused    every month is refused with chess.com's 403 for cloud machines
 *   synthetic-rate-limited-once   every month answers 429 once and then succeeds
 *   synthetic-connection-drops    every month's first request is cut off, the second succeeds
 *   synthetic-awkward-archive-1   a small archive written by hand, full of games that are hard to read
 *
 * `api` is the address the mock is served at. It appears inside the hand-written archive.
 */
export function mockPlayers(api: string): MockPlayer[] {
  const months = new Set(['2026/06', '2026/09']);
  return [
    player(FIXTURES[300]),
    player(FIXTURES[3000]),
    player(FIXTURES[20000]),
    troubled('no-games-yet', { noGames: true }),
    troubled('two-months-fail', {
      fault: (what, month) => (what === 'month' && months.has(month!) ? 500 : null),
    }),
    troubled('archives-refused', { fault: (what) => (what === 'month' ? 'blocked' : null) }),
    troubled('rate-limited-once', {
      fault: (what, _m, attempt) => (what === 'month' && attempt === 1 ? 429 : null),
    }),
    troubled('connection-drops', {
      fault: (what, _m, attempt) => (what === 'month' && attempt === 1 ? 'network' : null),
    }),
    { user: AWKWARD_USER, username: AWKWARD_USERNAME, naming: 'fixture', written: awkwardArchive(api) },
  ];
}

/** The same player with no picture in the profile. */
const withoutPicture = (p: MockPlayer): MockPlayer =>
  p.profile?.avatar ? { ...p, profile: { ...p.profile, avatar: undefined } } : p;

const apis = new Map<string, MockApi>();
/**
 * The mock API for the development server, built once per address.
 *
 * One fixture's profile names a picture on chess.com's image host, so that the tests see the
 * page draw one. There is no such picture. The tests answer for that address themselves, but
 * a browser in development would ask chess.com for it, so here the profiles go without:
 * in development the page asks this machine for everything.
 */
export function devMockApi(api: string): MockApi {
  let a = apis.get(api);
  if (!a) apis.set(api, (a = createMockApi(api, mockPlayers(api).map(withoutPicture))));
  return a;
}
