// A PGN file written from a fixture's account, as chess.com would export its games: the PGN text
// of every game the stand-in serves for that account, one after another.

import { mockPlayers } from '../../../src/fixtures/dev-server.ts';
import { createMockApi, type MockResponse } from '../../../src/fixtures/mock-api.ts';
import { API } from './address.ts';

/** Every game of a fixture's account, as the PGN text chess.com gives each game, one after another. */
export function pgnOf(user: string): string {
  const api = createMockApi(API, mockPlayers(API));
  const answer = (path: string): MockResponse => {
    const r = api(path);
    if (r === 'network') throw new Error(`The stand-in dropped ${path}.`);
    return r;
  };
  const list = JSON.parse(answer(`/pub/player/${user}/games/archives`).body) as { archives: string[] };
  const games: string[] = [];
  for (const month of list.archives)
    for (const g of (JSON.parse(answer(new URL(month).pathname).body) as { games: { pgn: string }[] }).games)
      games.push(g.pgn);
  return `${games.join('\n\n')}\n`;
}

/** The same, as a file to give a file input. */
export const pgnFile = (user: string): { name: string; mimeType: string; buffer: Buffer } => ({
  name: `${user}.pgn`,
  mimeType: 'application/x-chess-pgn',
  buffer: Buffer.from(pgnOf(user)),
});
