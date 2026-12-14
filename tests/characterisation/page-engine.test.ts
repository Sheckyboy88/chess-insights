// The old page and the new page, side by side: the engine check.
//
// The engine here is a stand-in that speaks UCI and gives every position a fixed, made-up
// score (tests/support/browser.ts). What is compared is everything around it: which losses
// are chosen, which months are asked for again, every line sent to the engine and in what
// order, every progress line, and the result. Stockfish itself runs in the end-to-end tests.
//
// How the engine is started is the one thing that changed on purpose. The last group of
// tests says exactly what changed.

import { describe, expect, it } from 'vitest';
import type { ArchiveGame } from '../../src/core/types.ts';
import { mockPlayers } from '../../src/fixtures/dev-server.ts';
import { createMockApi, type MockResponse } from '../../src/fixtures/mock-api.ts';
import { API, json } from '../support/archives.ts';
import { newProfile, type EngineMode } from '../support/browser.ts';
import { openNew, openOld, Twin, ui, SITE, type Side, type Visit } from '../support/twin.ts';

const U300 = 'synthetic-player-300-games';
const U3000 = 'synthetic-player-3000-games';
const AWKWARD = 'synthetic-awkward-archive-1';
const STOPPED = 'Engine check stopped. ';
const OWN_COPY = `${SITE}engine/stockfish-18-lite-single.js`;

const loaded = async (user = U300, visit: Visit = {}): Promise<Twin> => {
  const t = await Twin.open({ url: `${SITE}?u=${user}`, ...visit });
  await t.finish();
  return t;
};
/** Choose how many losses and press the button. */
const run = async (t: Twin, losses: 5 | 10 | 20 | null = 5): Promise<void> => {
  if (losses) await t.act(`choosing ${losses} losses`, (s) => ui.choose(s, '#eng-n', String(losses)));
  await t.act('pressing the engine button', (s) => ui.click(s, '#eng-go'));
};
const engineText = (t: Twin): string => t.text('#eng');
const games = (s: Side): string[] =>
  [...s.doc.querySelectorAll('.eg .top b')].map((b) => b.textContent ?? '');
/** The requests a page made after the first `from`, as paths under the player. */
const since = (t: Twin, from: number, user = U300): string[] =>
  t.old.net.log.slice(from).map((r) => r.url.replace(`${API}/player/${user}`, ''));

