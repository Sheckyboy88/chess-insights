// Comparing the page as it was with the page as it is, in a real browser: what the page holds.
//
// Step 3 changed parts of the page on purpose. It added a choice of site, a line that reads a PGN
// file, a line above the report that says how far loading has got, and a form that adds an
// account; it changed a few sentences to name Lichess; and it keeps the recent list under
// another name. Those are left out here exactly as the comparisons in Node leave them out
// (NEW_PARTS, CHANGED_WORDS and the title in tests/support/twin.ts), and parity.spec.ts has a
// test that holds the two lists to each other. Everything else is compared as it was.
//
// The site's new look (21 December 2026) drew the hero and the list of what the report shows
// anew, and every colour, size and space of the page with them, on purpose. So the hero and the
// list are compared by what they do (whether a lookup folded the hero away, and every control in
// it), as twin.ts compares them, and the comparisons of the two pages' heights and pictures, to
// the pixel, were retired with it: the two pages no longer look alike, by design. What the new
// look looks like is held by the pictures each pull request shows (screenshots.spec.ts), and by
// the tests of the stylesheet (tests/characterisation/static.test.ts).

import type { Page } from '@playwright/test';
import {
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

/**
 * What only the new page has, by selector: the sample report's two parts from step 2, step 3's,
 * and the career section. Each is taken out of a reading with the white space before it, and so is
 * every form control in it, and each is hidden on the new page of a pair, so that it neither takes
 * the focus nor moves what a test presses. The same list as NEW_PARTS in tests/support/twin.ts.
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
  '#not-kept',
  '#career',
] as const;
const NEW_SELECTOR = NEW_PARTS.join(', ');

/** The new page's title, which names the site by its new name and names Lichess, and the old page's title in its place. The same as CHANGED_TITLE in twin.ts. */
export const CHANGED_TITLE = [
  'One Long Game · analyze any chess.com or Lichess player',
  'Chess Insights · analyze any chess.com player',
] as const;

/**
 * The words step 3 and the new look changed, outside the parts of the hero that the look drew
 * anew, as the new page writes them and as the old page wrote them. Each must be in the new page
 * once, as written here, so that nothing else can change unseen. The same as CHANGED_WORDS in
 * twin.ts, which gives the reason for each.
 */
export const CHANGED_WORDS: readonly (readonly [now: string, before: string])[] = [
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
    'One Long Game is not affiliated with or endorsed by Chess.com or Lichess.',
    'Chess Insights is not affiliated with or endorsed by Chess.com.',
  ],
  ['use the opening name the site gives each game', 'use the opening name chess.com gives each game'],
];

/**
 * What a comparison leaves out besides the above, for a scenario that ends differently on the
 * two pages on purpose. Each is given with the reason, which is the test's record of it.
 *
 * - `status`: the status area, in what it holds.
 * - `report`: the report, the same way.
 * - `engine`: the engine check's box in the report (#eng), the same way.
 * - `recent`: the recent list, as it is shown under the form and as the browser keeps it.
 * - `box`: what the username box holds.
 * - `focus`: where the keyboard is.
 */
export type LeaveOut = Partial<Record<'status' | 'report' | 'engine' | 'recent' | 'box' | 'focus', string>>;

/** What a page holds, in a form two pages can be compared in. */
export interface Reading {
  title: string;
  /** The part of the address after the page's own. */
  query: string;
  /**
   * Everything in the body: without scripts, without what only the new page has, with the new
   * page's changed words read as the old ones, with a hidden status area empty, and with the hero
   * and the list of what the report shows each read as its classes, the recent list apart.
   */
  body: string;
  /** What every control is set to. */
  controls: string[];
  /**
   * Where the keyboard is: the element that has the focus, as the way to it from the nearest
   * element around it with an id, or from the body. A page that draws a part again takes the
   * focus away from whatever was in it, and a keyboard user then starts again from the top.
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
 * that address: both are read back as the names they open. The hero and the list of what the
 * report shows were drawn anew with the new look, so each is read as its classes, which say
 * whether a lookup has folded it away, with the form, the recent list and the privacy sentence
 * taken out of the hero first and read as they are. Each of these is as twin.ts has it.
 *
 * The way to the focus starts at the nearest element around it that has an id, written without
 * its place among its siblings, because the new look put the form in another place in the hero.
 * An id names one element, so the way still says which element has the focus.
 */
export function reading(page: Page, side: 'old' | 'new', leaveOut: LeaveOut = {}): Promise<Reading> {
  return page.evaluate(
    ([isNew, newParts, words, title, leave]) => {
      const fresh = (el: Element): boolean => !isNew || !el.matches(newParts);
      // The way to the element with the focus from the nearest element around it with an id, or
      // from the body, counting only what both pages have.
      const steps: string[] = [];
      let from = 'body';
      for (let el = document.activeElement; el && el !== document.body; el = el.parentElement) {
        if (el.id && el !== document.activeElement) {
          from = `${el.tagName.toLowerCase()}#${el.id}`;
          break;
        }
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
      // The hero and the list of what the report shows, drawn anew with the new look: each is read
      // as its classes. The form, the recent list and the privacy sentence, which the look did not
      // change, are taken out of the hero first, and read as they are.
      const hero = body.querySelector('#hero')!;
      const what = body.querySelector('#what')!;
      const kept = ['#go', '#recent', '.note.legal']
        .map((q) => hero.querySelector(q))
        .filter((el) => el !== null);
      const heroRead = document.createComment(`hero: ${hero.className}`);
      hero.replaceWith(heroRead);
      heroRead.after(...kept);
      what.replaceWith(document.createComment(`what: ${what.className}`));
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
            ? `${from} ${steps.join(' ')}`.trim()
            : 'nowhere',
        recent: leave.recent ? '(left out)' : recent,
      };
    },
    [side === 'new', NEW_SELECTOR, CHANGED_WORDS, CHANGED_TITLE, leaveOut] as const,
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
   * The two pages must hold the same, but for what step 3 and the new look changed on purpose,
   * and what `leaveOut` leaves out with its reasons.
   */
  same(what: string, leaveOut?: LeaveOut): Promise<void>;
}

interface Fixtures {
  /** Open the old page and the new one at `rest`, the part of the address after the page's own. */
  pair: (look: Look, rest: string, options?: VisitorOptions) => Promise<Pair>;
}

export const test = base.extend<Fixtures>({
  pair: async ({ visitor }, use) => {
    await use(async (look, rest, options = {}) => {
      const [o, n] = await Promise.all([visitor({ ...options, look }), visitor({ ...options, look })]);
      // What only the new page has is taken out of the layout on every page it opens, so that it
      // neither takes the focus nor moves what a test presses.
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
        },
      };
    });
  },
});
