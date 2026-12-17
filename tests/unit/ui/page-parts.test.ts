// When a part of the page does not arrive. The old page was one file, so it was all there or
// not there at all. The new page is a page, a stylesheet, a script and two workers, and a
// visitor can have some of them and not others: the connection drops, or a release replaces a
// file while the page is open. These tests are about the script and the workers. They run the
// page alone, in the stand-in browser of tests/support/page-site.ts, with the site's own code
// on both sides of each worker.

import { describe, expect, it } from 'vitest';
import { LICHESS } from '../../../src/data/lichess.ts';
import { PKCE_KEY, TOKEN_KEY } from '../../../src/ui/sign-in.ts';
import { newProfile, type Profile } from '../../support/browser.ts';
import {
  act,
  database,
  loadedPage,
  openPage,
  reportShowing,
  SITE,
  status,
  stored,
  text,
  ui,
  view,
  type Page,
  type Visit,
} from '../../support/page-site.ts';

const U300 = 'synthetic-player-300-games';
const MISSING =
  "Couldn't load games. Part of this page didn't download. Try again, or reload the page.Try again";
const BROKEN = "This page didn't finish loading. Part of it didn't download. Reload the page to try again.";
/** The profile, the list of archives and the twelve months of the 300-game fixture. */
const ALL_300 = 14;

const opened = (visit: Visit, profile: Profile = newProfile()): Promise<Page> => loadedPage(visit, profile);

describe('the worker that loads accounts does not arrive', () => {
  it('says so in place of looking a name up for ever, and has asked chess.com for nothing', async () => {
    const profile = newProfile();
    const page = await opened(
      { url: `${SITE}?u=${U300}`, workerMissing: { which: 'loader', times: 1 } },
      profile,
    );
    expect(status(page)).toBe(MISSING);
    expect(reportShowing(page)).toBe(false);
    expect(page.requests).toEqual([]);
    expect(stored(page)).toEqual([]);
    // The worker that opens the database never ran.
    expect(await database(profile)).toBeNull();
    expect(page.errors).toEqual([]);
  });

  it('is asked for again by "Try again", and the report is drawn when it comes', async () => {
    const page = await opened({ url: `${SITE}?u=${U300}`, workerMissing: { which: 'loader', times: 1 } });
    await act(page, (p) => ui.click(p, '#retry'));
    expect(status(page)).toBe('');
    expect(text(page, '#who h2')).toBe(U300);
    expect(page.requests).toHaveLength(ALL_300);
    expect(text(page, '#recent')).toBe(`Recent: ${U300}`);
  });

  it('says so each time it does not come', async () => {
    const page = await opened({ url: `${SITE}?u=${U300}`, workerMissing: { which: 'loader', times: 2 } });
    await act(page, (p) => ui.click(p, '#retry'));
    expect(status(page)).toBe(MISSING);
    expect(page.requests).toEqual([]);
    await act(page, (p) => ui.click(p, '#retry'));
    expect(text(page, '#who h2')).toBe(U300);
  });

  it('shows nothing on a page that was not looking anything up, and the next name is looked up', async () => {
    const page = await opened({ workerMissing: { which: 'loader', times: 1 } });
    expect(status(page)).toBe('');
    expect(page.doc.querySelector('#hero')!.classList.contains('compact')).toBe(false);
    await act(page, (p) => ui.submit(p, U300));
    expect(text(page, '#who h2')).toBe(U300);
    expect(status(page)).toBe('');
  });

  it('does not keep the sample report from being built, which has a worker of its own', async () => {
    const page = await opened({ url: `${SITE}?sample`, workerMissing: { which: 'loader', times: 1 } });
    expect(text(page, '#who h2')).toBe('Sample Player');
    expect(status(page)).toBe('');
  });

  it('back from Lichess, says so in place of looking up the sign-in for ever, and "Try again" opens the report without it', async () => {
    const page = openPage({
      url: `${SITE}?code=the-code&state=the-state`,
      script: 'late',
      workerMissing: { which: 'loader', times: 1 },
    });
    page.window.sessionStorage.setItem(
      PKCE_KEY,
      JSON.stringify({
        verifier: 'v'.repeat(64),
        state: 'the-state',
        q: `u=${U300}`,
        redirect: SITE,
        client: 'x',
        name: 'someone',
      }),
    );
    expect(status(page)).toBe('Looking up your Lichess sign-in…\u00a0Cancel');
    page.arrive!();
    await page.clock.runAll();
    expect(status(page)).toBe(MISSING);
    expect(page.requests).toEqual([]);
    await act(page, (p) => ui.click(p, '#retry'));
    expect(status(page)).toBe('');
    expect(text(page, '#who h2')).toBe(U300);
    expect(page.requests).toHaveLength(ALL_300);
    expect(page.window.location.search).toBe(`?u=${U300}`);
    // While the games loaded, the line above the report said why they loaded without the sign-in.
    expect(page.seen.some((s) => s.includes("The Lichess sign-in wasn't finished."))).toBe(true);
    expect(page.errors).toEqual([]);
  });
});

