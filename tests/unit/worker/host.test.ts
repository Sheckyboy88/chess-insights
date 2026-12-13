// The worker's side of the conversation with the page: what it answers to each message.

import { describe, expect, it } from 'vitest';
import type { MonthCache } from '../../../src/data/cache.ts';
import type { FromWorker, ToWorker } from '../../../src/data/protocol.ts';
import { createHost } from '../../../src/worker/host.ts';
import { API } from '../../support/archives.ts';
import { account, game, memoryCache, PLAYER, USER, type MemoryCache } from '../../support/hand-account.ts';
import { reply, scripted, type Answer, type Scripted } from '../../support/net.ts';

const NOW = Date.UTC(2026, 11, 13, 12);
const NOV = '2026/11';
const OCT = '2026/10';

/** Let everything that is already on its way finish. The test network answers without waiting. */
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

interface Hosted {
  send: (m: ToWorker) => void;
  posts: FromWorker[];
  /** The clock each set of surroundings was made for. */
  nows: number[];
  cache: MemoryCache;
}

function hosted(s: Scripted, cache: MonthCache & MemoryCache = memoryCache()): Hosted {
  const posts: FromWorker[] = [];
  const nows: number[] = [];
  const send = createHost(
    (now) => {
      nows.push(now);
      return { net: s.net, cache, api: API, clock: () => 0 };
    },
    (m) => posts.push(m),
  );
  return { send, posts, nows, cache };
}

/** A request that waits until the test lets it go. */
function gate(): { held: Promise<void>; open: () => void } {
  let open = (): void => undefined;
  const held = new Promise<void>((r) => (open = r));
  return { held, open };
}

const twoMonths = (): Scripted => account({ [OCT]: [game(1, OCT)], [NOV]: [game(2, NOV), game(3, NOV)] });
const types = (posts: readonly FromWorker[]): string[] => posts.map((p) => p.type);

describe('a load', () => {
  it('is answered with progress and then the result, every message carrying its id', async () => {
    const h = hosted(twoMonths());
    h.send({ type: 'load', id: 7, user: USER, now: NOW });
    await settle();
    // One report before the months, and one as each of the two arrives.
    expect(types(h.posts)).toEqual(['progress', 'progress', 'progress', 'done']);
    expect(h.posts.every((p) => p.id === 7)).toBe(true);
    expect(h.posts[0]).toEqual({
      type: 'progress',
      id: 7,
      name: 'Someone',
      games: 0,
      done: 0,
      total: 2,
      label: undefined,
      cached: 0,
    });
    // The newest month is asked for first, so it arrives first.
    expect(h.posts[1]).toMatchObject({ games: 2, done: 1, total: 2, label: 'Nov 2026' });
    expect(h.posts[2]).toMatchObject({ games: 3, done: 2, total: 2, label: 'Oct 2026' });
    const done = h.posts[3] as Extract<FromWorker, { type: 'done' }>;
    expect(done.profile).toEqual({ username: 'Someone' });
    expect(done.games.map((g) => g.u.split('/').pop())).toEqual(['1', '2', '3']);
    expect(done.variants).toBe(0);
    expect(done.failed).toEqual([]);
    expect(done.seconds).toBe(0);
  });

  it("is given surroundings made for the visitor's clock, once", async () => {
    const h = hosted(twoMonths());
    h.send({ type: 'load', id: 1, user: USER, now: NOW });
    await settle();
    expect(h.nows).toEqual([NOW]);
    h.send({ type: 'load', id: 2, user: USER, now: NOW + 5000 });
    await settle();
    expect(h.nows).toEqual([NOW, NOW + 5000]);
  });

  it('keeps the finished months, and reads them back on the next load', async () => {
    const s = twoMonths();
    const h = hosted(s);
    h.send({ type: 'load', id: 1, user: USER, now: NOW });
    await settle();
    // December 2026 is the visitor's month, so both of these are finished.
    expect(h.cache.puts.sort()).toEqual([`${USER}|${OCT}`, `${USER}|${NOV}`]);
    s.asked.length = 0;
    h.send({ type: 'load', id: 2, user: USER, now: NOW });
    await settle();
    expect(s.asked).toEqual([PLAYER, `${PLAYER}/games/archives`]);
    expect(h.posts.at(-1)).toMatchObject({ type: 'done', id: 2 });
    expect(h.posts.at(-2)).toMatchObject({ type: 'progress', id: 2, cached: 2, done: 2, total: 2 });
  });

  it('that fails is answered with the sentence the page will show', async () => {
    const h = hosted(scripted(() => reply(404)));
    h.send({ type: 'load', id: 3, user: 'nobody-here', now: NOW });
    await settle();
    expect(h.posts).toEqual([
      {
        type: 'error',
        id: 3,
        message: 'There\'s no chess.com player called "nobody-here". Check the spelling and try again.',
      },
    ]);
  });

  it.each([
    ['a string', 'the storage is gone', 'the storage is gone'],
    ['an error that says nothing', new Error(''), 'Error'],
    ['an error that says something', new RangeError('too many months'), 'too many months'],
  ])('that fails with %s is answered with what there is to say', async (_what, thrown, message) => {
    const cache = memoryCache();
    // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
    cache.getMany = () => Promise.reject(thrown);
    const h = hosted(twoMonths(), cache);
    h.send({ type: 'load', id: 4, user: USER, now: NOW });
    await settle();
    expect(h.posts).toEqual([{ type: 'error', id: 4, message }]);
  });
});

