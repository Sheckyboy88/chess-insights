// Two tabs of one browser, each with a loader worker of its own (its host and its client), sharing
// one database, as in a browser: the turn at each site, the pause a tab sets on a site that is in
// trouble, and the quiet after a 429, reach the other tab's lookup while it runs. The stand-ins
// answer on a clock the test owns. Nothing here reaches a network.

import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import type { Account } from '../../../src/data/accounts.ts';
import { pauseOn } from '../../../src/data/breaker.ts';
import type { FromWorker, Strip } from '../../../src/data/protocol.ts';
import { openStore, type Store } from '../../../src/data/store.ts';
import { mockPlayers, lichessPlayers } from '../../../src/fixtures/dev-server.ts';
import { createMockApi, type MockPlayer } from '../../../src/fixtures/mock-api.ts';
import { createMockLichess, type LichessPlayer } from '../../../src/fixtures/mock-lichess.ts';
import { careerOf, FIXTURES } from '../../../src/fixtures/standard.ts';
import { createHost, type HostEnv } from '../../../src/worker/host.ts';
import {
  CHESS_COM,
  LICHESS_SITE,
  standIns,
  tab,
  type StandInOptions,
  type StandIns,
} from '../../support/stand-ins.ts';
import { ALL, like300, NOW, onChessCom, onLichess } from '../../support/worker-host.ts';

interface BrowserTab {
  open(career: Account[], id?: number, more?: { force?: boolean }): void;
  /** Everything its worker sent, and when. */
  posted: { at: number; m: FromWorker }[];
}

/** A tab of the browser: a loader worker of its own, on the stand-ins' network and clock, and the shared store. */
function browserTab(s: StandIns, store: Store, name: string): BrowserTab {
  const env: HostEnv = {
    store,
    client: tab(s, store, name),
    now: s.clock.now,
    sleep: s.sleep,
    setTimeout: s.clock.setTimeout,
    clearTimeout: s.clock.clearTimeout,
    chessCom: CHESS_COM,
    lichess: LICHESS_SITE,
    read: () => Promise.reject(new Error('This test reads no file.')),
  };
  const posted: BrowserTab['posted'] = [];
  const handle = createHost(
    () => env,
    (m) => posted.push({ at: s.clock.time, m }),
  );
  return {
    posted,
    open: (career, id = 1, more = {}) =>
      handle({ type: 'open', id, career, now: s.clock.time, f: { ...ALL }, ...more }),
  };
}

/** The stand-ins, with chess.com answering for `players`, and a database for two tabs. */
async function browser(
  players: MockPlayer[],
  o: StandInOptions = {},
): Promise<{ s: StandIns; store: Store; one: BrowserTab; two: BrowserTab }> {
  const mock = createMockApi(CHESS_COM, players);
  const s = standIns({ chessCom: (path) => mock(path), now: NOW, ...o });
  const store = await openStore({ indexedDB: new IDBFactory(), IDBKeyRange });
  return { s, store, one: browserTab(s, store, 'tab-one'), two: browserTab(s, store, 'tab-two') };
}

const strips = (t: BrowserTab): { at: number; strip: Strip }[] =>
  t.posted.flatMap(({ at, m }) => (m.type === 'strip' ? [{ at, strip: m.strip }] : []));
const lastStrip = (t: BrowserTab): Strip => strips(t).at(-1)!.strip;
const firstReport = (t: BrowserTab): number => t.posted.find(({ m }) => m.type === 'report')!.at;

