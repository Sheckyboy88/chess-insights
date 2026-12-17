// The sample report: no one's career, built in the visitor's browser. The old page has no such
// thing, so these tests run the page alone, in the stand-in browser of
// tests/support/page-site.ts.

import { beforeAll, describe, expect, it } from 'vitest';
import { sampleShift } from '../../../src/fixtures/sample.ts';
import { careerOf, FIXTURES, FIXTURE_NOW } from '../../../src/fixtures/standard.ts';
import { newProfile, type Profile } from '../../support/browser.ts';
import {
  act,
  database,
  html,
  loadedPage,
  openPage,
  SITE,
  status,
  stored,
  text,
  ui,
  view,
  type Page,
  type Visit,
} from '../../support/page-site.ts';

const U3000 = 'synthetic-player-3000-games';
const U300 = 'synthetic-player-300-games';
const WEEK = 7 * 86_400_000;
const SYNTHETIC =
  'These games are synthetic and are written in your browser. Nothing is downloaded from chess.com.';

const open = (visit: Visit = {}, profile: Profile = newProfile()): Page =>
  openPage({ url: `${SITE}?sample`, ...visit }, profile);
const loaded = (visit: Visit = {}, profile: Profile = newProfile()): Promise<Page> =>
  loadedPage({ url: `${SITE}?sample`, ...visit }, profile);
const shown = (p: Page, id: string): boolean => !p.doc.getElementById(id)!.hidden;

describe('the sample report', () => {
  let page: Page;
  const profile = newProfile();
  beforeAll(async () => {
    page = await loaded({}, profile);
  });

  it('says at once that a sample is being built, before the app has started', () => {
    expect(page.firstPaint).toContain('<h2>Building the sample report…</h2>');
    expect(page.firstPaint).toContain('class="hero compact"');
  });

  it('says while it builds that the games are synthetic and that nothing is downloaded', () => {
    const building = page.seen.filter((s) => s.startsWith('strip: '));
    expect(building.length).toBeGreaterThan(1);
    for (const s of building) {
      expect(s).toMatch(/^strip: Building the sample report · /);
      expect(s).toContain(SYNTHETIC);
      expect(s).not.toContain('Asking chess.com');
    }
    // It names no one while it builds.
    expect(page.seen.join('\n')).not.toContain('Sample Player');
  });

  it('shows a report on 3,000 games under a name that cannot be an account', () => {
    expect(status(page)).toBe('');
    expect(shown(page, 'strip')).toBe(false);
    expect(shown(page, 'report')).toBe(true);
    expect(text(page, '#who h2')).toBe('Sample Player');
    expect(text(page, '#who p')).toBe('3,000 games from May 2022 to Dec 2026');
    expect(page.doc.querySelectorAll('.card')).toHaveLength(8);
    expect(page.errors).toEqual([]);
  });

  it('says above the report that it is a sample and that nobody real is in it', () => {
    const note = page.doc.querySelector('#sample-note')!;
    expect(note.textContent).toBe(
      "This is a sample report. Its 3,000 games are synthetic: a generator wrote them, and there is no real player or opponent behind any of them. They are analyzed exactly as a real account's games would be. Enter a chess.com or Lichess username above to see your own.",
    );
    // It is the first thing in the report, above the name.
    expect(page.doc.querySelector('#report')!.firstElementChild).toBe(note);
    expect(note.nextElementSibling!.id).toBe('who');
  });

  it('links to no chess.com profile and shows no picture, because there is no such player', () => {
    expect(page.doc.querySelector('#who a')).toBeNull();
    expect(page.doc.querySelector('#who img')).toBeNull();
    expect(text(page, '#who .ph')).toBe('S');
    expect(html(page, '#report')).not.toContain('chess.com/member');
  });

  it('offers no account to add, because it is no one’s career', () => {
    expect(page.doc.querySelector('#add-open')).toBeNull();
  });

  it('asks nobody for anything', () => {
    expect(page.requests).toEqual([]);
  });

  it('keeps nothing in the browser: no report in the list, no month in the database', async () => {
    expect(stored(page)).toEqual([]);
    expect(text(page, '#recent')).toBe('');
    // The worker that loads accounts opens the database with the page, and puts nothing in it.
    expect(await database(profile)).toEqual({ accounts: [], details: [], months: [], state: [] });
  });

  it('leaves the address as it was', () => {
    expect(page.window.location.href).toBe(`${SITE}?sample`);
  });

  it('logs how long it took, as a real report does', () => {
    expect(page.logs).toEqual([expect.stringMatching(/^\[CI\] 3000 games in \d+\.\ds$/)]);
  });
});

