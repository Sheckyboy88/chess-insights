// What the page does at once when a lookup starts, before anything is fetched.
// The document here is the real index.html, so a renamed id fails these tests.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { askedFor } from '../../../src/data/accounts.ts';
import {
  acceptUsername,
  boot,
  firstPaint,
  holdPage,
  paintLoading,
  paintRecent,
  showStatus,
  takePage,
} from '../../../src/ui/first-paint.ts';
import { OLD_RECENT_KEY, RECENT_KEY } from '../../../src/ui/recent.ts';
import { fillPage } from '../../../tools/page.ts';

const PAGE = fillPage(
  readFileSync(fileURLToPath(new URL('../../../index.html', import.meta.url)), 'utf8'),
  '',
);

let doc: Document;
/** What a handler threw. A browser reports such an error and carries on, and so does jsdom: nothing is thrown at the test. */
let thrown: string[];
beforeEach(() => {
  const { window } = new JSDOM(PAGE);
  doc = window.document;
  thrown = [];
  window.addEventListener('error', (e) => {
    thrown.push(e.message);
    // Seen and kept for the check below. Left alone, jsdom would also print it.
    e.preventDefault();
  });
});
afterEach(() => {
  expect(thrown, 'errors thrown by the page while it handled what was pressed').toEqual([]);
});

const el = (id: string): HTMLElement => doc.getElementById(id)!;
/** The browser's storage, holding these values. */
const holding =
  (values: Record<string, string> = {}) =>
  (): Pick<Storage, 'getItem'> => ({ getItem: (k) => values[k] ?? null });
/** The recent list as the page keeps it: the query that opens each report, and its name. */
const careers = (...list: [q: string, label: string][]): Record<string, string> => ({
  [RECENT_KEY]: JSON.stringify(list.map(([q, label]) => ({ q, label }))),
});
/** The list of usernames the page kept before step 3. */
const users = (json: string): Record<string, string> => ({ [OLD_RECENT_KEY]: json });
/** The page as a visitor sees it: what is folded away, what is hidden, what the status says. */
const state = (): {
  compact: boolean;
  whatGone: boolean;
  report: boolean;
  status: string | null;
  box: string;
  site: string;
} => ({
  compact: el('hero').classList.contains('compact'),
  whatGone: el('what').classList.contains('gone'),
  report: !el('report').hidden,
  status: el('status').hidden ? null : el('status').textContent,
  box: (el('user') as HTMLInputElement).value,
  site: (el('site') as HTMLSelectElement).value,
});
const HOME = { compact: false, whatGone: false, report: false, status: null, box: '', site: 'chess.com' };
const FILE = '0123456789abcdef';

describe('what the address asks for', () => {
  const chess = (name: string) => ({ site: 'chess.com', name });
  const lichess = (name: string) => ({ site: 'lichess', name });

  it.each([
    ['', null],
    ['?', null],
    ['?u=someone', { career: [chess('someone')] }],
    ['?u=SomeOne', { career: [chess('someone')] }],
    ['?sample', { sample: true }],
    ['?sample=1', { sample: true }],
    ['?sample=', { sample: true }],
    ['?other=1', null],
  ])('"%s" is %o', (search, target) => {
    expect(askedFor(search)).toEqual(target);
  });

  it('is the player when the address names a player and the sample', () => {
    expect(askedFor('?sample&u=someone')).toEqual({ career: [chess('someone')] });
  });

  it('is the sample when the player it names is nobody', () => {
    expect(askedFor('?u=&sample')).toEqual({ sample: true });
    expect(askedFor('?u=')).toBeNull();
  });

  it('reads the names of its parts exactly', () => {
    expect(askedFor('?U=someone')).toBeNull();
    expect(askedFor('?L=someone')).toBeNull();
    expect(askedFor('?Sample')).toBeNull();
    expect(askedFor('?samples')).toBeNull();
  });

  it('is a Lichess account under "l", and a file this page has read under "p"', () => {
    expect(askedFor('?l=Ben_K')).toEqual({ career: [lichess('ben_k')] });
    expect(askedFor('?l=https%3A%2F%2Flichess.org%2F%40%2FBen_K')).toEqual({ career: [lichess('ben_k')] });
    expect(askedFor(`?p=${FILE.toUpperCase()}`)).toEqual({ career: [{ site: 'file', name: FILE }] });
  });

  it('is every account it names, in the order given, each once and four at most', () => {
    expect(askedFor(`?l=ben&u=anna&p=${FILE}&U=x&u=Anna&l=cara&u=dan`)).toEqual({
      career: [lichess('ben'), chess('anna'), { site: 'file', name: FILE }, lichess('cara')],
    });
    // The same name on two sites is two accounts.
    expect(askedFor('?u=anna&l=anna')).toEqual({ career: [chess('anna'), lichess('anna')] });
  });

  it('is the site of the first name that cannot be an account there, whatever else it names', () => {
    // Before step 3 the address gave the name as it was, and the page then said it was not one.
    expect(askedFor('?u=Some%20One')).toEqual({ bad: 'chess.com' });
    expect(askedFor('?u=anna&l=a&u=b')).toEqual({ bad: 'lichess' });
    expect(askedFor('?p=games.pgn&sample')).toEqual({ bad: 'file' });
  });
});