describe('the engine check', () => {
  it('checks the last five losses: the same words to the engine, the same progress, the same result', async () => {
    const t = await loaded();
    expect(t.text('#c-eng h3')).toBe('Where your losses turn: engine check');
    const before = t.old.net.log.length;
    await run(t, 5);
    expect(engineText(t)).toBe('Downloading the engine (7 MB, first time only)…');
    // The button is gone while the check runs, so it cannot be pressed twice.
    expect(t.has('#eng-go')).toBe(false);
    await t.finish();

    expect(t.old.engine.started).toEqual([OWN_COPY]);
    expect(t.neu.engine.started).toEqual([OWN_COPY]);
    // The months the five losses were played in are asked for again, newest first, one at a time.
    const again = since(t, before);
    expect(again.length).toBeGreaterThan(0);
    expect(again.every((p) => /^\/games\/2026\/\d\d$/.test(p))).toBe(true);
    expect([...again].sort().reverse()).toEqual(again);
    // What the engine heard: one new game for each loss, and a position and a "go" for every move.
    const heard = t.old.engine.heard;
    expect(heard.slice(0, 2)).toEqual(['uci', 'isready']);
    expect(heard.filter((l) => l === 'ucinewgame')).toHaveLength(5);
    expect(heard.filter((l) => l.startsWith('go'))).toEqual(
      heard.filter((l) => l.startsWith('position')).map(() => 'go depth 12 movetime 400'),
    );
    expect(heard[3]).toBe('position startpos');
    expect(heard.filter((l) => l.startsWith('position')).length).toBeGreaterThan(5 * 17);
    // Progress was written as it went, and then the result.
    const progress = t.old.writes.filter((w) => w.where === 'eng').map((w) => w.html);
    expect(progress[0]).toContain('Downloading the engine');
    expect(progress[1]).toContain('Fetching the games…');
    expect(progress.filter((h) => h.includes('Analyzing game 3 of 5')).length).toBeGreaterThan(1);
    // The stand-in engine's scores swing wildly, so its games are full of "blunders".
    expect(t.text('#eng .facts li')).toMatch(/^\d+\.\dblunders per game \(\d+ in 5 losses\)$/);
    expect(t.old.doc.querySelectorAll('.eg')).toHaveLength(5);
    expect(t.old.doc.querySelector<HTMLSelectElement>('#eng-n')!.value).toBe('5');
    expect(t.text('#eng-go')).toBe('Run again');
    expect(t.compared).toBeGreaterThan(300);
    await t.close();
  });

  it('runs again with twenty, with the engine already loaded', async () => {
    const t = await loaded();
    await run(t, 5);
    await t.finish();
    const heard = t.old.engine.heard.length;
    const written = t.old.writes.length;
    await run(t, 20);
    // The engine is there already, so the first line is replaced by the second at once.
    expect(t.old.writes.slice(written).map((w) => w.html.replace(/<[^>]+>/g, ''))).toEqual([
      'Starting the engine…',
      'Fetching the games…',
    ]);
    await t.finish();
    expect(t.old.engine.started).toHaveLength(1);
    expect(t.old.engine.heard.slice(heard).filter((l) => l === 'ucinewgame')).toHaveLength(20);
    expect(t.text('#eng .facts li')).toMatch(/in 20 losses\)$/);
    expect(t.old.doc.querySelector<HTMLSelectElement>('#eng-n')!.value).toBe('20');
    await t.close();
  });

  it('checks ten when nothing is chosen', async () => {
    const t = await loaded();
    await run(t, null);
    await t.finish();
    expect(t.text('#eng .facts li')).toMatch(/in 10 losses\)$/);
    await t.close();
  });

  it('checks the losses of the selection on the page: a game type, a time control, rated games only', async () => {
    const t = await loaded(U3000);
    await t.act('choosing rapid', (s) => ui.click(s, '[data-cls="rapid"]'));
    await t.act('choosing 10 minutes', (s) => ui.choose(s, '#f-tc', '600'));
    await t.act('rated only', (s) => ui.check(s, '#f-rated', true));
    await t.act('the last 12 months', (s) => ui.choose(s, '#f-per', '12m'));
    const before = t.old.net.log.length;
    await run(t, 5);
    await t.finish();
    expect(t.old.doc.querySelectorAll('.eg')).toHaveLength(5);
    expect(since(t, before, U3000).every((p) => /^\/games\/202[56]\/\d\d$/.test(p))).toBe(true);
    await t.close();
  });

  it('checks daily games too, and leaves them out of the clock table', async () => {
    const t = await loaded(U3000);
    await t.act('choosing daily', (s) => ui.click(s, '[data-cls="daily"]'));
    await run(t, 5);
    await t.finish();
    expect(t.old.doc.querySelectorAll('.eg').length).toBeGreaterThan(0);
    expect(t.has('#eng .srow')).toBe(false);
    await t.close();
  });

  it('says so when the selection has no loss long enough', async () => {
    const t = await loaded(AWKWARD);
    // One game was played at this control, and the player won it.
    await t.act('choosing a control with no loss', (s) => ui.choose(s, '#f-tc', '60'));
    expect(t.text('#c-eng h3')).toBe('Engine check');
    expect(t.text('#c-eng .empty')).toBe('No losses with at least 8 moves in this selection.');
    expect(t.has('#eng-go')).toBe(false);
    await t.close();
  });
});

describe('the engine check on the archive written to be awkward', () => {
  it('reads games with no clocks, odd openings and odd endings', async () => {
    const t = await loaded(AWKWARD);
    await t.act('choosing 5 minutes', (s) => ui.choose(s, '#f-tc', '300'));
    await run(t, 20);
    await t.finish();
    expect(t.text('#eng .facts li')).toMatch(/in \d+ losses\)$/);
    // The loss whose opening name is written in HTML is shown as text.
    expect(t.old.doc.querySelector('#eng')!.innerHTML).toContain('&lt;');
    expect(t.has('#eng script')).toBe(false);
    await t.close();
  });

  it('stops on a loss with no opponent in the archive, as it always has', async () => {
    const t = await loaded(AWKWARD);
    await run(t, 20);
    await t.finish();
    expect(engineText(t)).toBe(`${STOPPED}Cannot read properties of undefined (reading 'username')Try again`);
    await t.close();
  });

  it('checks its two daily losses, a month at a time, newest first', async () => {
    const t = await loaded(AWKWARD);
    await t.act('choosing daily', (s) => ui.click(s, '[data-cls="daily"]'));
    const before = t.old.net.log.length;
    await run(t, null);
    await t.finish();
    expect(since(t, before, AWKWARD)).toEqual(['/games/2026/12', '/games/2026/11']);
    expect(t.text('#eng .facts li')).toMatch(/in 2 losses\)$/);
    await t.close();
  });
});

