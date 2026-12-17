// The report drawn again while games arrive, in the whole page with the site's own workers
// (tests/support/page-site.ts): what the visitor is using stays under them, the keyboard stays
// where it was or goes somewhere that does no harm, and a large report is put in the page a
// piece at a time.

import { describe, expect, it } from 'vitest';
import { PIECE } from '../../../src/ui/app.ts';
import { act, loadedPage, openPage, reportShowing, SITE, status, text, ui } from '../../support/page-site.ts';

const U300 = 'synthetic-player-300-games';
const U3K = 'synthetic-player-3000-games';
const U20K = 'synthetic-player-20000-games';

describe('the keyboard while games arrive', () => {
  it('stays on an account’s "Remove" when the top of the report is drawn again, and never moves to another account’s', async () => {
    const page = openPage({ url: `${SITE}?u=${U300}&u=${U3K}&u=${U20K}` });
    while (page.doc.querySelectorAll('#who .drop').length < 3) await page.clock.advance(10);
    const second = page.doc.querySelector<HTMLButtonElement>(`#who .drop[data-drop="chess.com:${U3K}"]`)!;
    second.focus();
    const before = text(page, '#who p');
    // Two seconds on, more games are in and the top of the report is drawn again.
    while (text(page, '#who p') === before) await page.clock.advance(100);
    expect((page.doc.activeElement as HTMLElement).dataset.drop).toBe(`chess.com:${U3K}`);
    // The very button: one put in its place would lose a key pressed at that moment.
    expect(page.doc.activeElement).toBe(second);
  });

  it('on an engine check’s "Open game" link, goes to the engine check’s button when the report is drawn again, and the page carries on', async () => {
    const page = await loadedPage({ url: `${SITE}?u=${U300}` });
    await act(page, (p) => ui.click(p, '#eng-go'));
    const link = page.doc.querySelector<HTMLAnchorElement>('#eng a[href]');
    expect(link?.textContent).toBe('Open game');
    link!.focus();
    expect(page.doc.activeElement).toBe(link);
    // A filter pressed with the mouse, which leaves the keyboard where it was (Safari does not
    // move it to a button that is clicked). The report is drawn again, and the check with it.
    const chip = [...page.doc.querySelectorAll<HTMLElement>('#filters [data-cls]')].find(
      (b) => b.dataset.cls !== 'all',
    )!;
    await act(page, (p) => ui.click(p, `#filters [data-cls="${chip.dataset.cls}"]`));
    expect(status(page)).toBe('');
    expect(page.errors).toEqual([]);
    expect(page.doc.activeElement?.id).toBe('eng-go');
    expect(page.doc.querySelector('#rchart svg')?.firstChild).not.toBeNull();
  });
});

describe('a list of filters the visitor is using while games arrive', () => {
  it('is the same element when the report is drawn again, so that its open list and a choice made in it are kept', async () => {
    const page = openPage({ url: `${SITE}?u=${U3K}` });
    while (!reportShowing(page)) await page.clock.advance(10);
    const select = page.doc.querySelector<HTMLSelectElement>('#f-tc')!;
    select.focus();
    const before = text(page, '#filters');
    // Two seconds on, more games are in and the filters are drawn again.
    while (text(page, '#filters') === before) await page.clock.advance(100);
    expect(page.doc.activeElement?.id).toBe('f-tc');
    expect(page.doc.querySelector('#f-tc')).toBe(select);
    // A choice made in it now is heard: the report is drawn for it, and the list shows it to the end.
    const chosen = [...select.options].find((o) => o.value !== 'all')!.value;
    select.value = chosen;
    select.dispatchEvent(new page.window.Event('change', { bubbles: true }));
    await page.clock.runAll();
    expect(page.doc.getElementById('strip')!.hidden).toBe(true);
    expect(page.doc.querySelector<HTMLSelectElement>('#f-tc')!.value).toBe(chosen);
    expect(page.doc.querySelector('#f-tc')).toBe(select);
  });
});

describe('a large report', () => {
  it(`is put in the page ${PIECE} elements at a time at most, each piece in a task of its own`, async () => {
    const page = openPage({ url: `${SITE}?u=${U3K}` });
    const body = page.doc.getElementById('body')!;
    const strip = page.doc.getElementById('strip')!;
    const count = (): number => body.getElementsByTagName('*').length;
    let last = count();
    const added: number[] = [];
    // One task at a time, until every game is in.
    while (await page.clock.step()) {
      const now = count();
      if (now > last) added.push(now - last);
      last = now;
      // The line above the report says every game is in only once the report is all in the page.
      if (reportShowing(page) && strip.hidden) {
        expect(body.querySelectorAll('.card')).toHaveLength(8);
        expect(body.querySelector('#eng-go')).not.toBeNull();
      }
    }
    // The first report alone is larger than a piece: it came in more than one.
    expect(added.filter((n) => n > PIECE / 2).length).toBeGreaterThan(1);
    expect(Math.max(...added)).toBeLessThanOrEqual(PIECE);
    expect(page.errors).toEqual([]);
    expect(text(page, '#who p')).toContain('3,000 games');
  });
});
