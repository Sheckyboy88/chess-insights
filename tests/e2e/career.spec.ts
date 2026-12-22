// The career section in a browser: drawn between the filters and the cards of every report, from
// a script of its own that the page fetches with a lookup's first report, and worked out by a worker of
// its own once every game is in. The picture is read back pixel by pixel, so a square drawn in
// the wrong colour, or a record shown on the wrong games, fails here. The numbers themselves are
// tested in tests/unit/core/records.test.ts, and the markup, the view and what passes between the
// page and the workers in tests/unit/ui/career-*.test.ts.

import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import type { Page } from '@playwright/test';
import { expect, LICHESS_USERS, lose, NEW, note, openReport, PARTS, test, USERS } from './support/site.ts';

/** Wait until the picture has filled in. */
const drawn = (page: Page): Promise<void> =>
  expect(page.locator('#cr-c')).toHaveAttribute('data-drawn', '1', { timeout: 30_000 });

/** Wins, draws and losses, as the section's heading counts them. */
async function counted(page: Page): Promise<{ w: number; d: number; l: number }> {
  const text = await page.locator('.cr-sub').innerText();
  const n = (word: RegExp): number => Number(word.exec(text)?.[1].replace(/,/g, '') ?? 0);
  return { w: n(/([\d,]+) wins?\b/), d: n(/([\d,]+) draws?\b/), l: n(/([\d,]+) loss(?:es)?\b/) };
}

/**
 * The picture's pixels at full strength in the colour of a win and of a loss. Squares are whole
 * pixels, so each game's square adds the same number of them.
 */
function pixels(page: Page): Promise<{ win: number; loss: number }> {
  return page.evaluate(() => {
    const canvas = document.getElementById('cr-c') as HTMLCanvasElement;
    const css = getComputedStyle(document.getElementById('career')!);
    const rgb = (name: string): number[] => {
      const probe = document.createElement('i');
      probe.style.color = css.getPropertyValue(name).trim();
      document.body.append(probe);
      const c = getComputedStyle(probe).color;
      probe.remove();
      return c.match(/\d+/g)!.slice(0, 3).map(Number);
    };
    const want = { win: rgb('--cw'), loss: rgb('--cl') };
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
    const n = { win: 0, loss: 0 };
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] !== 255) continue;
      for (const k of ['win', 'loss'] as const)
        if (data[i] === want[k][0] && data[i + 1] === want[k][1] && data[i + 2] === want[k][2]) n[k]++;
    }
    return n;
  });
}

test('is drawn between the filters and the cards, with every game on the picture in its colour', async ({
  visitor,
}) => {
  const { page, net } = await visitor();
  await openReport(page, NEW, USERS[3000]);
  await expect(page.locator('#career')).toBeVisible();
  expect(
    await page.evaluate(() => [...document.getElementById('report')!.children].map((e) => e.id)),
  ).toEqual(['who', 'add', 'filters', 'career', 'body']);
  await expect(page.locator('#cr-h')).toHaveText(/^3,000 games, (Apr|May) 2022 to Dec 2026$/);
  await drawn(page);
  const c = await counted(page);
  expect(c.w + c.d + c.l).toBe(3000);
  const px = await pixels(page);
  // Every win has a square of the same size, and so does every loss.
  const side = Math.sqrt(px.win / c.w);
  expect(Number.isInteger(side)).toBe(true);
  expect(side).toBeGreaterThanOrEqual(4);
  expect(px.loss).toBe(c.l * side * side);
  // Payments are off: the three free records, and no offer.
  await expect(page.locator('.cr-free .cr-rec h3')).toHaveText([
    'Longest winning streak',
    'Longest losing streak',
    'Peak rating',
  ]);
  await expect(page.locator('.cr-full')).toHaveCount(0);
  await expect(page.locator('#cr-buy')).toHaveCount(0);
  expect(net.console.filter((l) => /^(error|warning):/.test(l))).toEqual([]);
});

