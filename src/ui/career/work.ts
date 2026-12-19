// What the career section's worker does with a message. Pure, apart from what it remembers of the
// last games it read: the worker runs it, and the tests call it on its own.

import { filterGames } from '../../core/filters.ts';
import { career, type Tz } from '../../core/records.ts';
import type { RatingPool } from '../../core/stats.ts';
import type { GameRecord } from '../../core/types.ts';
import { readRows } from '../../data/protocol.ts';
import { careerData } from './data.ts';
import type { FromCareer, ToCareer } from './protocol.ts';

/**
 * Answers the page. The games come again with every report, the same games while only the filters
 * change, so the last ones read are kept and read again only when they differ.
 */
export function careerWork(tz: Tz): (m: ToCareer) => FromCareer {
  let read = '';
  let every: GameRecord[] = [];
  let site = new Map<GameRecord, RatingPool>();
  return (m) => {
    try {
      if (m.games !== read) {
        ({ games: every, site } = readRows(m.games));
        read = m.games;
      }
      const shown = filterGames(every, m.f, m.now / 1000);
      // Each game's site, as the worker that loads games has it: its account's site, and for a
      // file the site its games name.
      const c = career(shown, every, tz, m.main, (g) => site.get(g) ?? 'file', m.site);
      return {
        type: 'shown',
        seq: m.seq,
        data: careerData({ c, tz, paid: m.paid, preview: m.preview, sell: m.sell, sample: m.sample }),
      };
    } catch (e) {
      return { type: 'failed', seq: m.seq, message: (e as Error)?.message || String(e) };
    }
  };
}