describe('the months the engine check asks for again', () => {
  const api = createMockApi(API, mockPlayers(API));
  /** A month as the API gives it, with its games changed. */
  const month = (path: string, change: (games: ArchiveGame[]) => unknown): MockResponse => {
    const body = JSON.parse((api(path) as MockResponse).body) as { games: ArchiveGame[] };
    return json({ ...body, games: change(body.games) });
  };
  /** Every month answers this the second time it is asked for, which is when the engine check asks. */
  const second = (
    answer: (path: string, attempt: number) => MockResponse | 'network' | undefined,
  ): Visit => ({
    net: {
      latency: () => 20,
      respond: (path, attempt) =>
        attempt >= 2 && /\/games\/\d{4}\/\d\d$/.test(path) ? answer(path, attempt) : undefined,
    },
  });
  const checked = async (visit: Visit): Promise<Twin> => {
    const t = await loaded(U300, visit);
    await run(t, 5);
    await t.finish();
    return t;
  };

  it.each([
    ['is gone', (): MockResponse => json({}, 404), 'Not found'],
    ['is refused', (): MockResponse => json({}, 403), 'HTTP 403'],
    ['holds nothing', (): MockResponse => json({}), "Couldn't read the moves of these games."],
    ['holds no games', (): MockResponse => json({ games: [] }), "Couldn't read the moves of these games."],
    ['is null', (): MockResponse => json(null), "Cannot read properties of null (reading 'games')"],
    [
      'holds games that are not a list',
      (): MockResponse => json({ games: 5 }),
      '(j.games || []).map is not a function',
    ],
  ])('stop the check when a month %s', async (_what, answer, message) => {
    const t = await checked(second(answer));
    expect(engineText(t)).toBe(`${STOPPED}${message}Try again`);
    await t.close();
  });

  it('stop the check after five attempts when the connection is gone', async () => {
    const t = await loaded(
      U300,
      second(() => 'network'),
    );
    const before = t.old.net.log.length;
    await run(t, 5);
    const took = await t.finish();
    expect(engineText(t)).toBe(`${STOPPED}Network errorTry again`);
    expect(t.old.net.log.length - before).toBe(5);
    // The engine takes 35 ms to start here. Then five attempts of 20 ms with the waits between.
    expect(took).toBe(35 + 5 * 20 + 700 + 1400 + 2800 + 5600);
    await t.close();
  });

  it('wait and ask again when chess.com says to slow down', async () => {
    const t = await checked(second((_path, attempt) => (attempt <= 3 ? json({}, 429) : undefined)));
    expect(t.old.doc.querySelectorAll('.eg')).toHaveLength(5);
    await t.close();
  });

  it('check ten losses after "Try again", whatever number was chosen, as it always has', async () => {
    // The card that reports a failure has no "Losses to check" control, so the page falls back
    // on ten. Recorded in the roadmap. Here five were chosen, and every month is missing the
    // first time the check asks for it.
    const t = await checked(second((_path, attempt) => (attempt === 2 ? json({}, 404) : undefined)));
    expect(engineText(t)).toBe(`${STOPPED}Not foundTry again`);
    // Ten losses can lie in more months than five did, and each of those stops the check once.
    for (let i = 0; i < 6 && engineText(t).endsWith('Try again'); i++) {
      await t.act('pressing "Try again"', (s) => ui.click(s, '#eng-go'));
      await t.finish();
    }
    expect(t.text('#eng .facts li')).toMatch(/in 10 losses\)$/);
    expect(t.old.doc.querySelectorAll('.eg')).toHaveLength(10);
    await t.close();
  });

  it.each([
    ['their moves', (g: ArchiveGame): ArchiveGame => ({ ...g, pgn: undefined })],
    ['their compact moves', (g: ArchiveGame): ArchiveGame => ({ ...g, tcn: undefined })],
    ['their address', (g: ArchiveGame): ArchiveGame => ({ ...g, url: undefined })],
    ['moves that are not chess', (g: ArchiveGame): ArchiveGame => ({ ...g, pgn: '1. Zz9 Qq0 2. hello *' })],
    ['compact moves that are not moves', (g: ArchiveGame): ArchiveGame => ({ ...g, tcn: '!!??~~' })],
    ['compact moves cut short', (g: ArchiveGame): ArchiveGame => ({ ...g, tcn: (g.tcn ?? '').slice(0, 10) })],
  ])('leave out every game that has lost %s, and stop when none is left', async (_what, spoil) => {
    const t = await checked(second((path) => month(path, (gs) => gs.map(spoil))));
    expect(engineText(t)).toBe(`${STOPPED}Couldn't read the moves of these games.Try again`);
    await t.close();
  });

  it('leave out a game whose compact moves belong to another game', async () => {
    // Every game gets the compact moves of the game after it.
    const t = await checked(
      second((path) => month(path, (gs) => gs.map((g, i) => ({ ...g, tcn: gs[(i + 1) % gs.length].tcn })))),
    );
    expect(engineText(t)).toBe(`${STOPPED}Couldn't read the moves of these games.Try again`);
    await t.close();
  });

  it('check the games that can still be read when some cannot', async () => {
    const whole = await checked({ net: { latency: () => 20 } });
    const all = games(whole.old);
    expect(all).toHaveLength(5);
    await whole.close();
    // Every other game of each month has lost its moves.
    const t = await checked(
      second((path) => month(path, (gs) => gs.map((g, i) => (i % 2 ? g : { ...g, pgn: undefined })))),
    );
    const left = games(t.old);
    expect(left.length).toBeGreaterThan(0);
    expect(left.length).toBeLessThan(5);
    expect(all).toEqual(expect.arrayContaining(left));
    expect(t.text('#eng .facts li')).toContain(`in ${left.length} losses)`);
    await t.close();
  });

  it('show an opponent as the archive names them now, with a name and a rating that are not what they were', async () => {
    const odd = (g: ArchiveGame): ArchiveGame => ({
      ...g,
      white: { ...g.white, username: '<i>White</i>', rating: 'high' as unknown as number },
      black: { ...g.black, username: 'B&B', rating: undefined },
    });
    // The player's own name has changed too, so the page cannot tell which side they were on
    // from this answer. It uses the colour it worked out when the games were first loaded.
    const t = await checked(second((path) => month(path, (gs) => gs.map(odd))));
    const html = t.old.doc.querySelector('#eng')!.innerHTML;
    expect(html).toMatch(/<b>vs (&lt;i&gt;White&lt;\/i&gt;|B&amp;B)<\/b> \(\?\)/);
    await t.close();
  });

  it('stop on a game that has lost its opponent, as it always has', async () => {
    const t = await checked(
      second((path) => month(path, (gs) => gs.map((g) => ({ ...g, white: undefined, black: undefined })))),
    );
    expect(engineText(t)).toBe(`${STOPPED}Cannot read properties of undefined (reading 'username')Try again`);
    await t.close();
  });
});