test('shows a record on the picture: its games at full strength and the rest faded', async ({ visitor }) => {
  const { page } = await visitor();
  await openReport(page, NEW, USERS[3000]);
  await drawn(page);
  const before = await pixels(page);
  const run = Number((await page.locator('[data-rec="win"] .cr-v b').innerText()).replace(/,/g, ''));
  await page.locator('[data-rec="win"] .cr-show').click();
  await expect(page.locator('#cr-hl')).toHaveText(
    `Showing longest winning streak: ${run} games. Show every game`,
  );
  await expect(page.locator('[data-rec="win"] .cr-show')).toHaveAttribute('aria-pressed', 'true');
  const shown = await pixels(page);
  const c = await counted(page);
  const square = before.win / c.w;
  expect(shown.win).toBe(run * square);
  expect(shown.loss).toBe(0);
  await page.locator('#cr-hl button').click();
  await expect(page.locator('#cr-hl')).toBeHidden();
  expect(await pixels(page)).toEqual(before);
});

test('can be read with the keyboard alone, a game at a time', async ({ visitor }) => {
  const { page } = await visitor();
  await openReport(page, NEW, USERS[300]);
  await drawn(page);
  await page.evaluate(() => {
    (window as unknown as { opened: string[] }).opened = [];
    window.open = (u?: string | URL) => {
      (window as unknown as { opened: string[] }).opened.push(String(u));
      return null;
    };
  });
  await page.locator('#cr-c').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#cr-say')).toHaveText(/^Game 300 of 300\. (Win|Loss|Draw) as (White|Black)/);
  await expect(page.locator('#cr-tip')).toBeVisible();
  await page.keyboard.press('Home');
  await expect(page.locator('#cr-say')).toHaveText(/^Game 1 of 300\. /);
  await page.keyboard.press('ArrowDown');
  await expect(page.locator('#cr-say')).not.toHaveText(/^Game 1 of 300\. /);
  await page.keyboard.press('Enter');
  const opened = await page.evaluate(() => (window as unknown as { opened: string[] }).opened);
  expect(opened).toHaveLength(1);
  expect(opened[0]).toMatch(/^https:\/\/www\.chess\.com\/game\//);
  await page.keyboard.press('Escape');
  await expect(page.locator('#cr-tip')).toBeHidden();
  // Tab goes on from the picture to the records' buttons.
  await page.keyboard.press('Tab');
  await expect(page.locator('[data-rec="win"] .cr-show')).toBeFocused();
});

test('keeps the note the mouse put up while the pointer moves onto it, and pins it when pressed', async ({
  visitor,
}) => {
  const { page } = await visitor();
  await openReport(page, NEW, USERS[300]);
  await drawn(page);
  const tip = page.locator('#cr-tip');
  // A win's square about halfway down the picture, found by its colour, and a point inside it.
  const { x, y } = await page.evaluate(() => {
    const canvas = document.getElementById('cr-c') as HTMLCanvasElement;
    const probe = document.createElement('i');
    probe.style.color = getComputedStyle(document.getElementById('career')!).getPropertyValue('--cw').trim();
    document.body.append(probe);
    const want = getComputedStyle(probe).color.match(/\d+/g)!.slice(0, 3).map(Number);
    probe.remove();
    const { width, height } = canvas;
    const { data } = canvas.getContext('2d')!.getImageData(0, 0, width, height);
    const k = width / canvas.clientWidth;
    const r = canvas.getBoundingClientRect();
    for (let py = Math.floor(height / 2); py < height; py++)
      for (let px = 0; px < width; px++) {
        const i = (py * width + px) * 4;
        if (data[i + 3] === 255 && data[i] === want[0] && data[i + 1] === want[1] && data[i + 2] === want[2])
          return { x: Math.round(r.left + px / k + 2), y: Math.round(r.top + py / k + 2) };
      }
    throw new Error('No win on the lower half of the picture.');
  });
  await page.mouse.move(x, y);
  await expect(tip).toBeVisible();
  const game = await tip.innerText();
  // Straight onto the middle of the note, a pixel at a time, across the gap between them (WCAG 1.4.13).
  const at = (await tip.boundingBox())!;
  const to = Math.round(at.y + at.height / 2);
  await page.mouse.move(x, to, { steps: Math.abs(to - y) });
  await expect(tip).toBeVisible();
  expect(await tip.innerText()).toBe(game);
  await expect(tip).not.toHaveClass(/pinned/);
  // Pressed, the note keeps its game and gains its buttons.
  await page.mouse.click(x, to);
  await expect(tip).toHaveClass(/pinned/);
  expect((await tip.innerText()).startsWith(game)).toBe(true);
  await expect(tip.locator('[data-tip="close"]')).toBeVisible();
});

test('reads out a month under the mouse, holds it for a click, and an hour of the clock from the keyboard', async ({
  visitor,
}) => {
  const { page } = await visitor();
  await page.goto(`${NEW}?sample&pass=preview`);
  await expect(page.locator('#report')).toBeVisible({ timeout: 60_000 });
  await drawn(page);
  const river = page.locator('.cr-river-box');
  await river.scrollIntoViewIfNeeded();
  const box = (await river.boundingBox())!;
  const tip = river.locator('.cr-rtip');
  // The mouse, moved a few pixels at a time from below the chart, over its last month.
  await page.mouse.move(box.x + box.width / 2, box.y + box.height + 30);
  await page.mouse.move(box.x + box.width - 2, box.y + box.height / 2, { steps: 10 });
  await expect(tip).toBeVisible();
  const month = await tip.locator('.cr-tip-t').innerText();
  expect(month).toMatch(/^[A-Z][a-z]{2} \d{4}: [\d,]+ games?$/);
  // The note is inside the chart, to the left of its line, which is on the last month.
  const at = (await tip.boundingBox())!;
  const line = (await river.locator('.cr-guide').boundingBox())!;
  expect(at.x).toBeGreaterThanOrEqual(box.x - 0.5);
  expect(at.x + at.width).toBeLessThanOrEqual(line.x);
  expect(line.x).toBeGreaterThan(box.x + box.width * 0.9);
  // Held by a click, it stays while the mouse crosses other months onto it.
  await page.mouse.down();
  await page.mouse.up();
  await page.mouse.move(at.x + at.width / 2, at.y + at.height / 2, { steps: 20 });
  await expect(tip.locator('.cr-tip-t')).toHaveText(month);
  // Escape lets it go.
  await page.keyboard.press('Escape');
  await expect(tip).toBeHidden();
  await expect(river.locator('.cr-guide')).toBeHidden();

  // The clock, unlocked in the preview, from the keyboard: its busiest hour first. The box for a
  // key comes a few tasks after the press: an Enter before then would press the same button again.
  await page.locator('#cr-buy').click();
  await expect(page.locator('#cr-key-in')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('.cr-full:not(.cr-locked)')).toBeVisible();
  const clock = page.locator('.cr-clock-box');
  await clock.focus();
  await page.keyboard.press('ArrowRight');
  const note = clock.locator('.cr-rtip');
  await expect(note).toBeVisible();
  const hour = await note.innerText();
  expect(await clock.getAttribute('aria-label')).toContain(`The busiest hour was ${hour}.`);
  await expect(page.locator('[data-say="clock"]')).toHaveText(`${hour}.`);
  // The cell it is about is outlined, and the note is clear of it, for every hour of a day.
  for (let h = 0; h < 24; h++) {
    const cell = (await clock.locator('path.hot').boundingBox())!;
    const n = (await note.boundingBox())!;
    const apart =
      cell.x + cell.width <= n.x ||
      n.x + n.width <= cell.x ||
      cell.y + cell.height <= n.y ||
      n.y + n.height <= cell.y;
    expect(apart, await note.innerText()).toBe(true);
    await page.keyboard.press('ArrowRight');
  }
  await page.keyboard.press('ArrowDown');
  await expect(note).toBeVisible();
  // The table it replaces is still there, folded, for a screen reader or a reader of numbers.
  await expect(page.locator('#cr-week details.cr-table summary')).toHaveText(
    'Every hour of the week, as a table',
  );
  await expect(page.locator('#cr-week table.cr-week tbody tr')).toHaveCount(7);
});

test('names a band inside the river only where its name fits in the band, wide and on a phone', async ({
  visitor,
}) => {
  for (const look of ['desktop', 'phone'] as const) {
    const { page } = await visitor({ look });
    await page.goto(`${NEW}?sample`);
    await expect(page.locator('#report')).toBeVisible({ timeout: 60_000 });
    await drawn(page);
    const river = page.locator('.cr-river-box');
    await river.scrollIntoViewIfNeeded();
    // The river runs in from the left once (career.css), and what it has not reached yet is
    // clipped away, from the eye and from the pointer alike: wait for it to end.
    await river.evaluate((box) =>
      Promise.all(
        box
          .querySelector('.cr-river')!
          .getAnimations()
          .map((a) => a.finished),
      ).then(() => undefined),
    );
    // What is under each corner of a name's pill is its own band. The pill lets the pointer
    // through, so the band is what the browser finds there.
    const names = await river.evaluate((box) =>
      [...box.querySelectorAll<HTMLElement>('.cr-in')].map((s) => {
        const r = s.getBoundingClientRect();
        const corners = [
          [r.left + 1, r.top + 1],
          [r.right - 1, r.top + 1],
          [r.left + 1, r.bottom - 1],
          [r.right - 1, r.bottom - 1],
        ];
        return {
          k: [...s.classList].find((c) => c.startsWith('k-'))!,
          shown: !s.hidden && r.width > 0,
          fits: box.clientWidth >= Number(s.dataset.w),
          under: s.hidden
            ? []
            : corners.map(
                ([x, y]) =>
                  document
                    .elementsFromPoint(x, y)
                    .find((e) => e.tagName.toLowerCase() === 'path')
                    ?.getAttribute('class') ?? 'nothing',
              ),
        };
      }),
    );
    expect(names.length, look).toBeGreaterThan(0);
    for (const n of names) {
      expect(n.shown, `${look}: ${n.k}`).toBe(n.fits);
      if (n.shown) expect(n.under, `${look}: ${n.k}`).toEqual([n.k, n.k, n.k, n.k]);
    }
    if (look === 'desktop') expect(names.some((n) => n.shown)).toBe(true);
    note(
      test.info(),
      'river',
      `${look}: ${names.filter((n) => n.shown).length} of ${names.length} names shown`,
    );
  }
});

test('draws each number of the rating scale over the lines that pass under it', async ({ visitor }) => {
  const { page } = await visitor();
  await page.goto(`${NEW}?sample`);
  await expect(page.locator('#report')).toBeVisible({ timeout: 60_000 });
  await drawn(page);
  const box = page.locator('.cr-lines-box').first();
  await box.scrollIntoViewIfNeeded();
  // The lines run in once, clipped while they do (career.css): wait for them to end.
  await box.evaluate((el) =>
    Promise.all(
      el
        .querySelector('.cr-lines')!
        .getAnimations()
        .map((a) => a.finished),
    ).then(() => undefined),
  );
  // Every point of every number, read from the top: the number comes before any line there.
  const seen = await box.evaluate((el) => {
    let crossed = 0;
    let under = 0;
    for (const span of el.querySelectorAll<HTMLElement>('.cr-ticks span')) {
      const r = span.getBoundingClientRect();
      for (let x = Math.ceil(r.left); x < r.right; x++)
        for (let y = Math.ceil(r.top); y < r.bottom; y++) {
          const at = document.elementsFromPoint(x, y);
          const line = at.findIndex((e) => e.tagName.toLowerCase() === 'path');
          if (line < 0) continue;
          crossed++;
          // Read from the top, the number is there, and before the line.
          const number = at.indexOf(span);
          if (number === -1 || number > line) under++;
        }
    }
    return { crossed, under };
  });
  // The sample's lines cross the numbers at the left of the chart, so the test has something to see.
  expect(seen.crossed).toBeGreaterThan(0);
  expect(seen.under).toBe(0);
});

test("heads each site's ratings in a career on two sites, under the card's own title", async ({
  visitor,
}) => {
  const { page } = await visitor();
  await page.goto(`${NEW}?u=${USERS[300]}&l=${LICHESS_USERS[800]}`);
  await expect(page.locator('#report')).toBeVisible({ timeout: 60_000 });
  await drawn(page);
  const card = page.locator('#cr-ratings');
  // In the order of each site's first game: the Lichess career began first.
  await expect(card.locator('h4.cr-site')).toHaveText(['Lichess', 'chess.com']);
  // A heading inside the card, smaller than the card's title and in the text's face: the rule
  // for the titles of the cards in the full career, which are h4s too, leaves it alone.
  const looks = await card.evaluate((el) => {
    const look = (e: Element): { size: number; face: string } => {
      const s = getComputedStyle(e);
      return { size: parseFloat(s.fontSize), face: s.fontFamily };
    };
    return {
      title: look(el.querySelector(':scope > h3')!),
      sites: [...el.querySelectorAll('h4.cr-site')].map(look),
    };
  });
  expect(looks.sites).toHaveLength(2);
  for (const site of looks.sites) {
    expect(site.size).toBeLessThan(looks.title.size * 0.8);
    expect(site.face).toMatch(/^Inter\b/);
  }
});

test('holds a month for a tap, and nothing for a finger that scrolls the page', async ({ visitor }) => {
  const { page } = await visitor({ look: 'phone' });
  await page.goto(`${NEW}?sample`);
  await expect(page.locator('#report')).toBeVisible({ timeout: 60_000 });
  await drawn(page);
  const river = page.locator('.cr-river-box');
  await river.scrollIntoViewIfNeeded();
  const tip = river.locator('.cr-rtip');
  const cdp = await page.context().newCDPSession(page);
  const touch = async (type: string, x?: number, y?: number): Promise<void> => {
    await cdp.send('Input.dispatchTouchEvent', {
      type: type as 'touchStart',
      touchPoints: x === undefined ? [] : [{ x, y: y! }],
    });
  };
  const box = (await river.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  // A tap holds the month under it.
  await touch('touchStart', x, y);
  await touch('touchEnd');
  await expect(tip).toBeVisible();
  const month = await tip.locator('.cr-tip-t').innerText();
  // A tap elsewhere lets it go.
  const head = (await page.locator('#cr-h').boundingBox())!;
  await touch('touchStart', head.x + 5, head.y + 5);
  await touch('touchEnd');
  await expect(tip).toBeHidden();
  // A finger drawn up the chart scrolls the page, and leaves no note behind.
  const before = await page.evaluate(() => window.scrollY);
  await touch('touchStart', x, y);
  for (let step = 1; step <= 10; step++) await touch('touchMove', x, y - step * 15);
  await touch('touchEnd');
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before + 50);
  await expect(tip).toBeHidden();
  // And a finger drawn across it reads the months it passes, and holds the last.
  await river.scrollIntoViewIfNeeded();
  const now = (await river.boundingBox())!;
  const mid = now.y + now.height / 2;
  await touch('touchStart', now.x + 4, mid);
  for (let step = 1; step <= 10; step++)
    await touch('touchMove', now.x + 4 + step * ((now.width - 8) / 10), mid);
  await touch('touchEnd');
  await expect(tip).toBeVisible();
  const last = await tip.locator('.cr-tip-t').innerText();
  expect(last).not.toBe(month);
  expect(last).toMatch(/^[A-Z][a-z]{2} \d{4}: /);
  expect(await page.evaluate(() => window.scrollX)).toBe(0);
});

test('follows the filters', async ({ visitor }) => {
  const { page } = await visitor();
  await openReport(page, NEW, USERS[3000]);
  await drawn(page);
  await page.locator('#f-per').selectOption('3m');
  await expect(page.locator('#cr-h')).not.toHaveText(/^3,000 games/);
  const shown = Number((await page.locator('#body .kpi b').first().innerText()).replace(/,/g, ''));
  await expect(page.locator('#cr-h')).toHaveText(new RegExp(`^${shown.toLocaleString('en-US')} games?, `));
  await drawn(page);
});

test.describe('the preview of the lock', () => {
  test('is locked, unlocks with the preview key, and stays unlocked in that tab only', async ({
    visitor,
  }) => {
    const { page } = await visitor();
    await page.goto(`${NEW}?sample&pass=preview`);
    await expect(page.locator('#report')).toBeVisible({ timeout: 60_000 });
    await drawn(page);
    const locked = page.locator('.cr-full.cr-locked');
    await expect(locked).toBeVisible();
    await expect(locked.locator('.cr-pass h4')).toHaveText('See the rest of the career');
    await expect(locked.locator('.cr-pass-note')).toHaveText(
      'Preview: no payment is taken and nothing is stored.',
    );
    await page.locator('#cr-buy').click();
    await expect(page.locator('#cr-key-in')).toBeFocused();
    await expect(page.locator('#cr-key-in')).toHaveValue('PREVIEW');
    await page.keyboard.press('Enter');
    await expect(page.locator('.cr-full:not(.cr-locked)')).toBeVisible();
    await expect(page.locator('#cr-full-h')).toBeFocused();
    await expect(page.locator('.cr-preview')).toContainText(
      'Preview: this report is unlocked in this tab only',
    );
    await expect(page.locator('.cr-wall .cr-rec')).toHaveCount(12);
    await expect(page.locator('.cr-card h4')).toHaveText([
      'Every streak',
      'Year by year',
      'Every day played',
      'When you play',
    ]);
    // The streak chart is drawn at the width of its box, and the calendar has a row a year.
    const box = await page.locator('#cr-streaks-box').evaluate((el) => el.clientWidth);
    expect(Number(await page.locator('#cr-streaks-box svg').getAttribute('width'))).toBe(Math.max(260, box));
    const years = await page.locator('.cr-years tbody tr').count();
    await expect(page.locator('svg.cr-cal')).toHaveCount(years);
    await expect(page.locator('.cr-week tbody tr')).toHaveCount(7);
    // Nothing was kept: a reload is locked again.
    expect(await page.evaluate(() => [localStorage.length, sessionStorage.length])).toEqual([0, 0]);
    await page.reload();
    await expect(page.locator('#report')).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('.cr-full.cr-locked')).toBeVisible();
  });

  test('fits a phone, unlocked, with nothing wider than the screen', async ({ visitor }) => {
    const { page } = await visitor({ look: 'phone' });
    await page.goto(`${NEW}?sample&pass=preview`);
    await expect(page.locator('#report')).toBeVisible({ timeout: 60_000 });
    await drawn(page);
    await page.locator('#cr-buy').click();
    await expect(page.locator('#cr-key-in')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('.cr-full:not(.cr-locked)')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    const canvas = await page.locator('#cr-c').boundingBox();
    expect(canvas!.x).toBeGreaterThanOrEqual(0);
    expect(canvas!.x + canvas!.width).toBeLessThanOrEqual(390);
  });
});

test('offers nothing to buy, in a build with payments off, whatever the address asks for', async ({
  visitor,
}) => {
  const { page, net } = await visitor();
  // Development sells through a stand-in for Polar when the address asks (`pass=polar`). A build
  // holds none of that code until payments are on (src/config/payments.ts).
  await page.goto(`${NEW}?sample&pass=polar`);
  await expect(page.locator('#report')).toBeVisible({ timeout: 60_000 });
  await drawn(page);
  await expect(page.locator('.cr-free .cr-rec')).toHaveCount(3);
  await expect(page.locator('.cr-full')).toHaveCount(0);
  await expect(page.locator('#cr-buy')).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('ci-pass'))).toBeNull();
  expect(net.sent).toEqual([]);
});

