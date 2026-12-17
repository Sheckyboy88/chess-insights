// The old page and the new page, side by side: the engine check.
//
// The engine here is a stand-in that speaks UCI and gives every position a fixed, made-up
// score (tests/support/browser.ts). What is compared is everything around it, once both pages
// have finished: which losses are chosen, every line sent to the engine and in what order, every
// line of progress, and the result.
//
// Three things changed on purpose. How the engine is started: the last group of tests says
// exactly what changed. Where the moves come from: the old page asked chess.com again for the
// month of every loss it checked, and the new page reads the moves of each loss from what it
// loaded (step 3), so it asks for nothing, says "Reading the games…" where the old page said
// "Fetching the games…", and a month that has changed or gone since cannot stop its check. And
// where a check writes: the old page wrote into whatever card was on the page, and the new page
// writes only into the card the check was started in, and only while the report around it is the
// one it was started on ("doing something else while the engine check runs").

import { describe, expect, it } from 'vitest';
import type { ArchiveGame } from '../../src/core/types.ts';
import { mockPlayers } from '../../src/fixtures/dev-server.ts';
import { createMockApi, type MockResponse } from '../../src/fixtures/mock-api.ts';
import { API, json } from '../support/archives.ts';
import { newProfile } from '../support/browser.ts';
import {
  openNew,
  openOld,
  snapshot,
  textOf,
  Twin,
  ui,
  SITE,
  type LeaveOut,
  type Side,
  type Visit,
} from '../support/twin.ts';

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
/** Choose how many losses and press the button. The check that follows is compared once both have finished. */
const run = async (t: Twin, losses: 5 | 10 | 20 | null = 5): Promise<void> => {
  if (losses) await t.act(`choosing ${losses} losses`, (s) => ui.choose(s, '#eng-n', String(losses)));
  await t.both('pressing the engine button', (s) => ui.click(s, '#eng-go'));
};
const engineText = (t: Twin): string => t.text('#eng');
const games = (s: Side): string[] =>
  [...s.doc.querySelectorAll('.eg .top b')].map((b) => b.textContent ?? '');
/** Each loss on the card, as the card writes it. */
const losses = (s: Side): string[] => [...s.doc.querySelectorAll('#eng .eg')].map((e) => e.outerHTML);
/** What the engine was told after its first `from` lines, a game at a time: each game from its "ucinewgame". */
const told = (s: Side, from: number): string[][] => {
  const out: string[][] = [];
  for (const line of s.engine.heard.slice(from)) {
    if (line === 'ucinewgame') out.push([]);
    else out.at(-1)?.push(line);
  }
  return out;
};
/** The requests the old page made after its first `from`, as paths under the player. */
const since = (t: Twin, from: number, user = U300): string[] =>
  t.old.net.log.slice(from).map((r) => r.url.replace(`https://api.chess.com/pub/player/${user}`, ''));
/** What a page wrote into the engine check's box after its first `from` writes, as text. */
const phases = (s: Side, from = 0): string[] =>
  s.writes
    .slice(from)
    .filter((w) => w.where === 'eng')
    .map((w) => w.html.replace(/<[^>]+>/g, ''));

