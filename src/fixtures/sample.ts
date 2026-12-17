// The sample report's games: the 3,000-game fixture under a name that is plainly not an
// account, moved forward in whole weeks so that it always ends within a week of the visit.
// It is served to the ordinary chess.com source through a stand-in for fetch. Nothing leaves the browser.

import type { Answer, Fetch } from '../data/client.ts';
import { createMockApi, type MockResponse } from './mock-api.ts';
import { careerOf, FIXTURES } from './standard.ts';

const WEEK = 7 * 86400;

/** The sample's player. The space makes the name impossible as a chess.com username. */
export const SAMPLE_USERNAME = 'Sample Player';

/** The address the sample's stand-in answers at: chess.com's, though nothing is ever sent there. */
export const SAMPLE_API = 'https://api.chess.com/pub';

/** How far to move the sample's games so that the last one ended in the week before `now` (in ms). */
export function sampleShift(now: number): number {
  const career = careerOf(FIXTURES[3000].spec);
  const last = career.games[career.games.length - 1].end;
  return Math.floor((now / 1000 - last) / WEEK) * WEEK;
}

/** A stand-in's answer as the client reads one. */
export const answerOf = (r: MockResponse): Answer => ({
  ok: r.status >= 200 && r.status < 300,
  status: r.status,
  headers: { get: (name) => r.headers[name.toLowerCase()] ?? null },
  text: () => Promise.resolve(r.body),
  body: null,
});

/**
 * A fetch that answers for `api` from the sample career and reaches no network.
 * `later` runs a function on a later turn. Tests pass their own.
 */
export function sampleFetch(
  api: string,
  now: number,
  later: (fn: () => void) => void = (fn) => setTimeout(fn, 0),
): Fetch {
  const mock = createMockApi(api, [
    {
      user: SAMPLE_USERNAME.toLowerCase(),
      username: SAMPLE_USERNAME,
      naming: 'sample',
      career: careerOf(FIXTURES[3000].spec),
      shift: sampleShift(now),
    },
  ]);
  return (url, init) =>
    new Promise<Answer>((res, rej) => {
      const aborted = (): DOMException => new DOMException('The operation was aborted.', 'AbortError');
      if (init.signal.aborted) {
        rej(aborted());
        return;
      }
      if (!url.startsWith(api + '/')) {
        rej(new TypeError('The sample report does not use the network.'));
        return;
      }
      const r = mock(new URL(url).pathname);
      // Answer on a later turn, as a network would, and give way if the load was stopped meanwhile.
      later(() => {
        if (init.signal.aborted) rej(aborted());
        else if (r === 'network') rej(new TypeError('Failed to fetch'));
        else res(answerOf(r));
      });
    });
}
