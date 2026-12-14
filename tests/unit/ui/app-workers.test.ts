// The app and its two workers: which replies it acts on, and what it does when a worker fails
// or the form was used before the app arrived. The workers here are the test's own hands: it
// says what each one sends and when, which no real worker lets a test choose.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import type { FromWorker, ToWorker } from '../../../src/data/protocol.ts';
import { SAMPLE_USER, startApp } from '../../../src/ui/app.ts';
import { boot } from '../../../src/ui/first-paint.ts';
import { fillPage } from '../../../tools/page.ts';
import { record } from '../../support/records.ts';

const PAGE = fillPage(
  readFileSync(fileURLToPath(new URL('../../../index.html', import.meta.url)), 'utf8'),
  '',
);
const SITE = 'https://example.test/chess-insights/';
const NOW = Date.UTC(2026, 11, 13, 12);
const MISSING =
  "Couldn't load games. Part of this page didn't download. Try again, or reload the page.Try again";

/** One worker, as the app sees it. */
interface Wire {
  /** How many times the app asked for the connection. */
  opened: number;
  /** What the app sent, in order. */
  sent: ToWorker[];
  /** The worker says something. */
  say: (m: FromWorker) => void;
  /** The worker fails, with the browser's words or with none. */
  fail: (why?: string) => void;
}

const wire = (): Wire => ({
  opened: 0,
  sent: [],
  say: () => {
    throw new Error('The app has not asked for this worker.');
  },
  fail: () => {
    throw new Error('The app has not asked for this worker.');
  },
});

interface Opened {
  doc: Document;
  window: JSDOM['window'];
  loader: Wire;
  sample: Wire;
  logs: string[];
  /** Start the app. Gives back what it threw, if it threw. */
  start: () => unknown;
  submit: (name: string) => void;
  click: (selector: string) => void;
  /** The status area's text, or '' when it is hidden. */
  status: () => string;
  /** The name at the top of the report, or '' when no report is showing. */
  who: () => string;
  recent: () => string[];
  /** The whole page as text, to say that nothing changed. */
  all: () => string;
}

function open(
  search = '',
  before: (doc: Document, window: JSDOM['window']) => void = () => undefined,
  /** The worker that loads accounts cannot be started: asking for it throws this. */
  noLoader?: Error,
): Opened {
  const { window } = new JSDOM(PAGE, { url: SITE + search });
  const doc = window.document;
  before(doc, window);
  const loader = wire();
  const sample = wire();
  const logs: string[] = [];
  const connect =
    (w: Wire) =>
    (listen: (m: FromWorker) => void, failed: (why: string) => void): ((m: ToWorker) => void) => {
      if (w === loader && noLoader) throw noLoader;
      w.opened++;
      w.say = listen;
      w.fail = (why = '') => failed(why);
      return (m) => w.sent.push(m);
    };
  const el = <T extends HTMLElement>(selector: string): T => doc.querySelector<T>(selector)!;
  return {
    doc,
    window,
    loader,
    sample,
    logs,
    start: () => {
      try {
        startApp({
          doc,
          location: window.location,
          history: window.history,
          storage: () => window.localStorage,
          clipboard: () => undefined,
          now: () => NOW,
          setTimeout: () => 0,
          onResize: () => undefined,
          log: (line) => logs.push(line),
          loader: connect(loader),
          sampleLoader: connect(sample),
          engine: {
            loaded: true,
            load: () => Promise.resolve(),
            newGame: () => undefined,
            evalPos: () => Promise.resolve(0),
          },
        });
      } catch (e) {
        return e;
      }
      return undefined;
    },
    submit: (name) => {
      el<HTMLInputElement>('#user').value = name;
      el('#go button').click();
    },
    click: (selector) => el(selector).click(),
    status: () => (el('#status').hidden ? '' : (el('#status').textContent ?? '')),
    who: () => (el('#report').hidden ? '' : (el('#who h2')?.textContent ?? '')),
    recent: () => JSON.parse(window.localStorage.getItem('ci-users') ?? '[]') as string[],
    all: () => doc.body.innerHTML + '\n' + JSON.stringify(window.localStorage) + '\n' + window.location.href,
  };
}