describe('the engine check', () => {
  it('checks the last five losses: the same words to the engine, the same progress but for where the moves come from, and the same result', async () => {
    const t = await loaded();
    expect(t.text('#c-eng h3')).toBe('Where your losses turn: engine check');
    const before = { old: t.old.net.log.length, neu: t.neu.net.log.length };
    await run(t, 5);
    for (const side of [t.old, t.neu]) {
      expect(textOf(side, '#eng'), side.kind).toBe('Downloading the engine (7 MB, first time only)…');
      // The button is gone while the check runs, so it cannot be pressed twice.
      expect(side.doc.querySelector('#eng-go'), side.kind).toBeNull();
    }
    await t.finish();

    expect(t.old.engine.started).toEqual([OWN_COPY]);
    expect(t.neu.engine.started).toEqual([OWN_COPY]);
    // The old page asked again for the months the five losses were played in, newest first, one at a time.
    const again = since(t, before.old);
    expect(again.length).toBeGreaterThan(0);
    expect(again.every((p) => /^\/games\/2026\/\d\d$/.test(p))).toBe(true);
    expect([...again].sort().reverse()).toEqual(again);
    // The new page read their moves from what it had loaded, and asked for nothing.
    expect(t.neu.net.log).toHaveLength(before.neu);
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
    const progress = phases(t.old);
    expect(progress[0]).toContain('Downloading the engine');
    expect(progress[1]).toContain('Fetching the games…');
    expect(progress.filter((h) => h.includes('Analyzing game 3 of 5')).length).toBeGreaterThan(1);
    // The new page wrote every line the old page wrote, in the same order, but the one that says
    // where the moves come from: it reads them from what it loaded, and asks for nothing.
    expect(phases(t.neu)).toEqual(
      progress.map((h) => (h === 'Fetching the games…' ? 'Reading the games…' : h)),
    );
    expect(progress.filter((h) => h === 'Fetching the games…')).toHaveLength(1);
    // The stand-in engine's scores swing wildly, so its games are full of "blunders".
    expect(t.text('#eng .facts li')).toMatch(/^\d+\.\dblunders per game \(\d+ in 5 losses\)$/);
    expect(t.old.doc.querySelectorAll('.eg')).toHaveLength(5);
    expect(t.old.doc.querySelector<HTMLSelectElement>('#eng-n')!.value).toBe('5');
    expect(t.text('#eng-go')).toBe('Run again');
    await t.close();
  });

  it('runs again with twenty, with the engine already loaded', async () => {
    const t = await loaded();
    await run(t, 5);
    await t.finish();
    const heard = t.old.engine.heard.length;
    const written = { old: t.old.writes.length, neu: t.neu.writes.length };
    await run(t, 20);
    // The engine is there already, so the first line is replaced by the second at once.
    expect(phases(t.old, written.old)).toEqual(['Starting the engine…', 'Fetching the games…']);
    expect(phases(t.neu, written.neu)).toEqual(['Starting the engine…', 'Reading the games…']);
    await t.finish();
    expect(t.old.engine.started).toHaveLength(1);
    expect(t.neu.engine.started).toHaveLength(1);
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
    const before = { old: t.old.net.log.length, neu: t.neu.net.log.length };
    await run(t, 5);
    await t.finish();
    expect(t.old.doc.querySelectorAll('.eg')).toHaveLength(5);
    expect(since(t, before.old, U3000).every((p) => /^\/games\/202[56]\/\d\d$/.test(p))).toBe(true);
    expect(t.neu.net.log).toHaveLength(before.neu);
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
    const heard = { old: t.old.engine.heard.length, neu: t.neu.engine.heard.length };
    await run(t, 20);
    // The archive gives one of these twenty losses no address. The old page asked for its month
    // again, could not find it there without one, and checked the other nineteen. The new page
    // reads the moves of each loss from what it loaded, so it checks all twenty.
    const noAddress: LeaveOut = {
      engine:
        'The new page also checks the loss that has no address, which the old page could not find again.',
      heard: 'The new page tells the engine about that loss too.',
    };
    await t.finish('once both have finished', noAddress);
    expect(t.text('#eng .facts li')).toMatch(/in 19 losses\)$/);
    expect(textOf(t.neu, '#eng .facts li')).toMatch(/in 20 losses\)$/);
    // Every loss the old page checked, the new page checked too, and says the same about it.
    const extra = losses(t.neu).filter((l) => !losses(t.old).includes(l));
    expect(extra).toHaveLength(1);
    expect(extra[0]).not.toContain('Open game');
    expect(losses(t.neu).filter((l) => l !== extra[0])).toEqual(losses(t.old));
    // And told the engine the same about each of them, in the same order.
    const at = losses(t.neu).indexOf(extra[0]);
    expect(told(t.neu, heard.neu).filter((_, i) => i !== at)).toEqual(told(t.old, heard.old));
    // The loss whose opening name is written in HTML is shown as text.
    for (const side of [t.old, t.neu]) {
      expect(side.doc.querySelector('#eng')!.innerHTML, side.kind).toContain('&lt;');
      expect(side.doc.querySelector('#eng script'), side.kind).toBeNull();
    }
    await t.close({ leaveOut: noAddress });
  });

  it('checks a loss with no opponent in the archive, where the old page stopped the whole check', async () => {
    // A defect of the old page, listed in the roadmap: it read each loss's opponent from the month
    // it asked for again, and stopped on the one that had none. The new page keeps the opponent
    // with the game when it loads it.
    const t = await loaded(AWKWARD);
    const heard = { old: t.old.engine.heard.length, neu: t.neu.engine.heard.length };
    await run(t, 20);
    const fixed: LeaveOut = {
      engine:
        'The old page stopped the check on a loss with no opponent. The new page checks that loss with the rest.',
      heard:
        'The new page also tells the engine about the loss that has no address, which the old page could not find again.',
    };
    await t.finish('once both have finished', fixed);
    expect(engineText(t)).toBe(`${STOPPED}Cannot read properties of undefined (reading 'username')Try again`);
    expect(textOf(t.neu, '#eng .facts li')).toMatch(/in 20 losses\)$/);
    // The loss with no opponent, with no name and no rating to show.
    expect(games(t.neu)).toContain('vs ');
    expect(textOf(t.neu, '#eng')).toContain('vs  (?) · Nov 17, 2026 · White');
    // The old page stopped only to draw the result. It had told the engine what the new page told
    // it, about every loss but the one with no address.
    const noAddress = [...t.neu.doc.querySelectorAll('#eng .eg')]
      .map((e, i) => (e.querySelector('a') ? -1 : i))
      .filter((i) => i >= 0);
    expect(noAddress).toHaveLength(1);
    expect(told(t.neu, heard.neu).filter((_, i) => !noAddress.includes(i))).toEqual(told(t.old, heard.old));
    await t.close({ leaveOut: fixed });
  });

  it('checks its two daily losses, which the old page asked for again a month at a time, newest first', async () => {
    const t = await loaded(AWKWARD);
    await t.act('choosing daily', (s) => ui.click(s, '[data-cls="daily"]'));
    const before = { old: t.old.net.log.length, neu: t.neu.net.log.length };
    await run(t, null);
    await t.finish();
    expect(since(t, before.old, AWKWARD)).toEqual(['/games/2026/12', '/games/2026/11']);
    expect(t.neu.net.log).toHaveLength(before.neu);
    expect(t.text('#eng .facts li')).toMatch(/in 2 losses\)$/);
    await t.close();
  });
});

