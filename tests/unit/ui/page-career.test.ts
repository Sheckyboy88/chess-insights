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
  status,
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

/** Add a chess.com account to the report showing, with the form, as a visitor does. */
const addAccount = (p: Page, name: string): void => {
  ui.click(p, '#add-open');
  p.doc.querySelector<HTMLInputElement>('#add-user')!.value = name;
  ui.click(p, '#add button[type="submit"]');
};
/** Move the clock on, a little at a time, until `done` is true. */
const until = async (p: Page, done: () => boolean): Promise<void> => {
  for (let i = 0; i < 2000 && !done(); i++) await p.clock.advance(10);
  expect(done()).toBe(true);
};
/** How many games the line at the top of the report counts, and how many the body counts. */
const counts = (p: Page): { top: string; body: string } => ({
  top: /^([\d,]+) games/.exec(text(p, '#who p'))?.[1] ?? '',
  body: text(p, '#body .kpis .kpi b'),
});
const loading = (p: Page): boolean => !p.doc.getElementById('strip')!.hidden;
const PARTIAL = 'Findings come once every game is in.';
/** Run the engine check on the five newest losses of the report showing, and wait for its result. */
const checkFive = async (p: Page): Promise<void> => {
  await act(p, (q) => ui.choose(q, '#eng-n', '5'));
  await act(p, (q) => ui.click(q, '#eng-go'));
  expect(text(p, '#eng .facts li')).toMatch(/in 5 losses\)$/);
};
/** Whether the body of the report is the body of a report whose games are still arriving, and of the same games as the line at the top. */
const partialBody = (p: Page): void => {
  const { top, body } = counts(p);
  expect(body).toBe(top);
  expect(text(p, '#headline')).toBe(PARTIAL);
  expect(p.doc.querySelector('#body .finds')).toBeNull();
  expect(p.doc.querySelector('#eng')).toBeNull();
  expect(text(p, '#c-eng .empty')).toBe('The engine check opens once every game is in.');
};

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