/** A page with the app started on it. */
function started(search = ''): Opened {
  const p = open(search);
  expect(p.start()).toBeUndefined();
  return p;
}

/** The last word on a load: three games, one of them a loss the engine could check. */
const done = (id: number, name: string): FromWorker => ({
  type: 'done',
  id,
  profile: { username: name },
  games: [record({ r: 1 }), record({ r: 0, n: 60 }), record({ r: 0.5 })],
  variants: 0,
  failed: [],
  seconds: 0,
});
const progress = (id: number, name: string, done = 1, total = 4): FromWorker => ({
  type: 'progress',
  id,
  name,
  games: done * 50,
  done,
  total,
  cached: 0,
});
const loads = (w: Wire): ToWorker[] => w.sent.filter((m) => m.type === 'load');
/** Let promises that are already kept run their callbacks. */
const turn = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe('starting', () => {
  it('asks for the worker that loads accounts with the page, and for the sample worker only when the sample is wanted', () => {
    const p = started();
    expect(p.loader.opened).toBe(1);
    expect(p.sample.opened).toBe(0);
    p.submit('anna');
    expect(p.sample.opened).toBe(0);
    expect(p.loader.sent).toEqual([{ type: 'load', id: 1, user: 'anna', now: NOW }]);

    const s = started('?sample');
    expect(s.sample.opened).toBe(1);
    expect(s.sample.sent).toEqual([{ type: 'load', id: 1, user: SAMPLE_USER, now: NOW }]);
    expect(s.loader.sent).toEqual([]);
  });
});

describe('a reply about a load that another has replaced, from the worker that has both', () => {
  it('is acted on as it comes, as the old page went on writing while a replaced load wound down', () => {
    const p = started();
    p.submit('anna');
    p.submit('ben');
    expect(p.loader.sent.map((m) => m.type)).toEqual(['load', 'cancel', 'load']);
    p.loader.say(progress(1, 'Anna'));
    expect(p.status()).toMatch(/^Loading games for Anna/);
    p.loader.say({ type: 'stopped', id: 1 });
    expect(p.status()).toBe('Stopped. Enter a username to start again.');
    p.loader.say(progress(2, 'Ben'));
    expect(p.status()).toMatch(/^Loading games for Ben/);
  });

  it('draws the replaced name and remembers it under its own name, when it ends with a report', () => {
    const p = started();
    p.submit('anna');
    p.submit('ben');
    p.loader.say(done(1, 'Anna'));
    expect(p.who()).toBe('Anna');
    expect(p.recent()).toEqual(['anna']);
    p.loader.say(done(2, 'Ben'));
    expect(p.who()).toBe('Ben');
    expect(p.recent()).toEqual(['ben', 'anna']);
    // The link that is copied, and "Try again", are about the name whose report is showing.
    p.submit('nobody');
    p.loader.say({ type: 'error', id: 3, message: 'No such player.' });
    p.click('#retry');
    expect(loads(p.loader).map((m) => (m as { user: string }).user)).toEqual([
      'anna',
      'ben',
      'nobody',
      'ben',
    ]);
  });

  it('shows what went wrong with the replaced name', () => {
    const p = started();
    p.submit('anna');
    p.submit('ben');
    p.loader.say({ type: 'error', id: 1, message: 'Network error' });
    expect(p.status()).toBe("Couldn't load games. Network errorTry again");
  });
});

