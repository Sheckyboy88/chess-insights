// Comparing the page as it was with the page as it is, in a real browser: what the page
// holds, and what it looks like to the pixel.
//
// Step 3 changed parts of the page on purpose. It added a choice of site, a line that reads a PGN
// file, a line above the report that says how far loading has got, and a form that adds an
// account; it changed a few sentences to name Lichess; and it keeps the recent list under
// another name. Those are left out here exactly as the comparisons in Node leave them out
// (NEW_PARTS, CHANGED_WORDS and the title in tests/support/twin.ts), and parity.spec.ts has a
// test that holds the two lists to each other. Everything else is compared as it was.

import { writeFileSync } from 'node:fs';
import type { Browser, Page, TestInfo } from '@playwright/test';
import {
  capture,
  expect,
  LOOKS,
  NEW,
  note,
  OLD,
  settled,
  test as base,
  type Look,
  type Net,
  type VisitorOptions,
} from './site.ts';

/**
 * What only the new page has, by selector: the sample report's two parts from step 2, and step
 * 3's. Each is taken out of a reading with the white space before it, and so is every form
 * control in it, and each is hidden on the new page of a pair, so that the two pages are laid
 * out alike. The same list as NEW_PARTS in tests/support/twin.ts.
 */
export const NEW_PARTS = [
  '.note.sample',
  '#sample-note',
  'label[for="site"]',
  '#site',
  '.note.file',
  '#strip',
  '#say',
  '#add',
  '#add-open',
] as const;
const NEW_SELECTOR = NEW_PARTS.join(', ');

/** The new page's title, which names Lichess, and the old page's title in its place. The same as CHANGED_TITLE in twin.ts. */
export const CHANGED_TITLE = [
  'Chess Insights · analyze any chess.com or Lichess player',
  'Chess Insights · analyze any chess.com player',
] as const;

/**
 * The words step 3 changed, as the new page writes them and as the old page wrote them. Each must
 * be in the new page once, as written here, so that nothing else can change unseen. The same as
 * CHANGED_WORDS in twin.ts, which gives the reason for each.
 */
export const CHANGED_WORDS: readonly (readonly [now: string, before: string])[] = [
  ['Chess Insights for chess.com and Lichess players', 'Chess Insights for chess.com players'],
  [
    'Type any chess.com or Lichess username. Every public game is pulled from the site and analyzed',
    'Type any chess.com username. Every public game is pulled from chess.com and analyzed',
  ],
  [
    '<label class="sr" for="user">Username</label>',
    '<label class="sr" for="user">Chess.com username</label>',
  ],
  [
    'Free and private: no sign-up. Your games come from chess.com or Lichess straight to this browser and stay in it. Not affiliated with Chess.com or Lichess.',
    "Free and private: no sign-up, and nothing is sent to any server except chess.com's public API. Not affiliated with Chess.com.",
  ],
  [
    ' and <a href="https://lichess.org/api" rel="noopener">Lichess\'s API</a>, and is fetched directly by your browser. The games you look up are kept in your browser, so repeat visits load fast. A PGN file you read never leaves your browser.',
    ' and is fetched directly by your browser. Finished months are cached in your browser so repeat visits load fast.',
  ],
  [
    'is not affiliated with or endorsed by Chess.com or Lichess.',
    'is not affiliated with or endorsed by Chess.com.',
  ],
  ['use the opening name the site gives each game', 'use the opening name chess.com gives each game'],
];

/**
 * What a comparison leaves out besides the above, for a scenario that ends differently on the
 * two pages on purpose. Each is given with the reason, which is the test's record of it.
 *
 * - `status`: the status area, in what it holds and in the pictures, where it is hidden on both.
 * - `report`: the report, the same way.
 * - `engine`: the engine check's box in the report (#eng), the same way.
 * - `recent`: the recent list, as it is shown under the form and as the browser keeps it.
 * - `box`: what the username box holds. In the pictures, its text is not drawn on either page.
 * - `focus`: where the keyboard is. In the pictures, no element is drawn as having it.
 */
export type LeaveOut = Partial<Record<'status' | 'report' | 'engine' | 'recent' | 'box' | 'focus', string>>;