describe('the status area', () => {
  it('is shown with what it is given', () => {
    expect(el('status').hidden).toBe(true);
    showStatus(doc, '<p>Stopped.</p>');
    expect(el('status').hidden).toBe(false);
    expect(el('status').innerHTML).toBe('<p>Stopped.</p>');
  });
});

describe('the recent list under the form', () => {
  const queries = (): (string | undefined)[] =>
    [...el('recent').querySelectorAll('button')].map((b) => b.dataset.q);

  it('is drawn from what the browser holds', () => {
    paintRecent(doc, holding(careers(['u=anna&l=ben', 'anna + ben'], ['u=cara', 'cara']))());
    expect(el('recent').textContent).toBe('Recent: anna + bencara');
    expect(queries()).toEqual(['u=anna&l=ben', 'u=cara']);
  });

  it('is drawn from the list of names the page kept before step 3, while there is no other', () => {
    paintRecent(doc, holding(users('["anna","ben"]'))());
    expect(el('recent').textContent).toBe('Recent: annaben');
    expect(queries()).toEqual(['u=anna', 'u=ben']);
    // Once the page keeps a list of its own, the old one is not read.
    paintRecent(doc, holding({ ...users('["anna","ben"]'), ...careers(['l=cara', 'cara']) })());
    expect(queries()).toEqual(['l=cara']);
  });

  it('is empty when the browser holds nothing', () => {
    paintRecent(doc, holding()());
    expect(el('recent').innerHTML).toBe('');
  });
});

describe('the start of a lookup', () => {
  it('folds the hero away, hides the list of what the report holds, the old report and the line above it, and shows a status', () => {
    el('report').hidden = false;
    el('strip').hidden = false;
    paintLoading(doc, '<h2>Looking up someone…</h2>');
    expect(state()).toEqual({
      compact: true,
      whatGone: true,
      report: false,
      status: 'Looking up someone…',
      box: '',
      site: 'chess.com',
    });
    expect(el('strip').hidden).toBe(true);
  });
});

describe('a username as it was typed', () => {
  it.each([
    ['someone', 'someone'],
    ['  SomeOne  ', 'someone'],
    ['@Some_One', 'some_one'],
    ['https://www.chess.com/member/SomeOne', 'someone'],
    ['chess.com/stats/live/Some-One', 'some-one'],
    ['ab', 'ab'],
    ['a'.repeat(30), 'a'.repeat(30)],
  ])('"%s" is accepted as "%s" and put in the box that way', (typed, user) => {
    expect(acceptUsername(doc, typed)).toBe(user);
    expect((el('user') as HTMLInputElement).value).toBe(user);
    expect(el('status').hidden).toBe(true);
  });

  it.each([['a'], [''], ['two words'], ['a'.repeat(31)], ['<script>'], ['名前'], ['some.one']])(
    '"%s" is refused, with a sentence that says so',
    (typed) => {
      (el('user') as HTMLInputElement).value = typed;
      expect(acceptUsername(doc, typed)).toBeNull();
      expect(el('status').hidden).toBe(false);
      expect(el('status').textContent).toBe("That doesn't look like a chess.com username.");
      // What was typed stays in the box, to be corrected.
      expect((el('user') as HTMLInputElement).value).toBe(typed);
    },
  );

  it('is read as a Lichess username when Lichess is the site, a pasted Lichess address included', () => {
    expect(acceptUsername(doc, ' https://lichess.org/@/Ben_K ', false, 'lichess')).toBe('ben_k');
    expect((el('user') as HTMLInputElement).value).toBe('ben_k');
    // A chess.com address is not a Lichess name.
    expect(acceptUsername(doc, 'https://www.chess.com/member/SomeOne', false, 'lichess')).toBeNull();
    expect(el('status').textContent).toBe("That doesn't look like a Lichess username.");
  });
});