describe('a reply about a load that another has replaced, from the other worker', () => {
  // The sample was building, and a name was typed. The sample's worker can say what became
  // of the sample at any moment from here on.
  const left = (): Opened => {
    const p = started('?sample');
    p.sample.say(progress(1, 'Sample Player', 9, 51));
    expect(p.status()).toMatch(/^Building the sample report/);
    p.submit('anna');
    expect(p.sample.sent.map((m) => m.type)).toEqual(['load', 'cancel']);
    expect(p.loader.sent).toEqual([{ type: 'load', id: 2, user: 'anna', now: NOW }]);
    return p;
  };
  const lastWords: [string, FromWorker][] = [
    ['more progress', progress(1, 'Sample Player', 15, 51)],
    ['that it was stopped', { type: 'stopped', id: 1 }],
    ['that it failed', { type: 'error', id: 1, message: 'Network error' }],
    ['a finished sample', done(1, 'Sample Player')],
  ];

  it.each(lastWords)('is dropped while the name is still being looked up: %s', (_what, word) => {
    const p = left();
    const before = p.all();
    expect(p.status()).toMatch(/^Looking up anna/);
    p.sample.say(word);
    expect(p.all()).toBe(before);
    p.loader.say(progress(2, 'Anna'));
    const loading = p.all();
    p.sample.say(word);
    expect(p.all()).toBe(loading);
  });

  it.each(lastWords)('is dropped once the name has its report: %s', (_what, word) => {
    const p = left();
    p.loader.say(done(2, 'Anna'));
    expect(p.who()).toBe('Anna');
    expect(p.status()).toBe('');
    const before = p.all();
    p.sample.say(word);
    expect(p.all()).toBe(before);
    expect(p.doc.querySelector('#sample-note')).toBeNull();
    expect(p.logs).toHaveLength(1);
  });

  it('is dropped once the name has failed, so that "Try again" still tries the name', () => {
    const p = left();
    p.loader.say({ type: 'error', id: 2, message: 'Network error' });
    const before = p.all();
    for (const [, word] of lastWords) p.sample.say(word);
    expect(p.all()).toBe(before);
    p.click('#retry');
    expect(loads(p.loader)).toHaveLength(2);
    expect(loads(p.sample)).toHaveLength(1);
  });

  it('does not keep a later reply about the newest load from being heard', () => {
    const p = left();
    p.sample.say({ type: 'stopped', id: 1 });
    p.loader.say(done(2, 'Anna'));
    expect(p.who()).toBe('Anna');
  });
});

