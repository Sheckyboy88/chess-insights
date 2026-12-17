// The old page and the new page, side by side: everything a visitor can do with a report
// once it is on the screen. See tests/support/twin.ts.

import { describe, expect, it } from 'vitest';
import { download, json, standardPlayer } from '../support/archives.ts';
import { newProfile } from '../support/browser.ts';
import { busy, openNew, openOld, snapshot, Twin, ui, SITE, type Side, type Visit } from '../support/twin.ts';

const U300 = 'synthetic-player-300-games';
const U3000 = 'synthetic-player-3000-games';
const AWKWARD = 'synthetic-awkward-archive-1';

const options = (t: Twin, selector: string): string[] =>
  [...t.old.doc.querySelectorAll<HTMLOptionElement>(`${selector} option`)].map((o) => o.value);
const chips = (t: Twin): string[] =>
  [...t.old.doc.querySelectorAll<HTMLElement>('#filters [data-cls]')].map((b) => b.dataset.cls!);

/**
 * The clock card of games with no time control, which neither page has a clock for. The old page
 * said of them that daily games have no clock. The new page says that only of daily games (step 3,
 * from its review), and synthetic-awkward-archive-1 has a blitz game whose time control is
 * missing. Under the control "" the two pages differ in that one line of the report.
 */
const NO_CLOCK = {
  now: '<p class="empty">No clock data for this selection.</p>',
  before: '<p class="empty">No clock data for this selection (daily games have no clock).</p>',
};

/**
 * Do the same thing to both pages and compare them, as `t.act` does. Under the control "" the
 * report is compared with the new page's clock card read as the old page's words (NO_CLOCK), and
 * everything else in it as it is. Whether the clock card was read so.
 */
async function act(t: Twin, what: string, f: (s: Side) => void): Promise<boolean> {
  await t.both(what, f);
  for (const side of [t.old, t.neu]) expect(busy(side), `${what}: the ${side.kind} page is busy`).toBe(false);
  if (t.old.doc.querySelector<HTMLSelectElement>('#f-tc')?.value !== '') {
    t.compare(what);
    return false;
  }
  t.compare(what, {
    report: 'Compared below, with the clock card of games with no time control as the old words.',
  });
  const [o, n] = [snapshot(t.old).report, snapshot(t.neu).report];
  expect(
    n.map((line) => (line === NO_CLOCK.now ? NO_CLOCK.before : line)),
    `${what}: the report`,
  ).toEqual(o);
  return n.includes(NO_CLOCK.now);
}

/**
 * Go through every control of the filter bar: each class, and within it each control and each
 * period. `noClock` counts the settings at which the clock card was read as the old words.
 */
async function walk(t: Twin): Promise<{ steps: number; empty: number; noClock: number }> {
  let steps = 0;
  let empty = 0;
  let noClock = 0;
  const did = (read: boolean): void => {
    steps++;
    if (t.has('#body > .empty')) empty++;
    if (read) noClock++;
  };
  for (const cls of chips(t)) {
    did(await act(t, `class ${cls}`, (s) => ui.click(s, `[data-cls="${cls}"]`)));
    for (const tc of options(t, '#f-tc'))
      did(await act(t, `class ${cls}, control ${tc}`, (s) => ui.choose(s, '#f-tc', tc)));
    for (const per of options(t, '#f-per')) {
      did(await act(t, `class ${cls}, period ${per}`, (s) => ui.choose(s, '#f-per', per)));
      if (per === '3m' || per === '12m') {
        did(await act(t, `class ${cls}, period ${per}, rated only`, (s) => ui.check(s, '#f-rated', true)));
        did(await act(t, `class ${cls}, period ${per}, rated or not`, (s) => ui.check(s, '#f-rated', false)));
      }
    }
    // Leave the last control and the last period chosen, so that the next class starts from them.
  }
  return { steps, empty, noClock };
}