describe('the months the old page asked for again for the engine check, which the new page does not need', () => {
  // The old page asked chess.com again for the month of every loss it checked, and read the
  // moves from that answer. The new page reads them from what it loaded, and asks for nothing.
  // So where a month answers otherwise the second time, the old page's check ends as each test
  // says, and the new page's is the check both pages make when no month has changed. The engine
  // check's box and what the engine was told are left out of the comparison, and the new page's
  // are compared with that check instead. Everything else is compared as everywhere.
  const api = createMockApi(API, mockPlayers(API));
  /** A month as the API gives it, with its games changed. */
  const month = (path: string, change: (games: ArchiveGame[]) => unknown): MockResponse => {
    const body = JSON.parse((api(path) as MockResponse).body) as { games: ArchiveGame[] };
    return json({ ...body, games: change(body.games) });
  };
  /** Every month answers this the second time it is asked for, which is when the old page's engine check asks. */
  const second = (
    answer: (path: string, attempt: number) => MockResponse | 'network' | undefined,
  ): Visit => ({
    net: {
      latency: () => 20,
      respond: (path, attempt) =>
        attempt >= 2 && /\/games\/\d{4}\/\d\d$/.test(path) ? answer(path, attempt) : undefined,
    },
  });
  const notAsked: LeaveOut = {
    engine:
      'The old page\'s check read the months it asked for again, and ended as the test says. The new page asked for nothing, and its check is the one made when no month has changed, checked below (tests/unit/worker/host.test.ts, "the moves of losses, for the engine check", "are the newest losses that pass the filters, newest first, with every move and clock, read from what this browser kept").',
    heard: 'The new page told the engine about the five losses as it had loaded them.',
  };
  /** What a page shows in the engine check's box, and tells the engine, when it checks five losses and no month has changed. */
  let plain: Promise<{ engine: string[]; heard: string[] }> | undefined;
  const unchanged = (): Promise<{ engine: string[]; heard: string[] }> =>
    (plain ??= (async () => {
      const t = await loaded(U300, { net: { latency: () => 20 } });
      await run(t, 5);
      await t.finish();
      const seen = { engine: snapshot(t.old).engine, heard: [...t.old.engine.heard] };
      await t.close();
      return seen;
    })());
  /** Check five losses, with the months answering as `visit` says the second time. */
  const checked = async (visit: Visit, leaveOut: LeaveOut = notAsked): Promise<Twin> => {
    const t = await loaded(U300, visit);
    const before = t.neu.net.log.length;
    await run(t, 5);
    await t.finish('once both have finished', leaveOut);
    expect(t.neu.net.log, 'the new page asks for nothing').toHaveLength(before);
    if (leaveOut === notAsked) {
      const u = await unchanged();
      expect(snapshot(t.neu).engine, "the new page's engine check").toEqual(u.engine);
      expect(t.neu.engine.heard, 'what the new page told the engine').toEqual(u.heard);
    }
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
    await t.close({ leaveOut: notAsked });
  });

  it('stop the check after five attempts when the connection is gone', async () => {
    const t = await loaded(
      U300,
      second(() => 'network'),
    );
    const before = { old: t.old.net.log.length, neu: t.neu.net.log.length };
    await run(t, 5);
    const took = await t.finish('once both have finished', notAsked);
    expect(engineText(t)).toBe(`${STOPPED}Network errorTry again`);
    expect(t.old.net.log.length - before.old).toBe(5);
    // The engine takes 35 ms to start here. Then five attempts of 20 ms with the waits between.
    expect(took).toBe(35 + 5 * 20 + 700 + 1400 + 2800 + 5600);
    // The new page needs no connection to check what it loaded.
    expect(t.neu.net.log).toHaveLength(before.neu);
    const u = await unchanged();
    expect(snapshot(t.neu).engine).toEqual(u.engine);
    expect(t.neu.engine.heard).toEqual(u.heard);
    await t.close({ leaveOut: notAsked });
  });

  it('wait and ask again when chess.com says to slow down', async () => {
    const t = await checked(
      second((_path, attempt) => (attempt <= 3 ? json({}, 429) : undefined)),
      {},
    );
    expect(t.old.doc.querySelectorAll('.eg')).toHaveLength(5);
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
    await t.close({ leaveOut: notAsked });
  });

  it('leave out a game whose compact moves belong to another game', async () => {
    // Every game gets the compact moves of the game after it.
    const t = await checked(
      second((path) => month(path, (gs) => gs.map((g, i) => ({ ...g, tcn: gs[(i + 1) % gs.length].tcn })))),
    );
    expect(engineText(t)).toBe(`${STOPPED}Couldn't read the moves of these games.Try again`);
    await t.close({ leaveOut: notAsked });
  });

  it('check the games that can still be read when some cannot', async () => {
    const whole = await checked({ net: { latency: () => 20 } }, {});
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
    expect(games(t.neu)).toEqual(all);
    await t.close({ leaveOut: notAsked });
  });

  it('show an opponent as the archive names them now, with a name and a rating that are not what they were', async () => {
    const odd = (g: ArchiveGame): ArchiveGame => ({
      ...g,
      white: { ...g.white, username: '<i>White</i>', rating: 'high' as unknown as number },
      black: { ...g.black, username: 'B&B', rating: undefined },
    });
    // The player's own name has changed too, so the old page cannot tell which side they were on
    // from this answer. It uses the colour it worked out when the games were first loaded. The
    // new page names each opponent as the games were loaded.
    const t = await checked(second((path) => month(path, (gs) => gs.map(odd))));
    const html = t.old.doc.querySelector('#eng')!.innerHTML;
    expect(html).toMatch(/<b>vs (&lt;i&gt;White&lt;\/i&gt;|B&amp;B)<\/b> \(\?\)/);
    await t.close({ leaveOut: notAsked });
  });

  it('stop on a game that has lost its opponent, where the new page checks the game as it loaded it', async () => {
    // The old page stopped with its JavaScript engine's words. A defect of the old page: see
    // "checks a loss with no opponent in the archive", above, for the new page's answer to a game
    // that had no opponent when it was loaded.
    const t = await checked(
      second((path) => month(path, (gs) => gs.map((g) => ({ ...g, white: undefined, black: undefined })))),
    );
    expect(engineText(t)).toBe(`${STOPPED}Cannot read properties of undefined (reading 'username')Try again`);
    await t.close({ leaveOut: notAsked });
  });
});

