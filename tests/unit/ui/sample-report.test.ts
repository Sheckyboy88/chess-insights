// The sample report: the one visible thing this step adds. The old page has no such
// thing, so these tests run the new page alone, in the same stand-in browser the
// side-by-side tests use (tests/support/twin.ts).

import { beforeAll, describe, expect, it } from 'vitest';
import { sampleShift } from '../../../src/fixtures/sample.ts';
import { careerOf, FIXTURES, FIXTURE_NOW } from '../../../src/fixtures/standard.ts';
import { dumpCache, newProfile, type Profile } from '../../support/browser.ts';
import { openNew, snapshot, ui, SITE, type Side, type Visit } from '../../support/twin.ts';

const U3000 = 'synthetic-player-3000-games';
const WEEK = 7 * 86_400_000;

const open = (visit: Visit = {}, profile: Profile = newProfile()): Side =>
  openNew({ url: `${SITE}?sample`, ...visit }, profile);
const loaded = async (visit: Visit = {}, profile: Profile = newProfile()): Promise<Side> => {
  const side = open(visit, profile);
  await side.clock.runAll();
  return side;
};
/** Do something on the page and let everything it starts finish. */
const act = async (side: Side, f: (s: Side) => void): Promise<void> => {
  f(side);
  await side.clock.runAll();
};
const text = (side: Side, selector: string): string => side.doc.querySelector(selector)?.textContent ?? '';
const html = (side: Side, selector: string): string => side.doc.querySelector(selector)?.innerHTML ?? '';
const status = (side: Side): string => {
  const el = side.doc.querySelector<HTMLElement>('#status')!;
  return el.hidden ? '' : (el.textContent ?? '');
};

describe('the sample report', () => {
  let side: Side;
  const profile = newProfile();
  beforeAll(async () => {
    side = await loaded({}, profile);
  });

  it('says at once that a sample is being built, before the app has started', () => {
    expect(side.firstPaint!.body.join('')).toContain('<h2>Building the sample report…</h2>');
    expect(side.firstPaint!.body.join('')).toContain('class="hero compact"');
  });

  it('says while it builds that the games are synthetic and that nothing is downloaded', () => {
    const progress = side.writes.filter((w) => w.where === 'status').map((w) => w.html);
    expect(progress.length).toBeGreaterThan(3);
    for (const h of progress.slice(1)) {
      expect(h).toContain('<h2>Building the sample report</h2>');
      expect(h).toContain(
        'These games are synthetic and are written in your browser. Nothing is downloaded from chess.com.',
      );
      expect(h).not.toContain('chess.com serves one month per request');
    }
  });

  it('shows a report on 3,000 games under a name that cannot be an account', () => {
    expect(status(side)).toBe('');
    expect(side.doc.querySelector<HTMLElement>('#report')!.hidden).toBe(false);
    expect(text(side, '#who h2')).toBe('Sample Player');
    expect(text(side, '#who p')).toBe('3,000 games from May 2022 to Dec 2026');
    expect(side.doc.querySelectorAll('.card')).toHaveLength(8);
    expect(side.errors).toEqual([]);
  });

  it('says above the report that it is a sample and that nobody real is in it', () => {
    const note = side.doc.querySelector('#sample-note')!;
    expect(note.textContent).toBe(
      "This is a sample report. Its 3,000 games are synthetic: a generator wrote them, and there is no real player or opponent behind any of them. They are analyzed exactly as a real account's games would be. Enter a chess.com username above to see your own.",
    );
    // It is the first thing in the report, above the name.
    expect(side.doc.querySelector('#report')!.firstElementChild).toBe(note);
    expect(note.nextElementSibling!.id).toBe('who');
  });

  it('links to no chess.com profile and shows no picture, because there is no such player', () => {
    expect(side.doc.querySelector('#who a')).toBeNull();
    expect(side.doc.querySelector('#who img')).toBeNull();
    expect(text(side, '#who .ph')).toBe('S');
    expect(html(side, '#report')).not.toContain('chess.com/member');
  });

  it('asks nobody for anything', () => {
    expect(side.net.log).toEqual([]);
  });

  it('keeps nothing in the browser: no name in the list, no month in the cache', async () => {
    expect(snapshot(side).storage).toEqual([]);
    expect(text(side, '#recent')).toBe('');
    expect(await dumpCache(profile)).toEqual([]);
  });

  it('leaves the address as it was', () => {
    expect(side.window.location.href).toBe(`${SITE}?sample`);
  });

  it('logs how long it took, as a real report does', () => {
    expect(side.logs).toEqual([expect.stringMatching(/^info: \[CI\] 3000 games in \d+\.\ds$/)]);
  });
});