describe('a worker that fails', () => {
  it('ends the lookup it had, saying that part of the page did not download', () => {
    const p = started();
    p.submit('anna');
    p.loader.fail();
    expect(p.status()).toBe(MISSING);
    expect(p.doc.querySelector('#status .err')).not.toBeNull();
  });

  it("ends the lookup with the browser's own words when it has some", () => {
    const p = started('?u=anna');
    p.loader.fail('Uncaught SyntaxError: Unexpected token');
    expect(p.status()).toBe("Couldn't load games. Uncaught SyntaxError: Unexpected tokenTry again");
  });

  it('never puts those words into the page as markup', () => {
    const p = started('?u=anna');
    p.loader.fail('<img src=x onerror=alert(1)>');
    expect(p.doc.querySelector('#status img')).toBeNull();
    expect(p.status()).toContain('<img src=x onerror=alert(1)>');
  });

  it('is asked again by "Try again", for the same name', () => {
    const p = started();
    p.submit('anna');
    p.loader.fail();
    p.click('#retry');
    expect(p.status()).toMatch(/^Looking up anna/);
    expect(p.loader.sent.map((m) => m.type)).toEqual(['load', 'cancel', 'load']);
    expect(p.loader.sent[2]).toEqual({ type: 'load', id: 2, user: 'anna', now: NOW });
    p.loader.say(done(2, 'Anna'));
    expect(p.who()).toBe('Anna');
    expect(p.status()).toBe('');
  });

  it('says so again when it fails again', () => {
    const p = started();
    p.submit('anna');
    p.loader.fail();
    p.click('#retry');
    p.loader.fail();
    expect(p.status()).toBe(MISSING);
  });

  it('ends the lookup once: a second report with nothing started in between changes nothing', () => {
    const p = started();
    p.submit('anna');
    p.loader.fail();
    const before = p.all();
    p.loader.fail('Something else');
    expect(p.all()).toBe(before);
  });

  it('changes nothing on a page that was not waiting for it', () => {
    const home = started();
    const before = home.all();
    home.loader.fail();
    expect(home.all()).toBe(before);
    // The next name is looked up as if nothing had happened: the connection starts the worker again.
    home.submit('anna');
    expect(home.status()).toMatch(/^Looking up anna/);
  });

  it('leaves a finished report alone', () => {
    const p = started('?u=anna');
    p.loader.say(done(1, 'Anna'));
    const before = p.all();
    p.loader.fail('Out of memory');
    expect(p.all()).toBe(before);
  });

  it('leaves alone a lookup that was stopped or had failed already', () => {
    const p = started('?u=anna');
    p.loader.say({ type: 'stopped', id: 1 });
    p.loader.fail();
    expect(p.status()).toBe('Stopped. Enter a username to start again.');
    p.submit('ben');
    p.loader.say({ type: 'error', id: 2, message: 'No such player.' });
    p.loader.fail();
    expect(p.status()).toBe("Couldn't load games. No such player.Try again");
  });

  it('ends the sample it was building, and "Try again" builds the sample again', () => {
    const p = started('?sample');
    p.sample.fail();
    expect(p.status()).toBe(MISSING);
    p.click('#retry');
    expect(p.status()).toMatch(/^Building the sample report/);
    expect(p.sample.sent.map((m) => m.type)).toEqual(['load', 'cancel', 'load']);
    expect(p.sample.opened).toBe(1);
    expect(p.loader.sent).toEqual([]);
    p.sample.say(done(2, 'Sample Player'));
    expect(p.who()).toBe('Sample Player');
    expect(p.doc.querySelector('#sample-note')).not.toBeNull();
  });

  it('does not end a lookup that the other worker has', () => {
    const p = started('?sample');
    p.submit('anna');
    const before = p.all();
    p.sample.fail('Out of memory');
    expect(p.all()).toBe(before);
    p.loader.say(done(2, 'Anna'));
    expect(p.who()).toBe('Anna');

    // And the other way about: the sample is built again after a failure, the worker that
    // loads accounts fails, and the sample is not disturbed.
    const s = started('?sample');
    s.sample.say({ type: 'error', id: 1, message: 'Network error' });
    s.click('#retry');
    const building = s.all();
    s.loader.fail();
    expect(s.all()).toBe(building);
  });

  it('ends only its own lookups: one that the other worker has is still ended when that worker fails too', () => {
    // The sample was left for a name. The sample's worker fails first, which is nothing to
    // the name. Then the worker that has the name fails, and that must be said: a lookup
    // struck off with the sample's would show "Looking up" for ever.
    const p = started('?sample');
    p.submit('anna');
    p.sample.fail();
    expect(p.status()).toMatch(/^Looking up anna/);
    p.loader.fail();
    expect(p.status()).toBe(MISSING);
    // "Try again" is about the name, and the sample's worker is left alone.
    p.click('#retry');
    expect(loads(p.loader).map((m) => (m as { user: string }).user)).toEqual(['anna', 'anna']);
    expect(loads(p.sample)).toHaveLength(1);
  });

  it('ends an engine check that was waiting for it to fetch the games', async () => {
    const p = started('?u=anna');
    p.loader.say(done(1, 'Anna'));
    p.click('#eng-go');
    await turn();
    expect(p.loader.sent[p.loader.sent.length - 1].type).toBe('moves');
    expect(p.doc.querySelector('#eng')!.textContent).toContain('Fetching the games');
    const report = p.doc.querySelector('#who')!.innerHTML;
    p.loader.fail();
    await turn();
    expect(p.doc.querySelector('#eng')!.textContent).toBe(
      "Engine check stopped. Part of this page didn't download. Try again, or reload the page.Try again",
    );
    // The report stays, and so does its own status: nothing was being looked up.
    expect(p.doc.querySelector('#who')!.innerHTML).toBe(report);
    expect(p.status()).toBe('');
    // "Try again" in the engine card asks again.
    p.click('#eng-go');
    await turn();
    expect(p.loader.sent.filter((m) => m.type === 'moves')).toHaveLength(2);
  });

  it("does not end an engine check that waits on the other worker's games", async () => {
    const p = started('?sample');
    p.sample.say(done(1, 'Sample Player'));
    p.click('#eng-go');
    await turn();
    expect(p.sample.sent[p.sample.sent.length - 1].type).toBe('moves');
    p.loader.fail();
    await turn();
    expect(p.doc.querySelector('#eng')!.textContent).toContain('Fetching the games');
  });
});

