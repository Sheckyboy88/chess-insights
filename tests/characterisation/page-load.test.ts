// The old page and the new page, side by side: opening the page and loading a report.
// tests/support/twin.ts explains how the two are run and compared: once neither is in the middle
// of a lookup, after every `act`, at the end of every `finish`, and at every moment of a `wait`
// at which neither is busy.

import { describe, expect, it } from 'vitest';
import { snapshot, statusOf, Twin, ui, SITE, type LeaveOut } from '../support/twin.ts';

const U300 = 'synthetic-player-300-games';
const U3000 = 'synthetic-player-3000-games';
const U20000 = 'synthetic-player-20000-games';
const AWKWARD = 'synthetic-awkward-archive-1';

/**
 * Left out of a few comparisons until a defect of the new page is fixed. The last commit of the
 * pull request takes this out again, and those comparisons then fail until the page is changed.
 */
const UNTIL_FIXED: LeaveOut = {
  address:
    'Until fixed: the new page leaves the address of a link as it was, where the old page wrote the name in it as it reads it.',
};

describe('opening the page', () => {
  it('shows the same home page, and asks nobody for anything', async () => {
    const t = await Twin.open();
    expect(t.text('h1')).toBe("Find out what's really costing you games");
    expect(t.has('#status[hidden]')).toBe(true);
    expect(t.has('#report[hidden]')).toBe(true);
    expect(t.text('.legal')).toContain('Not affiliated with Chess.com');
    await t.finish();
    expect(t.old.net.log).toEqual([]);
    expect(t.neu.net.log).toEqual([]);
    expect(t.old.clock.ran).toBe(0);
    await t.close();
  });

  it('loads a report from a link, the same once it has loaded', async () => {
    const t = await Twin.open({ url: `${SITE}?u=${U300}` });
    expect(t.status).toContain(`Looking up ${U300}`);
    const took = await t.finish();
    expect(took).toBeGreaterThan(100);
    expect(t.status).toBe('');
    expect(t.text('#who h2')).toBe(U300);
    expect(t.text('#who p')).toMatch(/^300 games from Jan 2026 to Dec 2026 · member since 20\d\d$/);
    expect(t.text('#headline')).toMatch(/losses are on time/);
    // The profile, the list of archives and twelve months, on each page.
    expect(t.old.net.log).toHaveLength(14);
    expect(t.neu.net.log).toHaveLength(14);
    expect(t.old.logs).toEqual([expect.stringMatching(/^info: \[CI\] 300 games in \d+\.\ds$/)]);
    await t.close();
  });

  it('paints a link in its loading state before the app arrives, as the old page showed it at once', async () => {
    for (const query of [`?u=${U300}`, '?u=Synthetic-Player-300-Games', '?u=no', '?u=!', '?x=1', '']) {
      const t = await Twin.open({ url: SITE + query });
      const first = t.neu.firstPaint!;
      const old = snapshot(t.old);
      // Everything but the address, which the old page cleaned at once.
      expect({ ...first, url: '' }, query).toEqual({ ...old, url: '' });
      const leaveOut = query === '?u=Synthetic-Player-300-Games' ? UNTIL_FIXED : {};
      await t.finish('once both have finished', leaveOut);
      await t.close({ leaveOut });
    }
  });

  it.each([
    ['  @Synthetic-Player-300-Games '],
    ['https://www.chess.com/member/Synthetic-Player-300-Games'],
    ['chess.com/stats/live/synthetic-player-300-games?tab=x'],
    ['www.chess.com/players/synthetic-player-300-games/'],
    ['HTTPS://WWW.CHESS.COM/PLAYER/SYNTHETIC-PLAYER-300-GAMES'],
  ])('loads a report from %j typed into the box', async (typed) => {
    const t = await Twin.open();
    await t.both('typing a name', (s) => ui.submit(s, typed));
    for (const side of [t.old, t.neu]) {
      expect(side.window.location.search, side.kind).toBe(`?u=${U300}`);
      expect(side.doc.querySelector<HTMLInputElement>('#user')!.value, side.kind).toBe(U300);
    }
    await t.finish();
    expect(t.text('#who h2')).toBe(U300);
    await t.close();
  });

  it('turns away what cannot be a username, and asks nobody', async () => {
    const t = await Twin.open();
    for (const typed of [
      'a',
      'has space',
      'ünïcode',
      'x'.repeat(31),
      '<b>bold</b>',
      'chess.com/member/',
      '@',
      '   ',
      'a.b',
    ]) {
      await t.act(`typing ${JSON.stringify(typed)}`, (s) => ui.submit(s, typed));
      expect(t.status, typed).toBe("That doesn't look like a chess.com username.");
    }
    // An empty box: the browser itself refuses to submit a required field.
    await t.act('pressing the button with nothing typed', (s) => ui.submit(s, ''));
    await t.finish();
    expect(t.old.net.log).toEqual([]);
    expect(t.neu.net.log).toEqual([]);
    expect(t.old.window.location.search).toBe('');
    await t.close();
  });

  it.each([
    ['?u=', 'home'],
    ['?u=a', 'refused'],
    ['?u=%3Cb%3E', 'refused'],
    ['?u=Synthetic-Player-300-Games&x=1#frag', 'report'],
    ['?x=1&u=%20%40synthetic-player-300-games', 'report'],
    ['?u=https%3A%2F%2Fwww.chess.com%2Fmember%2Fsynthetic-player-300-games', 'report'],
    ['?U=synthetic-player-300-games', 'home'],
    ['#u=synthetic-player-300-games', 'home'],
  ])('reads the link %s the same way', async (query, outcome) => {
    const t = await Twin.open({ url: SITE + query });
    const leaveOut = outcome === 'report' ? UNTIL_FIXED : {};
    await t.finish('once both have finished', leaveOut);
    if (outcome === 'home') expect(t.has('#status[hidden]')).toBe(true);
    else if (outcome === 'refused') expect(t.status).toBe("That doesn't look like a chess.com username.");
    else expect(t.text('#who h2')).toBe(U300);
    await t.close({ leaveOut });
  });
});