describe('a pause one tab sets', () => {
  it('reaches a lookup already running in another tab: once chess.com has blocked this browser, no tab asks it anything', async () => {
    // Once chess.com has blocked this browser, it blocks every request from it.
    let blocked = false;
    const { s, store, one, two } = await browser([
      like300('first-player', (what, m) => {
        if (what === 'month' && m === '2026/10') blocked = true;
        return blocked ? 'blocked' : null;
      }),
      like300('second-player', () => (blocked ? 'blocked' : null)),
    ]);
    one.open([onChessCom('first-player')]);
    two.open([onChessCom('second-player')]);
    await s.clock.runAll();
    const block = s.requests.find((r) => r.url.endsWith('first-player/games/2026/10'))!;
    expect(block.status).toBe(403);
    expect((await pauseOn(store, 'chess.com', block.done!))?.why).toBe('blocked');
    expect(s.requests.filter((r) => r.at >= block.done!).map((r) => r.url)).toEqual([]);
    // The other tab says why it stopped, and when to try again.
    expect(lastStrip(two)).toMatchObject({
      phase: 'trouble',
      title: 'chess.com has stopped serving this browser for now',
    });
    expect(lastStrip(two).note).toMatch(/Try again in about an hour\.$/);
    expect(s.most).toBe(1);
  });

  it('after a round of 429s in one tab reaches a lookup running in another, which does not start a round of its own', async () => {
    let busy = false;
    const { s, store, one, two } = await browser([
      like300('first-player', (what, m) => {
        if (what === 'month' && m === '2026/10') busy = true;
        return busy ? 429 : null;
      }),
      like300('second-player', () => (busy ? 429 : null)),
    ]);
    one.open([onChessCom('first-player')]);
    two.open([onChessCom('second-player')]);
    await s.clock.runAll();
    const limited = s.requests.filter((r) => r.status === 429);
    // Five answers of 429, from 2 to 16 seconds apart, all to one request of one tab.
    expect(new Set(limited.map((r) => r.url)).size).toBe(1);
    expect(limited).toHaveLength(5);
    const last = limited.at(-1)!;
    expect((await pauseOn(store, 'chess.com', last.done!))?.why).toBe('slow-down');
    expect(s.requests.filter((r) => r.at >= last.done!).map((r) => r.url)).toEqual([]);
    expect(lastStrip(two)).toMatchObject({
      phase: 'trouble',
      title: 'chess.com asked this browser to slow down',
    });
  });

  it('is waited out by a tab whose lookup starts after it, which says so at once and asks nothing', async () => {
    const { s, one, two } = await browser([
      like300('first-player', (what) => (what === 'month' ? 403 : null)),
      like300('second-player'),
    ]);
    one.open([onChessCom('first-player')]);
    await s.clock.runAll();
    const asked = s.requests.length;
    two.open([onChessCom('second-player')]);
    await s.clock.runAll();
    expect(s.requests).toHaveLength(asked);
    expect(lastStrip(two)).toMatchObject({
      phase: 'trouble',
      title: "chess.com refused this browser's requests",
    });
    expect(strips(two).map(({ strip }) => strip.line)).not.toContain('Asking chess.com for the games…');
  });
});

describe('two tabs loading two accounts on one site', () => {
  it('take turns, a month each, so that neither waits for the whole of the other’s download, and never ask at once', async () => {
    const { s, one, two } = await browser([like300('first-player'), like300('second-player')]);
    one.open([onChessCom('first-player')]);
    two.open([onChessCom('second-player')]);
    await s.clock.runAll();
    const of = (who: string) => s.requests.filter((r) => r.url.includes(`/${who}`));
    expect(of('first-player')).toHaveLength(14);
    expect(of('second-player')).toHaveLength(14);
    // Tab two's first request comes long before tab one's last.
    expect(of('second-player')[0].at).toBeLessThan(of('first-player')[4].at);
    expect(s.most).toBe(1);
    for (const t of [one, two])
      expect(lastStrip(t)).toMatchObject({ phase: 'done', title: 'All 12 months are in' });
  });

  it('give the second tab its first report within three seconds while the first loads a long career, and say meanwhile that it waits its turn', async () => {
    // Each answer takes 300 ms: the 3,000-game career alone is 53 requests, 16 seconds.
    const { s, one, two } = await browser([...mockPlayers(CHESS_COM), like300('second-player')], {
      latency: 300,
    });
    one.open([onChessCom('synthetic-player-3000-games')]);
    two.open([onChessCom('second-player')]);
    await s.clock.runAll();
    expect(firstReport(two) - NOW).toBeLessThan(3000);
    const said = strips(two).filter(({ at }) => at < firstReport(two));
    expect(said.map(({ strip }) => strip.note)).toContain(
      'Another tab is asking chess.com, so this one waits its turn.',
    );
    // While it waited, it did not say it was asking.
    for (const { strip } of said)
      if (strip.note.startsWith('Another tab'))
        expect(strip.line).not.toBe('Asking chess.com for the games…');
    expect(said.map(({ strip }) => strip.line)).toContain('Waiting for a turn to ask chess.com…');
    expect(s.most).toBe(1);
  });
});