describe('the sample report is the 3,000-game fixture', () => {
  it('shows the numbers the fixture shows, when the visit is on the day the fixture was written for', async () => {
    expect(sampleShift(FIXTURE_NOW)).toBe(0);
    const sample = await loaded();
    const fixture = openNew({ url: `${SITE}?u=${U3000}` }, newProfile());
    await fixture.clock.runAll();
    expect(text(fixture, '#who p')).toMatch(/3,000 games from May 2022 to Dec 2026/);
    // Everything under the name is the same: the filters, the headline, the tiles and all eight cards.
    expect(html(sample, '#filters')).toBe(html(fixture, '#filters'));
    expect(html(sample, '#body')).toBe(html(fixture, '#body'));
  });

  it.each([
    ['three days later', FIXTURE_NOW + 3 * 86_400_000],
    ['a week later', FIXTURE_NOW + WEEK],
    ['ten weeks and a day later', FIXTURE_NOW + 10 * WEEK + 86_400_000],
    ['years later', Date.UTC(2031, 6, 4, 9, 30)],
    ['years earlier, on a clock that is wrong', Date.UTC(2019, 0, 1)],
  ])('is moved in whole weeks so that it ends in the week before the visit: %s', async (_what, now) => {
    expect(Number.isInteger(sampleShift(now) / (7 * 86400))).toBe(true);
    expect(sampleShift(now)).not.toBe(0);
    const career = careerOf(FIXTURES[3000].spec);
    const last = (career.games[career.games.length - 1].end + sampleShift(now)) * 1000;
    expect(last).toBeLessThanOrEqual(now);
    expect(now - last).toBeLessThan(WEEK);

    const first = await loaded();
    const moved = await loaded({ now });
    expect(text(moved, '#who p')).toMatch(/^3,000 games from /);
    // Whole weeks keep every game on its weekday and at its hour, so the sittings are the
    // same and so is every number that does not name a date.
    const tiles = (s: Side): string[] =>
      [...s.doc.querySelectorAll('.kpi')].slice(0, 3).map((k) => k.textContent ?? '');
    expect(tiles(moved)).toEqual(tiles(first));
    expect(text(moved, '#headline')).toBe(text(first, '#headline'));
    for (const card of ['#c-col', '#c-end', '#c-clk', '#c-open', '#c-len', '#c-ses'])
      expect(html(moved, card), card).toBe(html(first, card));
    expect(moved.net.log).toEqual([]);
  });
});