describe('stopping', () => {
  /** An account whose months wait at a gate, so that a load can be caught in the middle. */
  function slowMonths(): { s: Scripted; open: () => void } {
    const g = gate();
    const fast = twoMonths();
    const s = scripted(async (url): Promise<Answer> => {
      if (url.startsWith(`${PLAYER}/games/2`)) await g.held;
      return fast.net.fetch(url, {});
    });
    return { s, open: g.open };
  }

  it('a cancel stops the load in progress, which then says it was stopped', async () => {
    const { s, open } = slowMonths();
    const h = hosted(s);
    h.send({ type: 'load', id: 1, user: USER, now: NOW });
    await settle();
    expect(types(h.posts)).toEqual(['progress']);
    h.send({ type: 'cancel' });
    open();
    await settle();
    expect(h.posts.at(-1)).toEqual({ type: 'stopped', id: 1 });
    expect(types(h.posts)).not.toContain('done');
    // A stopped load keeps nothing: what it had in hand may be half a month.
    expect(h.cache.puts).toEqual([]);
  });

  it('a new load stops the one before it', async () => {
    const { s, open } = slowMonths();
    const h = hosted(s);
    h.send({ type: 'load', id: 1, user: USER, now: NOW });
    await settle();
    h.send({ type: 'load', id: 2, user: USER, now: NOW });
    open();
    await settle();
    expect(h.posts.filter((p) => p.id === 1).at(-1)).toEqual({ type: 'stopped', id: 1 });
    expect(h.posts.filter((p) => p.id === 2).at(-1)).toMatchObject({ type: 'done', id: 2 });
  });

  it('a cancel with nothing in progress does nothing', async () => {
    const h = hosted(twoMonths());
    h.send({ type: 'cancel' });
    await settle();
    expect(h.posts).toEqual([]);
    expect(h.nows).toEqual([]);
  });

  it('a cancel after a load has finished changes nothing that was said', async () => {
    const h = hosted(twoMonths());
    h.send({ type: 'load', id: 1, user: USER, now: NOW });
    await settle();
    const said = [...h.posts];
    h.send({ type: 'cancel' });
    await settle();
    expect(h.posts).toEqual(said);
  });
});

