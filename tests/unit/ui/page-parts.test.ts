// When a part of the page does not arrive. The old page was one file, so it was all there or
// not there at all. The new page is a page, a stylesheet, a script and two workers, and a
// visitor can have some of them and not others: the connection drops, or a release replaces a
// file while the page is open. These tests are about the script and the workers. They run the
// new page alone, in the stand-in browser the side-by-side tests use (tests/support/twin.ts),
// with the site's own code on both sides of each worker.

import { describe, expect, it } from 'vitest';
import { dumpCache, newProfile, type Profile } from '../../support/browser.ts';
import { openNew, snapshot, ui, SITE, type Side, type Visit } from '../../support/twin.ts';

const U300 = 'synthetic-player-300-games';
const MISSING =
  "Couldn't load games. Part of this page didn't download. Try again, or reload the page.Try again";
const BROKEN = "This page didn't finish loading. Part of it didn't download. Reload the page to try again.";

const opened = async (visit: Visit, profile: Profile = newProfile()): Promise<Side> => {
  const side = openNew(visit, profile);
  await side.clock.runAll();
  return side;
};
/** Do something on the page and let everything it starts finish. */
const act = async (side: Side, f: (s: Side) => void): Promise<void> => {
  f(side);
  await side.clock.runAll();
};
const text = (side: Side, selector: string): string => side.doc.querySelector(selector)?.textContent ?? '';
const status = (side: Side): string => {
  const el = side.doc.querySelector<HTMLElement>('#status')!;
  return el.hidden ? '' : (el.textContent ?? '');
};
const reportShowing = (side: Side): boolean => !side.doc.querySelector<HTMLElement>('#report')!.hidden;

describe('the worker that loads accounts does not arrive', () => {
  it('says so in place of looking a name up for ever, and has asked chess.com for nothing', async () => {
    const profile = newProfile();
    const side = await opened(
      { url: `${SITE}?u=${U300}`, workerMissing: { which: 'loader', times: 1 } },
      profile,
    );
    expect(status(side)).toBe(MISSING);
    expect(reportShowing(side)).toBe(false);
    expect(side.net.log).toEqual([]);
    expect(snapshot(side).storage).toEqual([]);
    expect(await dumpCache(profile)).toEqual([]);
    expect(side.errors).toEqual([]);
  });

  it('is asked for again by "Try again", and the report is drawn when it comes', async () => {
    const side = await opened({ url: `${SITE}?u=${U300}`, workerMissing: { which: 'loader', times: 1 } });
    await act(side, (s) => ui.click(s, '#retry'));
    expect(status(side)).toBe('');
    expect(text(side, '#who h2')).toBe(U300);
    // The profile, the list of archives and twelve months.
    expect(side.net.log).toHaveLength(14);
    expect(text(side, '#recent')).toBe(`Recent: ${U300}`);
  });

  it('says so each time it does not come', async () => {
    const side = await opened({ url: `${SITE}?u=${U300}`, workerMissing: { which: 'loader', times: 2 } });
    await act(side, (s) => ui.click(s, '#retry'));
    expect(status(side)).toBe(MISSING);
    expect(side.net.log).toEqual([]);
    await act(side, (s) => ui.click(s, '#retry'));
    expect(text(side, '#who h2')).toBe(U300);
  });

  it('shows nothing on a page that was not looking anything up, and the next name is looked up', async () => {
    const side = await opened({ workerMissing: { which: 'loader', times: 1 } });
    expect(status(side)).toBe('');
    expect(side.doc.querySelector('#hero')!.classList.contains('compact')).toBe(false);
    await act(side, (s) => ui.submit(s, U300));
    expect(text(side, '#who h2')).toBe(U300);
    expect(status(side)).toBe('');
  });

  it('does not keep the sample report from being built, which has a worker of its own', async () => {
    const side = await opened({ url: `${SITE}?sample`, workerMissing: { which: 'loader', times: 1 } });
    expect(text(side, '#who h2')).toBe('Sample Player');
    expect(status(side)).toBe('');
  });
});