describe('the worker that writes the sample does not arrive', () => {
  it('says so, and "Try again" builds the sample', async () => {
    const page = await opened({ url: `${SITE}?sample`, workerMissing: { which: 'sample', times: 1 } });
    expect(status(page)).toBe(MISSING);
    expect(page.doc.querySelector('#sample-note')).toBeNull();
    await act(page, (p) => ui.click(p, '#retry'));
    expect(status(page)).toBe('');
    expect(text(page, '#who h2')).toBe('Sample Player');
    expect(page.doc.querySelector('#sample-note')).not.toBeNull();
    expect(page.window.location.search).toBe('?sample');
    expect(page.requests).toEqual([]);
  });

  it('does not keep a name from being looked up', async () => {
    const page = await opened({ url: `${SITE}?sample`, workerMissing: { which: 'sample', times: 9 } });
    expect(status(page)).toBe(MISSING);
    await act(page, (p) => ui.submit(p, U300));
    expect(text(page, '#who h2')).toBe(U300);
    expect(status(page)).toBe('');
    expect(page.doc.querySelector('#sample-note')).toBeNull();
  });
});

describe('the sample is left for a name while it is still being built', () => {
  it('writes nothing more about the sample to the page: no "Stopped", no progress, no report', async () => {
    const page = openPage({ url: `${SITE}?sample` });
    // On the test's clock the whole sample takes no time, so leave it a few steps in.
    while (!view(page.doc).includes(' of 51 months')) expect(await page.clock.step()).toBe(true);
    const before = page.seen.length;
    ui.submit(page, U300);
    await page.clock.runAll();
    const after = page.seen.slice(before);
    expect(after[0]).toBe(`status: Looking up ${U300}…\u00a0Cancel`);
    expect(after.length).toBeGreaterThan(3);
    for (const said of after.slice(1, -1))
      expect(said).toMatch(new RegExp(`^strip: Loading games for ${U300} · `));
    // The line goes away once every game is in.
    expect(after[after.length - 1]).toBe('');
    expect(text(page, '#who h2')).toBe(U300);
    expect(page.doc.querySelector('#sample-note')).toBeNull();
    expect(page.logs).toEqual([expect.stringMatching(/^\[CI\] 300 games in /)]);
  });
});

