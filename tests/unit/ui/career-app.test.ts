// The career section in the page, as a visitor's browser runs it (tests/support/page-site.ts): the
// app fetches the section's code with its first report and hands it every report it draws, the
// worker that drew the report gives the section every game of the career once loading has ended,
// and the section's worker works the career out. What the section draws is tested in
// career-view.test.ts and career-parts.test.ts. These test what passes between the app, the two
// workers and the section.

import { describe, expect, it } from 'vitest';
import { CAREER_MISSING } from '../../../src/ui/status-html.ts';
import { download, loadNew, standardPlayer } from '../../support/archives.ts';
import { act, loadedPage, openPage, SITE, text, ui, type Page } from '../../support/page-site.ts';

const U300 = 'synthetic-player-300-games';
const GAMES = loadNew(download(standardPlayer(300))).games;

const heading = (p: Page): string => text(p, '#cr-h');
const loading = (p: Page): boolean => !p.doc.getElementById('strip')!.hidden;
const showing = (p: Page): boolean => !p.doc.getElementById('report')!.hidden;
/** Move the clock on, a little at a time, until `done` is true. */
const until = async (p: Page, done: () => boolean): Promise<void> => {
  for (let i = 0; i < 2000 && !done(); i++) await p.clock.advance(10);
  expect(done()).toBe(true);
};
/** The number of games the career's heading counts. */
const counted = (p: Page): number =>
  Number(/^([\d,]+) games?,/.exec(heading(p))?.[1].replace(/,/g, '') ?? NaN);

describe('the career section of a report', () => {
  it('says the career comes once every game is in, then draws it from every game', async () => {
    const p = openPage({ url: `${SITE}?u=${U300}`, career: 'on' });
    await until(p, () => showing(p) && !p.doc.getElementById('career')!.hidden);
    expect(loading(p)).toBe(true);
    expect(text(p, '#career')).toBe(
      'The whole careerThe picture of every game and the records come once every game is in.',
    );
    // Nothing is worked out while games arrive.
    expect(p.career.asked).toEqual([]);

    await p.clock.runAll();
    expect(loading(p)).toBe(false);
    expect(counted(p)).toBe(GAMES.length);
    expect(text(p, '#body .kpis .kpi b')).toBe(String(GAMES.length));
    expect(p.doc.querySelector('#cr-c')).not.toBeNull();
    // Its code was fetched once, with the first report, and its worker asked once, at the end.
    expect(p.career.fetched).toBe(1);
    expect(p.career.asked).toHaveLength(1);
    expect(p.career.asked[0]).toMatchObject({
      type: 'show',
      f: { cls: 'all', tc: 'all', per: 'all', rated: false },
      paid: false,
      preview: false,
    });
  });

  it('is worked out again with the filters of each report drawn again, and its code is not fetched again', async () => {
    const p = await loadedPage({ url: `${SITE}?u=${U300}`, career: 'on' });
    expect(counted(p)).toBe(GAMES.length);

    await act(p, (q) => ui.check(q, '#f-rated', true));
    expect(counted(p)).toBe(GAMES.filter((g) => g.ra).length);
    expect(p.career.asked.at(-1)).toMatchObject({ f: { rated: true } });

    // A time class: the chip of the class with the fewest games.
    const chips = [...p.doc.querySelectorAll<HTMLElement>('#filters [data-cls]')].filter(
      (b) => b.dataset.cls !== 'all',
    );
    expect(chips.length).toBeGreaterThan(1);
    const cls = chips
      .map((b) => b.dataset.cls!)
      .sort((a, b) => GAMES.filter((g) => g.k === a).length - GAMES.filter((g) => g.k === b).length)[0];
    await act(p, (q) => ui.click(q, `#filters [data-cls="${cls}"]`));
    const inClass = GAMES.filter((g) => g.ra && g.k === cls);
    expect(inClass.length).toBeGreaterThan(0);
    expect(counted(p)).toBe(inClass.length);
    expect(p.career.asked.at(-1)).toMatchObject({ f: { rated: true, cls } });

    expect(p.career.fetched).toBe(1);
    expect(p.career.asked).toHaveLength(3);
  });

  it('is the sample’s own, from the worker that wrote the sample', async () => {
    const p = await loadedPage({ url: `${SITE}?sample`, career: 'on' });
    const games = Number(text(p, '#body .kpis .kpi b').replace(/,/g, ''));
    expect(games).toBeGreaterThan(2000);
    expect(counted(p)).toBe(games);
    expect(p.career.asked).toHaveLength(1);
    // Its games link nowhere, and are chess.com's, as the report says.
    expect(text(p, '#career .cr-about')).toContain('Ratings are as chess.com recorded them after each game.');
  });

  it('says so when its code did not arrive, and the next report fetches it again', async () => {
    const p = openPage({ url: `${SITE}?u=${U300}`, career: 'missing-once' });
    await until(p, () => showing(p) && !p.doc.getElementById('career')!.hidden);
    expect(text(p, '#career')).toBe(CAREER_MISSING);
    expect(p.career.fetched).toBe(1);

    await p.clock.runAll();
    expect(p.career.fetched).toBe(2);
    expect(counted(p)).toBe(GAMES.length);
  });

  it('is drawn for the report showing when a lookup replaces another', async () => {
    const p = await loadedPage({ url: `${SITE}?u=${U300}`, career: 'on' });
    expect(counted(p)).toBe(GAMES.length);
    await act(p, (q) => ui.submit(q, 'synthetic-player-3000-games'));
    expect(text(p, '#body .kpis .kpi b')).toMatch(/^[\d,]+$/);
    expect(counted(p)).toBe(Number(text(p, '#body .kpis .kpi b').replace(/,/g, '')));
    expect(counted(p)).toBeGreaterThan(2000);
    expect(p.career.fetched).toBe(1);
  });

  it('is not on a page without its code', async () => {
    const p = await loadedPage({ url: `${SITE}?u=${U300}` });
    expect(showing(p)).toBe(true);
    const box = p.doc.getElementById('career')!;
    expect(box.hidden).toBe(true);
    expect(box.innerHTML).toBe('');
  });
});