describe('the worker that writes the sample does not arrive', () => {
  it('says so, and "Try again" builds the sample', async () => {
    const side = await opened({ url: `${SITE}?sample`, workerMissing: { which: 'sample', times: 1 } });
    expect(status(side)).toBe(MISSING);
    expect(side.doc.querySelector('#sample-note')).toBeNull();
    await act(side, (s) => ui.click(s, '#retry'));
    expect(status(side)).toBe('');
    expect(text(side, '#who h2')).toBe('Sample Player');
    expect(side.doc.querySelector('#sample-note')).not.toBeNull();
    expect(side.window.location.search).toBe('?sample');
    expect(side.net.log).toEqual([]);
  });

  it('does not keep a name from being looked up', async () => {
    const side = await opened({ url: `${SITE}?sample`, workerMissing: { which: 'sample', times: 9 } });
    expect(status(side)).toBe(MISSING);
    await act(side, (s) => ui.submit(s, U300));
    expect(text(side, '#who h2')).toBe(U300);
    expect(status(side)).toBe('');
    expect(side.doc.querySelector('#sample-note')).toBeNull();
  });
});

describe('the sample is left for a name while it is still being built', () => {
  it('writes nothing more about the sample to the page: no "Stopped", no progress', async () => {
    const side = openNew({ url: `${SITE}?sample` }, newProfile());
    // On the test's clock the whole sample takes no time, so leave it a few steps in.
    for (let i = 0; i < 12; i++) await side.clock.step();
    expect(status(side)).toMatch(/^Building the sample report.* of 51 months/);
    const before = side.writes.length;
    ui.submit(side, U300);
    await side.clock.runAll();
    const after = side.writes
      .slice(before)
      .filter((w) => w.where === 'status')
      .map((w) => w.html);
    expect(after.length).toBeGreaterThan(3);
    expect(after[0]).toContain(`Looking up ${U300}`);
    for (const html of after.slice(1)) expect(html).toContain(`Loading games for ${U300}`);
    expect(text(side, '#who h2')).toBe(U300);
    expect(status(side)).toBe('');
    expect(side.doc.querySelector('#sample-note')).toBeNull();
  });
});

describe("the app's script has not arrived yet", () => {
  const late = (url = SITE, stored: Record<string, string> = {}): Side =>
    openNew({ url, script: 'late' }, newProfile(stored));
  const STOPPED = 'Stopped. Enter a username to start again.';

  it('keeps a name that is submitted, and looks it up when the script arrives', async () => {
    const side = late();
    ui.submit(side, `  ${U300.toUpperCase()} `);
    await side.clock.runAll();
    expect(status(side)).toContain(`Looking up ${U300}`);
    expect(side.doc.querySelector('#hero')!.classList.contains('compact')).toBe(true);
    // The browser was not left to send the form off, and nothing has been asked for.
    expect(side.window.location.href).toBe(SITE);
    expect(side.net.log).toEqual([]);
    expect(side.errors).toEqual([]);

    side.arrive!();
    await side.clock.runAll();
    expect(text(side, '#who h2')).toBe(U300);
    expect(status(side)).toBe('');
    expect(side.window.location.search).toBe(`?u=${U300}`);
    expect(side.net.log).toHaveLength(14);
    expect(snapshot(side).storage).toEqual([['ci-users', JSON.stringify([U300])]]);
    expect(side.doc.querySelector('#go')!.hasAttribute('data-held')).toBe(false);
    expect(side.errors).toEqual([]);
  });

  it('looks the submitted name up, and not the one the address carried', async () => {
    const side = late(`${SITE}?u=synthetic-player-3000-games`);
    expect(status(side)).toContain('Looking up synthetic-player-3000-games');
    ui.submit(side, U300);
    side.arrive!();
    await side.clock.runAll();
    expect(text(side, '#who h2')).toBe(U300);
    expect(side.net.log.every((r) => r.url.includes(`/player/${U300}`))).toBe(true);
  });

  it('opens a link to a report as it always did when nothing was submitted meanwhile', async () => {
    const side = late(`${SITE}?u=${U300}`);
    side.arrive!();
    await side.clock.runAll();
    expect(text(side, '#who h2')).toBe(U300);
  });

  it('says that what was typed is not a username, and looks nothing up when the script arrives', async () => {
    const side = late();
    ui.submit(side, 'two words');
    expect(status(side)).toBe("That doesn't look like a chess.com username.");
    side.arrive!();
    await side.clock.runAll();
    expect(status(side)).toBe("That doesn't look like a chess.com username.");
    expect(side.net.log).toEqual([]);
  });

  it('looks up a name that is pressed in the recent list, when the script arrives', async () => {
    const side = late(SITE, { 'ci-users': JSON.stringify(['someone-else', U300]) });
    ui.click(side, `#recent [data-u="${U300}"]`);
    expect(status(side)).toContain(`Looking up ${U300}`);
    expect(side.net.log).toEqual([]);
    side.arrive!();
    await side.clock.runAll();
    expect(text(side, '#who h2')).toBe(U300);
    expect(side.window.location.search).toBe(`?u=${U300}`);
    expect(side.net.log).toHaveLength(14);
    expect(side.errors).toEqual([]);
  });

  it.each([
    ['a link to a report', `${SITE}?u=${U300}`],
    ['a link to the sample', `${SITE}?sample`],
  ])(
    'stops %s when "Cancel" is pressed, and asks chess.com for nothing when the script arrives',
    async (_what, url) => {
      const side = late(url);
      ui.click(side, '#cancel');
      expect(status(side)).toBe(STOPPED);
      side.arrive!();
      await side.clock.runAll();
      expect(status(side)).toBe(STOPPED);
      expect(reportShowing(side)).toBe(false);
      expect(side.net.log).toEqual([]);
      expect(snapshot(side).storage).toEqual([]);
      expect(side.window.location.href).toBe(url);
      expect(side.errors).toEqual([]);
      // The page works from here as it does after any lookup is stopped.
      await act(side, (s) => ui.submit(s, U300));
      expect(text(side, '#who h2')).toBe(U300);
    },
  );

  it('stops a name that was waiting when "Cancel" is pressed, and the address is not looked up in its place', async () => {
    const side = late(`${SITE}?u=synthetic-player-3000-games`);
    ui.submit(side, U300);
    ui.click(side, '#cancel');
    side.arrive!();
    await side.clock.runAll();
    expect(status(side)).toBe(STOPPED);
    expect(side.net.log).toEqual([]);
  });
});