test('downloads the report as one file, which opens offline in a browser and asks nothing of anyone', async ({
  visitor,
  browser,
}, info) => {
  const { page, net } = await visitor();
  await openReport(page, NEW, USERS[300]);
  await drawn(page);
  const who = await page.locator('#who h2').innerText();
  const sent = net.sent.length;
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#cr-dl').click()]);
  // Named for the player and the day, by the visitor's clock: the fixtures' present.
  const name = download.suggestedFilename();
  expect(name).toMatch(new RegExp(`^one-long-game-${USERS[300]}-2026-12-1[34]\\.html$`));
  await expect(page.locator('#cr-keep-msg')).toHaveText(`Handed to your browser to save: ${name}.`);
  await expect(page.locator('#cr-dl')).not.toHaveAttribute('aria-disabled', 'true');
  const path = info.outputPath(name);
  await download.saveAs(path);
  expect(readFileSync(path, 'utf8')).toMatch(/^<!DOCTYPE html>\n/);
  // Nothing was asked of chess.com for it, or of anywhere else (the visitor fixture checks that).
  expect(net.sent).toHaveLength(sent);
  for (const scheme of ['light', 'dark'] as const) {
    // Opened from the disk, in a browser with no connection at all.
    const reader = await browser.newContext({ offline: true, colorScheme: scheme });
    const asked: string[] = [];
    reader.on('request', (r) => asked.push(r.url()));
    const file = await reader.newPage();
    const problems: string[] = [];
    file.on('console', (m) => {
      if (m.type() === 'error' || m.type() === 'warning') problems.push(m.text());
    });
    file.on('pageerror', (e) => problems.push(String(e)));
    await file.goto(pathToFileURL(path).href);
    await expect(file.locator('#who h2')).toHaveText(who);
    await expect(file.locator('.keep-top')).toContainText('A copy of this report, saved on Dec 1');
    // The picture of every game, as the image for the visitor's setting.
    const img = file.locator('.cr-pic-box img');
    await expect(img).toBeVisible();
    const shows = await img.evaluate((el: HTMLImageElement) => ({
      ok: el.complete && el.naturalWidth > 0,
      dark: el.currentSrc === el.parentElement!.querySelector('source')!.srcset,
    }));
    expect(shows).toEqual({ ok: true, dark: scheme === 'dark' });
    await expect(file.locator('.cr-free .cr-rec')).toHaveCount(3);
    // The cards are there, less the engine check, which was not run and cannot run in a file.
    await expect(file.locator('#body .card')).toHaveCount(7);
    await expect(file.locator('#c-eng')).toHaveCount(0);
    await expect(file.locator('button, input, select, canvas, script')).toHaveCount(0);
    await expect(file.locator('footer')).toContainText(
      'not affiliated with or endorsed by Chess.com or Lichess',
    );
    // In each setting, its own stylesheet's colours: the page's own `--page`, light or dark
    // (src/styles.css).
    const bg = await file.evaluate(() => getComputedStyle(document.body).backgroundColor);
    expect(bg).toBe(scheme === 'light' ? 'rgb(250, 249, 245)' : 'rgb(11, 14, 31)');
    expect(asked.filter((u) => !u.startsWith('data:'))).toEqual([pathToFileURL(path).href]);
    expect(problems).toEqual([]);
    await reader.close();
  }
});