describe('a username that a link carries, when the app opens the link', () => {
  const box = (): HTMLInputElement => el('user') as HTMLInputElement;

  it('is put in the box when the box is empty', () => {
    expect(acceptUsername(doc, 'SomeOne', true)).toBe('someone');
    expect(box().value).toBe('someone');
  });

  it('leaves alone what the box already holds: the lines in the page put the name there, and anything else was typed since', () => {
    box().value = 'someone';
    expect(acceptUsername(doc, 'SomeOne', true)).toBe('someone');
    expect(box().value).toBe('someone');
    box().value = 'half a na';
    expect(acceptUsername(doc, 'SomeOne', true)).toBe('someone');
    expect(box().value).toBe('half a na');
  });

  it('is still refused when it is not a username', () => {
    box().value = 'typed';
    expect(acceptUsername(doc, 'two words', true)).toBeNull();
    expect(el('status').textContent).toBe("That doesn't look like a chess.com username.");
    expect(box().value).toBe('typed');
  });
});

describe('before the first paint', () => {
  const LOADING = { compact: true, whatGone: true, report: false };

  it('leaves the home page as it is, with the recent list filled in', () => {
    firstPaint(doc, '', holding(careers(['u=anna', 'anna'])));
    expect(state()).toEqual(HOME);
    expect(el('recent').textContent).toBe('Recent: anna');
  });

  it('opens a link to a report in its loading state, with the name in the box', () => {
    firstPaint(doc, '?u=SomeOne', holding());
    expect(state()).toEqual({
      ...LOADING,
      status: 'Looking up someone…\u00a0Cancel',
      box: 'someone',
      site: 'chess.com',
    });
    expect(el('status').querySelector('#cancel')).not.toBeNull();
  });

  it('opens a link to a Lichess account with the name in the box and Lichess chosen', () => {
    firstPaint(doc, '?l=Ben', holding());
    expect(state()).toEqual({
      ...LOADING,
      status: 'Looking up ben…\u00a0Cancel',
      box: 'ben',
      site: 'lichess',
    });
  });

  it('opens a link to several accounts, or to a file, with the box left empty', () => {
    // The box takes one name on one site, and a file has none.
    firstPaint(doc, '?u=anna&l=ben', holding());
    expect(state()).toEqual({
      ...LOADING,
      status: 'Looking up anna + ben…\u00a0Cancel',
      box: '',
      site: 'chess.com',
    });
    const { window } = new JSDOM(PAGE);
    doc = window.document;
    firstPaint(doc, `?p=${FILE}`, holding());
    expect(state()).toEqual({
      ...LOADING,
      status: 'Looking up PGN file…\u00a0Cancel',
      box: '',
      site: 'chess.com',
    });
  });

  it('opens a link to the sample saying that a sample is being built', () => {
    firstPaint(doc, '?sample', holding());
    expect(state()).toEqual({
      ...LOADING,
      status: 'Building the sample report…\u00a0Cancel',
      box: '',
      site: 'chess.com',
    });
  });

  it.each([['?code=abc&state=xyz'], ['?error=access_denied&error_description=No&state=xyz']])(
    'says that the Lichess sign-in is being looked up on the way back from Lichess: %s',
    (search) => {
      firstPaint(doc, search, holding());
      expect(state()).toEqual({
        ...LOADING,
        status: 'Looking up your Lichess sign-in…\u00a0Cancel',
        box: '',
        site: 'chess.com',
      });
    },
  );

  it('reads an address with a code but no state as no sign-in', () => {
    firstPaint(doc, '?code=abc', holding());
    expect(state()).toEqual(HOME);
  });

  it.each([['?code=&state=xyz'], ['?error=&state=xyz'], ['?code=abc&state='], ['?code=&error=&state=xyz']])(
    'reads an address with an empty code, error or state as no sign-in, as the app does: %s',
    (search) => {
      firstPaint(doc, search, holding());
      expect(state()).toEqual(HOME);
    },
  );

  it('says so when a link carries something that is not a username, and leaves the home page up', () => {
    firstPaint(doc, '?u=not%20a%20name', holding());
    expect(state()).toEqual({ ...HOME, status: "That doesn't look like a chess.com username." });
  });

  it('says so, by the site, when a link carries a Lichess name or a file that cannot be one', () => {
    firstPaint(doc, '?u=anna&l=a', holding());
    expect(state()).toEqual({ ...HOME, status: "That doesn't look like a Lichess username." });
    firstPaint(doc, '?p=games.pgn', holding());
    expect(state()).toEqual({ ...HOME, status: "That address doesn't name a file this page has read." });
  });

  it('never puts what a link carries into the page as markup', () => {
    firstPaint(doc, '?u=%3Cimg%20src%3Dx%20onerror%3Dalert(1)%3E', holding());
    expect(doc.querySelector('img')).toBeNull();
    expect(state().status).toBe("That doesn't look like a chess.com username.");
  });

  it('carries on without a recent list when the browser refuses storage', () => {
    firstPaint(doc, '?u=someone', () => {
      throw new DOMException('The operation is insecure.', 'SecurityError');
    });
    expect(el('recent').innerHTML).toBe('');
    expect(state().status).toBe('Looking up someone…\u00a0Cancel');
  });

  it('opens the link all the same, with no recent list, when what is stored under "ci-users" is not a list', () => {
    // Before step 3 painting stopped there, as the page always had, and the roadmap listed it.
    // The recent list now reads such a value as an empty list.
    firstPaint(doc, '?u=someone', holding(users('null')));
    expect(el('recent').innerHTML).toBe('');
    expect(state().status).toBe('Looking up someone…\u00a0Cancel');
  });
});