describe('doing something else while the engine check runs', () => {
  /** Let time pass until the old page's engine card says this. */
  const until = async (t: Twin, text: RegExp): Promise<void> => {
    for (let i = 0; i < 5000 && !text.test(engineText(t)); i++) await t.wait(3);
    expect(engineText(t)).toMatch(text);
  };

  // A check belongs to the card it was started in and to the report around it. The old page
  // painted its progress and its result into whatever card was on the page as it went. The new
  // page stops a check once its card has been drawn again or its report replaced, and leaves the
  // card on the page as it was drawn (tests/unit/ui/app-workers.test.ts, "the engine check").

  it("stops the check when the filters change, and leaves the new selection's card waiting to be started, where the old page painted the old selection's losses into it", async () => {
    const fixed: LeaveOut = {
      engine:
        'The old page painted the check of every game type into the card of the rapid games. The new page stopped the check when its card was drawn again, and the card of the rapid games waits to be started.',
      heard: "The new page told the engine nothing more once the check's card had gone.",
    };
    const t = await loaded();
    await run(t, 5);
    await until(t, /^Analyzing game 2 of 5/);
    await t.both('choosing rapid', (s) => ui.click(s, '[data-cls="rapid"]'));
    // The card was drawn again, and waits to be started.
    expect(t.text('#eng-go')).toBe('Run engine check');
    expect(textOf(t.neu, '#eng-go')).toBe('Run engine check');
    const drawn = t.neu.doc.querySelector('#eng')!.innerHTML;
    const heard = t.neu.engine.heard.length;
    await t.finish('once both have finished', fixed);
    // The old page: the losses of all game types, shown under a selection of rapid games.
    expect(t.old.doc.querySelector('[data-cls="rapid"]')!.getAttribute('aria-checked')).toBe('true');
    expect(t.old.doc.querySelectorAll('.eg')).toHaveLength(5);
    // The new page: the card of the rapid games, as it was drawn, and once the check's card had
    // gone, nothing more told to the engine.
    expect(t.neu.doc.querySelector('#eng')!.innerHTML).toBe(drawn);
    expect(t.neu.engine.heard).toHaveLength(heard);
    await t.close({ leaveOut: fixed });
  });

  it('stops the check when another name is typed: the old page while it asks for months, the new page, which asks for none, at the loss it has got to', async () => {
    // The old page's check asked for the months of its losses first, and typing a name stopped
    // that. The new page's check asks for nothing, so at the same moment it is already checking
    // the first loss. Typing a name replaces the report it was started on, so it stops after the
    // position the engine is on. Both pages then draw the next report with a card of its own.
    const told: LeaveOut = {
      heard:
        "The new page's check had told the engine about the first loss before the name was typed, where the old page's was still asking for months.",
    };
    const t = await loaded(U300, { net: { latency: () => 50 } });
    await run(t, 5);
    // The engine is ready after 35 ms. The old page's first month is on its way, and the new
    // page has read the games.
    await t.wait(60);
    expect(engineText(t)).toBe('Fetching the games…');
    expect(textOf(t.neu, '#eng')).toMatch(/^Analyzing game 1 of 5/);
    const heard = t.neu.engine.heard.length;
    await t.both('typing another name', (s) => ui.submit(s, AWKWARD));
    expect(engineText(t)).toBe(`${STOPPED}The operation was aborted.Try again`);
    await t.finish('once both have finished', told);
    expect(t.text('#who h2')).toBe(`NM${AWKWARD}`);
    expect(t.text('#eng-go')).toBe('Run engine check');
    // Once the name was typed, the new page told the engine nothing more.
    expect(t.neu.engine.heard).toHaveLength(heard);
    await t.close({ leaveOut: told });
  });

  it("leaves the next player's report alone when it arrives before the check ends, where the old page painted the first player's losses into it", async () => {
    const fixed: LeaveOut = {
      engine:
        "The old page painted the first player's losses into the next player's card. The new page stopped the check when the name was typed, and the next player's card waits to be started.",
      heard:
        'The new page told the engine nothing more once the report the check was started on had been replaced.',
    };
    const t = await loaded();
    await run(t, 5);
    await until(t, /^Analyzing game 1 of 5/);
    await t.both('typing another name', (s) => ui.submit(s, AWKWARD));
    await t.finish('once both have finished', fixed);
    expect(t.text('#who h2')).toBe(`NM${AWKWARD}`);
    expect(t.old.doc.querySelectorAll('.eg')).toHaveLength(5);
    expect(textOf(t.neu, '#eng-go')).toBe('Run engine check');
    expect(t.neu.doc.querySelectorAll('.eg')).toHaveLength(0);
    await t.close({ leaveOut: fixed });
  });

  it('gives a second check started while the first runs the engine to itself, where the old page let the two share it', async () => {
    // Drawing the card again brings the button back. On the old page the two checks then shared
    // the engine: the second took the first's answer for its own first position, and each answer
    // after it one position late. The new page stops the first check once its card has gone, and
    // the second waits for the engine to answer the first's last position before it asks its own.
    const alone = await loaded();
    await alone.act('choosing blitz', (s) => ui.click(s, '[data-cls="blitz"]'));
    await run(alone, 5);
    await alone.finish();
    const checked = snapshot(alone.old).engine;
    expect(snapshot(alone.neu).engine).toEqual(checked);
    await alone.close();

    const shared: LeaveOut = {
      engine:
        "The old page's second check shared the engine with the first, and took each answer one position late. The new page's second check had the engine to itself, and says what a check of the same losses says when it is made alone.",
      heard:
        'The new page told the engine nothing more for the first check once its card had gone, and the old page went on with it until the second check took the engine over.',
    };
    const t = await loaded();
    await run(t, 5);
    await until(t, /^Analyzing game 2 of 5/);
    await t.both('changing the selection', (s) => ui.click(s, '[data-cls="blitz"]'));
    await t.both('choosing 5 losses', (s) => ui.choose(s, '#eng-n', '5'));
    await t.both('pressing the engine button again', (s) => ui.click(s, '#eng-go'));
    await t.finish('once both have finished', shared);
    expect(games(t.old)).toHaveLength(5);
    expect(snapshot(t.neu).engine).toEqual(checked);
    expect(snapshot(t.old).engine).not.toEqual(checked);
    await t.close({ leaveOut: shared });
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
    await t.both('pressing "Try again"', (s) => ui.click(s, '#eng-go'));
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

  it('checks ten losses after "Try again", whatever number was chosen, as it always has', async () => {
    // The card that reports a failure has no "Losses to check" control, so the page falls back
    // on ten. Recorded in the roadmap. Here five were chosen, and the engine could not start the
    // first time and could the second.
    const t = await loaded(U300, { engine: 'error' });
    await run(t, 5);
    await t.finish();
    expect(engineText(t)).toBe(`${STOPPED}The engine could not start in this browser.Try again`);
    for (const side of [t.old, t.neu]) side.engine.mode = 'ok';
    await t.both('pressing "Try again"', (s) => ui.click(s, '#eng-go'));
    await t.finish();
    expect(t.text('#eng .facts li')).toMatch(/in 10 losses\)$/);
    expect(t.old.doc.querySelectorAll('.eg')).toHaveLength(10);
    await t.close();
  });

  // From here on the two pages differ, on purpose. The old page kept a second copy of the
  // engine on a CDN (unpkg.com) and turned to it when its own copy failed. The new page
  // serves its own copy only: nothing on the site is fetched from anywhere but the site
  // and chess.com.
  const solo = async (open: typeof openOld, engine: Visit['engine']): Promise<Side> => {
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
    // The old page then asked again for the months of its ten losses. The new page asked only for
    // what loading the report needed: the profile, the list and the twelve months.
    expect(old.net.log.length).toBeGreaterThan(14);
    expect(neu.net.log.map((r) => r.url)).toEqual(old.net.log.slice(0, 14).map((r) => r.url));
  });
});
