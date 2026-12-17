// Comparing the page as it was with the page as it is, in a real browser: what the page
// holds, and what it looks like to the pixel.

import { writeFileSync } from 'node:fs';
import type { Browser, Page, TestInfo } from '@playwright/test';
import {
  capture,
  expect,
  LOOKS,
  NEW,
  OLD,
  settled,
  test as base,
  type Look,
  type Net,
  type VisitorOptions,
} from './site.ts';

/** What a page holds, in a form two pages can be compared in. */
export interface Reading {
  title: string;
  /** The part of the address after the page's own. */
  query: string;
  /** Everything in the body, without scripts and without the two things only the new page has. */
  body: string;
  /** What every control is set to. */
  controls: string[];
  /**
   * Where the keyboard is: the element that has the focus, as the way to it from the body.
   * Neither page moves the focus itself, but a page that draws a part again takes the focus
   * away from whatever was in it, and a keyboard user then starts again from the top.
   */
  focus: string;
  /** The recent usernames as the browser keeps them. */
  recent: string | null;
  /** How tall the page is, in CSS pixels. */
  height: number;
}

/**
 * What the new page has and the old page never had. Step 2 added the sample report: a line
 * under the form, and a banner on the sample itself. The career section came later, between
 * the filters and the cards; career.spec.ts tests it. Comparisons leave all three out.
 */
const NEW_ONLY = '.note.sample, #sample-note, #career';

/**
 * While months arrive, the status names the month that came in last. Four are asked for at a
 * time, and which of them a real network answers last is the network's doing and not the
 * page's: one page can end on a different month on two visits. When the report appears the
 * status is hidden as it stood, and nobody sees that line again. So in a hidden status the
 * name of that month is left out of the comparison, and nothing else is. A test in
 * parity.spec.ts makes the two pages end on different months and shows that this is all that
 * differs. The tests in tests/characterisation compare the line at every moment, on a network
 * whose order the test sets.
 */
const LAST_MONTH = / · [A-Z][a-z]{2} \d{4}$/;

export function reading(page: Page): Promise<Reading> {
  return page.evaluate(
    ([newOnly, lastMonth]) => {
      // The way from the body to the element with the focus, counting only what both pages have.
      const steps: string[] = [];
      for (let el = document.activeElement; el && el !== document.body; el = el.parentElement) {
        const siblings = [...(el.parentElement?.children ?? [])];
        const before = siblings
          .slice(0, siblings.indexOf(el))
          .filter((n) => !n.matches(`script, ${newOnly}`)).length;
        steps.unshift(`${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}[${before}]`);
      }
      const body = document.body.cloneNode(true) as HTMLElement;
      for (const n of body.querySelectorAll(`script, ${newOnly}`)) n.remove();
      const progress = body.querySelector('#status[hidden] .prog + p');
      if (progress)
        progress.innerHTML = progress.innerHTML.replace(
          new RegExp(lastMonth),
          ' · (the month that came in last)',
        );
      return {
        title: document.title,
        query: location.search + location.hash,
        // The line that was taken out leaves a line break behind it. Runs of white space count as one.
        body: body.innerHTML.replace(/\s+/g, ' '),
        controls: [...document.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')].map(
          (c) =>
            `${c.id}=${c instanceof HTMLInputElement && c.type === 'checkbox' ? String(c.checked) : c.value}`,
        ),
        focus: document.activeElement ? `body ${steps.join(' ')}`.trim() : 'nowhere',
        recent: localStorage.getItem('ci-users'),
        height: document.documentElement.scrollHeight,
      };
    },
    [NEW_ONLY, LAST_MONTH.source] as const,
  );
}

/**
 * A picture of the whole page, top to bottom, taken from the top: the row of filters stays
 * in view as a page scrolls, so where it is drawn depends on how far the page has scrolled.
 * If the browser has no picture to give, the whole of this is done again (see retake.ts).
 */
export function picture(page: Page): Promise<Buffer> {
  return capture(page, async () => {
    await page.evaluate(() => window.scrollTo(0, 0));
    await settled(page);
    return page.screenshot({ fullPage: true, animations: 'disabled', caret: 'hide' });
  });
}

interface Difference {
  sizes: string;
  pixels: number;
  box: [number, number, number, number] | null;
}