describe('the filters', () => {
  it.each([[U300], [U3000], [AWKWARD]])('give the same report at every setting, for %s', async (user) => {
    const t = await Twin.open({ url: `${SITE}?u=${user}` });
    await t.finish();
    const asked = [t.old.net.log.length, t.neu.net.log.length];
    const { steps, empty, noClock } = await walk(t);
    expect(steps).toBeGreaterThan(40);
    // Some settings leave no games at all, and the page has to say so.
    expect(empty).toBeGreaterThan(0);
    // Only the archive with a game of no time control reaches the clock card the pages word differently.
    expect(noClock > 0, 'settings at which the clock card was read as the old words').toBe(user === AWKWARD);
    // Neither page asks for anything to filter what it has.
    expect([t.old.net.log.length, t.neu.net.log.length]).toEqual(asked);
    await t.close();
  });

  it('forget a time control that the chosen class does not have', async () => {
    const t = await Twin.open({ url: `${SITE}?u=${U3000}` });
    await t.finish();
    await t.act('choosing 10 minutes', (s) => ui.choose(s, '#f-tc', '600'));
    expect(t.text('#c-clock .desc')).toContain('10|0');
    await t.act('choosing bullet', (s) => ui.click(s, '[data-cls="bullet"]'));
    expect(t.old.doc.querySelector<HTMLSelectElement>('#f-tc')!.value).toBe('all');
    expect(options(t, '#f-tc')).not.toContain('600');
    await t.act('choosing rapid', (s) => ui.click(s, '[data-cls="rapid"]'));
    await t.act('choosing 10 minutes again', (s) => ui.choose(s, '#f-tc', '600'));
    await t.act('choosing every class', (s) => ui.click(s, '[data-cls="all"]'));
    expect(t.old.doc.querySelector<HTMLSelectElement>('#f-tc')!.value).toBe('600');
    await t.close();
  });

  it('say so when nothing matches, and recover', async () => {
    const t = await Twin.open({ url: `${SITE}?u=${U300}` });
    await t.finish();
    await t.act('choosing daily', (s) => ui.click(s, '[data-cls="daily"]'));
    await t.act('choosing the last three months', (s) => ui.choose(s, '#f-per', '3m'));
    await t.act('rated only', (s) => ui.check(s, '#f-rated', true));
    if (!t.has('#body > .empty')) {
      // Whatever the fixture holds, a time control from another class leaves nothing.
      await t.act('choosing all time', (s) => ui.choose(s, '#f-per', 'all'));
    }
    await t.act('choosing every class', (s) => ui.click(s, '[data-cls="all"]'));
    await t.act('choosing all time', (s) => ui.choose(s, '#f-per', 'all'));
    await t.act('rated or not', (s) => ui.check(s, '#f-rated', false));
    expect(t.has('#headline')).toBe(true);
    await t.close();
  });

  it('ignore a change to a control that is not a filter', async () => {
    const t = await Twin.open({ url: `${SITE}?u=${U300}` });
    await t.finish();
    await t.act('choosing 20 losses for the engine', (s) => ui.choose(s, '#eng-n', '20'));
    await t.act('typing in the username box', (s) => {
      const box = s.doc.querySelector<HTMLInputElement>('#user')!;
      box.value = 'someone';
      box.dispatchEvent(new s.window.Event('change', { bubbles: true }));
    });
    await t.close();
  });
});

