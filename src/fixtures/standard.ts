// The standard fixtures: three synthetic careers of 300, 3,000 and 20,000 standard games,
// each with the same effects planted, and careers with nothing planted at all.

import { simulate, type Career, type CareerSpec, type Effects } from './career.ts';
import type { Identity } from './render.ts';

/** The moment the tests set the clock to: 13 December 2026, noon UTC. Every fixture has ended by then. */
export const FIXTURE_NOW = Date.UTC(2026, 11, 13, 12, 0, 0);
/** About when a fixture's last game ends, in seconds: the evening of 10 December 2026. */
const END = Date.UTC(2026, 11, 10, 21, 30, 0) / 1000;

/**
 * What is planted in every standard fixture. The first is the playbook's own example.
 * A test checks that each shows up in the 20,000-game career within sampling error.
 */
export const PLANTED: Effects = {
  afterTwoLosses: -0.06,
  lateSession: -0.03,
  strongWhite: { slug: 'Scotch-Game-Schmidt-Variation', add: 0.06 },
  weakBlack: { slug: 'Philidor-Defense-Exchange-Variation', add: -0.06 },
  longGames: 0.05,
  clockUse: 1.2,
  lossesOnTime: 1.5,
};

export interface Fixture extends Identity {
  spec: CareerSpec;
}

const fixture = (
  games: number,
  years: number,
  ratingFrom: number,
  ratingTo: number,
  profile?: Identity['profile'],
): Fixture => ({
  // More than 25 characters: longer than chess.com allows, so it cannot be a real account's name.
  user: `synthetic-player-${games}-games`,
  username: `Synthetic-Player-${games}-Games`,
  naming: 'fixture',
  profile,
  spec: {
    seed: `fixture-${games}`,
    games,
    end: END,
    years,
    effects: PLANTED,
    dailyShare: 0.05,
    unratedShare: 0.02,
    variantShare: 0.03,
    ratingFrom,
    ratingTo,
  },
});

export const FIXTURES = {
  300: fixture(300, 0.9, 880, 1040, {
    avatar: 'https://images.chesscomfiles.com/uploads/v1/user/900000300.synthetic.200x200o.jpeg',
  }),
  3000: fixture(3000, 4.6, 900, 1480, { name: 'Synthetic Player' }),
  20000: fixture(20000, 16.1, 950, 1720),
} as const;

export type FixtureSize = keyof typeof FIXTURES;

/** A career with nothing planted: only the rating gap and the colour decide a result. */
export function nullFixture(seed: string, games: number, years = 5): Fixture {
  return {
    user: `synthetic-null-career-${seed}`.slice(0, 30),
    username: `Synthetic-Null-Career-${seed}`.slice(0, 30),
    naming: 'fixture',
    spec: {
      seed: `null-${seed}`,
      games,
      end: END,
      years,
      effects: null,
      dailyShare: 0,
      unratedShare: 0,
      variantShare: 0,
      ratingFrom: 1100,
      ratingTo: 1400,
    },
  };
}

/** A career like the standard ones, from another seed. */
export function seededFixture(seed: string, games: number, years = 3): Fixture {
  return {
    user: `synthetic-player-seed-${seed}`.slice(0, 30),
    username: `Synthetic-Player-Seed-${seed}`.slice(0, 30),
    naming: 'fixture',
    spec: { ...FIXTURES[3000].spec, seed: `seed-${seed}`, games, years, ratingFrom: 1000, ratingTo: 1350 },
  };
}

const built = new Map<string, Career>();
/** Build a career once and keep it: the large one takes a moment. */
export function careerOf(spec: CareerSpec): Career {
  const key = JSON.stringify(spec);
  let c = built.get(key);
  if (!c) built.set(key, (c = simulate(spec)));
  return c;
}