describe('doing something else while the engine check runs', () => {
  /** Let time pass until the engine card says this. */
  const until = async (t: Twin, text: RegExp): Promise<void> => {
    for (let i = 0; i < 5000 && !text.test(engineText(t)); i++) await t.wait(3);
    expect(engineText(t)).toMatch(text);
  };

  it('paints the result into the card of the new selection when the filters change, as it always has', async () => {
    const t = await loaded();
    await run(t, 5);
    await until(t, /^Analyzing game 2 of 5/);
    await t.act('choosing rapid', (s) => ui.click(s, '[data-cls="rapid"]'));
    // The card was drawn again, and waits to be started.
    expect(t.text('#eng-go')).toBe('Run engine check');
    await t.finish();
    // The losses of all game types, shown under a selection of rapid games. Recorded in the roadmap.
    expect(t.old.doc.querySelector('[data-cls="rapid"]')!.getAttribute('aria-checked')).toBe('true');
    expect(t.old.doc.querySelectorAll('.eg')).toHaveLength(5);
    await t.close();
  });

  it('stops asking for months when another name is typed', async () => {
    const t = await loaded(U300, { net: { latency: () => 50 } });
    await run(t, 5);
    // The engine is ready after 35 ms, and the first month is on its way.
    await t.wait(60);
    expect(engineText(t)).toBe('Fetching the games…');
    await t.act('typing another name', (s) => ui.submit(s, AWKWARD));
    expect(engineText(t)).toBe(`${STOPPED}The operation was aborted.Try again`);
    await t.finish();
    expect(t.text('#who h2')).toBe(`NM${AWKWARD}`);
    expect(t.text('#eng-go')).toBe('Run engine check');
    await t.close();
  });

  it("paints one player's losses into the next player's report when the next arrives first, as it always has", async () => {
    const t = await loaded();
    await run(t, 5);
    await until(t, /^Analyzing game 1 of 5/);
    await t.act('typing another name', (s) => ui.submit(s, AWKWARD));
    await t.finish();
    // Recorded in the roadmap.
    expect(t.text('#who h2')).toBe(`NM${AWKWARD}`);
    expect(t.old.doc.querySelectorAll('.eg')).toHaveLength(5);
    await t.close();
  });

  it('does the same when a second check is started while the first runs', async () => {
    // Drawing the card again brings the button back. The two checks then share one engine.
    const t = await loaded();
    await run(t, 5);
    await until(t, /^Analyzing game 2 of 5/);
    await t.act('changing the selection', (s) => ui.click(s, '[data-cls="blitz"]'));
    await run(t, 5);
    await t.finish();
    await t.close();
  });
});