test('draws in the colours of the dark scheme in the dark', async ({ visitor }) => {
  const { page } = await visitor({ look: 'dark' });
  await openReport(page, NEW, USERS[300]);
  await drawn(page);
  expect(
    await page.locator('#career').evaluate((el) => getComputedStyle(el).getPropertyValue('--cw').trim()),
  ).toBe('#47b777');
  const px = await pixels(page);
  const c = await counted(page);
  expect(px.win).toBeGreaterThan(0);
  expect(px.win * c.l).toBe(px.loss * c.w);
});

test('is fetched with a lookup’s first report, and not by a visit to the home page', async ({ visitor }) => {
  const { page, net } = await visitor();
  const asked: string[] = [];
  let script!: () => void;
  const scriptAsked = new Promise<void>((r) => (script = r));
  page.on('request', (r) => {
    asked.push(r.url());
    if (PARTS.career.test(r.url())) script();
  });
  await page.goto(NEW);
  await page.evaluate(() => document.fonts.ready);
  const fetched = (part: RegExp): number => asked.filter((u) => part.test(u)).length;
  expect([fetched(PARTS.career), fetched(PARTS.careerWorker)]).toEqual([0, 0]);
  // Every month after the first waits until the script has been asked for: a page that asked for it
  // only once every game was in would wait here for ever.
  let months = 0;
  net.before = (path) => (/\/games\/\d{4}\/\d{2}$/.test(path) && ++months > 1 ? scriptAsked : undefined);
  await page.locator('#user').fill(USERS[300]);
  await page.locator('#go button').click();
  await expect(page.locator('#report')).toBeVisible({ timeout: 60_000 });
  await drawn(page);
  expect([fetched(PARTS.career), fetched(PARTS.careerWorker)]).toEqual([1, 1]);
  // The worker is started once, and the next report is worked out by the same one.
  await page.locator('#f-rated').check();
  await expect(page.locator('#cr-h')).not.toHaveText(/^300 games/);
  await drawn(page);
  expect([fetched(PARTS.career), fetched(PARTS.careerWorker)]).toEqual([1, 1]);
});

