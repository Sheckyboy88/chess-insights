// A site that this browser has paused (src/data/breaker.ts), as the whole page shows it to a
// visitor who comes back while the pause runs. The page runs alone, in the stand-in browser of
// tests/support/page-site.ts, with its workers' own code and one database for every visit.

import { describe, expect, it } from 'vitest';
import { newProfile } from '../../support/browser.ts';
import { loadedPage, SITE, view } from '../../support/page-site.ts';

/** An account whose list of archives chess.com answers with its block: a pause of an hour. */
const REFUSED = `${SITE}?u=synthetic-archives-refused`;
const MINUTE = 60 * 1000;
const BLOCKED =
  'chess.com has stopped serving this browser for now · Nothing has loaded yet. · chess.com said the archive crawl was too heavy for its API, which is how it blocks a client for a while.';

describe('a site that is still paused when the visitor comes back', () => {
  it('is said to be paused for as long as the pause has left, and is asked nothing until it ends', async () => {
    const profile = newProfile();
    const first = await loadedPage({ url: REFUSED }, profile);
    expect(view(first.doc)).toBe(`strip: ${BLOCKED} Try again in about an hour.`);
    // 55 minutes later: five minutes of the pause are left, and nothing is asked of chess.com.
    const later = await loadedPage({ url: REFUSED, now: first.clock.time + 55 * MINUTE }, profile);
    expect(later.requests).toEqual([]);
    expect(view(later.doc)).toBe(`strip: ${BLOCKED} Try again in a few minutes.`);
    // Once the hour is over, chess.com is asked again.
    const after = await loadedPage({ url: REFUSED, now: first.clock.time + 61 * MINUTE }, profile);
    expect(after.requests.length).toBeGreaterThan(0);
  });
});