describe('the sample report is the 3,000-game fixture', () => {
  it('shows the numbers the fixture shows, when the visit is on the day the fixture was written for', async () => {
    expect(sampleShift(FIXTURE_NOW)).toBe(0);
    const sample = await loaded();
    const fixture = await loadedPage({ url: `${SITE}?u=${U3000}` });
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
    const tiles = (p: Page): string[] =>
      [...p.doc.querySelectorAll('.kpi')].slice(0, 3).map((k) => k.textContent ?? '');
    expect(tiles(moved)).toEqual(tiles(first));
    expect(text(moved, '#headline')).toBe(text(first, '#headline'));
    for (const card of ['#c-color', '#c-end', '#c-clock', '#c-open', '#c-len', '#c-ses']) {
      expect(html(first, card), card).not.toBe('');
      expect(html(moved, card), card).toBe(html(first, card));
    }
    expect(moved.requests).toEqual([]);
  });
});

describe('using the sample report', () => {
  it('filters as any report does', async () => {
    const page = await loaded();
    const all = html(page, '#body');
    await act(page, (p) => ui.click(p, '[data-cls="rapid"]'));
    expect(html(page, '#body')).not.toBe(all);
    expect(page.doc.querySelector('[data-cls="rapid"]')!.getAttribute('aria-checked')).toBe('true');
    await act(page, (p) => ui.choose(p, '#f-per', '12m'));
    await act(page, (p) => ui.check(p, '#f-rated', true));
    await act(page, (p) => ui.click(p, '[data-cls="all"]'));
    await act(page, (p) => ui.choose(p, '#f-per', 'all'));
    await act(page, (p) => ui.check(p, '#f-rated', false));
    expect(html(page, '#body')).toBe(all);
    expect(page.doc.querySelector('#sample-note')).not.toBeNull();
    expect(page.requests).toEqual([]);
  });

  it('runs the engine check on its own games, and links to no game, because none exists', async () => {
    const page = await loaded();
    await act(page, (p) => ui.choose(p, '#eng-n', '5'));
    await act(page, (p) => ui.click(p, '#eng-go'));
    expect(page.doc.querySelectorAll('.eg')).toHaveLength(5);
    expect(text(page, '#eng .facts li')).toMatch(/in 5 losses\)$/);
    expect(page.doc.querySelector('#eng a')).toBeNull();
    // The moves came from the worker that wrote the games: nothing was asked of the network.
    expect(page.requests).toEqual([]);
    expect(page.engine.heard.filter((l) => l === 'ucinewgame')).toHaveLength(5);
  });

  it('copies a link that opens the sample', async () => {
    const page = await loaded({ clipboard: 'ok' });
    ui.click(page, '#copy');
    await page.clock.advanceTo(page.clock.time);
    expect(page.copied).toEqual([`${SITE}?sample`]);
    expect(text(page, '#copy')).toBe('Link copied');
    await page.clock.runAll();
    expect(text(page, '#copy')).toBe('Copy link to this report');
  });

  it('copies the same link whatever else the address carries', async () => {
    const page = await loaded({ url: `${SITE}?sample=1&x=2#part`, clipboard: 'ok' });
    ui.click(page, '#copy');
    await page.clock.runAll();
    expect(page.copied).toEqual([`${SITE}?sample`]);
  });

  it('gives way to a real report when a username is typed', async () => {
    const profile = newProfile();
    const page = await loaded({}, profile);
    await act(page, (p) => ui.submit(p, U300));
    expect(page.window.location.search).toBe(`?u=${U300}`);
    expect(page.doc.querySelector('#sample-note')).toBeNull();
    expect(text(page, '#who h2')).toBe(U300);
    // The profile, the list of archives and twelve months.
    expect(page.requests).toHaveLength(14);
    expect(text(page, '#recent')).toBe(`Recent: ${U300}`);
    expect(stored(page)).toEqual([['ci-careers', JSON.stringify([{ q: `u=${U300}`, label: U300 }])]]);
    // Every month is kept, the one still being played included: it is asked for again next time.
    const kept = await database(profile);
    expect(kept!.months).toHaveLength(12);
    expect(kept!.months.every((k) => k.startsWith(`chess.com:${U300}|2026/`))).toBe(true);
  });

  it('can be stopped while it builds, and keeps what it has built so far, said to be a sample', async () => {
    const page = open();
    // On the test's clock the whole sample takes no time, so stop it a few steps in.
    while (!view(page.doc).includes(' of 51 months')) expect(await page.clock.step()).toBe(true);
    ui.click(page, '#strip-cancel');
    await page.clock.runAll();
    expect(view(page.doc)).toMatch(
      /^strip: Stopped · \d+ of 51 months are in: the report covers (\d{4} to )?2026\.$/,
    );
    expect(['strip-cancel', 'strip-resume', 'strip-try'].filter((id) => shown(page, id))).toEqual([
      'strip-resume',
    ]);
    expect(shown(page, 'report')).toBe(true);
    expect(text(page, '#who p')).not.toContain('3,000 games');
    expect(page.doc.querySelector('#sample-note')).not.toBeNull();
    // "Resume" builds the rest.
    await act(page, (p) => ui.click(p, '#strip-resume'));
    expect(view(page.doc)).toBe('');
    expect(text(page, '#who p')).toBe('3,000 games from May 2022 to Dec 2026');
    // A name typed after that loads that name.
    await act(page, (p) => ui.submit(p, U300));
    expect(text(page, '#who h2')).toBe(U300);
    expect(page.doc.querySelector('#sample-note')).toBeNull();
  });

  it('can be stopped before it has said anything, and then says "Stopped"', async () => {
    const page = open();
    ui.click(page, '#cancel');
    await page.clock.runAll();
    expect(status(page)).toBe('Stopped. Enter a username to start again.');
    expect(shown(page, 'report')).toBe(false);
    expect(page.doc.querySelector('#sample-note')).toBeNull();
  });

  it('is built again by "Try now" when building it failed', async () => {
    // The sample's stand-in for chess.com never fails in a browser. Here it does, the first
    // time, and the page says what it says of chess.com: the sample goes through the same code.
    const page = await loaded({ sample: 'fails-first' });
    expect(view(page.doc)).toBe(
      'strip: chess.com stopped answering · Nothing has loaded yet. · Try again in a few minutes.',
    );
    expect(['strip-cancel', 'strip-resume', 'strip-try'].filter((id) => shown(page, id))).toEqual([
      'strip-try',
    ]);
    expect(page.doc.querySelector('#sample-note')).toBeNull();
    await act(page, (p) => ui.click(p, '#strip-try'));
    expect(view(page.doc)).toBe('');
    expect(text(page, '#who h2')).toBe('Sample Player');
    expect(page.doc.querySelector('#sample-note')).not.toBeNull();
    expect(page.window.location.search).toBe('?sample');
    expect(page.requests).toEqual([]);
  });
});

describe('the address that opens the sample', () => {
  it.each([['?sample'], ['?sample='], ['?sample=1'], ['?x=1&sample'], ['?u=&sample']])(
    '%s opens it',
    async (query) => {
      const page = await loaded({ url: SITE + query });
      expect(text(page, '#who h2')).toBe('Sample Player');
    },
  );

  it('a username in the address wins over it', async () => {
    const page = await loaded({ url: `${SITE}?sample&u=${U300}` });
    expect(text(page, '#who h2')).toBe(U300);
    expect(page.doc.querySelector('#sample-note')).toBeNull();
  });

  it.each([['?Sample'], ['?samples'], ['#sample'], ['']])('%s does not', async (query) => {
    const page = await loaded({ url: SITE + query });
    expect(status(page)).toBe('');
    expect(shown(page, 'report')).toBe(false);
  });
});