test('says so when its script does not arrive, and the report is all there', async ({ visitor }) => {
  const { page, context } = await visitor();
  const lost = await lose(context, PARTS.career, 1000);
  await openReport(page, NEW, USERS[300]);
  await expect(page.locator('#career .err')).toHaveText(
    "Part of this page didn't download: the career section. Reload the page to try again.",
  );
  // Under the section's heading, which names the section.
  await expect(page.locator('#cr-h')).toHaveText('The whole career');
  await expect(page.getByRole('region', { name: 'The whole career' })).toBeVisible();
  await expect(page.locator('#body .card')).toHaveCount(8);
  expect(lost.asked).toBeGreaterThanOrEqual(1);
  // Each drawing asks for it again. Whether the browser then fetches the file again, or answers
  // from the failure it remembers until the page is reloaded, is the browser's own choice.
  await page.locator('#f-rated').check();
  await expect(page.locator('#career .err')).toHaveText(
    "Part of this page didn't download: the career section. Reload the page to try again.",
  );
  await expect(page.locator('#body .card')).toHaveCount(8);
});

test('says so when its worker does not arrive, and the report is all there', async ({ visitor }) => {
  const { page, context } = await visitor();
  const lost = await lose(context, PARTS.careerWorker, 1000);
  await openReport(page, NEW, USERS[300]);
  await expect(page.locator('#career .err')).toHaveText(
    "Part of this page didn't download: the career section. Reload the page to try again.",
  );
  await expect(page.locator('#cr-h')).toHaveText('The whole career');
  await expect(page.locator('#body .card')).toHaveCount(8);
  expect(lost.asked).toBeGreaterThanOrEqual(1);
});