describe("the app's script has not arrived yet", () => {
  const late = (url = SITE, storage: Record<string, string> = {}): Page =>
    openPage({ url, script: 'late' }, newProfile(storage));
  const STOPPED = 'Stopped. Enter a username to start again.';

  it('keeps a name that is submitted, and looks it up when the script arrives', async () => {
    const page = late();
    ui.submit(page, `  ${U300.toUpperCase()} `);
    await page.clock.runAll();
    expect(status(page)).toContain(`Looking up ${U300}`);
    expect(page.doc.querySelector('#hero')!.classList.contains('compact')).toBe(true);
    // The browser was not left to send the form off, and nothing has been asked for.
    expect(page.window.location.href).toBe(SITE);
    expect(page.requests).toEqual([]);
    expect(page.errors).toEqual([]);

    page.arrive!();
    await page.clock.runAll();
    expect(text(page, '#who h2')).toBe(U300);
    expect(status(page)).toBe('');
    expect(page.window.location.search).toBe(`?u=${U300}`);
    expect(page.requests).toHaveLength(ALL_300);
    expect(stored(page)).toEqual([['ci-careers', JSON.stringify([{ q: `u=${U300}`, label: U300 }])]]);
    expect(page.doc.querySelector('#go')!.hasAttribute('data-held')).toBe(false);
    expect(page.errors).toEqual([]);
  });

  it('looks the submitted name up, and not the one the address carried', async () => {
    const page = late(`${SITE}?u=synthetic-player-3000-games`);
    expect(status(page)).toContain('Looking up synthetic-player-3000-games');
    ui.submit(page, U300);
    page.arrive!();
    await page.clock.runAll();
    expect(text(page, '#who h2')).toBe(U300);
    expect(page.requests.every((r) => r.url.includes(`/player/${U300}`))).toBe(true);
  });

  it('opens a link to a report as it always did when nothing was submitted meanwhile', async () => {
    const page = late(`${SITE}?u=${U300}`);
    page.arrive!();
    await page.clock.runAll();
    expect(text(page, '#who h2')).toBe(U300);
  });

  it('says that what was typed is not a username, and looks nothing up when the script arrives', async () => {
    const page = late();
    ui.submit(page, 'two words');
    expect(status(page)).toBe("That doesn't look like a chess.com username.");
    page.arrive!();
    await page.clock.runAll();
    expect(status(page)).toBe("That doesn't look like a chess.com username.");
    expect(page.requests).toEqual([]);
  });

  it('looks up a name that is pressed in the recent list, when the script arrives', async () => {
    // The list as the page before step 3 kept it, which is read while there is no other.
    const page = late(SITE, { 'ci-users': JSON.stringify(['someone-else', U300]) });
    ui.click(page, `#recent [data-q="u=${U300}"]`);
    expect(status(page)).toContain(`Looking up ${U300}`);
    expect(page.requests).toEqual([]);
    page.arrive!();
    await page.clock.runAll();
    expect(text(page, '#who h2')).toBe(U300);
    expect(page.window.location.search).toBe(`?u=${U300}`);
    expect(page.requests).toHaveLength(ALL_300);
    expect(text(page, '#recent')).toBe(`Recent: ${U300}someone-else`);
    expect(page.errors).toEqual([]);
  });

  it.each([
    ['a link to a report', `${SITE}?u=${U300}`],
    ['a link to the sample', `${SITE}?sample`],
  ])(
    'stops %s when "Cancel" is pressed, and asks chess.com for nothing when the script arrives',
    async (_what, url) => {
      const page = late(url);
      ui.click(page, '#cancel');
      expect(status(page)).toBe(STOPPED);
      page.arrive!();
      await page.clock.runAll();
      expect(status(page)).toBe(STOPPED);
      expect(reportShowing(page)).toBe(false);
      expect(page.requests).toEqual([]);
      expect(stored(page)).toEqual([]);
      expect(page.window.location.href).toBe(url);
      expect(page.errors).toEqual([]);
      // The page works from here as it does after any lookup is stopped.
      await act(page, (p) => ui.submit(p, U300));
      expect(text(page, '#who h2')).toBe(U300);
    },
  );

  it('stops a name that was waiting when "Cancel" is pressed, and the address is not looked up in its place', async () => {
    const page = late(`${SITE}?u=synthetic-player-3000-games`);
    ui.submit(page, U300);
    ui.click(page, '#cancel');
    page.arrive!();
    await page.clock.runAll();
    expect(status(page)).toBe(STOPPED);
    expect(page.requests).toEqual([]);
  });

  // A tab holds a Lichess token while the account it was signed in for has games to load. A page
  // stopped before anything was asked says "Stopped", offers no "Resume", and so has nothing that
  // could use it: it is given back, and nothing else is asked.
  it.each([
    [
      'before the script arrives',
      (page: Page): void => {
        ui.click(page, '#cancel');
        page.arrive!();
      },
    ],
    [
      'once it has, before the worker that loads games is ready',
      (page: Page): void => {
        page.arrive!();
        ui.click(page, '#cancel');
      },
    ],
  ])('gives back the Lichess token this tab holds when "Cancel" is pressed %s', async (_when, stop) => {
    const page = late(`${SITE}?l=ben`);
    page.window.sessionStorage.setItem(TOKEN_KEY, JSON.stringify({ token: 'the-token', name: 'ben' }));
    stop(page);
    await page.clock.runAll();
    expect(status(page)).toBe(STOPPED);
    expect(page.window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    // Given back to Lichess, which here never answers, so the request is made again after each wait.
    expect(new Set(page.requests.map((r) => r.url))).toEqual(new Set([`${LICHESS}/api/token`]));
    expect(page.errors).toEqual([]);
  });
});

describe("the app's script never arrives", () => {
  const never = async (url = SITE, before: (p: Page) => void = () => undefined): Promise<Page> => {
    const page = openPage({ url, script: 'late' }, newProfile());
    before(page);
    page.scriptFails!();
    await page.clock.runAll();
    return page;
  };

  it('says on the home page that the page did not finish loading, with a link that loads it again', async () => {
    const page = await never();
    expect(status(page)).toBe(BROKEN);
    const link = page.doc.querySelector<HTMLAnchorElement>('#status a')!;
    expect(link.textContent).toBe('Reload the page');
    expect(link.href).toBe(SITE);
    // The rest of the home page is as it was.
    expect(page.doc.querySelector('#hero')!.classList.contains('compact')).toBe(false);
  });

  it('says so on a link to a report, in place of "Looking up", and the link loads that report again', async () => {
    const page = await never(`${SITE}?u=${U300}`);
    expect(status(page)).toBe(BROKEN);
    expect(page.doc.querySelector<HTMLAnchorElement>('#status a')!.href).toBe(`${SITE}?u=${U300}`);
    expect(page.requests).toEqual([]);
  });

  it('says so on a link to the sample', async () => {
    const page = await never(`${SITE}?sample`);
    expect(status(page)).toBe(BROKEN);
  });

  it('says so in place of a name that was waiting, and the link opens that name', async () => {
    const page = await never(SITE, (p) => ui.submit(p, U300));
    expect(status(page)).toBe(BROKEN);
    expect(page.doc.querySelector<HTMLAnchorElement>('#status a')!.href).toBe(`${SITE}?u=${U300}`);
    expect(page.requests).toEqual([]);
  });

  it('opens the name that was submitted, and not the one the address carried', async () => {
    const page = await never(`${SITE}?u=synthetic-player-3000-games`, (p) => ui.submit(p, U300));
    expect(page.doc.querySelector<HTMLAnchorElement>('#status a')!.href).toBe(`${SITE}?u=${U300}`);
  });

  it('says so under the form when a name is submitted afterwards, and the form still goes nowhere', async () => {
    const page = await never();
    ui.submit(page, U300);
    await page.clock.runAll();
    expect(status(page)).toBe(BROKEN);
    expect(page.doc.querySelector('#hero')!.classList.contains('compact')).toBe(true);
    expect(page.window.location.href).toBe(SITE);
    expect(page.doc.querySelector<HTMLAnchorElement>('#status a')!.href).toBe(`${SITE}?u=${U300}`);
    expect(page.requests).toEqual([]);
    expect(page.errors).toEqual([]);
  });
});

describe("the engine's worker fails after it has loaded", () => {
  it('ends the check with "Try again", which starts the engine afresh and checks the losses', async () => {
    const page = await opened({ url: `${SITE}?u=${U300}`, engine: 'crashes' });
    await act(page, (p) => ui.choose(p, '#eng-n', '5'));
    await act(page, (p) => ui.click(p, '#eng-go'));
    expect(text(page, '#eng')).toBe('Engine check stopped. The engine crashed in this browser.Try again');
    expect(page.engine.started).toHaveLength(1);
    expect(page.engine.stopped).toBe(1);
    // The next worker answers.
    page.engine.mode = 'ok';
    await act(page, (p) => ui.click(p, '#eng-go'));
    expect(page.engine.started).toHaveLength(2);
    expect(text(page, '#eng .facts li')).toMatch(/in 10 losses\)$/);
    expect(page.errors).toEqual([]);
  });
});