describe("the app's script never arrives", () => {
  const never = async (url = SITE, before: (s: Side) => void = () => undefined): Promise<Side> => {
    const side = openNew({ url, script: 'late' }, newProfile());
    before(side);
    side.scriptFails!();
    await side.clock.runAll();
    return side;
  };

  it('says on the home page that the page did not finish loading, with a link that loads it again', async () => {
    const side = await never();
    expect(status(side)).toBe(BROKEN);
    const link = side.doc.querySelector<HTMLAnchorElement>('#status a')!;
    expect(link.textContent).toBe('Reload the page');
    expect(link.href).toBe(SITE);
    // The rest of the home page is as it was.
    expect(side.doc.querySelector('#hero')!.classList.contains('compact')).toBe(false);
  });

  it('says so on a link to a report, in place of "Looking up", and the link loads that report again', async () => {
    const side = await never(`${SITE}?u=${U300}`);
    expect(status(side)).toBe(BROKEN);
    expect(side.doc.querySelector<HTMLAnchorElement>('#status a')!.href).toBe(`${SITE}?u=${U300}`);
    expect(side.net.log).toEqual([]);
  });

  it('says so on a link to the sample', async () => {
    const side = await never(`${SITE}?sample`);
    expect(status(side)).toBe(BROKEN);
  });

  it('says so in place of a name that was waiting, and the link opens that name', async () => {
    const side = await never(SITE, (s) => ui.submit(s, U300));
    expect(status(side)).toBe(BROKEN);
    expect(side.doc.querySelector<HTMLAnchorElement>('#status a')!.href).toBe(`${SITE}?u=${U300}`);
    expect(side.net.log).toEqual([]);
  });

  it('opens the name that was submitted, and not the one the address carried', async () => {
    const side = await never(`${SITE}?u=synthetic-player-3000-games`, (s) => ui.submit(s, U300));
    expect(side.doc.querySelector<HTMLAnchorElement>('#status a')!.href).toBe(`${SITE}?u=${U300}`);
  });

  it('says so under the form when a name is submitted afterwards, and the form still goes nowhere', async () => {
    const side = await never();
    ui.submit(side, U300);
    await side.clock.runAll();
    expect(status(side)).toBe(BROKEN);
    expect(side.doc.querySelector('#hero')!.classList.contains('compact')).toBe(true);
    expect(side.window.location.href).toBe(SITE);
    expect(side.doc.querySelector<HTMLAnchorElement>('#status a')!.href).toBe(`${SITE}?u=${U300}`);
    expect(side.net.log).toEqual([]);
    expect(side.errors).toEqual([]);
  });
});