/** What a page holds, in a form two pages can be compared in. */
export interface Reading {
  title: string;
  /** The part of the address after the page's own. */
  query: string;
  /**
   * Everything in the body: without scripts, without what only the new page has, with the new
   * page's changed words read as the old ones, and with a hidden status area empty.
   */
  body: string;
  /** What every control is set to. */
  controls: string[];
  /**
   * Where the keyboard is: the element that has the focus, as the way to it from the body.
   * A page that draws a part again takes the focus away from whatever was in it, and a
   * keyboard user then starts again from the top.
   */
  focus: string;
  /** The recent list as the browser keeps it: the names it opens. */
  recent: unknown;
}

/**
 * Read a page. `side` says which page it is, for what only the new page has.
 *
 * What a hidden status area holds is no one's to see: the old page leaves its last line of
 * progress there, the new page its "Looking up". Whether it is hidden is compared. Which option of
 * the filter row is marked as chosen in the markup is left out too: the new page draws the row
 * again whenever it draws the report, so what was chosen since carries the mark, where the old
 * page drew it only when a kind of game was pressed. What each control holds is compared. The
 * recent list's buttons name a report by the address that opens it on the new page ("u=name")
 * and by the name on the old one, and the new page keeps the list under "ci-careers", each by
 * that address: both are read back as the names they open. Each of these is as twin.ts has it.
 */