describe('using the sample report', () => {
  it('filters as any report does', async () => {
    const side = await loaded();
    const all = html(side, '#body');
    await act(side, (s) => ui.click(s, '[data-cls="rapid"]'));
    expect(html(side, '#body')).not.toBe(all);
    expect(side.doc.querySelector('[data-cls="rapid"]')!.getAttribute('aria-checked')).toBe('true');
    await act(side, (s) => ui.choose(s, '#f-per', '12m'));
    await act(side, (s) => ui.check(s, '#f-rated', true));
    await act(side, (s) => ui.click(s, '[data-cls="all"]'));
    await act(side, (s) => ui.choose(s, '#f-per', 'all'));
    await act(side, (s) => ui.check(s, '#f-rated', false));
    expect(html(side, '#body')).toBe(all);
    expect(side.doc.querySelector('#sample-note')).not.toBeNull();
    expect(side.net.log).toEqual([]);
  });

  it('runs the engine check on its own games, and links to no game, because none exists', async () => {
    const side = await loaded();
    await act(side, (s) => ui.choose(s, '#eng-n', '5'));
    await act(side, (s) => ui.click(s, '#eng-go'));
    expect(side.doc.querySelectorAll('.eg')).toHaveLength(5);
    expect(text(side, '#eng .facts li')).toMatch(/in 5 losses\)$/);
    expect(side.doc.querySelector('#eng a')).toBeNull();
    // The months came from the same place as before: nothing was asked of the network.
    expect(side.net.log).toEqual([]);
    expect(side.engine.heard.filter((l) => l === 'ucinewgame')).toHaveLength(5);
  });

  it('copies a link that opens the sample', async () => {
    const side = await loaded({ clipboard: 'ok' });
    ui.click(side, '#copy');
    await side.clock.advanceTo(side.clock.time);
    expect(side.copied).toEqual([`${SITE}?sample`]);
    expect(text(side, '#copy')).toBe('Link copied');
    await side.clock.runAll();
    expect(text(side, '#copy')).toBe('Copy link to this report');
  });

  it('copies the same link whatever else the address carries', async () => {
    const side = await loaded({ url: `${SITE}?sample=1&x=2#part`, clipboard: 'ok' });
    ui.click(side, '#copy');
    await side.clock.runAll();
    expect(side.copied).toEqual([`${SITE}?sample`]);
  });

  it('gives way to a real report when a username is typed', async () => {
    const profile = newProfile();
    const side = await loaded({}, profile);
    await act(side, (s) => ui.submit(s, 'synthetic-player-300-games'));
    expect(side.window.location.search).toBe('?u=synthetic-player-300-games');
    expect(side.doc.querySelector('#sample-note')).toBeNull();
    expect(text(side, '#who h2')).toBe('synthetic-player-300-games');
    expect(side.net.log).toHaveLength(14);
    expect(text(side, '#recent')).toBe('Recent: synthetic-player-300-games');
    // The link that is copied is the player's now.
    expect(snapshot(side).storage).toEqual([['ci-users', '["synthetic-player-300-games"]']]);
    expect((await dumpCache(profile)).length).toBe(11);
  });

  it('can be stopped while it builds', async () => {
    const side = open();
    // On the test's clock the whole sample takes no time, so stop it a few steps in.
    for (let i = 0; i < 12; i++) await side.clock.step();
    expect(status(side)).toMatch(/^Building the sample report.* of 51 months/);
    ui.click(side, '#cancel');
    await side.clock.runAll();
    expect(status(side)).toBe('Stopped. Enter a username to start again.');
    expect(side.doc.querySelector<HTMLElement>('#report')!.hidden).toBe(true);
    expect(side.doc.querySelector('#sample-note')).toBeNull();
    // A name typed after stopping loads that name.
    await act(side, (s) => ui.submit(s, 'synthetic-player-300-games'));
    expect(text(side, '#who h2')).toBe('synthetic-player-300-games');
  });

  it('is built again by "Try again" when building it failed', async () => {
    const side = await loaded({ sample: 'fails-first' });
    expect(status(side)).toBe("Couldn't load games. Network errorTry again");
    expect(side.doc.querySelector('#sample-note')).toBeNull();
    await act(side, (s) => ui.click(s, '#retry'));
    expect(status(side)).toBe('');
    expect(text(side, '#who h2')).toBe('Sample Player');
    expect(side.doc.querySelector('#sample-note')).not.toBeNull();
    expect(side.window.location.search).toBe('?sample');
    expect(side.net.log).toEqual([]);
  });
});

describe('the address that opens the sample', () => {
  it.each([['?sample'], ['?sample='], ['?sample=1'], ['?x=1&sample'], ['?u=&sample']])(
    '%s opens it',
    async (query) => {
      const side = await loaded({ url: SITE + query });
      expect(text(side, '#who h2')).toBe('Sample Player');
    },
  );

  it('a username in the address wins over it', async () => {
    const side = await loaded({ url: `${SITE}?sample&u=synthetic-player-300-games` });
    expect(text(side, '#who h2')).toBe('synthetic-player-300-games');
    expect(side.doc.querySelector('#sample-note')).toBeNull();
    // Following the link tidied the address.
    expect(side.window.location.search).toBe('?u=synthetic-player-300-games');
  });

  it.each([['?Sample'], ['?samples'], ['#sample'], ['']])('%s does not', async (query) => {
    const side = await loaded({ url: SITE + query });
    expect(status(side)).toBe('');
    expect(side.doc.querySelector<HTMLElement>('#report')!.hidden).toBe(true);
  });
});
