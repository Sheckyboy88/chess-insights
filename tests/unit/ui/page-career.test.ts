// A report of several accounts, as a visitor builds it: an account or a PGN file added to the
// report showing, an account taken out of it. These run the page alone, in the stand-in browser of
// tests/support/page-site.ts, with the site's own code on both sides of each worker, because what
// goes wrong here goes wrong between the two.

import { describe, expect, it } from 'vitest';
import {
  act,
  loadedPage,
  openPage,
  reportShowing,
  SITE,
  text,
  ui,
  view,
  type Page,
} from '../../support/page-site.ts';

const U300 = 'synthetic-player-300-games';
const U20K = 'synthetic-player-20000-games';

/** Choose a file in a file box, as the browser does. */
const choose = (p: Page, id: '#pgn' | '#add-pgn', blob: Blob): void => {
  const box = p.doc.querySelector<HTMLInputElement>(id)!;
  Object.defineProperty(box, 'files', { configurable: true, value: [blob] });
  box.dispatchEvent(new p.window.Event('change', { bubbles: true }));
};
const notPgn = (): Blob => new Blob(['these are my notes, not games\n'], { type: 'text/plain' });
const checked = (p: Page): string =>
  p.doc.querySelector('#filters [aria-checked="true"]')?.getAttribute('data-cls') ?? '';

describe('a PGN file added to a report that cannot be read', () => {
  it('leaves the filters of the report showing working', async () => {
    const page = await loadedPage({ url: `${SITE}?u=${U300}` });
    expect(reportShowing(page)).toBe(true);
    expect(checked(page)).toBe('all');
    const chip = [...page.doc.querySelectorAll<HTMLElement>('#filters [data-cls]')].find(
      (b) => b.dataset.cls !== 'all',
    )!;
    await act(page, (p) => {
      ui.click(p, '#add-open');
      choose(p, '#add-pgn', notPgn());
    });
    expect(text(page, '#add-out')).toContain("Couldn't read that file.");
    expect(reportShowing(page)).toBe(true);
    // The visitor picks a kind of game.
    await act(page, (p) => ui.click(p, `#filters [data-cls="${chip.dataset.cls}"]`));
    expect(checked(page)).toBe(chip.dataset.cls);
  });

  it('does not leave a report that was still loading partial for good, with nothing to stop or resume it', async () => {
    const page = await loadedPage({});
    ui.submit(page, U20K);
    // Until the first report is on the page.
    while (!reportShowing(page)) await page.clock.advance(50);
    expect(text(page, '#headline')).toBe('Findings come once every game is in.');
    ui.click(page, '#add-open');
    choose(page, '#add-pgn', notPgn());
    await page.clock.runAll();
    expect(text(page, '#add-out')).toContain("Couldn't read that file.");
    // Everything has run: the 20,000 games are in, or the page says what became of them.
    const strip = page.doc.getElementById('strip')!;
    const stuck = text(page, '#headline') === 'Findings come once every game is in.' && strip.hidden;
    expect(stuck).toBe(false);
  });
});

describe('taking out of a report the account whose games are showing', () => {
  it('does not leave that account’s games on the page under the address of the rest', async () => {
    const page = openPage({ url: `${SITE}?u=${U300}&u=${U20K}` });
    // The first report: the 300-game account's newest month is in, the other's is on its way.
    while (!reportShowing(page)) await page.clock.advance(10);
    expect(text(page, '#who')).toContain('from 2 accounts');
    ui.click(page, `#who .drop[data-drop="chess.com:${U300}"]`);
    // The visitor stops the rest before its first month is in.
    ui.click(page, '#strip-cancel');
    await page.clock.runAll();
    expect(page.window.location.search).toBe(`?u=${U20K}`);
    expect(view(page.doc)).toBe('strip: Stopped · Nothing has loaded yet.');
    // What the page shows under that address: no report, or one of the 20,000-game account alone.
    const who = reportShowing(page) ? text(page, '#who') : '';
    expect(who).not.toContain(U300);
  });
});

describe('an account of a career that turns out to have nothing to load', () => {
  it('can be taken out of the report, as every other account can', async () => {
    const page = await loadedPage({ url: `${SITE}?u=${U300}&u=nobody-here` });
    expect(reportShowing(page)).toBe(true);
    expect(text(page, '.warn')).toContain('There\'s no chess.com player called "nobody-here".');
    // The address, and the recent list, still hold the account.
    expect(page.window.location.search).toBe(`?u=${U300}&u=nobody-here`);
    expect(page.doc.querySelector('#who .drop[data-drop="chess.com:nobody-here"]')).not.toBeNull();
  });
});