describe('a PGN file added again to the report it is in', () => {
  /** Thirty games of anna's and bob's, in October 2026: the file is anna's. */
  const games = (): Blob =>
    new Blob(
      Array.from({ length: 30 }, (_, i) => {
        const day = String(1 + (i % 28)).padStart(2, '0');
        const [white, black] = i % 2 ? ['bob', 'anna'] : ['anna', 'bob'];
        const result = i % 3 ? '1-0' : '0-1';
        return [
          '[Event "Rated Blitz game"]',
          `[Site "https://lichess.org/g${String(i).padStart(7, '0')}"]`,
          `[Date "2026.10.${day}"]`,
          `[White "${white}"]`,
          `[Black "${black}"]`,
          `[Result "${result}"]`,
          `[UTCDate "2026.10.${day}"]`,
          `[UTCTime "10:${String(i).padStart(2, '0')}:00"]`,
          '[WhiteElo "1500"]',
          '[BlackElo "1510"]',
          '[TimeControl "300+0"]',
          '',
          `1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 ${result}`,
          '',
          '',
        ].join('\n');
      }),
      { type: 'text/plain' },
    );

  it('leaves the report loading, with the file in it, when it is added while the other account’s games arrive', async () => {
    const page = openPage({ url: `${SITE}?u=${U20K}` });
    await until(page, () => reportShowing(page));
    const file = games();
    ui.click(page, '#add-open');
    choose(page, '#add-pgn', file);
    await until(page, () => text(page, '#who p').includes('from 2 accounts'));
    expect(loading(page)).toBe(true);
    // The same file again, while the 20,000 games are still arriving.
    ui.click(page, '#add-open');
    choose(page, '#add-pgn', file);
    await page.clock.advance(5000);
    expect(page.errors).toEqual([]);
    expect(status(page)).toBe('');
    expect(loading(page)).toBe(true);
    expect(text(page, '#who p')).toContain('from 2 accounts');
    await page.clock.runAll();
    expect(status(page)).toBe('');
    expect(text(page, '#strip-title')).not.toBe('Stopped');
    expect(text(page, '#who')).toContain('anna in');
    expect(counts(page).body).toBe(counts(page).top);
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

describe('a report on which the engine check was run, when its career changes', () => {
  it('draws the body of the bigger career, and not the check or the findings of the smaller one, once an account is added', async () => {
    const page = await loadedPage({ url: `${SITE}?u=${U300}` });
    await checkFive(page);
    addAccount(page, U20K);
    // Some months of the new account are in, and more are on their way.
    await until(page, () => text(page, '#who p').includes('from 2 accounts'));
    await page.clock.advance(5000);
    expect(loading(page)).toBe(true);
    expect(page.window.location.search).toBe(`?u=${U300}&u=${U20K}`);
    expect(Number(counts(page).top.replace(/,/g, ''))).toBeGreaterThan(300);
    partialBody(page);
    // Once every game is in, the check is offered on the games of the bigger career.
    await page.clock.runAll();
    expect(text(page, '#eng-go')).toBe('Run engine check');
    expect(counts(page).body).toBe(counts(page).top);
  });

  it('draws the body of the account that is left when one is taken out of a stopped report', async () => {
    const page = await loadedPage({ url: `${SITE}?u=${U300}` });
    addAccount(page, U20K);
    await until(page, () => text(page, '#who p').includes('from 2 accounts'));
    await page.clock.advance(3000);
    ui.click(page, '#strip-cancel');
    await page.clock.runAll();
    expect(text(page, '#strip-title')).toBe('Stopped');
    await checkFive(page);
    ui.click(page, `#who .drop[data-drop="chess.com:${U300}"]`);
    await page.clock.advance(3000);
    expect(page.window.location.search).toBe(`?u=${U20K}`);
    expect(text(page, '#who')).not.toContain(U300);
    expect(loading(page)).toBe(true);
    partialBody(page);
  });

  it('draws the body of the games as they arrive after "Resume", without the findings of the stopped report', async () => {
    const page = openPage({ url: `${SITE}?u=${U20K}` });
    await until(page, () => reportShowing(page));
    await page.clock.advance(3000);
    ui.click(page, '#strip-cancel');
    await page.clock.runAll();
    const stopped = counts(page).top;
    await checkFive(page);
    ui.click(page, '#strip-resume');
    await page.clock.advance(6000);
    expect(loading(page)).toBe(true);
    expect(counts(page).top).not.toBe(stopped);
    partialBody(page);
  });

  it('checks nothing when "Run again" is pressed in the report that an added account is replacing, and leaves no card of it to press while the bigger report loads', async () => {
    const page = await loadedPage({ url: `${SITE}?u=${U300}` });
    await checkFive(page);
    const heard = page.engine.heard.length;
    addAccount(page, U20K);
    // The bigger report has not come yet: the card of the one account is still on the page.
    expect(text(page, '#eng-go')).toBe('Run again');
    ui.click(page, '#eng-go');
    expect(text(page, '#eng')).toBe(
      'Engine check stopped. The report changed before the check finished.Try again',
    );
    // Until every game of the bigger report is in, there is no card to press, and the engine is
    // asked nothing.
    await until(page, () => text(page, '#who p').includes('from 2 accounts'));
    expect(text(page, '#headline')).toBe(PARTIAL);
    for (let i = 0; i < 40 && text(page, '#headline') === PARTIAL; i++) {
      expect(page.doc.querySelector('#eng-go')).toBeNull();
      await page.clock.advance(250);
    }
    expect(page.engine.heard.slice(heard)).toEqual([]);
    await page.clock.runAll();
    expect(text(page, '#eng-go')).toBe('Run engine check');
  });

  it('stops a check that is running when an account is added, and asks the engine nothing more', async () => {
    const page = await loadedPage({ url: `${SITE}?u=${U300}` });
    await act(page, (p) => ui.choose(p, '#eng-n', '20'));
    ui.click(page, '#eng-go');
    await until(page, () => text(page, '#eng').startsWith('Analyzing game'));
    addAccount(page, U20K);
    const asked = page.engine.heard.filter((l) => l.startsWith('go ')).length;
    await until(page, () => text(page, '#who p').includes('from 2 accounts'));
    await page.clock.advance(3000);
    expect(loading(page)).toBe(true);
    partialBody(page);
    // The position the engine was on when the account was added is the last it was asked about.
    expect(page.engine.heard.filter((l) => l.startsWith('go ')).length).toBe(asked);
  });
});