describe('a page that was used before the app arrived', () => {
  const STOPPED = 'Stopped. Enter a username to start again.';
  const BROKEN = "This page didn't finish loading. Part of it didn't download. Reload the page to try again.";
  const form = (p: Opened): HTMLFormElement => p.doc.getElementById('go') as HTMLFormElement;
  const box = (p: Opened): HTMLInputElement => p.doc.getElementById('user') as HTMLInputElement;

  /**
   * The page with the lines in the HTML run on it, and then whatever a visitor did before the
   * app arrived. `loaded` is what the browser does when the page has finished loading.
   */
  const early = (
    search: string,
    did: (p: Pick<Opened, 'doc' | 'submit' | 'click'>) => void = () => undefined,
    stored: string | null = null,
    noLoader?: Error,
  ): Opened & { loaded: () => void } => {
    const onLoad: (() => void)[] = [];
    const p = open(
      search,
      (doc, window) => {
        if (stored !== null) window.localStorage.setItem('ci-users', stored);
        try {
          boot(
            doc,
            {
              addEventListener: (type: string, f: () => void) => {
                if (type === 'load') onLoad.push(f);
              },
              location: window.location,
            } as Pick<Window, 'addEventListener' | 'location'>,
            () => window.localStorage,
          );
        } catch {
          // A browser carries on when the lines in the page throw.
        }
        const el = <T extends HTMLElement>(selector: string): T => doc.querySelector<T>(selector)!;
        did({
          doc,
          submit: (name) => {
            el<HTMLInputElement>('#user').value = name;
            el('#go button').click();
          },
          click: (selector) => el(selector).click(),
        });
      },
      noLoader,
    );
    return { ...p, loaded: () => onLoad.forEach((f) => f()) };
  };

  it('has its name looked up when the app starts, and is the app’s from then on', () => {
    const p = early('', (v) => v.submit('Anna'));
    expect(p.status()).toMatch(/^Looking up anna/);
    expect(p.window.location.search).toBe('');
    expect(p.start()).toBeUndefined();
    expect(p.loader.sent).toEqual([{ type: 'load', id: 1, user: 'anna', now: NOW }]);
    expect(p.status()).toMatch(/^Looking up anna/);
    expect(p.window.location.search).toBe('?u=anna');
    expect(form(p).onsubmit).toBeNull();
    expect(p.doc.onclick).toBeNull();
    expect(form(p).hasAttribute('data-held')).toBe(false);
    // One lookup for each thing asked from here on: nothing is heard twice.
    p.submit('ben');
    expect(loads(p.loader)).toHaveLength(2);
    p.loader.say(progress(2, 'Ben'));
    p.click('#cancel');
    expect(p.loader.sent.map((m) => m.type)).toEqual(['load', 'cancel', 'load', 'cancel']);
    // The page has finished loading, and has nothing to say about it.
    p.loaded();
    expect(p.status()).toMatch(/^Loading games for Ben/);
  });

  it('looks up a name that was pressed in the recent list', () => {
    const p = early('', (v) => v.click('#recent [data-u="ben"]'), '["anna","ben"]');
    expect(p.status()).toMatch(/^Looking up ben/);
    p.start();
    expect(p.loader.sent).toEqual([{ type: 'load', id: 1, user: 'ben', now: NOW }]);
    expect(p.window.location.search).toBe('?u=ben');
  });

  it.each([['?u=someone-else'], ['?sample']])('comes before what the address asks for: %s', (search) => {
    const p = early(search, (v) => v.submit('anna'));
    p.start();
    expect(loads(p.loader)).toEqual([{ type: 'load', id: 1, user: 'anna', now: NOW }]);
    expect(p.sample.opened).toBe(0);
    expect(p.window.location.search).toBe('?u=anna');
  });

  it('leaves the box as it is: what was typed after the name was submitted is the visitor’s', () => {
    const p = early('', (v) => {
      v.submit('anna');
      v.doc.querySelector<HTMLInputElement>('#user')!.value = 'be';
    });
    p.start();
    expect(loads(p.loader)).toEqual([{ type: 'load', id: 1, user: 'anna', now: NOW }]);
    expect(box(p).value).toBe('be');
  });

  it('is looked up even when drawing the recent list throws on what the browser has stored', () => {
    const p = early('', (v) => v.submit('anna'), 'null');
    // The app stops there, as the old page did on such a browser, and the roadmap lists it.
    expect(p.start()).toBeInstanceOf(p.window.TypeError);
    expect(p.loader.sent).toEqual([{ type: 'load', id: 1, user: 'anna', now: NOW }]);
  });

  it.each([['?u=someone'], ['?sample'], ['']])(
    'looks nothing up when "Cancel" was pressed before the app arrived: "%s"',
    (search) => {
      const p = early(
        search,
        (v) => {
          // On the home page there is nothing to stop until a name is waiting.
          if (!search) v.submit('someone');
          v.click('#cancel');
        },
        '["anna"]',
      );
      expect(p.status()).toBe(STOPPED);
      const before = p.all();
      expect(p.start()).toBeUndefined();
      expect(p.loader.sent).toEqual([]);
      expect(p.sample.opened).toBe(0);
      expect(p.all().replace(' data-held=""', '')).toBe(before.replace(' data-held=""', ''));
      expect(form(p).hasAttribute('data-held')).toBe(false);
      // The app is there all the same: the next name is looked up.
      p.click('#recent [data-u="anna"]');
      expect(p.loader.sent).toEqual([{ type: 'load', id: 1, user: 'anna', now: NOW }]);
    },
  );

  it('is left alone when nothing was asked: the address decides', () => {
    const p = early('?u=Someone');
    expect(p.start()).toBeUndefined();
    expect(p.loader.sent).toEqual([{ type: 'load', id: 1, user: 'someone', now: NOW }]);
    expect(box(p).value).toBe('someone');
    const s = early('?sample');
    s.start();
    expect(loads(s.sample)).toHaveLength(1);
    const home = early('');
    home.start();
    expect(home.loader.sent).toEqual([]);
    expect(home.status()).toBe('');
  });

  it('keeps what was typed in the box of a link before the app arrived, and still opens the link', () => {
    const p = early('?u=someone', (v) => {
      v.doc.querySelector<HTMLInputElement>('#user')!.value = 'somebody el';
    });
    p.start();
    expect(p.loader.sent).toEqual([{ type: 'load', id: 1, user: 'someone', now: NOW }]);
    expect(box(p).value).toBe('somebody el');
    // Without the lines in the page the box is empty, and the app fills it in.
    const alone = started('?u=Someone');
    expect(box(alone).value).toBe('someone');
  });

  it('stays held when the app cannot start, so that the page can say it did not finish loading', () => {
    // Starting the worker that loads accounts throws, which a browser does where it refuses
    // workers. Nothing on the old page could fail there. The app must not have taken the page
    // by then: the name that waits would be gone, and nothing would ever be said.
    const refused = new Error('Workers are refused here.');
    const p = early('', (v) => v.submit('anna'), '["ben"]', refused);
    expect(p.start()).toBe(refused);
    expect(form(p).dataset.held).toBe('anna');
    expect(form(p).onsubmit).not.toBeNull();
    expect(p.doc.onclick).not.toBeNull();
    expect(p.status()).toMatch(/^Looking up anna/);
    expect(p.window.location.search).toBe('');
    p.loaded();
    expect(p.status()).toBe(BROKEN);
    expect(p.doc.querySelector('#status a')!.getAttribute('href')).toBe('?u=anna');
    // The page is still held, and held once: the app left no listener of its own behind.
    p.click('#recent [data-u="ben"]');
    expect(p.status()).toBe(BROKEN);
    expect(p.doc.querySelector('#status a')!.getAttribute('href')).toBe('?u=ben');
    expect(p.loader.sent).toEqual([]);
    expect(p.sample.opened).toBe(0);
  });
});