describe('the whole report', () => {
  it('is the same for the 3,000-game fixture', async () => {
    const t = await Twin.open({ url: `${SITE}?u=${U3000}` });
    await t.finish();
    expect(t.text('#who p')).toMatch(/^Synthetic Player · 3,000 games from May 2022 to Dec 2026/);
    expect(t.text('.warn')).toBe('86 variant games (like Chess960) are left out. ');
    expect(t.old.doc.querySelectorAll('.card')).toHaveLength(8);
    expect(t.old.net.log).toHaveLength(53);
    await t.close();
  });

  it('is the same for the 20,000-game fixture', async () => {
    const t = await Twin.open({ url: `${SITE}?u=${U20000}` });
    await t.finish();
    expect(t.text('#who p')).toMatch(/^20,000 games from Nov 2010 to Dec 2026/);
    expect(t.old.net.log).toHaveLength(196);
    await t.close();
  });

  it('is the same for the archive written to be awkward', async () => {
    const t = await Twin.open({ url: `${SITE}?u=${AWKWARD}` });
    await t.finish();
    // The profile's name is escaped, its title shown, its avatar and its address refused.
    expect(t.old.doc.querySelector('#who')!.innerHTML).toContain('A &lt;Name&gt; &amp; Co');
    expect(t.text('#who .tt')).toBe('NM');
    expect(t.has('#who img')).toBe(false);
    expect(t.has('#who a')).toBe(false);
    expect(t.text('.warn')).toBe('2 variant games (like Chess960) are left out. ');
    await t.close();
  });

  it('shows an avatar only from an https address, and links only to chess.com', async () => {
    const t = await Twin.open({ url: `${SITE}?u=${U300}` });
    await t.finish();
    expect(t.old.doc.querySelector('#who img')!.getAttribute('src')).toMatch(
      /^https:\/\/images\.chesscomfiles\.com\//,
    );
    expect(t.old.doc.querySelector('#who a')!.getAttribute('href')).toBe(
      'https://www.chess.com/member/Synthetic-Player-300-Games',
    );
    await t.close();
  });
});