describe('the rating chart', () => {
  it.each([
    [{ body: 1440, chart: 1100 }],
    [{ body: 390, chart: 340 }],
    [{ body: 820, chart: 760 }],
    [{ body: 240, chart: 120 }],
  ])('is drawn the same at %j', async (screen) => {
    const t = await Twin.open({ url: `${SITE}?u=${U3000}`, screen });
    await t.finish();
    expect(t.old.doc.querySelector('#rchart svg')!.getAttribute('viewBox')).toBe(
      `0 0 ${screen.chart} ${Math.round(Math.max(200, Math.min(320, screen.chart * 0.38)))}`,
    );
    await t.close();
  });

  it('is drawn again when the window changes width, and only then', async () => {
    const t = await Twin.open({ url: `${SITE}?u=${U3000}`, screen: { body: 1440, chart: 1100 } });
    await t.finish();
    // What each page writes from here on: the chart, each time it is drawn, and nothing else.
    const before = { old: t.old.writes.length, new: t.neu.writes.length };
    const both = (n: number): void => {
      expect(t.old.writes.length - before.old, 'old').toBe(n);
      expect(t.neu.writes.length - before.new, 'new').toBe(n);
    };
    await t.act('the first report of a size', (s) => ui.resize(s, { body: 1440, chart: 1100 }));
    both(1);
    await t.act('the same width again', (s) => ui.resize(s, { body: 1440, chart: 1100 }));
    both(1);
    await t.act('a phone held upright', (s) => ui.resize(s, { body: 390, chart: 340 }));
    both(2);
    await t.act('a phone on its side', (s) => ui.resize(s, { body: 844, chart: 790 }));
    await t.act('a chart box that reports no width', (s) => ui.resize(s, { body: 500, chart: 0 }));
    expect(t.old.doc.querySelector('#rchart svg')!.getAttribute('viewBox')).toBe('0 0 600 228');
    await t.close();
  });

  it('is left alone by a change of width when the selection has no rating', async () => {
    const t = await Twin.open({ url: `${SITE}?u=${U300}`, screen: { body: 1000, chart: 900 } });
    await t.finish();
    await t.act('choosing a class and a period with no games', (s) => {
      ui.click(s, '[data-cls="daily"]');
      ui.choose(s, '#f-per', '3m');
      ui.check(s, '#f-rated', true);
    });
    await t.act('a narrower window', (s) => ui.resize(s, { body: 700, chart: 600 }));
    await t.close();
  });

  it('says the same about the month under the pointer', async () => {
    const t = await Twin.open({ url: `${SITE}?u=${U3000}`, screen: { body: 1440, chart: 1100 } });
    await t.finish();
    const tip = (s: Side): HTMLElement => s.doc.querySelector<HTMLElement>('#rtip')!;
    const seen = new Set<string>();
    for (const x of [0, 24, 68, 69, 150, 400, 574.5, 800, 1000, 1107, 1108, 1124, 1500, -40]) {
      await t.act(`the pointer at ${x}`, (s) => ui.point(s, x));
      expect(tip(t.old).style.opacity).toBe('1');
      seen.add(tip(t.old).textContent ?? '');
    }
    expect(seen.size).toBeGreaterThan(6);
    expect([...seen][3]).toMatch(/^[A-Z][a-z]{2} 20\d\d: ended \d+ \(range \d+–\d+, [\d,]+ games\)$/);
    await t.act('the pointer leaves', (s) => ui.unpoint(s));
    expect(tip(t.old).style.opacity).toBe('0');
    await t.act('the pointer comes back after a resize', (s) => {
      ui.resize(s, { body: 390, chart: 340 });
      ui.point(s, 200);
    });
    await t.close();
  });
});