describe('two tabs on Lichess', () => {
  /** The stand-in for Lichess, with a 300-game career of its own beside the development accounts. */
  async function lichess(
    o: StandInOptions = {},
  ): Promise<{ s: StandIns; store: Store; one: BrowserTab; two: BrowserTab }> {
    const plain: LichessPlayer = {
      id: 'synthetic-lichess-plain',
      username: 'Synthetic-Lichess-Plain',
      career: careerOf(FIXTURES[300].spec),
    };
    const mock = createMockLichess(LICHESS_SITE, [plain, ...lichessPlayers()], { now: NOW });
    const s = standIns({ lichess: (r) => mock(r), now: NOW, ...o });
    const store = await openStore({ indexedDB: new IDBFactory(), IDBKeyRange });
    return { s, store, one: browserTab(s, store, 'tab-one'), two: browserTab(s, store, 'tab-two') };
  }

  it.each([
    // One 429, and the other tab loads once the minute is over.
    ['synthetic-lichess-limited-once', 1, { phase: 'done' }],
    // A 429 to every request: asked again once, a minute later, and then Lichess is paused for every
    // tab, and the other tab says why.
    [
      'synthetic-lichess-rate-limited',
      2,
      { phase: 'trouble', title: 'Lichess asked this browser to slow down' },
    ],
  ])(
    'keep Lichess’s minute after a 429 in one tab: the other tab, waiting for its turn, asks nothing within it (%s)',
    async (limitedOne, times, after) => {
      const { s, one, two } = await lichess();
      one.open([onLichess(limitedOne)]);
      two.open([onLichess('synthetic-lichess-800-games')]);
      await s.clock.runAll();
      const limited = s.requests.filter((r) => r.status === 429);
      expect(limited).toHaveLength(times);
      for (const r of limited) {
        const soon = s.requests.filter((x) => x.at >= r.done! && x.at - r.done! < 60_000);
        expect(soon.map((x) => `+${x.at - r.done!}ms ${x.url}`)).toEqual([]);
      }
      expect(lastStrip(two)).toMatchObject(after);
      expect(s.most).toBe(1);
    },
  );

  it('take turns between two months of a long download: the second tab does not wait for the whole of the first’s', async () => {
    // Lichess's pace for a visitor who has not signed in: 25 games a second, so the 800-game career
    // alone takes 32 seconds.
    const { s, one, two } = await lichess({ piece: 'line', every: 40 });
    one.open([onLichess('synthetic-lichess-800-games')]);
    await s.clock.advance(1000);
    two.open([onLichess('synthetic-lichess-plain')]);
    await s.clock.runAll();
    const exports = (who: string) => s.requests.filter((r) => r.url.includes(`/api/games/user/${who}`));
    const ofOne = exports('synthetic-lichess-800-games');
    const ofTwo = exports('synthetic-lichess-plain');
    // Tab one gave its turn up at a month's end, some five seconds in, and asked for the rest later.
    expect(ofOne.length).toBeGreaterThan(1);
    expect(ofTwo[0].at - ofOne[0].at).toBeLessThan(10_000);
    expect(ofOne.at(-1)!.done! - ofTwo[0].at).toBeGreaterThan(10_000);
    expect(s.most).toBe(1);
    for (const t of [one, two]) expect(lastStrip(t)).toMatchObject({ phase: 'done' });
    // Both have every game, as each would have had with Lichess to itself.
    const alone = await lichess({ piece: 'line', every: 40 });
    alone.one.open([onLichess('synthetic-lichess-800-games')]);
    await alone.s.clock.runAll();
    alone.two.open([onLichess('synthetic-lichess-plain')]);
    await alone.s.clock.runAll();
    expect(alone.s.requests.filter((r) => r.url.includes('/api/games/user/'))).toHaveLength(2);
    const games = (t: BrowserTab): number | undefined =>
      t.posted.flatMap(({ m }) => (m.type === 'report' ? [m.games] : [])).at(-1);
    expect([games(one), games(two)]).toEqual([games(alone.one), games(alone.two)]);
  });
});
