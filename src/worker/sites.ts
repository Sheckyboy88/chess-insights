// Where the worker that loads games asks chess.com and Lichess, and with what. A build asks the two
// sites themselves. Development asks the stand-ins that the development server provides, and
// nothing else: a request for any origin but the one the worker came from is refused before it is
// made. Cloud machines must not send chess.com or Lichess a request, and this makes that the
// default. Which stand-ins a page is built with is decided in tools/dev-api.ts.

import { sameOriginOnly, type Fetch } from '../data/client.ts';
import { LICHESS } from '../data/lichess.ts';

/** chess.com's public API. */
export const CHESS_COM_API = 'https://api.chess.com/pub';

/** Where each site is asked, and the fetch that asks. */
export interface Sites {
  fetch: Fetch;
  chessCom: string;
  lichess: string;
}

/**
 * The sites, given the browser's fetch and the address the worker was loaded from. With either
 * stand-in in place, the fetch asks that address's origin and refuses every other.
 *
 * The stand-ins are read here, where the build writes them, and not passed in: a build writes
 * them empty, and can then leave the fence of development out of the worker it ships.
 */
export function sitesOf(fetch: Fetch, here: string): Sites {
  return {
    fetch:
      import.meta.env.VITE_API_BASE || import.meta.env.VITE_LICHESS_BASE
        ? sameOriginOnly(fetch, here)
        : fetch,
    chessCom: import.meta.env.VITE_API_BASE || CHESS_COM_API,
    lichess: import.meta.env.VITE_LICHESS_BASE || LICHESS,
  };
}