describe('the page, until the app is there to take it', () => {
  const BROKEN = "This page didn't finish loading. Part of it didn't download. Reload the page to try again.";
  const STOPPED = 'Stopped. Enter a username to start again.';
  /** The status while a name waits. Between the line and the button is the empty line the page keeps for progress. */
  const LOOKING = (user: string): string => `Looking up ${user}…\u00a0Cancel`;
  const form = (): HTMLFormElement => el('go') as HTMLFormElement;
  /** A window that keeps what is to happen when the page has finished loading. */
  const win = (): { win: Pick<Window, 'addEventListener' | 'location'>; loaded: () => void } => {
    const onLoad: (() => void)[] = [];
    return {
      win: {
        addEventListener: (type: string, f: () => void) => {
          if (type === 'load') onLoad.push(f);
        },
        location: { search: '' },
      } as Pick<Window, 'addEventListener' | 'location'>,
      loaded: () => onLoad.forEach((f) => f()),
    };
  };
  /** Hold the page. Gives back what the browser does when the page has finished loading. */
  const hold = (): (() => void) => {
    const w = win();
    holdPage(doc, w.win);
    return w.loaded;
  };
  /** Type a name and press Enter. True when the browser was left to send the form off itself. */
  const submit = (typed: string): boolean => {
    (el('user') as HTMLInputElement).value = typed;
    return form().dispatchEvent(new doc.defaultView!.Event('submit', { bubbles: true, cancelable: true }));
  };
  const press = (selector: string): void => doc.querySelector<HTMLElement>(selector)!.click();
  /** The address the link in the status area goes to, as it is written. */
  const reload = (): string | null => el('status').querySelector('a')!.getAttribute('href');

  it('is sent off by the browser itself when nothing holds it, which is what holding is for', () => {
    expect(submit('someone')).toBe(true);
    expect(state()).toEqual({ ...HOME, box: 'someone' });
  });

  it('keeps a name that is submitted, and shows it as being looked up', () => {
    hold();
    expect(submit('  SomeOne ')).toBe(false);
    expect(state()).toEqual({
      compact: true,
      whatGone: true,
      report: false,
      status: LOOKING('someone'),
      box: 'someone',
      site: 'chess.com',
    });
    expect(takePage(doc)).toEqual({ q: 'u=someone' });
  });

  it('keeps the last name when several are submitted', () => {
    hold();
    submit('anna');
    submit('ben');
    expect(state().status).toBe(LOOKING('ben'));
    expect(takePage(doc)).toEqual({ q: 'u=ben' });
  });

  it('keeps a Lichess name when Lichess is the site chosen', () => {
    hold();
    (el('site') as HTMLSelectElement).value = 'lichess';
    expect(submit('https://lichess.org/@/Ben')).toBe(false);
    expect(state().status).toBe(LOOKING('ben'));
    expect(takePage(doc)).toEqual({ q: 'l=ben' });
  });

  it('keeps nothing that is not a username, and says so', () => {
    hold();
    expect(submit('two words')).toBe(false);
    expect(state()).toEqual({
      ...HOME,
      status: "That doesn't look like a chess.com username.",
      box: 'two words',
    });
    expect(takePage(doc)).toBeNull();
  });

  it('keeps the name submitted before one that is refused', () => {
    hold();
    submit('anna');
    submit('two words');
    expect(takePage(doc)).toEqual({ q: 'u=anna' });
  });

  it('keeps a report pressed in the recent list, as it keeps a name that is submitted', () => {
    paintRecent(doc, holding(careers(['u=anna', 'anna'], ['u=ben&l=cara', 'ben + cara']))());
    hold();
    press('#recent [data-q="u=ben&l=cara"]');
    // The box is left as it is: a report on the list can be several accounts.
    expect(state()).toEqual({
      compact: true,
      whatGone: true,
      report: false,
      status: LOOKING('ben + cara'),
      box: '',
      site: 'chess.com',
    });
    expect(takePage(doc)).toEqual({ q: 'u=ben&l=cara' });
  });

  it('does nothing when something that asks for nothing is pressed', () => {
    paintRecent(doc, holding(careers(['u=anna', 'anna'], ['nonsense', 'nobody']))());
    hold();
    press('h1');
    press('#recent');
    press('.note.sample a');
    // A report on the list whose query names no account.
    press('#recent [data-q="nonsense"]');
    expect(state()).toEqual(HOME);
    expect(takePage(doc)).toBeNull();
  });

  it('says so when a report on the list names an account that cannot be one, as the app does, and keeps nothing', () => {
    // Anything on this site's origin can write the list.
    paintRecent(doc, holding(careers(['l=a', 'a']))());
    hold();
    press('#recent [data-q="l=a"]');
    expect(state()).toEqual({ ...HOME, status: "That doesn't look like a Lichess username." });
    expect(takePage(doc)).toBeNull();
  });

  it('stops a link that opened in its loading state when "Cancel" is pressed, and tells the app so', () => {
    hold();
    firstPaint(doc, '?u=someone', holding());
    expect(state().status).toBe(LOOKING('someone'));
    press('#cancel');
    // As the page looks after any lookup is stopped: folded away, with the name still in the box.
    expect(state()).toEqual({
      compact: true,
      whatGone: true,
      report: false,
      status: STOPPED,
      box: 'someone',
      site: 'chess.com',
    });
    expect(form().dataset.held).toBe('');
    expect(takePage(doc)).toEqual({ stopped: true });
  });

  it('stops a link to the sample in the same way', () => {
    hold();
    firstPaint(doc, '?sample', holding());
    press('#cancel');
    expect(state().status).toBe(STOPPED);
    expect(takePage(doc)).toEqual({ stopped: true });
  });

  it('forgets a name that was waiting when "Cancel" is pressed', () => {
    hold();
    submit('someone');
    press('#cancel');
    expect(state().status).toBe(STOPPED);
    expect(takePage(doc)).toEqual({ stopped: true });
  });

  it('keeps a name that is asked for after "Cancel"', () => {
    hold();
    firstPaint(doc, '?u=someone', holding());
    press('#cancel');
    submit('another');
    expect(state().status).toBe(LOOKING('another'));
    expect(takePage(doc)).toEqual({ q: 'u=another' });
  });

  it('is handed over whole: the app finds what was asked once, and the page is no longer held', () => {
    paintRecent(doc, holding(careers(['u=anna', 'anna']))());
    hold();
    submit('someone');
    expect(form().dataset.held).toBe('u=someone');
    expect(takePage(doc)).toEqual({ q: 'u=someone' });
    expect(form().onsubmit).toBeNull();
    expect(doc.onclick).toBeNull();
    expect(form().hasAttribute('data-held')).toBe(false);
    expect(takePage(doc)).toBeNull();
    // From here the page is the app's: these lines stand aside.
    expect(submit('another')).toBe(true);
    press('#recent [data-q="u=anna"]');
    press('#cancel');
    expect(state()).toEqual({
      compact: true,
      whatGone: true,
      report: false,
      status: LOOKING('someone'),
      box: 'another',
      site: 'chess.com',
    });
    expect(takePage(doc)).toBeNull();
  });

  it('gives the app nothing when nothing was asked', () => {
    hold();
    expect(takePage(doc)).toBeNull();
    expect(form().onsubmit).toBeNull();
    expect(doc.onclick).toBeNull();
  });

  it('says that the page did not finish loading, when it has loaded and the app never took it', () => {
    const loaded = hold();
    expect(state()).toEqual(HOME);
    loaded();
    expect(state()).toEqual({ ...HOME, status: BROKEN });
    expect(el('status').querySelector('a')!.textContent).toBe('Reload the page');
    // An empty address is the page's own: following it loads the page again.
    expect(reload()).toBe('');
  });

  it('says so in place of "Looking up" on a link to a report whose script never came', () => {
    const loaded = hold();
    firstPaint(doc, '?u=someone', holding());
    expect(state().status).toBe(LOOKING('someone'));
    loaded();
    expect(state()).toEqual({
      compact: true,
      whatGone: true,
      report: false,
      status: BROKEN,
      box: 'someone',
      site: 'chess.com',
    });
    // The page's own address already carries the name.
    expect(reload()).toBe('');
  });

  it('says so in place of a name that was waiting, with a link that opens that name', () => {
    const loaded = hold();
    submit('SomeOne');
    loaded();
    expect(state().status).toBe(BROKEN);
    expect(reload()).toBe('?u=someone');
  });

  it('says so in place of "Stopped", with a link to the page as it is', () => {
    const loaded = hold();
    submit('someone');
    press('#cancel');
    loaded();
    expect(state().status).toBe(BROKEN);
    expect(reload()).toBe('');
  });

  it('says so under the form, and keeps nothing, when a name is submitted after that', () => {
    const loaded = hold();
    loaded();
    el('status').innerHTML = '';
    expect(submit(' SomeOne')).toBe(false);
    // The page is folded away as for a lookup: on the home page the status is far below the form.
    expect(state()).toEqual({
      compact: true,
      whatGone: true,
      report: false,
      status: BROKEN,
      box: ' SomeOne',
      site: 'chess.com',
    });
    expect(form().dataset.held).toBeUndefined();
    // The link opens the name, so that it is not typed twice.
    expect(reload()).toBe('?u=someone');
    // On the site chosen.
    (el('site') as HTMLSelectElement).value = 'lichess';
    submit('Ben');
    expect(reload()).toBe('?l=ben');
  });

  it('says so under the form when a recent report is pressed after that, with a link that opens it', () => {
    paintRecent(doc, holding(careers(['u=anna', 'anna'], ['u=ben&l=cara', 'ben + cara']))());
    const loaded = hold();
    loaded();
    press('#recent [data-q="u=ben&l=cara"]');
    expect(state()).toEqual({
      compact: true,
      whatGone: true,
      report: false,
      status: BROKEN,
      box: '',
      site: 'chess.com',
    });
    expect(reload()).toBe('?u=ben&l=cara');
  });

  it('offers the page as it is when what was submitted after that is not a username', () => {
    const loaded = hold();
    loaded();
    submit('two words');
    expect(state().status).toBe(BROKEN);
    expect(reload()).toBe('');
  });

  it('says nothing when the page has loaded and the app has taken it', () => {
    const loaded = hold();
    submit('someone');
    takePage(doc);
    loaded();
    expect(state().status).toBe(LOOKING('someone'));
  });

  describe('as the lines in the page start it', () => {
    it('opens a link in its loading state and holds the page', () => {
      const w = win();
      (w.win.location as { search: string }).search = '?u=SomeOne';
      boot(doc, w.win, holding(careers(['u=anna', 'anna'])));
      expect(state().status).toBe(LOOKING('someone'));
      expect(el('recent').textContent).toBe('Recent: anna');
      expect(submit('ben')).toBe(false);
      expect(takePage(doc)).toEqual({ q: 'u=ben' });
    });

    it('holds the page even when painting stops', () => {
      // The page must be held before it is painted, or a name submitted while the script is on
      // its way would be sent off by the browser, and a script that never came would never be
      // said. Before step 3 what the browser stored could make painting stop; nothing stored
      // can now, so a page whose recent list is missing stands in for a paint that stops.
      el('recent').remove();
      const w = win();
      expect(() => boot(doc, w.win, holding())).toThrow(TypeError);
      expect(submit('someone')).toBe(false);
      expect(state().status).toBe(LOOKING('someone'));
      w.loaded();
      expect(state().status).toBe(BROKEN);
      expect(reload()).toBe('?u=someone');
    });
  });
});