test('says how many months have not loaded, and draws nothing of part of a career', async ({ visitor }) => {
  // Two months fail every time: the page asks four times, with waits of 7 seconds in all.
  test.setTimeout(120_000);
  const { page } = await visitor();
  await openReport(page, NEW, 'synthetic-two-months-fail');
  await expect(page.locator('.warn', { hasText: "Couldn't load 2 months" })).toBeVisible();
  await expect(page.locator('#career .cr-sub')).toHaveText(
    "The picture of every game and the records need every game, and 2 months haven't loaded.",
  );
  await expect(page.locator('#cr-c')).toHaveCount(0);
  await expect(page.locator('#career .cr-rec')).toHaveCount(0);
});

test('says the career comes once every game is in, and is drawn soon after, for a 20,000-game account', async ({
  visitor,
}, info) => {
  test.setTimeout(240_000);
  const { page } = await visitor();
  // What the section said first, when every game was in (the line above the report gone), and
  // when the picture had filled in, by the page's own clock.
  await page.addInitScript(() => {
    const t: { said?: string; done?: number; drawn?: number } = {};
    (window as unknown as { times: typeof t }).times = t;
    new MutationObserver(() => {
      const report = document.getElementById('report');
      if (!report || report.hidden) return;
      t.said ??= document.getElementById('career')?.textContent || undefined;
      if (document.getElementById('strip')?.hidden && t.done === undefined) t.done = performance.now();
      if (document.getElementById('cr-c')?.dataset.drawn === '1' && t.drawn === undefined)
        t.drawn = performance.now();
    }).observe(document, { subtree: true, childList: true, attributes: true });
  });
  await openReport(page, NEW, USERS[20000], 180_000);
  await expect(page.locator('#cr-h')).toHaveText(/^20,000 games, /);
  await drawn(page);
  const t = await page.evaluate(
    () => (window as unknown as { times: { said: string; done: number; drawn: number } }).times,
  );
  expect(t.said).toBe(
    'The whole careerThe picture of every game and the records come once every game is in.',
  );
  const ms = Math.round(t.drawn - t.done);
  note(info, 'career', `section drawn and picture filled in ${ms} ms after every game was in`);
  // The picture takes 650 ms to fill in. The rest is the section's own work, and its worker's.
  expect(ms).toBeGreaterThanOrEqual(600);
  expect(ms).toBeLessThan(5000);
});
