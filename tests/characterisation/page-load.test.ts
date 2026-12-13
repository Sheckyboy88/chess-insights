// The old page and the new page, side by side: opening the page and loading a report.
// tests/support/twin.ts explains how the two are run and compared. Every `act`, and every
// moment of every `wait` and `finish`, ends with the two being compared in full.

import { describe, expect, it } from 'vitest';
import { snapshot, Twin, ui, SITE } from '../support/twin.ts';

const U300 = 'synthetic-player-300-games';
const U3000 = 'synthetic-player-3000-games';
const U20000 = 'synthetic-player-20000-games';
const AWKWARD = 'synthetic-awkward-archive-1';

describe('opening the page', () => {
  it('shows the same home page, and asks nobody for anything', async () => {
    const t = await Twin.open();
    expect(t.text('h1')).toBe("Find out what's really costing you games");
    expect(t.has('#status[hidden]')).toBe(true);
    expect(t.has('#report[hidden]')).toBe(true);
    expect(t.text('.legal')).toContain('Not affiliated with Chess.com');
    await t.finish();
    expect(t.old.net.log).toEqual([]);
    expect(t.old.clock.ran).toBe(0);
    await t.close();
  });

  it('loads a report from a link, the same at every moment', async () => {
    const t = await Twin.open({ url: `${SITE}?u=${U300}` });
    expect(t.status).toContain(`Looking up ${U300}`);
    const took = await t.finish();
    expect(took).toBeGreaterThan(100);
    expect(t.status).toBe('');
    expect(t.text('#who h2')).toBe(U300);
    expect(t.text('#who p')).toMatch(/^300 games from Jan 2026 to Dec 2026 · member since 20\d\d$/);
    expect(t.text('#headline')).toMatch(/losses are on time/);
    // The profile, the list of archives and twelve months.
    expect(t.old.net.log).toHaveLength(14);
    expect(t.old.logs).toEqual([expect.stringMatching(/^info: \[CI\] 300 games in \d+\.\ds$/)]);
    // One comparison for every moment at which something happened.
    expect(t.compared).toBeGreaterThan(14);
    await t.close();
  });

  it('paints a link in its loading state before the app arrives, as the old page showed it at once', async () => {
    for (const query of [`?u=${U300}`, '?u=Synthetic-Player-300-Games', '?u=no', '?u=!', '?x=1', '']) {
      const t = await Twin.open({ url: SITE + query });
      const first = t.neu.firstPaint!;
      const old = snapshot(t.old);
      // Everything but the address, which the app cleans when it starts.
      expect(first.body, query).toEqual(old.body);
      expect(first.controls, query).toEqual(old.controls);
      await t.finish();
      await t.close();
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
    await t.act('typing a name', (s) => ui.submit(s, typed));
    expect(t.old.window.location.search).toBe(`?u=${U300}`);
    expect(t.old.doc.querySelector<HTMLInputElement>('#user')!.value).toBe(U300);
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
    await t.finish();
    if (outcome === 'home') expect(t.has('#status[hidden]')).toBe(true);
    else if (outcome === 'refused') expect(t.status).toBe("That doesn't look like a chess.com username.");
    else expect(t.text('#who h2')).toBe(U300);
    await t.close();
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
    expect(t.compared).toBeGreaterThan(150);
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
    const t = await Twin.open({ url: `${SITE}?u=${U300}` });
    await t.finish();
    return t;
  };

  it('fails when one page shows a different number', async () => {
    const t = await loaded();
    const kpi = t.neu.doc.querySelector('.kpi b')!;
    kpi.textContent = String(Number(kpi.textContent) + 1);
    expect(() => t.compare('after tampering')).toThrow(/the page/);
  });

  it('fails when one page hides what the other shows', async () => {
    const t = await loaded();
    t.neu.doc.querySelector<HTMLElement>('#report')!.hidden = true;
    expect(() => t.compare('after tampering')).toThrow(/the page/);
  });

  it('fails when a form control holds a different value', async () => {
    const t = await loaded();
    t.neu.doc.querySelector<HTMLInputElement>('#f-rated')!.checked = true;
    expect(() => t.compare('after tampering')).toThrow(/the page/);
  });

  it('fails when one page made a request the other did not', async () => {
    const t = await loaded();
    void t.neu.net.fetch('https://api.chess.com/pub/player/someone-else');
    expect(() => t.compare('after tampering')).toThrow(/the requests/);
  });

  it('fails when one page wrote the same thing a moment later', async () => {
    const t = await loaded();
    for (const side of [t.old, t.neu]) ui.click(side, '[data-cls="rapid"]');
    t.neu.writes[t.neu.writes.length - 1].at += 1;
    expect(() => t.compare('after tampering')).toThrow(/what was written/);
  });

  it('fails when one page stored something else', async () => {
    const t = await loaded();
    t.neu.window.localStorage.setItem('ci-users', '[]');
    expect(() => t.compare('after tampering')).toThrow(/the page/);
  });

  it('fails when the address differs', async () => {
    const t = await loaded();
    t.neu.window.history.replaceState(null, '', '?u=other');
    expect(() => t.compare('after tampering')).toThrow(/the page/);
  });

  it('fails when one page logged something else', async () => {
    const t = await loaded();
    t.neu.logs.push('info: extra');
    expect(() => t.compare('after tampering')).toThrow(/the console/);
  });
});