describe('the comparison itself', () => {
  // If these did not fail, every other test in these files would pass whatever the pages did.
  const loaded = async (): Promise<Twin> => {
    const t = await Twin.open({ url: `${SITE}?u=${U300}`, clipboard: 'ok' });
    await t.finish();
    return t;
  };

  it('fails when one page shows a different number', async () => {
    const t = await loaded();
    const kpi = t.neu.doc.querySelector('.kpi b')!;
    kpi.textContent = String(Number(kpi.textContent) + 1);
    expect(() => t.compare('after tampering')).toThrow(/the report/);
  });

  it('fails when one page hides what the other shows', async () => {
    const t = await loaded();
    t.neu.doc.querySelector<HTMLElement>('#report')!.hidden = true;
    expect(() => t.compare('after tampering')).toThrow(/the report/);
  });

  it('fails when a form control holds a different value', async () => {
    const t = await loaded();
    t.neu.doc.querySelector<HTMLInputElement>('#f-rated')!.checked = true;
    expect(() => t.compare('after tampering')).toThrow(/the report/);
  });

  it('fails when one page stored something else', async () => {
    const t = await loaded();
    t.neu.window.localStorage.setItem('ci-careers', JSON.stringify([{ q: 'u=someone-else', label: 'x' }]));
    expect(() => t.compare('after tampering')).toThrow(/the recent list/);
  });

  it('fails when the address differs', async () => {
    const t = await loaded();
    t.neu.window.history.replaceState(null, '', '?u=other');
    expect(() => t.compare('after tampering')).toThrow(/the address/);
  });

  it('fails when one page logged something else', async () => {
    const t = await loaded();
    t.neu.logs.push('info: extra');
    expect(() => t.compare('after tampering')).toThrow(/the console/);
  });

  it('fails when the title differs', async () => {
    const t = await loaded();
    t.neu.doc.title = 'Chess Insights';
    expect(() => t.compare('after tampering')).toThrow(/the title/);
  });

  it('fails when the page around the report differs, the username box included', async () => {
    const t = await loaded();
    t.neu.doc.querySelector('footer p')!.append(' And more.');
    expect(() => t.compare('after tampering')).toThrow(/the page around the report/);
    const u = await loaded();
    u.neu.doc.querySelector<HTMLInputElement>('#user')!.value = 'someone-else';
    expect(() => u.compare('after tampering')).toThrow(/the page around the report/);
  });

  it('fails when a passage that the new page changed on purpose is changed again', async () => {
    const t = await loaded();
    const footer = t.neu.doc.querySelector('footer')!;
    footer.innerHTML = footer.innerHTML.replace(
      'A PGN file you read never leaves your browser.',
      'Something else.',
    );
    expect(() => t.compare('after tampering')).toThrow(/does not hold this once/);
  });

  it('fails when the status area says something else, or is shown on one page only', async () => {
    const t = await loaded();
    const status = t.neu.doc.querySelector<HTMLElement>('#status')!;
    status.hidden = false;
    expect(() => t.compare('after tampering')).toThrow(/the status area/);
    const u = await Twin.open({ url: `${SITE}?u=a` });
    await u.finish();
    expect(statusOf(u.neu)).toBe("That doesn't look like a chess.com username.");
    u.neu.doc.querySelector('#status p')!.textContent = 'Something else.';
    expect(() => u.compare('after tampering')).toThrow(/the status area/);
  });

  it('fails when the recent list shows something else', async () => {
    const t = await loaded();
    t.neu.doc.querySelector('#recent button')!.textContent = 'someone-else';
    expect(() => t.compare('after tampering')).toThrow(/the recent list/);
  });

  it('fails when one page threw an error that nothing caught, and the other did not', async () => {
    const t = await loaded();
    t.neu.errors.push('TypeError');
    expect(() => t.compare('after tampering')).toThrow(/uncaught errors/);
  });

  it('fails when one page put something else on the clipboard', async () => {
    const t = await loaded();
    t.neu.copied.push(`${SITE}?u=someone-else`);
    expect(() => t.compare('after tampering')).toThrow(/the clipboard/);
  });

  it("fails when the engine check's box differs, the number of losses to check included", async () => {
    const t = await loaded();
    t.neu.doc.querySelector('#eng-go')!.textContent = 'Run';
    expect(() => t.compare('after tampering')).toThrow(/the engine check's box/);
    const u = await loaded();
    const n = u.neu.doc.querySelector<HTMLSelectElement>('#eng-n')!;
    n.value = n.value === '20' ? '5' : '20';
    expect(() => u.compare('after tampering')).toThrow(/the engine check's box/);
  });

  it('fails when one page told the engine something else', async () => {
    const t = await loaded();
    t.neu.engine.heard.push('go depth 12 movetime 400');
    expect(() => t.compare('after tampering')).toThrow(/what the engine was told/);
  });

  it('still compares everything that a comparison does not name to leave out', async () => {
    const t = await loaded();
    const kpi = t.neu.doc.querySelector('.kpi b')!;
    kpi.textContent = String(Number(kpi.textContent) + 1);
    const all = { address: 'a', status: 'a', recent: 'a', console: 'a', errors: 'a' };
    expect(() => t.compare('after tampering', all)).toThrow(/the report/);
    t.neu.doc.querySelector('footer p')!.append(' And more.');
    expect(() => t.compare('after tampering', { ...all, report: 'a' })).toThrow(/the page around the report/);
  });

  it('will not compare two pages while either is in the middle of a lookup', async () => {
    const t = await Twin.open();
    await expect(t.act('typing a name', (s) => ui.submit(s, U300))).rejects.toThrow(/cannot be compared yet/);
  });
});
