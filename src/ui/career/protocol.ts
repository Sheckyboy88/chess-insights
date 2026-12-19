// The messages between the page and the career section's worker. The page asks the worker that
// loads games for every game of the career (src/data/protocol.ts, `career`), and hands them on to
// this worker, which works out the records and writes the section. Neither the games nor the
// records are ever held by the page's own thread, so a long career never holds the page up.

import type { Filters } from '../../core/types.ts';
import type { CareerData } from './data.ts';
import type { Sell } from './html.ts';

/** What the page asks of the career section's worker. */
export interface ToCareer {
  type: 'show';
  /** Counts the page's asking. The answer carries it, so that the page can drop an answer it has since replaced. */
  seq: number;
  /** Every game of the career, as the worker that loads games wrote them. */
  games: string;
  /** The filters and the clock (ms) the report was drawn with: the filters' periods count back from it. */
  f: Filters;
  now: number;
  /** The rating card's time class, and its site when the card names one: whose peak is shown. */
  main: string | null;
  site: string | null;
  /** Whether to write the paid part: payments are on, or the owner is previewing them. */
  paid: boolean;
  preview: boolean;
  /** How the pass is sold, for the offer: its price and where it is bought. Null while it is not sold. */
  sell: Sell | null;
  /** The sample report's career, whose games a generator wrote. */
  sample: boolean;
}

/** What it answers. */
export type FromCareer =
  | { type: 'ready' }
  | { type: 'shown'; seq: number; data: CareerData }
  /** Working out the section threw: the words go into the section, as the report's own error does. */
  | { type: 'failed'; seq: number; message: string };

/** Game `i`'s note in what the worker sends: the address it opens, or '', and its lines. */
export function noteOf(
  d: Pick<CareerData, 'notes' | 'noteAt'>,
  i: number,
): { link: string; lines: string[] } {
  const [link, ...lines] = d.notes.slice(d.noteAt[i], d.noteAt[i + 1]).split('\n');
  return { link, lines };
}