describe('copying the link', () => {
  it('copies the address of the report and says so for two and a half seconds', async () => {
    const t = await Twin.open({ url: `${SITE}?u=${U300}&utm=x#top`, clipboard: 'ok' });
    await t.finish();
    await t.act('pressing copy', (s) => ui.click(s, '#copy'));
    expect(t.old.copied).toEqual([`${SITE}?u=${U300}&utm=x#top`]);
    expect(t.text('#copy')).toBe('Link copied');
    await t.wait(2499);
    expect(t.text('#copy')).toBe('Link copied');
    await t.wait(1);
    expect(t.text('#copy')).toBe('Copy link to this report');
    await t.close();
  });

  it('shows the address instead when the browser refuses', async () => {
    const t = await Twin.open({ url: `${SITE}?u=${U300}`, clipboard: 'refuses' });
    await t.finish();
    await t.act('pressing copy', (s) => ui.click(s, '#copy'));
    expect(t.text('#copy')).toBe(`${SITE}?u=${U300}`);
    await t.finish();
    expect(t.text('#copy')).toBe('Copy link to this report');
    await t.close();
  });

  it('shows the address instead when the browser has no clipboard', async () => {
    const t = await Twin.open({ url: `${SITE}?u=${U300}`, clipboard: 'missing' });
    await t.finish();
    await t.act('pressing copy', (s) => ui.click(s, '#copy'));
    expect(t.text('#copy')).toBe(`${SITE}?u=${U300}`);
    await t.act('pressing copy again before the two and a half seconds are up', (s) => ui.click(s, '#copy'));
    await t.finish();
    expect(t.text('#copy')).toBe('Copy link to this report');
    await t.close();
  });

  it('copies the link of the report on the screen, not of a name typed since', async () => {
    const t = await Twin.open({ url: `${SITE}?u=${U300}`, clipboard: 'ok' });
    await t.finish();
    await t.act('typing a name that is refused', (s) => ui.submit(s, 'x'));
    await t.act('pressing copy', (s) => ui.click(s, '#copy'));
    expect(t.old.copied).toEqual([`${SITE}?u=${U300}`]);
    await t.finish();
    await t.close();
  });
});

describe('changed on purpose', () => {
  it('writes the kind of game into the rating tile as text, where the old page wrote it as markup', async () => {
    // The kind of game (`time_class`) comes from the archive and goes into the filter bar,
    // into the rating card and into the tile that says "blitz rating now". The old page
    // escaped it in the first two and not in the tile. No fixture has markup there, and no
    // archive anyone has seen, so this test writes one: every game of the 300-game fixture
    // with a kind of game that is markup.
    const KIND = '<i>x</i>';
    const months = new Map(
      download(standardPlayer(300)).months.map((m) => [
        `/pub/player/${U300}/games/${m.ym}`,
        { games: m.games.map((g) => ({ ...g, time_class: KIND })) },
      ]),
    );
    const visit: Visit = {
      url: `${SITE}?u=${U300}`,
      net: { respond: (path) => (months.has(path) ? json(months.get(path)) : undefined) },
    };
    const open = async (f: typeof openOld): Promise<Side> => {
      const side = f(visit, newProfile());
      await side.clock.runAll();
      return side;
    };
    const old = await open(openOld);
    const neu = await open(openNew);
    const tile = (side: Side): Element =>
      [...side.doc.querySelectorAll('.kpi span')].find((el) => el.textContent.endsWith(' rating now'))!;

    // The old page made an element of what the archive held.
    expect(tile(old).innerHTML).toBe('<i>x</i> rating now');
    expect(tile(old).querySelector('i')).not.toBeNull();
    // The new page writes it as the text it is.
    expect(tile(neu).textContent).toBe('<i>x</i> rating now');
    expect(tile(neu).querySelector('i')).toBeNull();

    // And that is all that differs between the two pages, on such an archive.
    const whole = (side: Side): string => {
      const { url, title, page, status, report, engine, recent } = snapshot(side);
      return [
        url,
        title,
        ...page,
        ...(status ?? ['(no status)']),
        ...report,
        ...engine,
        ...recent.shown,
        JSON.stringify(recent.kept),
      ].join('\n');
    };
    expect(whole(old)).toContain('<span>\n<i>x</i> rating now</span>');
    expect(whole(neu)).toBe(
      whole(old).replace(
        '<span>\n<i>x</i> rating now</span>',
        '<span>&lt;i&gt;x&lt;/i&gt; rating now</span>',
      ),
    );
    expect(neu.errors).toEqual([]);
    expect(old.errors).toEqual([]);
  });
});