export function reading(page: Page, side: 'old' | 'new', leaveOut: LeaveOut = {}): Promise<Reading> {
  return page.evaluate(
    ([isNew, newParts, words, title, leave]) => {
      const fresh = (el: Element): boolean => !isNew || !el.matches(newParts);
      // The way from the body to the element with the focus, counting only what both pages have.
      const steps: string[] = [];
      for (let el = document.activeElement; el && el !== document.body; el = el.parentElement) {
        const siblings = [...(el.parentElement?.children ?? [])];
        const before = siblings
          .slice(0, siblings.indexOf(el))
          .filter((n) => !n.matches('script') && fresh(n)).length;
        steps.unshift(`${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}[${before}]`);
      }
      /** Take an element out with the white space before it, as it sits in its parent's HTML. */
      const drop = (el: Element): void => {
        const prior = el.previousSibling;
        if (prior?.nodeType === 3 && !prior.textContent?.trim()) prior.remove();
        el.remove();
      };
      const body = document.body.cloneNode(true) as HTMLElement;
      for (const n of body.querySelectorAll('script')) n.remove();
      // A picture hides the caret by writing a colour into the style of every box, and takes it
      // out again after, which leaves the box with an empty style. A page that has drawn the box
      // again since has none.
      for (const n of body.querySelectorAll('input[style=""], textarea[style=""]'))
        n.removeAttribute('style');
      for (const n of body.querySelectorAll('#filters option')) n.removeAttribute('selected');
      for (const n of body.querySelectorAll('#filters input')) n.removeAttribute('checked');
      if (isNew) {
        for (const n of [...body.querySelectorAll(newParts)]) drop(n);
        for (const b of body.querySelectorAll<HTMLElement>('#recent button[data-q]')) {
          const q = [...new URLSearchParams(b.dataset.q)];
          if (q.length !== 1 || q[0][0] !== 'u') continue;
          b.removeAttribute('data-q');
          b.setAttribute('data-u', q[0][1]);
        }
      }
      const status = body.querySelector('#status')!;
      if (status.hasAttribute('hidden')) status.replaceChildren();
      if (leave.status) status.replaceWith(document.createComment('status'));
      if (leave.report) body.querySelector('#report')!.replaceWith(document.createComment('report'));
      if (leave.engine) body.querySelector('#eng')?.replaceChildren(document.createComment('eng'));
      if (leave.recent) body.querySelector('#recent')!.replaceWith(document.createComment('recent'));
      let html = body.innerHTML;
      if (isNew)
        for (const [now, before] of words) {
          const at = html.indexOf(now);
          if (at < 0 || html.includes(now, at + 1))
            throw new Error(
              `The new page does not hold this once, which was to be read as the old words: ${now}`,
            );
          html = html.slice(0, at) + before + html.slice(at + now.length);
        }
      const left = (el: Element): boolean =>
        fresh(el) &&
        !(leave.box && el.id === 'user') &&
        !(isNew && el.closest(newParts)) &&
        !(leave.status && el.closest('#status')) &&
        !(leave.report && el.closest('#report')) &&
        !(leave.engine && el.closest('#eng'));
      const read = (key: string): unknown => {
        const raw = localStorage.getItem(key);
        if (raw === null) return null;
        try {
          return JSON.parse(raw) as unknown;
        } catch {
          return { unreadable: raw };
        }
      };
      let recent: unknown = read('ci-users');
      if (isNew && localStorage.getItem('ci-careers') !== null) {
        const list = read('ci-careers');
        recent = Array.isArray(list)
          ? list.map((r: { q?: string } | null) => {
              const q = [...new URLSearchParams(r?.q ?? '')];
              return q.length === 1 && q[0][0] === 'u' ? q[0][1] : r;
            })
          : list;
      }
      return {
        title: isNew && document.title === title[0] ? title[1] : document.title,
        query: location.search + location.hash,
        // A part that was taken out leaves a line break behind it. Runs of white space count as one.
        body: html.replace(/\s+/g, ' '),
        controls: [...document.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')]
          .filter(left)
          .map(
            (c) =>
              `${c.id}=${c instanceof HTMLInputElement && c.type === 'checkbox' ? String(c.checked) : c.value}`,
          ),
        focus: leave.focus
          ? '(left out)'
          : document.activeElement
            ? `body ${steps.join(' ')}`.trim()
            : 'nowhere',
        recent: leave.recent ? '(left out)' : recent,
      };
    },
    [side === 'new', NEW_SELECTOR, CHANGED_WORDS, CHANGED_TITLE, leaveOut] as const,
  );
}

/**
 * Put the old words in place of the new on the new page, or the new back in place of the old,
 * in the page itself, for a picture. Each passage is changed where it is, in the hero or the
 * footer, and must be found there once. An element that is the passage is replaced whole (the
 * label of the username box); anything else is changed inside the element that holds it, which
 * must hold no form control, so that nothing a visitor can use is drawn again.
 */
export function swapWords(page: Page, to: 'before' | 'now'): Promise<void> {
  const pairs = CHANGED_WORDS.map(([now, before]) => (to === 'before' ? [now, before] : [before, now]));
  return page.evaluate((list) => {
    for (const [from, into] of list) {
      if (document.body.innerHTML.split(from).length !== 2)
        throw new Error(`The page does not hold this once: ${from}`);
      const scope = [...document.querySelectorAll('#hero, #hero *, footer, footer *')];
      const exact = scope.find((el) => el.outerHTML === from);
      if (exact) {
        exact.outerHTML = into;
        continue;
      }
      // Those that hold it are each other's ancestors, in the order of the page: the last is the innermost.
      const holder = scope.filter((el) => el.innerHTML.includes(from)).pop();
      if (!holder) throw new Error(`Neither the hero nor the footer holds this: ${from}`);
      if (holder.querySelector('input, select, textarea, button'))
        throw new Error(`This would draw a form control again: ${from}`);
      holder.innerHTML = holder.innerHTML.replace(from, into);
    }
  }, pairs);
}

/** Hide what a comparison leaves out, on a page, for its picture. Gives back what undoes it. */
async function hideFor(page: Page, leaveOut: LeaveOut): Promise<() => Promise<void>> {
  const css = [
    leaveOut.status ? '#status{display:none!important}' : '',
    leaveOut.report ? '#report{display:none!important}' : '',
    leaveOut.engine ? '#eng{display:none!important}' : '',
    leaveOut.recent ? '#recent{display:none!important}' : '',
    leaveOut.box ? '#user,#user::placeholder{color:transparent!important}' : '',
    leaveOut.focus ? '*:focus,*:focus-visible{outline:none!important;box-shadow:none!important}' : '',
  ].join('');
  if (!css) return () => Promise.resolve();
  await page.evaluate((text) => {
    const style = document.createElement('style');
    style.id = 'left-out-of-the-picture';
    style.textContent = text;
    document.head.append(style);
  }, css);
  return async () => {
    await page.evaluate(() => document.getElementById('left-out-of-the-picture')?.remove());
  };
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
  /** The first few pixels that differ, each with its colour in both pictures, for a log to show. */
  samples: string[];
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
        const samples: string[] = [];
        const colour = (d: Uint8ClampedArray, i: number): string => `rgba(${d.slice(i, i + 4).join(', ')})`;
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
              if (samples.length < 8)
                samples.push(`(${col}, ${row}) is ${colour(p.data, i)} and ${colour(q.data, j)}`);
              box = box
                ? [Math.min(box[0], col), Math.min(box[1], row), Math.max(box[2], col), Math.max(box[3], row)]
                : [col, row, col, row];
            }
          }
        return { sizes, pixels, box, samples };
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
      `. They measure ${d.sizes}. Both are attached to this test.` +
      // A session cannot download CI's pictures, so the log says what a few of the pixels are.
      (d.samples.length ? ` Before and after, ${d.samples.join('; ')}.` : ''),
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
  /**
   * The two pages must hold the same and look the same, but for what step 3 changed on purpose,
   * and what `leaveOut` leaves out with its reasons.
   */
  same(what: string, leaveOut?: LeaveOut): Promise<void>;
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
      }, `${NEW_SELECTOR}{display:none!important}`);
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
        same: async (what, leaveOut = {}) => {
          const label = `${what}, ${now}`;
          // A page draws its rating chart again when it is next drawn after a change of width,
          // not at the moment of the change, and its text is laid out again when its fonts
          // arrive. Reading a page before it has been drawn compares a moment, not the page: on
          // CI the old page was once read with its chart still drawn for the width before.
          await Promise.all([settled(o.page), settled(n.page)]);
          const [before, after] = await Promise.all([
            reading(o.page, 'old', leaveOut),
            reading(n.page, 'new', leaveOut),
          ]);
          expect(after, label).toEqual(before);
          // The height and the pictures: the new page with the old words in place of the new, for
          // as long as it takes to measure it and take them, and what is left out hidden on both.
          // The new words are longer, and a line of them can wrap where the old did not.
          const shown = await Promise.all([hideFor(o.page, leaveOut), hideFor(n.page, leaveOut)]);
          await swapWords(n.page, 'before');
          try {
            const tall = (page: Page): Promise<number> =>
              page.evaluate(() => document.documentElement.scrollHeight);
            expect(await tall(n.page), `${label}: how tall the page is, in CSS pixels`).toBe(
              await tall(o.page),
            );
            const [was, is] = await Promise.all([picture(o.page), picture(n.page)]);
            try {
              await expectSamePicture(browser, info, label, was, is);
            } catch (error) {
              // DIAGNOSTIC, NOT TO BE MERGED: is the odd pixel left over from an earlier drawing?
              await new Promise((r) => setTimeout(r, 1000));
              const [was2, is2] = await Promise.all([picture(o.page), picture(n.page)]);
              const d2 = await difference(browser, was2, is2);
              note(
                info,
                'diagnostic',
                `a second later: ${d2.pixels} pixels ${d2.samples.join('; ')}; old page as before: ${was.equals(was2)}; new page as before: ${is.equals(is2)}`,
              );
              const again = (page: Page): Promise<void> =>
                page.evaluate(async () => {
                  const root = document.documentElement;
                  root.style.display = 'none';
                  void root.offsetHeight;
                  root.style.display = '';
                  void root.offsetHeight;
                  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
                });
              await Promise.all([again(o.page), again(n.page)]);
              const [was3, is3] = await Promise.all([picture(o.page), picture(n.page)]);
              const d3 = await difference(browser, was3, is3);
              note(
                info,
                'diagnostic',
                `laid out and drawn again: ${d3.pixels} pixels ${d3.samples.join('; ')}; old page as before: ${was.equals(was3)}; new page as before: ${is.equals(is3)}`,
              );
              const box = (page: Page): Promise<string> =>
                page.evaluate(() => {
                  const p = document.querySelector('footer p')!;
                  const r = p.getBoundingClientRect();
                  const range = document.createRange();
                  range.selectNodeContents(p);
                  const lines = [...range.getClientRects()]
                    .slice(0, 3)
                    .map((q) => `${q.left},${q.top},${q.width},${q.height}`);
                  return `footer p at ${r.left},${r.top} ${r.width}x${r.height}; first rects ${lines.join(' | ')}; scroll ${scrollX},${scrollY}; width ${innerWidth}; dpr ${devicePixelRatio}`;
                });
              note(info, 'diagnostic', `old: ${await box(o.page)}`);
              note(info, 'diagnostic', `new: ${await box(n.page)}`);
              throw error;
            }
          } finally {
            await swapWords(n.page, 'now');
            for (const undo of shown) await undo();
          }
        },
      };
    });
  },
});