describe('an engine that will not start', () => {
  it('says the engine took too long after 135 seconds, on both pages', async () => {
    const t = await loaded(U300, { engine: 'silent' });
    await run(t, 5);
    const took = await t.finish();
    expect(took).toBe(135_000);
    expect(engineText(t)).toBe(`${STOPPED}The engine took too long to load.Try again`);
    // The old page spent the time on two copies. The new page spends it on one.
    expect(t.old.engine.started).toEqual([OWN_COPY, expect.stringMatching(/^blob:/)]);
    expect(t.neu.engine.started).toEqual([OWN_COPY]);
    await t.act('pressing "Try again"', (s) => ui.click(s, '#eng-go'));
    expect(engineText(t)).toBe('Downloading the engine (7 MB, first time only)…');
    expect(await t.finish()).toBe(135_000);
    await t.close();
  });

  it('says what the browser said when a worker cannot be made at all', async () => {
    const t = await loaded(U300, { engine: 'throws' });
    await run(t, 5);
    await t.finish();
    expect(engineText(t)).toBe(`${STOPPED}The operation is insecure.Try again`);
    await t.close();
  });

  // From here on the two pages differ, on purpose. The old page kept a second copy of the
  // engine on a CDN (unpkg.com) and turned to it when its own copy failed. The new page
  // serves its own copy only: nothing on the site is fetched from anywhere but the site
  // and chess.com.
  const solo = async (open: typeof openOld, engine: EngineMode): Promise<Side> => {
    const side = open({ url: `${SITE}?u=${U300}`, engine }, newProfile());
    await side.clock.runAll();
    return side;
  };
  const press = async (side: Side): Promise<number> => {
    const from = side.clock.time;
    ui.click(side, '#eng-go');
    await side.clock.runAll();
    return side.clock.time - from;
  };
  const card = (side: Side): string => side.doc.querySelector('#eng')!.innerHTML;

  it('changed on purpose: when its own copy fails to start, the new page says so, and the old page tried a CDN first', async () => {
    const old = await solo(openOld, 'error');
    const neu = await solo(openNew, 'error');
    // Each copy fails 10 ms after it is started.
    expect(await press(old)).toBe(20);
    expect(await press(neu)).toBe(10);
    expect(old.engine.started).toEqual([OWN_COPY, expect.stringMatching(/^blob:/)]);
    expect(neu.engine.started).toEqual([OWN_COPY]);
    // Both end with the same words.
    expect(card(neu)).toBe(card(old));
    expect(neu.doc.querySelector('#eng')!.textContent).toBe(
      `${STOPPED}The engine could not start in this browser.Try again`,
    );
  });

  it('changed on purpose: where the CDN copy would have worked, the new page needs "Try again"', async () => {
    const old = await solo(openOld, 'first-fails');
    const neu = await solo(openNew, 'first-fails');
    await press(old);
    await press(neu);
    // The old page went on to its second copy and finished the check: ten losses, as nothing was chosen.
    expect(old.engine.started).toEqual([OWN_COPY, expect.stringMatching(/^blob:/)]);
    expect(games(old)).toHaveLength(10);
    // The new page stopped.
    expect(neu.engine.started).toEqual([OWN_COPY]);
    expect(neu.doc.querySelector('#eng')!.textContent).toBe(
      `${STOPPED}The engine could not start in this browser.Try again`,
    );
    // Asked again, it starts its own copy again and gives the result the old page gave.
    await press(neu);
    expect(neu.engine.started).toEqual([OWN_COPY, OWN_COPY]);
    expect(card(neu)).toBe(card(old));
    expect(neu.net.log.map((r) => r.url)).toEqual(old.net.log.map((r) => r.url));
  });
});