describe('the moves of games, for the engine check', () => {
  const wanted = [{ month: NOV, games: [{ u: 'https://www.chess.com/game/live/2', c: 'w' as const }] }];

  it('are fetched and sent back whole, with the opponent', async () => {
    const s = twoMonths();
    const h = hosted(s);
    h.send({ type: 'load', id: 1, user: USER, now: NOW });
    await settle();
    s.asked.length = 0;
    h.send({ type: 'moves', id: 9, load: 1, user: USER, wanted });
    await settle();
    expect(s.asked).toEqual([`${PLAYER}/games/${NOV}`]);
    expect(h.posts.at(-1)).toEqual({
      type: 'moves',
      id: 9,
      games: [
        {
          u: 'https://www.chess.com/game/live/2',
          san: ['e4', 'e5', 'Nf3', 'Nc6'],
          clk: [],
          uci: ['e2e4', 'e7e5', 'g1f3', 'b8c6'],
          opp: { username: 'opponent-2', rating: 1190, result: 'resigned' },
        },
      ],
    });
    // The surroundings of the load are used again: nothing new is made for the moves.
    expect(h.nows).toEqual([NOW]);
  });

  it('that cannot be fetched are answered with why', async () => {
    const h = hosted(twoMonths());
    h.send({ type: 'load', id: 1, user: USER, now: NOW });
    await settle();
    h.send({ type: 'moves', id: 10, load: 1, user: USER, wanted: [{ month: '2026/09', games: [] }] });
    await settle();
    expect(h.posts.at(-1)).toEqual({ type: 'moves-error', id: 10, message: 'Not found' });
  });

  it('are not fetched for a load that has been stopped', async () => {
    const s = twoMonths();
    const h = hosted(s);
    h.send({ type: 'load', id: 1, user: USER, now: NOW });
    await settle();
    h.send({ type: 'cancel' });
    s.asked.length = 0;
    h.send({ type: 'moves', id: 11, load: 1, user: USER, wanted });
    await settle();
    expect(s.asked).toEqual([]);
    expect(h.posts.at(-1)).toEqual({ type: 'moves-error', id: 11, message: 'The operation was aborted.' });
  });

  it('are not fetched for a load that another load has replaced', async () => {
    const s = twoMonths();
    const h = hosted(s);
    h.send({ type: 'load', id: 1, user: USER, now: NOW });
    await settle();
    h.send({ type: 'load', id: 2, user: USER, now: NOW });
    await settle();
    s.asked.length = 0;
    h.send({ type: 'moves', id: 12, load: 1, user: USER, wanted });
    h.send({ type: 'moves', id: 13, load: 2, user: USER, wanted });
    await settle();
    expect(s.asked).toEqual([`${PLAYER}/games/${NOV}`]);
    expect(h.posts.find((p) => p.id === 12)).toMatchObject({ type: 'moves-error' });
    expect(h.posts.find((p) => p.id === 13)).toMatchObject({ type: 'moves' });
  });

  it('asked for before any load still go out, with surroundings made for no clock at all', async () => {
    const s = twoMonths();
    const h = hosted(s);
    h.send({ type: 'moves', id: 14, load: 99, user: USER, wanted });
    await settle();
    expect(h.nows).toEqual([0]);
    expect(h.posts).toHaveLength(1);
    expect(h.posts[0]).toMatchObject({ type: 'moves', id: 14 });
  });
});

describe('usernames that dropped off the recent list', () => {
  it('have their cached months deleted, each of them', async () => {
    const h = hosted(twoMonths());
    h.send({ type: 'load', id: 1, user: USER, now: NOW });
    await settle();
    h.send({ type: 'drop', users: ['first-gone', 'second-gone'] });
    await settle();
    expect(h.cache.drops).toEqual(['first-gone', 'second-gone']);
    expect(types(h.posts).filter((t) => t !== 'progress')).toEqual(['done']);
  });

  it('are deleted even when no load came first', async () => {
    const h = hosted(twoMonths());
    h.send({ type: 'drop', users: ['gone'] });
    await settle();
    expect(h.cache.drops).toEqual(['gone']);
    expect(h.posts).toEqual([]);
  });
});