/** Count the pixels in which two pictures differ, in a page of their own. */
async function difference(browser: Browser, a: Buffer, b: Buffer): Promise<Difference> {
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    return await page.evaluate(
      async ([x, y]) => {
        const load = async (b64: string): Promise<ImageData> => {
          const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
          const bitmap = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
          const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
          const ctx = canvas.getContext('2d')!;
          ctx.drawImage(bitmap, 0, 0);
          return ctx.getImageData(0, 0, bitmap.width, bitmap.height);
        };
        const [p, q] = [await load(x), await load(y)];
        const sizes = `${p.width} by ${p.height} and ${q.width} by ${q.height}`;
        const w = Math.min(p.width, q.width);
        const h = Math.min(p.height, q.height);
        let pixels = 0;
        let box: [number, number, number, number] | null = null;
        for (let row = 0; row < h; row++)
          for (let col = 0; col < w; col++) {
            const i = (row * p.width + col) * 4;
            const j = (row * q.width + col) * 4;
            if (
              p.data[i] !== q.data[j] ||
              p.data[i + 1] !== q.data[j + 1] ||
              p.data[i + 2] !== q.data[j + 2] ||
              p.data[i + 3] !== q.data[j + 3]
            ) {
              pixels++;
              box = box
                ? [Math.min(box[0], col), Math.min(box[1], row), Math.max(box[2], col), Math.max(box[3], row)]
                : [col, row, col, row];
            }
          }
        return { sizes, pixels, box };
      },
      [a.toString('base64'), b.toString('base64')],
    );
  } finally {
    await context.close();
  }
}

/** Two pictures must be the same to the pixel. When they are not, say where, and keep both. */
export async function expectSamePicture(
  browser: Browser,
  info: TestInfo,
  what: string,
  before: Buffer,
  after: Buffer,
): Promise<void> {
  // The same pixels through the same encoder give the same file.
  if (before.equals(after)) return;
  const d = await difference(browser, before, after);
  if (d.pixels === 0 && d.sizes.split(' and ')[0] === d.sizes.split(' and ')[1]) return;
  for (const [when, picture] of [
    ['before', before],
    ['after', after],
  ] as const) {
    const path = info.outputPath(`${what.replace(/[^a-z0-9]+/gi, '-')}-${when}.png`);
    writeFileSync(path, picture);
    await info.attach(`${what} (${when})`, { path, contentType: 'image/png' });
  }
  throw new Error(
    `${what}: the pictures differ in ${d.pixels} pixels` +
      (d.box ? `, all inside the box from (${d.box[0]}, ${d.box[1]}) to (${d.box[2]}, ${d.box[3]})` : '') +
      `. They measure ${d.sizes}. Both are attached to this test.`,
  );
}

/** The old page and the new one, each in a browser profile of its own, open at the same address. */
export interface Pair {
  old: Page;
  neu: Page;
  oldNet: Net;
  neuNet: Net;
  /** Do the same thing to both pages. */
  both(act: (page: Page) => Promise<unknown>): Promise<void>;
  /** Give both pages another width and colour scheme. */
  look(look: Look): Promise<void>;
  /** The two pages must hold the same and look the same. */
  same(what: string): Promise<void>;
}

interface Fixtures {
  /** Open the old page and the new one at `rest`, the part of the address after the page's own. */
  pair: (look: Look, rest: string, options?: VisitorOptions) => Promise<Pair>;
}

export const test = base.extend<Fixtures>({
  pair: async ({ visitor, browser }, use, info) => {
    await use(async (look, rest, options = {}) => {
      const [o, n] = await Promise.all([visitor({ ...options, look }), visitor({ ...options, look })]);
      // What only the new page has is taken out of the layout on every page it opens, so that
      // heights and pictures can match and a click lands in the same place on both.
      await n.context.addInitScript((css) => {
        document.addEventListener('DOMContentLoaded', () => {
          const style = document.createElement('style');
          style.textContent = css;
          document.head.append(style);
        });
      }, `${NEW_ONLY}{display:none!important}`);
      await Promise.all([o.page.goto(OLD + rest), n.page.goto(NEW + rest)]);
      let now = look;
      return {
        old: o.page,
        neu: n.page,
        oldNet: o.net,
        neuNet: n.net,
        both: async (act) => {
          await Promise.all([act(o.page), act(n.page)]);
        },
        look: async (next) => {
          now = next;
          await Promise.all(
            [o.page, n.page].map(async (page) => {
              await page.setViewportSize(LOOKS[next].viewport);
              await page.emulateMedia({ colorScheme: LOOKS[next].colorScheme });
              // The browser has been told. Wait until the page knows.
              await page.waitForFunction((width) => window.innerWidth === width, LOOKS[next].viewport.width);
            }),
          );
        },
        same: async (what) => {
          const label = `${what}, ${now}`;
          // A page draws its rating chart again when it is next drawn after a change of width,
          // not at the moment of the change, and its text is laid out again when its fonts
          // arrive. Reading a page before it has been drawn compares a moment, not the page: on
          // CI the old page was once read with its chart still drawn for the width before.
          await Promise.all([settled(o.page), settled(n.page)]);
          const [before, after] = await Promise.all([reading(o.page), reading(n.page)]);
          expect(after, label).toEqual(before);
          const [was, is] = await Promise.all([picture(o.page), picture(n.page)]);
          await expectSamePicture(browser, info, label, was, is);
        },
      };
    });
  },
});
