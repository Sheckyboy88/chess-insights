// The app and its two workers: which answers it acts on, what it draws from them, and what each
// press sends. The workers here are the test's own hands: it says what each one sends and when,
// which no real worker lets a test choose. What the worker writes is made by the same functions
// the worker uses (src/ui/report-html.ts and the rest), so the page is given real markup.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { defaultFilters } from '../../../src/core/filters.ts';
import { sessions } from '../../../src/core/sessions.ts';
import type { Filters, SessionGame } from '../../../src/core/types.ts';
import type { Account } from '../../../src/data/accounts.ts';
import { LEASE_MS } from '../../../src/data/client.ts';
import type { EngineGame, FromWorker, Strip, ToWorker } from '../../../src/data/protocol.ts';
import type { Engine } from '../../../src/engine/engine.ts';
import { pkceChallenge } from '../../../src/fixtures/mock-lichess.ts';
import { GONE_KEY, PIECE, SAMPLE_USER, startApp } from '../../../src/ui/app.ts';
import { filtersView } from '../../../src/ui/filters-html.ts';
import { boot } from '../../../src/ui/first-paint.ts';
import { RECENT_KEY, type Recent } from '../../../src/ui/recent.ts';
import { reportView } from '../../../src/ui/report-html.ts';
import { PKCE_KEY, TOKEN_KEY, type Pending } from '../../../src/ui/sign-in.ts';
import { careerWhoHtml, type WhoAccount } from '../../../src/ui/who-html.ts';
import { fillPage } from '../../../tools/page.ts';
import { settle } from '../../support/clock.ts';
import { record } from '../../support/records.ts';

const PAGE = fillPage(
  readFileSync(fileURLToPath(new URL('../../../index.html', import.meta.url)), 'utf8'),
  '',
);
const SITE = 'https://example.test/chess-insights/';
const LICHESS = 'https://lichess.example';
const NOW = Date.UTC(2026, 11, 13, 12);
const F0: Filters = defaultFilters();
const MISSING =
  "Couldn't load games. Part of this page didn't download. Try again, or reload the page.Try again";
const STOPPED = 'Stopped. Enter a username to start again.';
const FILE = '0123456789abcdef';

const chess = (name: string): Account => ({ site: 'chess.com', name });
const lichess = (name: string): Account => ({ site: 'lichess', name });
const file = (name = FILE): Account => ({ site: 'file', name });
const SAMPLE: Account[] = [chess(SAMPLE_USER)];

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

/** What the page was given to read the clock, the sign-in's randomness and the browser's events with. */
interface Hands {
  /** Where the page sent the visitor: Lichess, to sign in. */
  navigated: string[];
  /** What was copied. */
  copied: string[];
  /** What the engine was asked: one entry for each position, as its moves. */
  positions: string[];
  /** The page goes away (pagehide): for good, or `kept` in the back-forward cache (persisted). */
  hide: (kept?: boolean) => void;
  /** Another tab changed a value in localStorage. */
  storageEvent: (key: string | null) => void;
  /** Move the clock on. */
  tick: (ms: number) => void;
}

interface Opened extends Hands {
  doc: Document;
  window: JSDOM['window'];
  loader: Wire;
  sample: Wire;
  logs: string[];
  /** Start the app. Gives back what it threw, if it threw. */
  start: () => unknown;
  submit: (name: string, site?: 'chess.com' | 'lichess') => void;
  click: (selector: string) => void;
  el: <T extends HTMLElement = HTMLElement>(selector: string) => T;
  /** The status area's text, or '' when it is hidden. */
  status: () => string;
  /** The name at the top of the report, or '' when no report is showing. */
  who: () => string;
  /** The queries of the recent list, as stored. */
  recent: () => string[];
  /** What the line above the report shows. */
  strip: () => StripView;
  /** What the screen reader's live region says. */
  said: () => string;
  /** The id of the element that has the keyboard. */
  focused: () => string;
  /** The whole page as text, to say that nothing changed. */
  all: () => string;
}

interface StripView {
  shown: boolean;
  title: string;
  line: string;
  /** null when hidden. */
  note: string | null;
  /** null when hidden. */
  bar: { now: string | null; max: string | null; text: string | null; width: string } | null;
  /** The buttons that are not hidden. */
  buttons: string[];
  /** The account the sign-in is offered for, or null when it is not offered. */
  sign: string | null;
}

interface Options {
  /** What localStorage holds before the page opens. */
  stored?: Record<string, string>;
  /** What sessionStorage holds before the page opens. */
  session?: Record<string, string>;
  /** Run the lines in the page, and what a visitor did before the app arrived. */
  before?: (doc: Document, window: JSDOM['window']) => void;
  /** The worker that loads accounts cannot be started: asking for it throws this. */
  noLoader?: Error;
  /** localStorage throws when touched. */
  blocked?: boolean;
  engine?: Partial<Engine>;
  /** What the page leaves for later (setTimeout), kept here for the test to run. Otherwise it never runs. */
  later?: Later[];
}

/** Something the page left for later: what to do, and after how many ms. */
interface Later {
  fn: () => void;
  ms: number;
}

function open(search = '', o: Options = {}): Opened {
  const { window } = new JSDOM(PAGE, { url: SITE + search });
  const doc = window.document;
  for (const [k, v] of Object.entries(o.stored ?? {})) window.localStorage.setItem(k, v);
  for (const [k, v] of Object.entries(o.session ?? {})) window.sessionStorage.setItem(k, v);
  o.before?.(doc, window);
  const loader = wire();
  const sample = wire();
  const logs: string[] = [];
  const navigated: string[] = [];
  const copied: string[] = [];
  const positions: string[] = [];
  const on = {
    hide: [] as ((kept: boolean) => void)[],
    storage: [] as ((k: string | null) => void)[],
  };
  let time = NOW;
  // A seeded generator stands in for the browser's randomness, so that every run is the same.
  let seed = 12345;
  const connect =
    (w: Wire) =>
    (listen: (m: FromWorker) => void, failed: (why: string) => void): ((m: ToWorker) => void) => {
      if (w === loader && o.noLoader) throw o.noLoader;
      w.opened++;
      w.say = listen;
      w.fail = (why = '') => failed(why);
      return (m) => w.sent.push(m);
    };
  const crypto = {
    getRandomValues: <T extends ArrayBufferView | null>(a: T): T => {
      const bytes = a as unknown as Uint8Array;
      for (let i = 0; i < bytes.length; i++) {
        seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
        bytes[i] = seed >>> 24;
      }
      return a;
    },
    // SHA-256 at once, so that nothing waits on a thread of the machine's.
    subtle: {
      digest: (_: string, data: Uint8Array) =>
        Promise.resolve(new Uint8Array(createHash('sha256').update(data).digest()).buffer),
    },
  } as unknown as Crypto;
  const el = <T extends HTMLElement = HTMLElement>(selector: string): T => doc.querySelector<T>(selector)!;
  const shown = (selector: string): boolean => !el(selector).hidden;
  return {
    doc,
    window,
    loader,
    sample,
    logs,
    navigated,
    copied,
    positions,
    hide: (kept = false) => on.hide.forEach((f) => f(kept)),
    storageEvent: (k) => on.storage.forEach((f) => f(k)),
    tick: (ms) => {
      time += ms;
    },
    start: () => {
      try {
        startApp({
          doc,
          location: window.location,
          history: window.history,
          storage: () => {
            if (o.blocked) throw new window.DOMException('The operation is insecure.', 'SecurityError');
            return window.localStorage;
          },
          session: () => window.sessionStorage,
          clipboard: () => ({
            writeText: (text: string) => {
              copied.push(text);
              return Promise.resolve();
            },
          }),
          crypto: () => crypto,
          navigate: (url) => navigated.push(url),
          lichess: LICHESS,
          now: () => time,
          setTimeout: (fn, ms) => {
            o.later?.push({ fn, ms });
            return 0;
          },
          onResize: () => undefined,
          log: (line) => logs.push(line),
          loader: connect(loader),
          sampleLoader: connect(sample),
          engine: {
            loaded: true,
            load: () => Promise.resolve(),
            newGame: () => undefined,
            evalPos: (uci) => {
              positions.push(uci.join(' '));
              return Promise.resolve(0);
            },
            ...o.engine,
          },
          onHide: (f) => on.hide.push(f),
          onStorage: (f) => on.storage.push(f),
        });
      } catch (e) {
        return e;
      }
      return undefined;
    },
    submit: (name, site) => {
      if (site) el<HTMLSelectElement>('#site').value = site;
      el<HTMLInputElement>('#user').value = name;
      el('#go button').click();
    },
    click: (selector) => el(selector).click(),
    el,
    status: () => (el('#status').hidden ? '' : (el('#status').textContent ?? '')),
    who: () => (el('#report').hidden ? '' : (el('#who h2')?.textContent ?? '')),
    recent: () => (JSON.parse(window.localStorage.getItem(RECENT_KEY) ?? '[]') as Recent[]).map((r) => r.q),
    strip: () => {
      const bar = el('#strip-bar');
      return {
        shown: shown('#strip'),
        title: el('#strip-title').textContent ?? '',
        line: el('#strip-line').textContent ?? '',
        note: shown('#strip-note') ? (el('#strip-note').textContent ?? '') : null,
        bar: bar.hidden
          ? null
          : {
              now: bar.getAttribute('aria-valuenow'),
              max: bar.getAttribute('aria-valuemax'),
              text: bar.getAttribute('aria-valuetext'),
              width: (bar.firstElementChild as HTMLElement).style.width,
            },
        buttons: ['strip-cancel', 'strip-resume', 'strip-try'].filter((id) => shown(`#${id}`)),
        sign: shown('#strip-sign') ? (el('#strip-sign').dataset.name ?? '') : null,
      };
    },
    said: () => el('#say').textContent ?? '',
    focused: () => doc.activeElement?.id ?? '',
    all: () =>
      doc.body.innerHTML +
      '\n' +
      JSON.stringify(window.localStorage) +
      '\n' +
      JSON.stringify(window.sessionStorage) +
      '\n' +
      window.location.href,
  };
}

/** A page with the app started on it. */
function started(search = '', o: Options = {}): Opened {
  const p = open(search, o);
  expect(p.start()).toBeUndefined();
  return p;
}

/** What the app sends to open a career. */
const opening = (
  id: number,
  career: Account[],
  over: Partial<ToWorker & { type: 'open' }> = {},
): ToWorker => ({
  type: 'open',
  id,
  career,
  now: NOW,
  f: F0,
  ...over,
});
const opens = (w: Wire): (ToWorker & { type: 'open' })[] =>
  w.sent.filter((m): m is ToWorker & { type: 'open' } => m.type === 'open');
const names = (w: Wire): string[] => opens(w).map((m) => m.career.map((a) => a.name).join('+'));
const types = (w: Wire): string[] => w.sent.map((m) => m.type);

/** The line above the report, as the worker sends it. */
const strip = (id: number, over: Partial<Strip> = {}): FromWorker => ({
  type: 'strip',
  id,
  strip: {
    phase: 'loading',
    title: 'Loading games for anna',
    line: 'Asking chess.com for the games…',
    note: '',
    done: 0,
    total: 0,
    valuetext: '',
    say: '',
    signIn: '',
    ...over,
  },
});

/** Three games: a win, a loss of 30 moves the engine could check, and a draw. */
const GAMES: SessionGame[] = sessions([
  record({ r: 1, t: Date.UTC(2026, 10, 2, 12) / 1000 }),
  record({ r: 0, n: 60, t: Date.UTC(2026, 10, 3, 12) / 1000 }),
  record({ r: 0.5, t: Date.UTC(2026, 10, 4, 12) / 1000 }),
]).games;

/** How the line at the top of a report names an account the worker holds. */
const whoAccount = (a: Account, spelt = a.name): WhoAccount => ({
  key: `${a.site}:${a.name}`,
  site: a.site,
  name: a.name,
  profile: a.site === 'file' ? { username: spelt } : { username: spelt },
  file: a.site === 'file' ? 'games.pgn' : undefined,
});

interface Drawn {
  final?: boolean;
  games?: SessionGame[];
  f?: Filters;
  sample?: boolean;
  /** The profile's spelling of the first account's name. */
  spelt?: string;
}

/** A report as the worker writes it, for a career: the parts made by the worker's own functions. */
function report(id: number, career: Account[] | string, d: Drawn = {}): FromWorker {
  const list: Account[] = typeof career === 'string' ? [chess(career.toLowerCase())] : career;
  const spelt = typeof career === 'string' ? career : d.spelt;
  const games = d.games ?? GAMES;
  const f = d.f ?? F0;
  const final = d.final ?? true;
  const fv = filtersView(games, f);
  const view = reportView({ F: games, f, variants: 0, failed: [], partial: !final });
  return {
    type: 'report',
    id,
    final,
    who: careerWhoHtml(
      list.map((a, i) => whoAccount(a, i === 0 && spelt ? spelt : a.name)),
      games,
      !d.sample,
    ),
    filters: fv.html,
    body: view.html,
    tc: fv.tc,
    rating: view.S?.rating ?? null,
    games: games.length,
  };
}
const sampleReport = (id: number, d: Drawn = {}): FromWorker =>
  report(id, SAMPLE, { ...d, sample: true, spelt: 'Sample Player' });

describe('starting', () => {
  it('asks for the worker that loads accounts with the page, and for the sample worker only when the sample is wanted', () => {
    const p = started();
    expect(p.loader.opened).toBe(1);
    expect(p.sample.opened).toBe(0);
    p.submit('anna');
    expect(p.sample.opened).toBe(0);
    expect(p.loader.sent).toEqual([opening(1, [chess('anna')])]);

    const s = started('?sample');
    expect(s.sample.opened).toBe(1);
    expect(s.sample.sent).toEqual([opening(1, SAMPLE)]);
    expect(s.loader.sent).toEqual([]);
  });

  it('sends the Lichess sign-in this tab holds only with a career that has the account it was signed in for, and never with the sample', () => {
    const kept = { [TOKEN_KEY]: JSON.stringify({ token: 'a-token', name: 'ben' }) };
    const p = started('?u=anna&l=ben', { session: kept });
    expect(p.loader.sent).toEqual([
      opening(1, [chess('anna'), lichess('ben')], { signedIn: { token: 'a-token', name: 'ben' } }),
    ]);
    // Lichess reads a username without regard to case.
    const q = started('?l=ben', {
      session: { [TOKEN_KEY]: JSON.stringify({ token: 'a-token', name: 'Ben' }) },
    });
    expect(opens(q.loader)[0].signedIn).toEqual({ token: 'a-token', name: 'Ben' });
    // Another player's career is not given it: on Lichess, or on chess.com under the same name.
    for (const search of ['?l=carol', '?u=ben', '?u=anna']) {
      const c = started(search, { session: kept });
      expect(opens(c.loader)).toHaveLength(1);
      expect(opens(c.loader)[0].signedIn).toBeUndefined();
    }
    const s = started('?sample', { session: kept });
    expect(opens(s.sample)[0].signedIn).toBeUndefined();
    // Nor is anything this tab holds there that is not a sign-in it wrote.
    for (const odd of ['a-token', '{"token":"a-token"}', '{"token":"","name":"ben"}', '[]', 'null'])
      expect(opens(started('?l=ben', { session: { [TOKEN_KEY]: odd } }).loader)[0].signedIn).toBeUndefined();
  });
});

describe('an answer about a lookup that another has replaced, from the worker that has both', () => {
  // Before step 3 such answers were acted on as they came, as the old page went on writing
  // while a replaced load wound down. The roadmap listed that as a defect for step 3, which
  // fixes it: every answer carries its lookup's id, and only the newest lookup's are heard.
  it('is dropped: the replaced lookup’s line, its stop and its error write nothing', () => {
    const p = started();
    p.submit('anna');
    p.submit('ben');
    // The same worker has both, and opening the second ends the first: no "stop" is needed.
    expect(types(p.loader)).toEqual(['open', 'open']);
    expect(p.status()).toBe('Looking up ben…\u00a0Cancel');
    const before = p.all();
    p.loader.say(strip(1, { title: 'Loading games for anna' }));
    p.loader.say(strip(1, { phase: 'stopped', title: 'Stopped' }));
    p.loader.say({ type: 'error', id: 1, message: 'Network error' });
    expect(p.all()).toBe(before);
    p.loader.say(strip(2, { title: 'Loading games for ben' }));
    expect(p.strip()).toMatchObject({ shown: true, title: 'Loading games for ben' });
    expect(p.status()).toBe('');
  });

  it('is dropped when it is a report: the replaced name is neither drawn nor remembered', () => {
    const p = started();
    p.submit('anna');
    p.submit('ben');
    p.loader.say(report(1, 'Anna'));
    expect(p.who()).toBe('');
    expect(p.recent()).toEqual([]);
    expect(p.logs).toEqual([]);
    p.loader.say(report(2, 'Ben'));
    expect(p.who()).toBe('Ben');
    expect(p.recent()).toEqual(['u=ben']);
  });

  it('leaves "Try again" about the lookup that failed, and not about the report that was showing', () => {
    // Before step 3, "Try again" looked up the last name that worked. The roadmap listed it.
    const p = started();
    p.submit('ben');
    p.loader.say(report(1, 'Ben'));
    p.submit('nobody');
    p.loader.say({ type: 'error', id: 2, message: 'There\'s no chess.com player called "nobody".' });
    expect(p.status()).toBe('Couldn\'t load games. There\'s no chess.com player called "nobody".Try again');
    expect(p.el('#report').hidden).toBe(true);
    p.click('#retry');
    expect(names(p.loader)).toEqual(['ben', 'nobody', 'nobody']);
    // "Try again" asks a site that said to wait, as "Try now" does.
    expect(opens(p.loader)[2]).toEqual(opening(3, [chess('nobody')], { force: true }));
    expect(p.status()).toBe('Looking up nobody…\u00a0Cancel');
  });
});

describe('an answer about a lookup that another has replaced, from the other worker', () => {
  // The sample was building, and a name was typed. The sample's worker can say what became
  // of the sample at any moment from here on.
  const left = (): Opened => {
    const p = started('?sample');
    p.sample.say(strip(1, { title: 'Building the sample report', done: 9, total: 51 }));
    expect(p.strip().title).toBe('Building the sample report');
    p.submit('anna');
    expect(p.sample.sent).toEqual([opening(1, SAMPLE), { type: 'stop', id: 1 }]);
    expect(p.loader.sent).toEqual([opening(2, [chess('anna')])]);
    return p;
  };
  const lastWords: [string, FromWorker][] = [
    [
      'more of the line above the report',
      strip(1, { title: 'Building the sample report', done: 15, total: 51 }),
    ],
    ['that it was stopped', strip(1, { phase: 'stopped', title: 'Stopped' })],
    ['that it failed', { type: 'error', id: 1, message: 'Network error' }],
    ['a report on part of the sample', sampleReport(1, { final: false })],
    ['a finished sample', sampleReport(1)],
  ];

  it.each(lastWords)('is dropped while the name is still being looked up: %s', (_what, word) => {
    const p = left();
    const before = p.all();
    expect(p.status()).toMatch(/^Looking up anna/);
    p.sample.say(word);
    expect(p.all()).toBe(before);
    p.loader.say(strip(2));
    const loading = p.all();
    p.sample.say(word);
    expect(p.all()).toBe(loading);
  });

  it.each(lastWords)('is dropped once the name has its report: %s', (_what, word) => {
    const p = left();
    p.loader.say(report(2, 'Anna'));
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
    expect(opens(p.loader)).toHaveLength(2);
    expect(opens(p.sample)).toHaveLength(1);
  });

  it('does not keep a later answer about the newest lookup from being heard', () => {
    const p = left();
    p.sample.say(strip(1, { phase: 'stopped' }));
    p.loader.say(report(2, 'Anna'));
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

  it('ends a lookup that was already drawing its line and its report, and hides the line', () => {
    const p = started('?u=anna');
    p.loader.say(strip(1, { done: 3, total: 12 }));
    p.loader.say(report(1, 'Anna', { final: false }));
    p.loader.fail();
    expect(p.status()).toBe(MISSING);
    expect(p.strip().shown).toBe(false);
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
    // The lookup that failed had ended, so nothing is stopped before the new one.
    expect(types(p.loader)).toEqual(['open', 'open']);
    expect(p.loader.sent[1]).toEqual(opening(2, [chess('anna')], { force: true }));
    p.loader.say(report(2, 'Anna'));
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
    p.loader.say(report(1, 'Anna'));
    const before = p.all();
    p.loader.fail('Out of memory');
    expect(p.all()).toBe(before);
  });

  it('leaves alone a lookup that was stopped or had failed already', () => {
    const p = started('?u=anna');
    p.loader.say(strip(1, { phase: 'stopped', title: 'Stopped', line: 'Nothing has loaded yet.' }));
    const stopped = p.all();
    p.loader.fail();
    expect(p.all()).toBe(stopped);
    expect(p.strip()).toMatchObject({ shown: true, title: 'Stopped', buttons: ['strip-resume'] });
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
    expect(p.sample.sent).toEqual([opening(1, SAMPLE), opening(2, SAMPLE, { force: true })]);
    expect(p.sample.opened).toBe(1);
    expect(p.loader.sent).toEqual([]);
    p.sample.say(sampleReport(2));
    expect(p.who()).toBe('Sample Player');
    expect(p.doc.querySelector('#sample-note')).not.toBeNull();
  });

  it('does not end a lookup that the other worker has', () => {
    const p = started('?sample');
    p.submit('anna');
    const before = p.all();
    p.sample.fail('Out of memory');
    expect(p.all()).toBe(before);
    p.loader.say(report(2, 'Anna'));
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
    expect(names(p.loader)).toEqual(['anna', 'anna']);
    expect(opens(p.sample)).toHaveLength(1);
  });

  it('ends an engine check that was waiting for it to read the games', async () => {
    const p = started('?u=anna');
    p.loader.say(report(1, 'Anna'));
    p.click('#eng-go');
    await settle();
    expect(p.loader.sent[p.loader.sent.length - 1].type).toBe('moves');
    expect(p.el('#eng').textContent).toBe('Reading the games…');
    const report$ = p.el('#who').innerHTML;
    p.loader.fail();
    await settle();
    expect(p.el('#eng').textContent).toBe(
      "Engine check stopped. Part of this page didn't download. Try again, or reload the page.Try again",
    );
    // The report stays, and so does its own status: nothing was being looked up.
    expect(p.el('#who').innerHTML).toBe(report$);
    expect(p.status()).toBe('');
    // "Try again" in the engine card asks again.
    p.click('#eng-go');
    await settle();
    expect(p.loader.sent.filter((m) => m.type === 'moves')).toHaveLength(2);
  });

  it("does not end an engine check that waits on the other worker's games", async () => {
    const p = started('?sample');
    p.sample.say(sampleReport(1));
    p.click('#eng-go');
    await settle();
    expect(p.sample.sent[p.sample.sent.length - 1].type).toBe('moves');
    p.loader.fail();
    await settle();
    expect(p.el('#eng').textContent).toBe('Reading the games…');
  });
});

describe('the line above the report', () => {
  it('says what is loading, how far it has got and what it waits for, with "Cancel"', () => {
    const p = started('?u=anna');
    p.loader.say(
      strip(1, {
        title: 'Loading games for Anna',
        line: '12 of 185 months: covers 2025 to 2026 so far · 1,234 games',
        note: 'chess.com asked this browser to slow down. Asking again in 8 seconds.',
        done: 12,
        total: 185,
        valuetext: '12 of 185 months',
      }),
    );
    expect(p.strip()).toEqual({
      shown: true,
      title: 'Loading games for Anna',
      line: '12 of 185 months: covers 2025 to 2026 so far · 1,234 games',
      note: 'chess.com asked this browser to slow down. Asking again in 8 seconds.',
      bar: {
        now: '12',
        max: '185',
        text: '12 of 185 months',
        width: expect.stringMatching(/^6\.486\d*%$/) as string,
      },
      buttons: ['strip-cancel'],
      sign: null,
    });
    // It takes the place of "Looking up".
    expect(p.status()).toBe('');
    // The bar is named by the title, and counts from zero.
    expect(p.el('#strip-bar').getAttribute('role')).toBe('progressbar');
    expect(p.el('#strip-bar').getAttribute('aria-labelledby')).toBe('strip-title');
    expect(p.el('#strip-bar').getAttribute('aria-valuemin')).toBe('0');
  });

  it('shows a bar of no known length while nobody knows how many months there are', () => {
    const p = started('?u=anna');
    p.loader.say(strip(1, { done: 5, total: 20, valuetext: '5 of 20 months', note: 'Something.' }));
    p.loader.say(strip(1, { done: 0, total: 0, valuetext: '' }));
    // A bar with no value is a bar of unknown length to a screen reader.
    expect(p.strip().bar).toEqual({ now: null, max: '20', text: null, width: '0px' });
    expect(p.strip().note).toBeNull();
  });

  it('says that loading stopped, with "Resume" in place of "Cancel"', () => {
    const p = started('?u=anna');
    p.loader.say(strip(1, { done: 3, total: 12, valuetext: '3 of 12 months' }));
    p.loader.say(
      strip(1, {
        phase: 'stopped',
        title: 'Stopped',
        line: '3 of 12 months are in: the report covers 2026.',
        done: 3,
        total: 12,
        valuetext: '3 of 12 months',
        say: 'Stopped.',
      }),
    );
    expect(p.strip()).toMatchObject({
      shown: true,
      title: 'Stopped',
      line: '3 of 12 months are in: the report covers 2026.',
      bar: { now: '3', max: '12' },
      buttons: ['strip-resume'],
    });
    expect(p.said()).toBe('Stopped.');
  });

  it('says what went wrong and when to try again, with "Try now"', () => {
    const p = started('?u=anna');
    p.loader.say(
      strip(1, {
        phase: 'trouble',
        title: 'chess.com has stopped serving this browser for now',
        line: '3 of 12 months are in: the report covers 2026.',
        note: 'chess.com said the archive crawl was too heavy for its API, which is how it blocks a client for a while. Try again in about an hour.',
        done: 3,
        total: 12,
        say: 'chess.com has stopped serving this browser for now.',
      }),
    );
    expect(p.strip()).toMatchObject({
      shown: true,
      title: 'chess.com has stopped serving this browser for now',
      note: 'chess.com said the archive crawl was too heavy for its API, which is how it blocks a client for a while. Try again in about an hour.',
      buttons: ['strip-try'],
    });
    expect(p.said()).toBe('chess.com has stopped serving this browser for now.');
  });

  it('hides the bar once loading has ended with nothing to measure', () => {
    const p = started('?u=anna');
    p.loader.say(strip(1, { phase: 'stopped', title: 'Stopped', line: 'Nothing has loaded yet.' }));
    expect(p.strip()).toMatchObject({ shown: true, bar: null, buttons: ['strip-resume'] });
  });

  it('goes away once every game is in', () => {
    const p = started('?u=anna');
    p.loader.say(strip(1, { done: 11, total: 12 }));
    p.loader.say(report(1, 'Anna'));
    p.loader.say(
      strip(1, {
        phase: 'done',
        title: 'All 12 months are in',
        done: 12,
        total: 12,
        say: 'Report ready: 3 games.',
      }),
    );
    expect(p.strip().shown).toBe(false);
    expect(p.said()).toBe('Report ready: 3 games.');
    expect(p.who()).toBe('Anna');
  });

  it('tells a screen reader what is worth hearing, and only that', () => {
    const p = started('?u=anna');
    p.loader.say(strip(1, { say: 'First report: 120 games so far.' }));
    expect(p.said()).toBe('First report: 120 games so far.');
    // A line with nothing to say leaves the last thing said as it was: it is not said again.
    p.loader.say(strip(1, { done: 4, total: 12 }));
    expect(p.said()).toBe('First report: 120 games so far.');
    expect(p.el('#say').getAttribute('aria-live')).toBe('polite');
  });

  it('empties what it said when another lookup starts, so that the same words said again are heard again', () => {
    const p = started('?u=anna');
    p.loader.say(strip(1, { say: 'First report: 120 games so far.' }));
    p.submit('ben');
    expect(p.said()).toBe('');
    p.loader.say(strip(2, { say: 'First report: 120 games so far.' }));
    expect(p.said()).toBe('First report: 120 games so far.');
  });

  it('puts what the worker says in as text, never as markup', () => {
    const p = started('?u=anna');
    p.loader.say(
      strip(1, {
        title: '<img src=x onerror=alert(1)>',
        line: '<b>x</b>',
        note: '<i>y</i>',
        say: '<u>z</u>',
      }),
    );
    expect(p.doc.querySelector('#strip-title *, #strip-line *, #strip-note *, #say *')).toBeNull();
    expect(p.strip()).toMatchObject({
      title: '<img src=x onerror=alert(1)>',
      line: '<b>x</b>',
      note: '<i>y</i>',
    });
    expect(p.said()).toBe('<u>z</u>');
  });

  it('offers a Lichess sign-in, by the account’s name, while the worker says to', () => {
    const p = started('?l=ben');
    p.loader.say(strip(1, { title: 'Loading games for ben', signIn: 'ben' }));
    expect(p.strip().sign).toBe('ben');
    p.loader.say(strip(1, { title: 'Loading games for ben', signIn: '' }));
    expect(p.strip().sign).toBeNull();
  });

  it('names the account the sign-in is for, in the offer and in the name of its button, written as text', () => {
    const p = started('?l=ben&l=carol');
    p.loader.say(strip(1, { title: 'Loading games for ben and carol', signIn: 'carol' }));
    expect(p.el('#strip-sign').textContent).toBe(
      'Is carol your Lichess account? Lichess sends a player their own games faster once they sign in. Sign in with Lichess',
    );
    // A screen reader that goes from button to button hears whose sign-in it is, after the words shown.
    expect(p.el('#sign-in').getAttribute('aria-label')).toBe('Sign in with Lichess as carol');
    p.loader.say(strip(1, { title: 'Loading games for ben and carol', signIn: '<i>ben</i>' }));
    expect(p.el('#strip-sign').querySelector('i')).toBeNull();
    expect(p.el('#strip-sign').textContent).toContain('Is <i>ben</i> your Lichess account?');
    expect(p.el('#sign-in').getAttribute('aria-label')).toBe('Sign in with Lichess as <i>ben</i>');
  });

  it('is put away when a new lookup starts, and the status says what is being looked up', () => {
    const p = started('?u=anna');
    p.loader.say(strip(1, { done: 3, total: 12 }));
    p.submit('ben');
    expect(p.strip().shown).toBe(false);
    expect(p.status()).toBe('Looking up ben…\u00a0Cancel');
  });
});

describe('"Cancel", "Resume" and "Try now"', () => {
  it('"Cancel" in the line asks the worker to stop, and the line says what became of it when it answers', () => {
    const p = started('?u=anna');
    p.loader.say(strip(1, { done: 3, total: 12 }));
    p.click('#strip-cancel');
    expect(p.loader.sent).toEqual([opening(1, [chess('anna')]), { type: 'stop', id: 1 }]);
    // Nothing is said until the worker answers: the report it has so far stays.
    expect(p.status()).toBe('');
    p.loader.say(strip(1, { phase: 'stopped', title: 'Stopped', done: 3, total: 12 }));
    expect(p.strip().buttons).toEqual(['strip-resume']);
  });

  it('"Cancel" before the worker’s first word says "Stopped" at once', () => {
    const p = started('?u=anna');
    p.click('#cancel');
    expect(p.loader.sent).toEqual([opening(1, [chess('anna')]), { type: 'stop', id: 1 }]);
    expect(p.status()).toBe(STOPPED);
  });

  it('"Cancel" sends nothing once the lookup has ended', () => {
    const p = started('?u=anna');
    p.loader.say(report(1, 'Anna'));
    p.loader.say(strip(1, { phase: 'done' }));
    p.click('#strip-cancel');
    expect(types(p.loader)).toEqual(['open']);
  });

  it('"Resume" asks for the same career again, keeping the report and its filters where they are', () => {
    const p = started('?u=anna');
    p.loader.say(report(1, 'Anna'));
    p.click('[data-cls="blitz"]');
    expect(p.loader.sent[1]).toEqual({ type: 'view', id: 1, f: { ...F0, cls: 'blitz' }, now: NOW });
    p.loader.say(strip(1, { phase: 'stopped', title: 'Stopped', done: 3, total: 12 }));
    p.tick(5000);
    p.click('#strip-resume');
    expect(p.loader.sent[2]).toEqual(
      opening(2, [chess('anna')], { f: { ...F0, cls: 'blitz' }, now: NOW + 5000 }),
    );
    expect(p.who()).toBe('Anna');
    expect(p.status()).toBe('');
    expect(p.window.location.search).toBe('?u=anna');
  });

  it('"Try now" asks again at once, past the pause a site asked for', () => {
    const p = started('?u=anna');
    p.loader.say(strip(1, { phase: 'trouble', title: 'chess.com stopped answering' }));
    p.click('#strip-try');
    expect(p.loader.sent[1]).toEqual(opening(2, [chess('anna')], { force: true }));
    // Nothing was showing, and nothing is folded away: the line says what happens next.
    expect(p.status()).toBe('');
  });

  it('"Resume" on the sample asks the sample’s worker', () => {
    const p = started('?sample');
    p.sample.say(strip(1, { phase: 'stopped', title: 'Stopped' }));
    p.click('#strip-resume');
    expect(p.sample.sent).toEqual([opening(1, SAMPLE), opening(2, SAMPLE)]);
    expect(p.loader.sent).toEqual([]);
  });
});

describe('the keyboard', () => {
  it('moves from "Cancel" to "Resume" when loading stops, and back when it starts again', () => {
    const p = started('?u=anna');
    p.loader.say(strip(1));
    p.el('#strip-cancel').focus();
    p.loader.say(strip(1, { phase: 'stopped' }));
    expect(p.focused()).toBe('strip-resume');
    p.click('#strip-resume');
    p.loader.say(strip(2));
    expect(p.focused()).toBe('strip-cancel');
  });

  it('moves from "Cancel" to "Try now" when a site says to wait', () => {
    const p = started('?u=anna');
    p.loader.say(strip(1));
    p.el('#strip-cancel').focus();
    p.loader.say(strip(1, { phase: 'trouble' }));
    expect(p.focused()).toBe('strip-try');
  });

  it('moves from "Sign in with Lichess" to the line’s own button when the offer goes, and never stays on it hidden', () => {
    const p = started('?l=ben&u=anna');
    p.loader.say(strip(1, { signIn: 'ben' }));
    p.el('#sign-in').focus();
    // The Lichess account is in, and the other account of the career is still loading.
    p.loader.say(strip(1, { signIn: '' }));
    expect(p.strip().sign).toBeNull();
    expect(p.focused()).toBe('strip-cancel');
    // Stopped while the offer was there.
    p.loader.say(strip(1, { signIn: 'ben' }));
    p.el('#sign-in').focus();
    p.loader.say(strip(1, { phase: 'stopped', signIn: '' }));
    expect(p.focused()).toBe('strip-resume');
  });

  it('moves from "Sign in with Lichess" to the top of the report when the line goes away with the offer', () => {
    const p = started('?l=ben');
    p.loader.say(report(1, [lichess('ben')], { final: false }));
    p.loader.say(strip(1, { signIn: 'ben' }));
    p.el('#sign-in').focus();
    p.loader.say(report(1, [lichess('ben')]));
    p.loader.say(strip(1, { phase: 'done', signIn: '' }));
    expect(p.focused()).toBe('headline');
  });

  it('stays on "Sign in with Lichess" while the offer stays', () => {
    const p = started('?l=ben');
    p.loader.say(strip(1, { signIn: 'ben' }));
    p.el('#sign-in').focus();
    p.loader.say(strip(1, { signIn: 'ben', done: 3, total: 12 }));
    expect(p.focused()).toBe('sign-in');
  });

  it('is left where it is when it is not on those buttons', () => {
    const p = started('?u=anna');
    p.loader.say(strip(1));
    p.el('#user').focus();
    p.loader.say(strip(1, { phase: 'stopped' }));
    expect(p.focused()).toBe('user');
  });

  it('stays on a filter chip when the row of filters is drawn again around it', () => {
    const p = started('?u=anna');
    p.loader.say(report(1, 'Anna'));
    const chip = p.el('[data-cls="blitz"]');
    chip.focus();
    chip.click();
    p.loader.say(report(1, 'Anna', { f: { ...F0, cls: 'blitz' } }));
    const now = p.el('[data-cls="blitz"]');
    // The same button, checked now, and the keyboard is still on it.
    expect(now).toBe(chip);
    expect(now.getAttribute('aria-checked')).toBe('true');
    expect(p.doc.activeElement).toBe(now);
  });

  it('stays on a control that has an id when its part of the report is drawn again', () => {
    const p = started('?u=anna');
    p.loader.say(report(1, 'Anna', { final: false }));
    const copy = p.el('#copy');
    copy.focus();
    p.loader.say(report(1, 'Anna', { games: [...GAMES, ...GAMES.slice(0, 1)] }));
    // The very button: one put in its place would lose a key pressed at that moment.
    expect(p.el('#copy')).toBe(copy);
    expect(p.focused()).toBe('copy');
  });

  it('stays on the "Remove" of an account when accounts above it change, and never moves to another account’s', () => {
    const p = started('?u=anna&u=ben&u=cara');
    p.loader.say(report(1, [chess('anna'), chess('ben'), chess('cara')]));
    const ben = p.el('[data-drop="chess.com:ben"]');
    ben.focus();
    // anna is taken out with the mouse, which leaves the keyboard where it was.
    p.click('[data-drop="chess.com:anna"]');
    p.loader.say(report(2, [chess('ben'), chess('cara')], { final: false }));
    expect(p.doc.activeElement).toBe(ben);
    expect(p.doc.querySelectorAll('[data-drop]')).toHaveLength(2);
  });

  it('goes to the button that adds an account when the "Remove" it was on has gone, and never to another account’s', () => {
    const p = started('?u=anna&u=ben&u=cara');
    p.loader.say(report(1, [chess('anna'), chess('ben'), chess('cara')]));
    p.el('[data-drop="chess.com:ben"]').focus();
    p.click('[data-drop="chess.com:ben"]');
    expect(names(p.loader)).toEqual(['anna+ben+cara', 'anna+cara']);
    p.loader.say(report(2, [chess('anna'), chess('cara')]));
    expect(p.doc.querySelector('[data-drop="chess.com:ben"]')).toBeNull();
    expect(p.focused()).toBe('add-open');
  });

  it('goes to the name at the top when a "Remove" has gone and the report has no room for another account', () => {
    const p = started('?u=anna&u=ben&u=cara&u=dan');
    p.loader.say(report(1, [chess('anna'), chess('ben'), chess('cara'), chess('dan')]));
    p.el('[data-drop="chess.com:dan"]').focus();
    p.loader.say(report(1, [chess('anna'), chess('ben'), chess('cara'), chess('eve')]));
    expect(p.doc.querySelector('#add-open')).toBeNull();
    expect(p.doc.activeElement).toBe(p.el('#who h2'));
  });

  it('goes to the engine check’s button when what it was on in the body of the report has gone, and the page carries on', () => {
    const p = started('?u=anna');
    p.loader.say(report(1, 'Anna', { final: false }));
    // Something in the body that a report drawn again does not have, as an engine check's
    // "Open game" link is not in the report the worker writes.
    p.el('#headline').insertAdjacentHTML(
      'afterend',
      '<a href="https://example.test/game/1" id="gone">Open game</a>',
    );
    p.el('#gone').focus();
    p.loader.say(report(1, 'Anna'));
    expect(p.status()).toBe('');
    expect(p.focused()).toBe('eng-go');
  });

  it('is moved into the box when the form that adds an account opens', () => {
    const p = started('?u=anna');
    p.loader.say(report(1, 'Anna'));
    p.click('#add-open');
    expect(p.focused()).toBe('add-user');
  });
});

describe('the report as the worker writes it', () => {
  it('is drawn in parts, and a part whose markup has not changed is left as it is', () => {
    const p = started('?u=anna');
    p.loader.say(report(1, 'Anna', { final: false }));
    expect(p.status()).toBe('');
    expect(p.el('#report').hidden).toBe(false);
    const who = p.el('#who');
    const top = who.innerHTML;
    const headline = p.el('#headline');
    const seen = new p.window.MutationObserver(() => undefined);
    seen.observe(who, { subtree: true, childList: true, characterData: true });
    p.loader.say(report(1, 'Anna'));
    // The same names and games: the top is not touched. The body changed: findings now, written
    // into the headline that was there.
    expect(seen.takeRecords()).toEqual([]);
    expect(who.innerHTML).toBe(top);
    expect(p.el('#headline')).toBe(headline);
    expect(headline.textContent).not.toBe('Findings come once every game is in.');
  });

  it('is remembered, and logged, only once it is final', () => {
    const p = started('?u=anna');
    p.loader.say(report(1, 'Anna', { final: false }));
    expect(p.recent()).toEqual([]);
    expect(p.logs).toEqual([]);
    p.tick(1500);
    p.loader.say(report(1, 'Anna'));
    expect(p.recent()).toEqual(['u=anna']);
    expect(p.el('#recent').textContent).toBe('Recent: anna');
    expect(p.logs).toEqual(['[CI] 3 games in 1.5s']);
  });

  it('is logged once for a lookup, as the old page did, and not again each time a filter draws it again', () => {
    const p = started('?u=anna');
    p.tick(1500);
    p.loader.say(report(1, 'Anna'));
    p.click('[data-cls="blitz"]');
    p.tick(60_000);
    p.loader.say(report(1, 'Anna'));
    expect(p.logs).toEqual(['[CI] 3 games in 1.5s']);
  });

  it('puts in place a rating chart that has nothing to draw, and goes on with the report', () => {
    const p = started('?u=anna');
    const m = report(1, 'Anna') as FromWorker & { type: 'report' };
    const R = m.rating!;
    p.loader.say({ ...m, rating: { ...R, months: R.months.map((x) => ({ ...x, hi: Infinity })) } });
    expect(p.el('#rchart svg').innerHTML).toBe('');
    expect(p.recent()).toEqual(['u=anna']);
  });

  it('says on the rating chart that the peak is the peak so far while games arrive, and the peak once all are in', () => {
    const later: Later[] = [];
    const p = started('?u=anna', { later });
    p.loader.say(report(1, 'Anna', { final: false }));
    runLater(later, p.el('#body'));
    expect(p.el('#rchart svg').innerHTML).toMatch(/>Peak so far: \d+<\/text>/);
    p.loader.say(report(1, 'Anna'));
    runLater(later, p.el('#body'));
    expect(p.el('#rchart svg').innerHTML).toMatch(/>Peak \d+<\/text>/);
    expect(p.el('#rchart svg').innerHTML).not.toContain('so far');
  });

  it('holds on to the time control the worker says the filters hold', () => {
    const p = started('?u=anna');
    p.loader.say({ ...(report(1, 'Anna') as FromWorker & { type: 'report' }), tc: '180+2' });
    p.click('[data-cls="blitz"]');
    expect(p.loader.sent[1]).toEqual({
      type: 'view',
      id: 1,
      f: { ...F0, cls: 'blitz', tc: '180+2' },
      now: NOW,
    });
  });

  it('asks the worker to draw it again for each filter, as the visitor sets it', () => {
    const p = started('?u=anna');
    p.loader.say(report(1, 'Anna'));
    const choose = (id: string, value: string): void => {
      const s = p.el<HTMLSelectElement>(id);
      s.value = value;
      s.dispatchEvent(new p.window.Event('change', { bubbles: true }));
    };
    choose('#f-per', '12m');
    const rated = p.el<HTMLInputElement>('#f-rated');
    rated.checked = true;
    rated.dispatchEvent(new p.window.Event('change', { bubbles: true }));
    choose('#f-tc', '300');
    expect(p.loader.sent.slice(1)).toEqual([
      { type: 'view', id: 1, f: { ...F0, per: '12m' }, now: NOW },
      { type: 'view', id: 1, f: { ...F0, per: '12m', rated: true }, now: NOW },
      { type: 'view', id: 1, f: { ...F0, per: '12m', rated: true, tc: '300' }, now: NOW },
    ]);
  });

  it('stops an engine check that is running when a bigger report takes the place of its own, and draws all of the bigger report, whose card opens once every game is in', async () => {
    let loaded = (): void => undefined;
    const later: Later[] = [];
    const p = started('?u=anna', {
      engine: { loaded: false, load: () => new Promise<void>((r) => (loaded = r)) },
      later,
    });
    p.loader.say(report(1, 'Anna'));
    p.click('#eng-go');
    await settle();
    expect(p.el('#eng').textContent).toBe('Downloading the engine (7 MB, first time only)…');
    // An account is added. Until the bigger report comes, the report on the page is still the
    // one the check was started on.
    p.click('#add-open');
    p.el<HTMLInputElement>('#add-user').value = 'ben';
    p.el('#add button[type="submit"]').click();
    expect(p.el('#eng').textContent).toBe('Downloading the engine (7 MB, first time only)…');
    const more = sessions([
      ...GAMES,
      record({ r: 1, t: Date.UTC(2026, 10, 5, 12) / 1000 }),
      record({ r: 0, n: 40, t: Date.UTC(2026, 10, 6, 12) / 1000 }),
    ]).games;
    const career = [chess('anna'), chess('ben')];
    p.loader.say(report(2, career, { final: false, games: more.slice(0, 4) }));
    // The bigger report, all of it: its games, no findings yet, and no check to run on games
    // that are still arriving.
    expect(p.el('#who').textContent).toContain('from 2 accounts');
    expect(p.el('#body .kpi b').textContent).toBe('4');
    expect(p.el('#headline').textContent).toBe('Findings come once every game is in.');
    expect(p.doc.querySelector('#eng')).toBeNull();
    expect(p.el('#c-eng .empty').textContent).toBe('The engine check opens once every game is in.');
    // The engine arrives. The check was started on the report of one account, which the bigger
    // report has replaced: it asks the worker for nothing, and writes nothing into the report.
    const body = p.el('#body').innerHTML;
    loaded();
    await settle();
    expect(types(p.loader).filter((t) => t === 'moves')).toEqual([]);
    expect(p.positions).toEqual([]);
    expect(p.el('#body').innerHTML).toBe(body);
    // Once every game is in, the report is drawn whole, with an engine check of its own games.
    p.loader.say(report(2, career, { games: more }));
    runLater(later, p.el('#body'));
    expect(p.el('#eng-go').textContent).toBe('Run engine check');
  });

  it('says above a sample report that it is a sample, once, and takes the note away for a real one', () => {
    const p = started('?sample');
    p.sample.say(sampleReport(1, { final: false }));
    p.sample.say(sampleReport(1));
    expect(p.doc.querySelectorAll('#sample-note')).toHaveLength(1);
    expect(p.el('#report').firstElementChild!.id).toBe('sample-note');
    expect(p.el('#sample-note').textContent).toContain('Its 3 games are synthetic');
    // The sample is no one's career: it offers no account to add.
    expect(p.doc.querySelector('#add-open')).toBeNull();
    p.submit('anna');
    p.loader.say(report(2, 'Anna'));
    expect(p.doc.querySelector('#sample-note')).toBeNull();
  });

  it('counts in the note above a sample report the games the report has now', () => {
    const p = started('?sample');
    p.sample.say(sampleReport(1, { final: false, games: GAMES.slice(0, 1) }));
    expect(p.el('#sample-note').textContent).toContain('Its 1 games are synthetic');
    p.sample.say(sampleReport(1));
    expect(p.doc.querySelectorAll('#sample-note')).toHaveLength(1);
    expect(p.el('#sample-note').textContent).toContain('Its 3 games are synthetic');
    expect(p.el('#report').firstElementChild!.id).toBe('sample-note');
  });

  it('is never remembered when it is the sample', () => {
    const p = started('?sample');
    p.sample.say(sampleReport(1));
    expect(p.recent()).toEqual([]);
    expect(p.el('#recent').innerHTML).toBe('');
    expect(p.logs).toEqual(['[CI] 3 games in 0.0s']);
  });

  it('says why when the worker can show nothing, and hides the line and any report', () => {
    const p = started('?u=anna');
    p.loader.say(strip(1, { done: 1, total: 1 }));
    p.loader.say({ type: 'error', id: 1, message: "anna hasn't finished any games on chess.com yet." });
    expect(p.status()).toBe("Couldn't load games. anna hasn't finished any games on chess.com yet.Try again");
    expect(p.strip().shown).toBe(false);
    expect(p.el('#report').hidden).toBe(true);
  });
});

/** Openings enough for a full table of them, for each color. */
const OPENINGS = (
  'Italian-Game Sicilian-Defense French-Defense Caro-Kann-Defense Ruy-Lopez-Opening Queens-Gambit ' +
  'Kings-Indian-Defense English-Opening Scandinavian-Defense Pirc-Defense Dutch-Defense London-System ' +
  'Slav-Defense Nimzo-Indian-Defense Grunfeld-Defense Kings-Gambit Vienna-Game Scotch-Game'
).split(' ');

/** Games enough, and varied enough, for a report too large to put in the page in one piece. */
const MANY: SessionGame[] = sessions(
  Array.from({ length: 600 }, (_, i) =>
    record({
      r: ([1, 0, 0.5, 0] as const)[i % 4],
      c: i % 2 ? 'w' : 'b',
      t: Date.UTC(2024, 0, 1) / 1000 + i * 86_400,
      e: OPENINGS[(i >> 1) % OPENINGS.length],
      p: `${['e4', 'd4', 'c4', 'Nf3'][(i >> 1) % 4]} e5 Nf3 Nc6`,
      tc: ['60', '180', '300', '600'][i % 4],
      k: ['bullet', 'blitz', 'blitz', 'rapid'][i % 4],
      m: ['resigned', 'checkmated', 'timeout', 'agreed'][i % 4],
      me: 1100 + (i % 37) * 5,
      op: 1100 + (i % 41) * 5,
      n: 20 + (i % 80),
    }),
  ),
).games;

/** The elements in a part of the report, leaving out the rating chart the page draws. */
const elements = (part: Element): number =>
  part.getElementsByTagName('*').length -
  (part.querySelector('#rchart svg')?.getElementsByTagName('*').length ?? 0);

/** A part of the report as the worker wrote it: the chart's drawing taken out. */
function undrawn(part: Element): string {
  const copy = part.cloneNode(true) as Element;
  const svg = copy.querySelector('#rchart svg');
  if (svg) {
    svg.textContent = '';
    svg.removeAttribute('viewBox');
    svg.removeAttribute('height');
  }
  return copy.innerHTML;
}

/** Run what the page left for later, in order, until nothing is left. Gives back what each added to `part`. */
function runLater(later: Later[], part: Element): number[] {
  const added: number[] = [];
  while (later.length) {
    const next = later.shift()!;
    expect(next.ms).toBe(0);
    const before = elements(part);
    next.fn();
    added.push(elements(part) - before);
  }
  return added;
}

describe('a report too large for one piece', () => {
  it(`is put in the page ${PIECE} elements at a time at most, each piece in a task of its own, and ends as the worker wrote it`, () => {
    const later: Later[] = [];
    const p = started('?u=anna', { later });
    const m = report(1, 'Anna', { games: MANY }) as FromWorker & { type: 'report' };
    const wrote = p.doc.createElement('div');
    wrote.innerHTML = m.body;
    expect(elements(wrote)).toBeGreaterThan(3 * PIECE);
    p.loader.say(m);
    const body = p.el('#body');
    const first = elements(body);
    const added = runLater(later, body);
    expect(Math.max(first, ...added)).toBeLessThanOrEqual(PIECE);
    expect(added.length).toBeGreaterThanOrEqual(3);
    expect(undrawn(body)).toBe(wrote.innerHTML);
    // The chart is drawn, in the card that came in a piece of its own.
    expect(p.el('#rchart svg').firstChild).not.toBeNull();
  });

  it('draws the rating chart when its card comes in a later piece', () => {
    const later: Later[] = [];
    const p = started('?u=anna', { later });
    const m = report(1, 'Anna', { games: MANY }) as FromWorker & { type: 'report' };
    // A long list ahead of the cards, so that the first piece has no chart.
    p.loader.say({ ...m, body: `<ol>${'<li>A line</li>'.repeat(2 * PIECE)}</ol>${m.body}` });
    expect(p.doc.querySelector('#rchart')).toBeNull();
    runLater(later, p.el('#body'));
    expect(p.el('#rchart svg').firstChild).not.toBeNull();
    expect(p.el('#rchart svg').getAttribute('viewBox')).toMatch(/^0 0 \d+ \d+$/);
  });

  it('holds the lines above the report that come while it is put in place, and draws the newest once it is whole', () => {
    const later: Later[] = [];
    const p = started('?u=anna', { later });
    p.loader.say(strip(1, { line: 'Asking chess.com for January 2024…' }));
    p.loader.say(report(1, 'Anna', { games: MANY, final: false }));
    p.loader.say(strip(1, { line: 'Asking chess.com for February 2024…', say: 'February' }));
    p.loader.say(strip(1, { phase: 'done', line: 'Every game is in.', say: 'Report ready: 600 games.' }));
    // "Every game is in" is not said while part of the report is still to come.
    expect(p.strip()).toMatchObject({ shown: true, line: 'Asking chess.com for January 2024…' });
    expect(p.said()).toBe('');
    later.shift()!.fn();
    expect(p.strip().line).toBe('Asking chess.com for January 2024…');
    runLater(later, p.el('#body'));
    expect(p.strip()).toMatchObject({ shown: false, line: 'Every game is in.' });
    expect(p.said()).toBe('Report ready: 600 games.');
  });

  it('draws the lines that waited once, as the newest, with the last thing one of them had to say', () => {
    const later: Later[] = [];
    const p = started('?u=anna', { later });
    p.loader.say(report(1, 'Anna', { games: MANY, final: false }));
    p.loader.say(
      strip(1, { line: 'Asking chess.com for January 2024…', say: 'First report: 600 games so far.' }),
    );
    // In a tab in the background the browser slows the page's timers, and lines pile up.
    for (let i = 0; i < 200; i++) p.loader.say(strip(1, { line: `Asking chess.com, ${i} months in…` }));
    const line = p.el('#strip-line');
    const seen = new p.window.MutationObserver(() => undefined);
    seen.observe(line, { subtree: true, childList: true, characterData: true });
    runLater(later, p.el('#body'));
    expect(seen.takeRecords()).toHaveLength(1);
    expect(p.strip().line).toBe('Asking chess.com, 199 months in…');
    expect(p.said()).toBe('First report: 600 games so far.');
  });

  it('is replaced by a newer report that comes while it is still being put in place', () => {
    const later: Later[] = [];
    const p = started('?u=anna', { later });
    p.loader.say(report(1, 'Anna', { games: MANY, final: false }));
    later.shift()!.fn();
    const newer = report(1, 'Anna', { games: MANY.slice(0, 500) }) as FromWorker & { type: 'report' };
    p.loader.say(newer);
    runLater(later, p.el('#body'));
    const wrote = p.doc.createElement('div');
    wrote.innerHTML = newer.body;
    expect(undrawn(p.el('#body'))).toBe(wrote.innerHTML);
    expect(p.el('#who').textContent).toContain('500 games');
  });

  it('is put away, with what was left of it, when another name is looked up', () => {
    const later: Later[] = [];
    const p = started('?u=anna', { later });
    p.loader.say(report(1, 'Anna', { games: MANY, final: false }));
    p.loader.say(strip(1, { phase: 'done', say: 'Report ready: 600 games.' }));
    p.submit('ben');
    const before = p.el('#body').innerHTML;
    runLater(later, p.el('#body'));
    expect(p.el('#body').innerHTML).toBe(before);
    expect(p.el('#report').hidden).toBe(true);
    expect(p.said()).toBe('');
    // Ben's report is written afresh, a piece at a time: a report that was hidden is laid out
    // afresh when it is shown, whatever it holds.
    const ben = report(2, 'Ben', { games: MANY.slice(100) }) as FromWorker & { type: 'report' };
    p.loader.say(ben);
    expect(elements(p.el('#body'))).toBeLessThanOrEqual(PIECE);
    runLater(later, p.el('#body'));
    const wrote = p.doc.createElement('div');
    wrote.innerHTML = ben.body;
    expect(undrawn(p.el('#body'))).toBe(wrote.innerHTML);
    expect(p.who()).toBe('Ben');
  });

  it('is put in place whole before an engine check starts, so that no piece still to come writes over the check', () => {
    const later: Later[] = [];
    const p = started('?u=anna', {
      later,
      engine: { loaded: false, load: () => new Promise(() => undefined) },
    });
    p.loader.say(report(1, 'Anna', { games: MANY.slice(0, 500) }));
    runLater(later, p.el('#body'));
    // Drawn again, for a filter, a piece at a time, the engine's card last.
    const final = report(1, 'Anna', { games: MANY }) as FromWorker & { type: 'report' };
    p.loader.say(final);
    expect(later.length).toBeGreaterThan(0);
    p.click('#eng-go');
    const wrote = p.doc.createElement('div');
    wrote.innerHTML = final.body;
    const all = p.el('#body').cloneNode(true) as Element;
    all.querySelector('#eng')!.replaceWith(wrote.querySelector('#eng')!.cloneNode(true));
    expect(undrawn(all)).toBe(wrote.innerHTML);
    runLater(later, p.el('#body'));
    expect(p.el('#eng').textContent).toBe('Downloading the engine (7 MB, first time only)…');
  });

  it('keeps a list of filters the visitor is in while the report is drawn again, and hears a choice made in it', () => {
    const p = started('?u=anna');
    p.loader.say(report(1, 'Anna', { final: false, games: MANY.slice(0, 100) }));
    const tc = p.el<HTMLSelectElement>('#f-tc');
    tc.focus();
    p.loader.say(report(1, 'Anna', { final: false, games: MANY.slice(0, 200) }));
    expect(p.el('#f-tc')).toBe(tc);
    expect(p.focused()).toBe('f-tc');
    expect(tc.value).toBe('all');
    tc.value = '600';
    tc.dispatchEvent(new p.window.Event('change', { bubbles: true }));
    expect(p.loader.sent[p.loader.sent.length - 1]).toEqual({
      type: 'view',
      id: 1,
      f: { ...F0, tc: '600' },
      now: NOW,
    });
  });
});

describe('the recent list', () => {
  const eight = Array.from({ length: 8 }, (_, i) => ({ q: `u=player-${i}`, label: `player-${i}` }));

  it('takes a finished career at its front, and asks the worker to delete the games no report on it uses', () => {
    const p = started('?u=anna&l=ben', { stored: { [RECENT_KEY]: JSON.stringify(eight) } });
    p.loader.say(report(1, [chess('anna'), lichess('ben')]));
    expect(p.recent()).toEqual(['u=anna&l=ben', ...eight.slice(0, 7).map((r) => r.q)]);
    expect(p.loader.sent[1]).toEqual({ type: 'drop', keys: ['chess.com:player-7'] });
    expect(p.el('#recent').textContent).toBe('Recent: anna + benplayer-0player-1player-2player-3');
  });

  it('opens a career that is pressed in it', () => {
    const p = started('', {
      stored: { [RECENT_KEY]: JSON.stringify([{ q: 'u=anna&l=ben', label: 'anna + ben' }]) },
    });
    p.click('#recent [data-q="u=anna&l=ben"]');
    expect(p.loader.sent).toEqual([opening(1, [chess('anna'), lichess('ben')])]);
    expect(p.window.location.search).toBe('?u=anna&l=ben');
    expect(p.status()).toBe('Looking up anna + ben…\u00a0Cancel');
  });

  it('says so when an entry names an account that cannot be one, and looks nothing up', () => {
    // Anything on this site's origin can write the list, and the list before step 3 kept any text.
    const p = started('', { stored: { 'ci-users': '["two words"]' } });
    p.click('#recent [data-q="u=two%20words"]');
    expect(p.status()).toBe("That doesn't look like a chess.com username.");
    expect(p.loader.sent).toEqual([]);
    expect(p.window.location.search).toBe('');
  });

  it('is read from the list the page kept before step 3, which is left as it is', () => {
    const p = started('', { stored: { 'ci-users': '["anna","ben"]' } });
    expect(p.el('#recent').textContent).toBe('Recent: annaben');
    p.click('#recent [data-q="u=ben"]');
    p.loader.say(report(1, 'Ben'));
    expect(p.recent()).toEqual(['u=ben', 'u=anna']);
    expect(p.window.localStorage.getItem('ci-users')).toBe('["anna","ben"]');
  });
});

describe('the form', () => {
  it('names the site in the box, as the site is chosen', () => {
    const p = started();
    const site = p.el<HTMLSelectElement>('#site');
    site.value = 'lichess';
    site.dispatchEvent(new p.window.Event('change', { bubbles: true }));
    expect(p.el<HTMLInputElement>('#user').placeholder).toBe('Lichess username');
    site.value = 'chess.com';
    site.dispatchEvent(new p.window.Event('change', { bubbles: true }));
    expect(p.el<HTMLInputElement>('#user').placeholder).toBe('chess.com username');
  });

  it('looks up a Lichess account when Lichess is chosen, and puts it in the address as "l"', () => {
    const p = started();
    p.submit('https://lichess.org/@/Ben_K', 'lichess');
    expect(p.loader.sent).toEqual([opening(1, [lichess('ben_k')])]);
    expect(p.window.location.search).toBe('?l=ben_k');
    expect(p.el<HTMLInputElement>('#user').value).toBe('ben_k');
  });

  it('says so when what was typed cannot be a username on the site chosen', () => {
    const p = started();
    p.submit('a', 'lichess');
    expect(p.status()).toBe("That doesn't look like a Lichess username.");
    expect(p.loader.sent).toEqual([]);
  });
});

describe('the address', () => {
  it('names the career: chess.com as "u" and Lichess as "l", ahead of anything else it says', () => {
    const p = started('?x=1&u=old#part');
    p.submit('anna');
    expect(p.window.location.search).toBe('?u=anna&x=1');
    expect(p.window.location.hash).toBe('#part');
  });

  it('is written as the names were read when a link opens, as the page before step 3 wrote it', () => {
    const p = started('?u=https://www.chess.com/member/Anna&x=1&l=Ben&u=anna#part');
    expect(p.loader.sent).toEqual([opening(1, [chess('anna'), lichess('ben')])]);
    expect(p.window.location.search).toBe('?u=anna&l=ben&x=1');
    expect(p.window.location.hash).toBe('#part');
  });

  it('opens a career of several accounts, each once and four at most, in the order given', () => {
    const p = started('?u=Anna&l=ben&u=anna&p=' + FILE + '&l=cara&u=dan');
    expect(p.loader.sent).toEqual([opening(1, [chess('anna'), lichess('ben'), file(), lichess('cara')])]);
    expect(p.status()).toBe('Looking up anna + ben + PGN file + cara…\u00a0Cancel');
  });

  it('says so when it names an account that cannot be one, and looks nothing up', () => {
    const p = started('?u=anna&l=a');
    expect(p.status()).toBe("That doesn't look like a Lichess username.");
    expect(p.loader.sent).toEqual([]);
    const f = started('?p=not-a-file');
    expect(f.status()).toBe("That address doesn't name a file this page has read.");
  });

  it('is copied as the link to the report showing, with anything else it says', async () => {
    const p = started('?l=ben&u=anna&x=1#part');
    p.loader.say(report(1, [lichess('ben'), chess('anna')]));
    p.click('#copy');
    await settle();
    expect(p.copied).toEqual([`${SITE}?l=ben&u=anna&x=1#part`]);
    expect(p.el('#copy').textContent).toBe('Link copied');
    expect(p.said()).toBe('Link copied');
  });

  it('says, when the report has a PGN file in it, that the link opens the file’s games in this browser only', async () => {
    const p = started('?u=anna&p=' + FILE);
    p.loader.say(report(1, [chess('anna'), file()]));
    p.click('#copy');
    await settle();
    expect(p.copied).toEqual([`${SITE}?u=anna&p=${FILE}`]);
    const words = "Link copied. The file's games open only in this browser.";
    expect([p.el('#copy').textContent, p.said()]).toEqual([words, words]);
  });

  it('leaves out the preview of the pass, so that the link opens the report as anyone sees it', async () => {
    const p = started('?pass=preview&u=anna&x=1');
    p.loader.say(report(1, [chess('anna')]));
    p.click('#copy');
    await settle();
    expect(p.copied).toEqual([`${SITE}?u=anna&x=1`]);
  });

  it('is copied as "?sample" for the sample, whatever else it says', async () => {
    const p = started('?sample=1&x=2#part');
    p.sample.say(sampleReport(1));
    p.click('#copy');
    await settle();
    expect(p.copied).toEqual([`${SITE}?sample`]);
  });
});

describe('adding an account to the report', () => {
  const showing = (search = '?u=anna', career: Account[] = [chess('anna')]): Opened => {
    const p = started(search);
    p.loader.say(report(1, career));
    return p;
  };
  const add = (p: Opened, name: string, site: 'chess.com' | 'lichess' = 'chess.com'): void => {
    p.el<HTMLSelectElement>('#add-site').value = site;
    p.el<HTMLInputElement>('#add-user').value = name;
    p.el('#add button[type="submit"]').click();
  };
  const out = (p: Opened): string => p.el('#add-out').textContent ?? '';

  it('opens from the report and says that it is open, and closes from the same button or "Close"', () => {
    const p = showing();
    expect(p.el('#add').hidden).toBe(true);
    p.click('#add-open');
    expect(p.el('#add').hidden).toBe(false);
    expect(p.el('#add-open').getAttribute('aria-expanded')).toBe('true');
    p.click('#add-open');
    expect(p.el('#add').hidden).toBe(true);
    expect(p.el('#add-open').getAttribute('aria-expanded')).toBe('false');
    p.click('#add-open');
    p.click('#add-close');
    expect(p.el('#add').hidden).toBe(true);
    expect(p.el('#add-open').getAttribute('aria-expanded')).toBe('false');
  });

  it('still says that it is open when the top of the report is drawn again around its button', () => {
    const p = started('?u=anna');
    p.loader.say(report(1, 'Anna', { final: false, games: GAMES.slice(0, 1) }));
    p.click('#add-open');
    // More games have come in: the line at the top of the report is new, and so is the button.
    p.loader.say(report(1, 'Anna', { final: false }));
    expect(p.el('#add').hidden).toBe(false);
    expect(p.el('#add-open').getAttribute('aria-expanded')).toBe('true');
    p.click('#add-close');
    p.loader.say(report(1, 'Anna'));
    expect(p.el('#add-open').getAttribute('aria-expanded')).toBe('false');
  });

  it('gives the keyboard back to its button when it is closed from inside', () => {
    const p = showing();
    p.click('#add-open');
    expect(p.focused()).toBe('add-user');
    p.el('#add-close').focus();
    p.click('#add-close');
    expect(p.focused()).toBe('add-open');
  });

  it('gives the keyboard back to its button when the account typed into it is added', () => {
    const p = showing();
    p.click('#add-open');
    expect(p.focused()).toBe('add-user');
    // Enter in the box submits the form with the keyboard still in the box.
    add(p, 'ben');
    expect(p.el('#add').hidden).toBe(true);
    expect(p.focused()).toBe('add-open');
  });

  it('leaves the keyboard on a name that was not accepted, with the form open', () => {
    const p = showing();
    p.click('#add-open');
    add(p, 'anna');
    expect(p.el('#add').hidden).toBe(false);
    expect(p.focused()).toBe('add-user');
  });

  it('adds the account and opens the bigger report over the one showing, which stays until it comes', () => {
    const p = showing();
    p.click('#add-open');
    add(p, 'https://lichess.org/@/Ben', 'lichess');
    expect(p.el('#add').hidden).toBe(true);
    expect(out(p)).toBe('');
    expect(p.loader.sent[1]).toEqual(opening(2, [chess('anna'), lichess('ben')]));
    expect(p.window.location.search).toBe('?u=anna&l=ben');
    expect(p.who()).toBe('anna');
    expect(p.status()).toBe('');
  });

  it('starts the bigger report with the filters as they are when it opens', () => {
    const p = showing();
    p.click('[data-cls="blitz"]');
    p.click('#add-open');
    add(p, 'ben');
    // Another career has other games: its filters start afresh.
    expect(p.loader.sent[2]).toEqual(opening(2, [chess('anna'), chess('ben')]));
  });

  it('says so, in the form, when what was typed is not a username on the site chosen', () => {
    const p = showing();
    p.click('#add-open');
    add(p, 'two words', 'lichess');
    expect(out(p)).toBe("That doesn't look like a Lichess username.");
    expect(p.el('#add').hidden).toBe(false);
    expect(types(p.loader)).toEqual(['open']);
    // Where a screen reader hears it.
    expect(p.el('#add-out').getAttribute('aria-live')).toBe('polite');
  });

  it('says so when the account is in the report already', () => {
    const p = showing();
    p.click('#add-open');
    add(p, 'Anna');
    expect(out(p)).toBe('That account is in this report already.');
    expect(types(p.loader)).toEqual(['open']);
  });

  it('says so when the report has four accounts already', () => {
    const four = [chess('a1'), chess('a2'), lichess('a3'), lichess('a4')];
    const p = showing('?u=a1&u=a2&l=a3&l=a4', four);
    // The report offers no button for a fifth, and the form refuses one all the same.
    expect(p.doc.querySelector('#add-open')).toBeNull();
    p.el('#add').hidden = false;
    add(p, 'a5');
    expect(out(p)).toBe('A report takes up to 4 accounts.');
    expect(types(p.loader)).toEqual(['open']);
    // The account that is in it already is said first.
    add(p, 'a1');
    expect(out(p)).toBe('That account is in this report already.');
  });

  it('is closed, and says nothing, when the report of another name is looked up', () => {
    const p = showing();
    p.click('#add-open');
    add(p, 'anna');
    expect(out(p)).toBe('That account is in this report already.');
    p.submit('ben');
    p.loader.say(report(2, 'Ben'));
    expect(p.who()).toBe('Ben');
    expect(p.el('#add').hidden).toBe(true);
    expect(p.el('#add-open').getAttribute('aria-expanded')).toBe('false');
    expect(out(p)).toBe('');
  });

  it('clears what it said once an account is added', () => {
    const p = showing();
    p.click('#add-open');
    add(p, 'x');
    expect(out(p)).not.toBe('');
    add(p, 'ben');
    expect(out(p)).toBe('');
  });
});

describe('taking an account out of the report', () => {
  it('opens the rest of the career in place of the report showing', () => {
    const p = started('?u=anna&l=ben');
    p.loader.say(report(1, [chess('anna'), lichess('ben')]));
    const remove = p.el('button.drop[data-drop="lichess:ben"]');
    expect(remove.getAttribute('aria-label')).toBe('Remove ben on Lichess from this report');
    remove.click();
    expect(p.loader.sent[1]).toEqual(opening(2, [chess('anna')]));
    expect(p.window.location.search).toBe('?u=anna');
    expect(p.who()).toBe('anna');
    expect(p.status()).toBe('');
  });

  it('puts the report away when what is left has nothing to draw yet, and the keyboard goes to the line above it', () => {
    const p = started('?u=anna&l=ben');
    p.loader.say(strip(1));
    p.loader.say(report(1, [chess('anna'), lichess('ben')], { final: false }));
    const remove = p.el('button.drop[data-drop="chess.com:anna"]');
    remove.focus();
    remove.click();
    expect(p.loader.sent[1]).toEqual(opening(2, [lichess('ben')]));
    p.loader.say(strip(2, { title: 'Loading games for ben' }));
    // The worker has read what this browser kept of ben, and there is nothing.
    p.loader.say({ type: 'no-report', id: 2 });
    expect(p.who()).toBe('');
    expect(p.focused()).toBe('strip-title');
    expect(p.strip()).toMatchObject({ shown: true, title: 'Loading games for ben' });
    // ben's first games bring a report back: ben's.
    p.loader.say(report(2, [lichess('ben')], { final: false }));
    expect(p.who()).toBe('ben');
  });

  it('drops a word that there is nothing to draw about a lookup that another has replaced', () => {
    const p = started('?u=anna&l=ben');
    p.loader.say(report(1, [chess('anna'), lichess('ben')]));
    p.click('button.drop[data-drop="chess.com:anna"]');
    p.loader.say({ type: 'no-report', id: 1 });
    expect(p.who()).toBe('anna');
  });
});

describe('reading a PGN file', () => {
  /** Choose a file in a file box, as the browser does. */
  const choose = (p: Opened, id: '#pgn' | '#add-pgn', blob: Blob): void => {
    const box = p.el<HTMLInputElement>(id);
    Object.defineProperty(box, 'files', { configurable: true, value: [blob] });
    box.dispatchEvent(new p.window.Event('change', { bubbles: true }));
  };
  const games = (): Blob => new Blob(['[White "Anna"]\n\n1. e4 1-0\n'], { type: 'text/plain' });

  it('hands a file chosen on the home page to the worker, and opens the report of its games', () => {
    const p = started();
    const blob = games();
    choose(p, '#pgn', blob);
    expect(p.status()).toBe('Looking up your file…\u00a0Cancel');
    expect(p.loader.sent).toEqual([{ type: 'file', id: 1, file: blob, now: NOW }]);
    p.loader.say(
      strip(1, {
        title: 'Reading games.pgn',
        line: '40% read',
        note: 'The file is read in this browser. Nothing in it is sent anywhere.',
        done: 40,
        total: 100,
        valuetext: '40% read',
      }),
    );
    expect(p.strip()).toMatchObject({ shown: true, title: 'Reading games.pgn', buttons: ['strip-cancel'] });
    p.loader.say({ type: 'file', id: 1, account: file(), message: '' });
    expect(p.loader.sent[1]).toEqual(opening(2, [file()]));
    expect(p.window.location.search).toBe(`?p=${FILE}`);
    expect(p.status()).toBe('Looking up PGN file…\u00a0Cancel');
  });

  it('says why a file could not be read', () => {
    const p = started();
    choose(p, '#pgn', games());
    p.loader.say({ type: 'file', id: 1, account: null, message: 'That file has no games in it.<b>' });
    expect(p.status()).toBe("Couldn't read that file. That file has no games in it.<b>");
    expect(p.doc.querySelector('#status b b')).toBeNull();
    expect(p.el('#report').hidden).toBe(true);
    expect(p.strip().shown).toBe(false);
    expect(types(p.loader)).toEqual(['file']);
  });

  it('adds a file to the report showing, which stays until the bigger one comes, the form saying meanwhile that the file is being read', () => {
    const p = started('?u=anna');
    p.loader.say(report(1, 'Anna'));
    p.click('#add-open');
    const blob = new File(['[White "Anna"]\n\n1. e4 1-0\n'], 'games.pgn');
    choose(p, '#add-pgn', blob);
    expect(p.el('#add').hidden).toBe(false);
    expect(p.el('#add-out').textContent).toBe('Reading games.pgn…');
    expect(p.loader.sent[1]).toEqual({ type: 'file', id: 2, file: blob, now: NOW });
    expect(p.who()).toBe('Anna');
    // How far the reading has got is not drawn in the line above the report, which is the report's.
    p.loader.say(strip(2, { title: 'Reading games.pgn', line: '40% read', done: 40, total: 100 }));
    expect(p.strip().shown).toBe(false);
    p.loader.say({ type: 'file', id: 2, account: file(), message: '' });
    expect(p.loader.sent[2]).toEqual(opening(3, [chess('anna'), file()]));
    expect(p.window.location.search).toBe(`?u=anna&p=${FILE}`);
    expect(p.who()).toBe('Anna');
    expect(p.el('#add').hidden).toBe(true);
    expect(p.el('#add-out').textContent).toBe('');
  });

  it('leaves the report showing its own while a file to add is read: its filters, its lookup and its "Cancel"', () => {
    const p = started('?u=anna');
    p.loader.say(strip(1));
    p.loader.say(report(1, 'Anna', { final: false }));
    choose(p, '#add-pgn', games());
    expect(p.loader.sent[1]).toMatchObject({ type: 'file', id: 2 });
    // A filter is drawn for the report's own lookup.
    p.click('[data-cls="blitz"]');
    expect(p.loader.sent[2]).toMatchObject({ type: 'view', id: 1, f: { cls: 'blitz' } });
    // What the report's lookup says is still drawn.
    p.loader.say(strip(1, { line: '3 of 12 months' }));
    expect(p.strip()).toMatchObject({ shown: true, line: '3 of 12 months', buttons: ['strip-cancel'] });
    // Its "Cancel" stops the report's lookup, and not the reading of the file.
    p.click('#strip-cancel');
    expect(p.loader.sent[3]).toEqual({ type: 'stop', id: 1 });
    p.loader.say(report(1, 'Anna'));
    expect(p.recent()).toEqual(['u=anna']);
    expect(p.logs).toHaveLength(1);
  });

  it('says why a file to add could not be read next to the form, and leaves the report as it was', () => {
    const p = started('?u=anna');
    p.loader.say(report(1, 'Anna'));
    p.click('#add-open');
    choose(p, '#add-pgn', games());
    p.loader.say({ type: 'file', id: 2, account: null, message: 'That file is empty.<b>' });
    expect(p.el('#add-out').textContent).toBe("Couldn't read that file. That file is empty.<b>");
    expect(p.doc.querySelector('#add-out b b')).toBeNull();
    expect(p.el('#add').hidden).toBe(false);
    expect(p.status()).toBe('');
    expect(p.who()).toBe('Anna');
    expect(p.window.location.search).toBe('?u=anna');
    // The report's filters still ask for its own lookup.
    p.click('[data-cls="blitz"]');
    expect(p.loader.sent.at(-1)).toMatchObject({ type: 'view', id: 1 });
  });

  it('refuses a file as a fifth account, in the words it refuses a name, and reads nothing', () => {
    const four = [chess('a1'), chess('a2'), lichess('a3'), lichess('a4')];
    const p = started('?u=a1&u=a2&l=a3&l=a4');
    p.loader.say(report(1, four));
    p.el('#add').hidden = false;
    choose(p, '#add-pgn', games());
    expect(p.el('#add-out').textContent).toBe('A report takes up to 4 accounts.');
    expect(types(p.loader)).toEqual(['open']);
    expect(p.window.location.search).toBe('?u=a1&u=a2&l=a3&l=a4');
  });

  it('stops reading a file to add when the form is closed, and says nothing more of it', () => {
    const p = started('?u=anna');
    p.loader.say(report(1, 'Anna'));
    p.click('#add-open');
    choose(p, '#add-pgn', games());
    p.click('#add-close');
    expect(p.loader.sent.slice(1)).toEqual([
      { type: 'file', id: 2, file: expect.any(Blob) as unknown, now: NOW },
      { type: 'stop', id: 2 },
    ]);
    expect(p.el('#add-out').textContent).toBe('');
    // What the worker says of it afterwards is dropped.
    p.loader.say({ type: 'file', id: 2, account: null, message: 'Stopped.' });
    p.loader.say({ type: 'file', id: 2, account: file(), message: '' });
    expect(p.el('#add-out').textContent).toBe('');
    expect(types(p.loader)).toEqual(['open', 'file', 'stop']);
  });

  it('stops reading a file to add when another lookup starts, whether the report stays meanwhile or not', () => {
    const p = started('?u=anna&l=ben');
    p.loader.say(report(1, [chess('anna'), lichess('ben')]));
    p.click('#add-open');
    choose(p, '#add-pgn', games());
    // An account taken out: the report stays while the rest is looked up, and so does the form.
    p.click('button.drop[data-drop="lichess:ben"]');
    expect(p.loader.sent.slice(2)).toEqual([{ type: 'stop', id: 2 }, opening(3, [chess('anna')])]);
    expect(p.el('#add-out').textContent).toBe('');
    p.loader.say({ type: 'file', id: 2, account: file(), message: '' });
    expect(p.window.location.search).toBe('?u=anna');
    // A name looked up: the report goes.
    choose(p, '#add-pgn', games());
    p.submit('cara');
    expect(p.loader.sent.slice(5)).toEqual([{ type: 'stop', id: 4 }, opening(5, [chess('cara')])]);
    expect(p.el('#add-out').textContent).toBe('');
    p.loader.say({ type: 'file', id: 4, account: file(), message: '' });
    expect(types(p.loader)).toEqual(['open', 'file', 'stop', 'open', 'file', 'stop', 'open']);
    expect(p.window.location.search).toBe('?u=cara');
  });

  it('stops the sample that was building, which has a worker of its own', () => {
    const p = started('?sample');
    choose(p, '#pgn', games());
    expect(p.sample.sent).toEqual([opening(1, SAMPLE), { type: 'stop', id: 1 }]);
    expect(types(p.loader)).toEqual(['file']);
  });

  it('empties the box, so that the same file can be chosen again', () => {
    const p = started();
    const box = p.el<HTMLInputElement>('#pgn');
    choose(p, '#pgn', games());
    expect(box.value).toBe('');
  });

  it('reads the same file again when "Try again" is pressed after its worker failed, whatever the username box holds', () => {
    const p = started();
    p.el<HTMLInputElement>('#user').value = 'someone';
    const blob = games();
    choose(p, '#pgn', blob);
    p.loader.fail();
    expect(p.status()).toBe(MISSING);
    p.click('#retry');
    expect(p.loader.sent).toEqual([
      { type: 'file', id: 1, file: blob, now: NOW },
      { type: 'file', id: 2, file: blob, now: NOW },
    ]);
    expect(p.status()).toBe('Looking up your file…\u00a0Cancel');
  });

  it('says next to the form that a file to add was not read when its worker failed, and reads it when it is chosen again', () => {
    const p = started('?u=anna');
    p.loader.say(report(1, 'Anna'));
    p.click('#add-open');
    const blob = games();
    choose(p, '#add-pgn', blob);
    p.loader.fail();
    expect(p.el('#add-out').textContent).toBe(
      "Couldn't read that file. Part of this page didn't download. Try again, or reload the page.",
    );
    // The report had finished loading: nothing is said of it, and it stays.
    expect(p.status()).toBe('');
    expect(p.who()).toBe('Anna');
    choose(p, '#add-pgn', blob);
    expect(p.el('#add-out').textContent).toBe('Reading the file…');
    expect(p.loader.sent.slice(1)).toEqual([
      { type: 'file', id: 2, file: blob, now: NOW },
      { type: 'file', id: 3, file: blob, now: NOW },
    ]);
    p.loader.say({ type: 'file', id: 3, account: file(), message: '' });
    expect(p.loader.sent[3]).toEqual(opening(4, [chess('anna'), file()]));
  });
});

describe('the engine check', () => {
  /** A loss of five plies with every clock reading. */
  const loss = (): EngineGame => ({
    g: record({ r: 0, n: 5, c: 'w', tc: '300', t: Date.UTC(2026, 10, 3, 12) / 1000 }),
    san: ['e4', 'e5', 'Qh5', 'Nc6', 'Bc4'],
    uci: ['e2e4', 'e7e5', 'd1h5', 'b8c6', 'f1c4'],
    clk: [299, 298, 290, 280, 285],
    opp: { username: 'Opponent', rating: 1210 },
    fam: 'Unnamed opening',
  });

  it('asks the worker for the newest losses that pass the filters, and checks every position of each', async () => {
    const p = started('?u=anna');
    p.loader.say(report(1, 'Anna'));
    p.el<HTMLSelectElement>('#eng-n').value = '5';
    p.click('#eng-go');
    await settle();
    expect(p.loader.sent[1]).toEqual({ type: 'moves', id: 1, req: 1, want: 5, f: F0, now: NOW });
    p.loader.say({ type: 'moves', req: 1, games: [loss()] });
    await settle();
    expect(p.positions).toEqual([
      '',
      'e2e4',
      'e2e4 e7e5',
      'e2e4 e7e5 d1h5',
      'e2e4 e7e5 d1h5 b8c6',
      'e2e4 e7e5 d1h5 b8c6 f1c4',
    ]);
    expect(p.doc.querySelectorAll('#eng .eg')).toHaveLength(1);
    expect(p.el('#eng .eg b').textContent).toBe('vs Opponent');
  });

  it('says so when the worker has the moves of none of them', async () => {
    const p = started('?u=anna');
    p.loader.say(report(1, 'Anna'));
    p.click('#eng-go');
    await settle();
    p.loader.say({ type: 'moves', req: 1, games: [] });
    await settle();
    expect(p.el('#eng').textContent).toBe(
      "Engine check stopped. Couldn't read the moves of these games.Try again",
    );
  });

  it('says what the worker said when it could not read them', async () => {
    const p = started('?u=anna');
    p.loader.say(report(1, 'Anna'));
    p.click('#eng-go');
    await settle();
    p.loader.say({ type: 'moves-error', req: 1, message: 'The store is closed.' });
    await settle();
    expect(p.el('#eng').textContent).toBe('Engine check stopped. The store is closed.Try again');
  });

  it('pays no heed to moves nobody is waiting for', async () => {
    const p = started('?u=anna');
    p.loader.say(report(1, 'Anna'));
    const before = p.all();
    p.loader.say({ type: 'moves', req: 7, games: [loss()] });
    p.loader.say({ type: 'moves-error', req: 8, message: 'x' });
    await settle();
    expect(p.all()).toBe(before);
  });

  it('puts a finished check away with the report it was made on when a bigger report takes its place, and draws all of the bigger report', async () => {
    const p = started('?u=anna');
    p.loader.say(report(1, 'Anna'));
    const findings = p.el('#headline').textContent;
    p.click('#eng-go');
    await settle();
    p.loader.say({ type: 'moves', req: 1, games: [loss()] });
    await settle();
    expect(p.doc.querySelectorAll('#eng .eg')).toHaveLength(1);
    // An account is added: the bigger report comes in parts.
    p.click('#add-open');
    p.el<HTMLInputElement>('#add-user').value = 'ben';
    p.el('#add button[type="submit"]').click();
    const more = sessions([...GAMES, record({ r: 0, n: 40, t: Date.UTC(2026, 10, 6, 12) / 1000 })]).games;
    const career = [chess('anna'), chess('ben')];
    p.loader.say(report(2, career, { final: false, games: more.slice(0, 2) }));
    // The body is the bigger report's, as the line at the top is: its games, without the findings
    // of the report before, and without the check made on that report's losses.
    expect(p.el('#who').textContent).toContain('2 games from');
    expect(p.el('#body .kpi b').textContent).toBe('2');
    expect(p.el('#headline').textContent).toBe('Findings come once every game is in.');
    expect(p.el('#headline').textContent).not.toBe(findings);
    expect(p.doc.querySelector('#eng')).toBeNull();
    expect(p.el('#c-eng .empty').textContent).toBe('The engine check opens once every game is in.');
    // Once every game is in, the report is drawn whole, with an engine check of its own games.
    p.loader.say(report(2, career, { games: more }));
    expect(p.doc.querySelector('#eng .eg')).toBeNull();
    expect(p.el('#eng-go').textContent).toBe('Run engine check');
  });

  it('says the report changed, and asks nothing, when the check is pressed in a report that another lookup is about to replace', async () => {
    let loads = 0;
    const p = started('?u=anna', {
      engine: {
        load: () => {
          loads++;
          return Promise.resolve();
        },
      },
    });
    p.loader.say(report(1, 'Anna'));
    p.click('#eng-go');
    await settle();
    p.loader.say({ type: 'moves', req: 1, games: [loss()] });
    await settle();
    expect(p.el('#eng-go').textContent).toBe('Run again');
    // An account is added. The bigger report has not come yet, so the report on the page, and
    // its card, are still those of the one account.
    p.click('#add-open');
    p.el<HTMLInputElement>('#add-user').value = 'ben';
    p.el('#add button[type="submit"]').click();
    expect(names(p.loader)).toEqual(['anna', 'anna+ben']);
    const asked = p.positions.length;
    // "Run again" in that card would check the games of the lookup that is replacing it, which
    // are still arriving. It says why it stops at once, without starting the engine, and asks
    // the worker and the engine nothing.
    p.click('#eng-go');
    expect(p.el('#eng').textContent).toBe(
      'Engine check stopped. The report changed before the check finished.Try again',
    );
    await settle();
    expect(loads).toBe(1);
    expect(types(p.loader).filter((t) => t === 'moves')).toHaveLength(1);
    expect(p.positions).toHaveLength(asked);
    // "Try again" there says the same, until the bigger report takes the card away.
    p.click('#eng-go');
    await settle();
    expect(loads).toBe(1);
    expect(types(p.loader).filter((t) => t === 'moves')).toHaveLength(1);
    expect(p.el('#eng').textContent).toBe(
      'Engine check stopped. The report changed before the check finished.Try again',
    );
    p.loader.say(report(2, [chess('anna'), chess('ben')], { final: false }));
    expect(p.doc.querySelector('#eng')).toBeNull();
  });

  it('asks nothing when the check is pressed in a card that the report going in piece by piece is about to take away', async () => {
    const later: Later[] = [];
    const p = started('?u=anna', { later });
    p.loader.say(report(1, 'Anna', { games: MANY }));
    runLater(later, p.el('#body'));
    expect(p.el('#eng-go').textContent).toBe('Run engine check');
    // An account is added, and the first report of the bigger career is too large for one piece:
    // the card of the report before is still on the page, below the piece that went in.
    p.click('#add-open');
    p.el<HTMLInputElement>('#add-user').value = 'ben';
    p.el('#add button[type="submit"]').click();
    p.loader.say(report(2, [chess('anna'), chess('ben')], { final: false, games: MANY }));
    expect(later.length).toBeGreaterThan(0);
    expect(p.doc.querySelector('#eng-go')).not.toBeNull();
    // Pressing it puts the rest of the report in place first, which takes the card away. The
    // check then has nowhere to write, and ends there without an error.
    const failed: unknown[] = [];
    const note = (e: unknown): void => {
      failed.push(e);
    };
    process.on('unhandledRejection', note);
    try {
      p.click('#eng-go');
      await settle();
    } finally {
      process.off('unhandledRejection', note);
    }
    expect(failed).toEqual([]);
    expect(p.doc.querySelector('#eng')).toBeNull();
    expect(p.el('#headline').textContent).toBe('Findings come once every game is in.');
    expect(types(p.loader).filter((t) => t === 'moves')).toEqual([]);
    expect(p.positions).toEqual([]);
  });

  /** An engine whose download ends when the test says. */
  const downloading = (): { engine: Partial<Engine>; arrive: () => void } => {
    let arrive = (): void => undefined;
    return {
      engine: { loaded: false, load: () => new Promise<void>((r) => (arrive = r)) },
      arrive: () => arrive(),
    };
  };

  /**
   * An engine that answers a position when the test says, as Stockfish behind src/engine/engine.ts
   * does: one answer for each position it is asked about, and each answer goes to whoever asked last.
   */
  const slow = (): { engine: Partial<Engine>; asked: string[]; answer: () => void } => {
    const asked: string[] = [];
    let last: ((cp: number) => void) | null = null;
    return {
      asked,
      answer: () => {
        const to = last;
        last = null;
        to?.(0);
      },
      engine: {
        newGame: () => {
          asked.push('new game');
        },
        evalPos: (uci) =>
          new Promise<number>((res) => {
            asked.push(uci.join(' '));
            last = res;
          }),
      },
    };
  };

  it('leaves the report of a name opened while the engine downloads alone: its card waits to be started, and nothing is asked for the report the check was started on', async () => {
    const e = downloading();
    const p = started('?u=anna', { engine: e.engine });
    p.loader.say(report(1, 'Anna'));
    p.click('#eng-go');
    await settle();
    expect(p.el('#eng').textContent).toBe('Downloading the engine (7 MB, first time only)…');
    // Another name, while the engine downloads. Its report is drawn whole, with a card of its own.
    p.submit('ben');
    p.loader.say(report(2, 'Ben'));
    const idle = p.el('#eng').innerHTML;
    expect(p.el('#eng-go').textContent).toBe('Run engine check');
    e.arrive();
    await settle();
    expect(p.who()).toBe('Ben');
    expect(p.el('#eng').innerHTML).toBe(idle);
    expect(types(p.loader).filter((t) => t === 'moves')).toEqual([]);
    expect(p.positions).toEqual([]);
  });

  it('asks nothing for a report that another name has replaced while the engine downloads, and leaves the card of the new report waiting to be started', async () => {
    const e = downloading();
    const p = started('?u=anna', { engine: e.engine });
    p.loader.say(report(1, 'Anna'));
    p.click('#eng-go');
    await settle();
    p.submit('ben');
    // The engine arrives while the new name is still being looked up.
    e.arrive();
    await settle();
    expect(types(p.loader).filter((t) => t === 'moves')).toEqual([]);
    p.loader.say(report(2, 'Ben'));
    await settle();
    expect(p.el('#eng-go').textContent).toBe('Run engine check');
    expect(p.positions).toEqual([]);
  });

  it.each([
    ['the moves, read before the worker heard of the new name', { type: 'moves', req: 1, games: [loss()] }],
    [
      'why it has none',
      { type: 'moves-error', req: 1, message: 'The report changed before the check finished.' },
    ],
  ] as [string, FromWorker][])(
    'checks nothing, and writes nothing, when the worker answers for a report that another name has replaced: %s',
    async (_what, answer) => {
      const p = started('?u=anna');
      p.loader.say(report(1, 'Anna'));
      p.click('#eng-go');
      await settle();
      expect(p.loader.sent.at(-1)).toMatchObject({ type: 'moves', id: 1, req: 1 });
      p.submit('ben');
      p.loader.say(answer);
      await settle();
      p.loader.say(report(2, 'Ben'));
      const idle = p.el('#eng').innerHTML;
      await settle();
      expect(p.positions).toEqual([]);
      expect(p.el('#eng').innerHTML).toBe(idle);
      expect(p.el('#eng-go').textContent).toBe('Run engine check');
    },
  );

  it("leaves another name's report alone when the check was started on the sample, and asks the sample's worker nothing", async () => {
    const e = downloading();
    const p = started('?sample', { engine: e.engine });
    p.sample.say(sampleReport(1));
    p.click('#eng-go');
    await settle();
    p.submit('ben');
    p.loader.say(report(opens(p.loader)[0].id, 'Ben'));
    const idle = p.el('#eng').innerHTML;
    e.arrive();
    await settle();
    expect(p.who()).toBe('Ben');
    expect(types(p.sample).filter((t) => t === 'moves')).toEqual([]);
    expect(types(p.loader).filter((t) => t === 'moves')).toEqual([]);
    expect(p.el('#eng').innerHTML).toBe(idle);
  });

  it('stops when its report is drawn again for another selection, and leaves the card drawn there waiting to be started', async () => {
    const e = slow();
    const p = started('?u=anna', { engine: e.engine });
    p.loader.say(report(1, 'Anna'));
    p.click('#eng-go');
    await settle();
    p.loader.say({ type: 'moves', req: 1, games: [loss()] });
    await settle();
    expect(e.asked).toEqual(['new game', '']);
    // Blitz only: the worker draws the report again, with an engine card of its own.
    p.click('[data-cls="blitz"]');
    p.loader.say(report(1, 'Anna', { games: GAMES.slice(0, 2), f: { ...F0, cls: 'blitz' } }));
    const idle = p.el('#eng').innerHTML;
    expect(p.el('#eng-go').textContent).toBe('Run engine check');
    // The engine answers the position it was asked about. The check's card has gone, so it asks
    // nothing more, and writes nowhere.
    e.answer();
    await settle();
    expect(e.asked).toEqual(['new game', '']);
    expect(p.el('#eng').innerHTML).toBe(idle);
  });

  it('moves the keyboard from the list of losses beside "Run again" to the list of the same name in the card drawn for another selection', async () => {
    const p = started('?u=anna');
    p.loader.say(report(1, 'Anna'));
    p.click('#eng-go');
    await settle();
    p.loader.say({ type: 'moves', req: 1, games: [loss()] });
    await settle();
    const list = p.el('#eng-n');
    list.focus();
    // Blitz is chosen with the mouse, which leaves the keyboard where it was. The card drawn for
    // it puts its list and its button in a line of their own, so neither of the old two is kept.
    p.click('[data-cls="blitz"]');
    p.loader.say(report(1, 'Anna', { games: GAMES.slice(0, 2), f: { ...F0, cls: 'blitz' } }));
    expect(list.isConnected).toBe(false);
    expect(p.el('#eng-go').textContent).toBe('Run engine check');
    // The keyboard is on the new list, which has the old one's name, and not on the button beside it.
    expect(p.focused()).toBe('eng-n');
    expect(p.doc.activeElement).toBe(p.el('#eng-n'));
  });

  it('waits for the engine to answer the position an earlier check asked about before it asks about its own', async () => {
    const e = slow();
    const p = started('?u=anna', { engine: e.engine });
    p.loader.say(report(1, 'Anna'));
    p.click('#eng-go');
    await settle();
    p.loader.say({ type: 'moves', req: 1, games: [loss()] });
    await settle();
    expect(e.asked).toEqual(['new game', '']);
    // Another selection, and the check is pressed again in the card drawn for it.
    p.click('[data-cls="blitz"]');
    p.loader.say(report(1, 'Anna', { games: GAMES.slice(0, 2), f: { ...F0, cls: 'blitz' } }));
    p.click('#eng-go');
    await settle();
    expect(p.loader.sent.at(-1)).toMatchObject({ type: 'moves', id: 1, req: 2 });
    p.loader.say({ type: 'moves', req: 2, games: [loss()] });
    await settle();
    // The engine is still on the first check's position. The second check waits for that answer,
    // which would otherwise be taken as the answer to its own first position.
    expect(e.asked).toEqual(['new game', '']);
    e.answer();
    await settle();
    expect(e.asked).toEqual(['new game', '', 'new game', '']);
    for (let i = 0; i < 6; i++) {
      e.answer();
      await settle();
    }
    expect(e.asked.slice(2)).toEqual([
      'new game',
      '',
      'e2e4',
      'e2e4 e7e5',
      'e2e4 e7e5 d1h5',
      'e2e4 e7e5 d1h5 b8c6',
      'e2e4 e7e5 d1h5 b8c6 f1c4',
    ]);
    expect(p.doc.querySelectorAll('#eng .eg')).toHaveLength(1);
  });

  it('takes moves only from the worker it asked for them', async () => {
    const p = started('?sample');
    p.sample.say(sampleReport(1));
    p.submit('anna');
    p.loader.say(report(opens(p.loader)[0].id, 'Anna'));
    p.click('#eng-go');
    await settle();
    const asked = p.loader.sent.at(-1) as ToWorker & { type: 'moves' };
    expect(asked.type).toBe('moves');
    // The sample's worker, which was asked nothing, answers under the same number.
    p.sample.say({ type: 'moves', req: asked.req, games: [loss()] });
    p.sample.say({ type: 'moves-error', req: asked.req, message: 'Not asked.' });
    await settle();
    expect(p.positions).toEqual([]);
    expect(p.el('#eng').textContent).toBe('Reading the games…');
    // The worker that was asked answers.
    p.loader.say({ type: 'moves', req: asked.req, games: [loss()] });
    await settle();
    expect(p.doc.querySelectorAll('#eng .eg')).toHaveLength(1);
  });
});

describe('signing in with Lichess', () => {
  const pending = (over: Partial<Pending> = {}): Pending => ({
    verifier: 'v'.repeat(64),
    state: 'the-state',
    q: 'u=anna&l=ben',
    redirect: SITE,
    client: 'example.test',
    name: 'ben',
    ...over,
  });
  const back = (search: string, p: Pending | null = pending()): Opened =>
    started(search, { session: p ? { [PKCE_KEY]: JSON.stringify(p) } : {} });
  /**
   * Back from Lichess with the lines in the page run, and what the visitor did before the app
   * arrived. `session` is what the tab holds: the sign-in being finished, unless the test says.
   */
  const early = (
    search: string,
    did: (doc: Document) => void,
    session: Record<string, string> = { [PKCE_KEY]: JSON.stringify(pending()) },
  ): Opened =>
    started(search, {
      session,
      before: (doc, window) => {
        boot(
          doc,
          { addEventListener: () => undefined, location: window.location } as Pick<
            Window,
            'addEventListener' | 'location'
          >,
          () => window.localStorage,
        );
        did(doc);
      },
    });
  /** What this tab keeps of a sign-in: the token, and the account it was signed in for. */
  const saved = (token: string, name = 'ben'): Record<string, string> => ({
    [TOKEN_KEY]: JSON.stringify({ token, name }),
  });
  const held = (p: Opened): unknown => JSON.parse(p.window.sessionStorage.getItem(TOKEN_KEY) ?? 'null');
  const REFUSED = "Lichess didn't accept the sign-in. The games still load without it, more slowly.";
  const SAID_NO = 'Not signed in with Lichess. The games load without it, more slowly.';
  const UNFINISHED = "The Lichess sign-in wasn't finished. The games load without it, more slowly.";
  const LOST =
    "The Lichess sign-in couldn't be finished in this tab. Enter the username again: the games load without a sign-in, more slowly.";

  it('sends the visitor to Lichess with a challenge made from a secret kept in this tab, and stops the lookup first', async () => {
    const p = started('?u=anna&l=ben&x=1');
    p.loader.say(strip(1, { title: 'Loading games for anna and ben', signIn: 'ben' }));
    p.click('#sign-in');
    await settle();
    await settle();
    expect(p.loader.sent[1]).toEqual({ type: 'stop', id: 1 });
    expect(p.navigated).toHaveLength(1);
    const url = new URL(p.navigated[0]);
    expect(url.origin + url.pathname).toBe(`${LICHESS}/oauth`);
    const kept = JSON.parse(p.window.sessionStorage.getItem(PKCE_KEY)!) as Pending;
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: 'code',
      client_id: 'example.test',
      redirect_uri: SITE,
      code_challenge_method: 'S256',
      code_challenge: pkceChallenge(kept.verifier),
      state: kept.state,
      username: 'ben',
    });
    // The report to open afterwards is the career, without the rest of the address, and the
    // account is the one the token will be for.
    expect(kept).toEqual({
      verifier: kept.verifier,
      state: kept.state,
      q: 'u=anna&l=ben',
      redirect: SITE,
      client: 'example.test',
      name: 'ben',
    });
    // 64 characters of secret and 24 of state, from the 64 that are safe in an address.
    expect(kept.verifier).toMatch(/^[A-Za-z0-9_-]{64}$/);
    expect(kept.state).toMatch(/^[A-Za-z0-9_-]{24}$/);
    expect(kept.state).not.toBe(kept.verifier.slice(0, 24));
  });

  it('signs in for the account the offer names, which in a report of two Lichess accounts may be either', async () => {
    // The worker offers one account at a time, the first of the two while it loads: a visitor
    // whose own account is the second reads whose sign-in it is before pressing.
    const p = started('?l=ben&l=carol');
    for (const name of ['ben', 'carol']) {
      p.loader.say(strip(1, { title: 'Loading games for ben and carol', signIn: name }));
      expect(p.el('#strip-sign').textContent).toContain(`Is ${name} your Lichess account?`);
      expect(p.el('#sign-in').getAttribute('aria-label')).toBe(`Sign in with Lichess as ${name}`);
    }
    p.click('#sign-in');
    await settle();
    await settle();
    expect(new URL(p.navigated[0]).searchParams.get('username')).toBe('carol');
    expect((JSON.parse(p.window.sessionStorage.getItem(PKCE_KEY)!) as Pending).name).toBe('carol');
  });

  it('back from Lichess, asks the worker for a token, and opens the report with it', () => {
    const p = back('?code=the-code&state=the-state');
    expect(p.window.location.search).toBe('?u=anna&l=ben');
    expect(p.status()).toBe('Looking up your Lichess sign-in…\u00a0Cancel');
    expect(p.window.sessionStorage.getItem(PKCE_KEY)).toBeNull();
    expect(p.loader.sent).toEqual([
      {
        type: 'sign-in',
        req: 1,
        code: 'the-code',
        verifier: 'v'.repeat(64),
        redirect: SITE,
        client: 'example.test',
      },
    ]);
    p.loader.say({ type: 'signed-in', req: 1, token: 'the-token', message: '' });
    // Kept with the account it is for, and sent for that account alone.
    expect(held(p)).toEqual({ token: 'the-token', name: 'ben' });
    expect(p.loader.sent[1]).toEqual(
      opening(1, [chess('anna'), lichess('ben')], { signedIn: { token: 'the-token', name: 'ben' } }),
    );
    expect(p.status()).toBe('Looking up anna + ben…\u00a0Cancel');
  });

  it('opens the report without a token when Lichess did not accept the code, and says so where it can be read and heard', () => {
    const p = back('?code=the-code&state=the-state');
    p.loader.say({ type: 'signed-in', req: 1, token: '', message: REFUSED });
    expect(p.window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(p.loader.sent[1]).toEqual(opening(1, [chess('anna'), lichess('ben')]));
    expect(p.said()).toBe(REFUSED);
    // Under the line above the report, beside what the worker says there, while the games load.
    p.loader.say(strip(1, { signIn: 'ben', note: '3 months were already in this browser.' }));
    expect(p.strip()).toMatchObject({
      shown: true,
      note: `3 months were already in this browser. ${REFUSED}`,
      sign: 'ben',
    });
    p.loader.say(strip(1, { signIn: 'ben' }));
    expect(p.strip().note).toBe(REFUSED);
    // Once loading has ended, it has been said.
    p.loader.say(strip(1, { phase: 'stopped' }));
    expect(p.strip().note).toBeNull();
  });

  it('opens the report without a token when the visitor said no at Lichess, and says so where it can be read and heard', () => {
    const p = back('?error=access_denied&error_description=No&state=the-state');
    expect(p.window.location.search).toBe('?u=anna&l=ben');
    expect(p.loader.sent).toEqual([opening(1, [chess('anna'), lichess('ben')])]);
    expect(p.said()).toBe(SAID_NO);
    p.loader.say(strip(1, { signIn: 'ben' }));
    expect(p.strip().note).toBe(SAID_NO);
    // Said about that lookup only: the next one, "Resume" included, is a lookup of its own.
    p.loader.say(strip(1, { phase: 'stopped' }));
    p.click('#strip-resume');
    p.loader.say(strip(2, { signIn: 'ben' }));
    expect(p.strip().note).toBeNull();
  });

  it('exchanges nothing when the state that came back is not the one this tab sent', () => {
    const p = back('?code=the-code&state=another-state');
    expect(p.loader.sent).toEqual([]);
    expect(p.window.sessionStorage.getItem(PKCE_KEY)).toBeNull();
    const none = back('?code=the-code&state=the-state', null);
    expect(none.loader.sent).toEqual([]);
  });

  it('exchanges nothing, and says the sign-in cannot be finished, when what this tab kept for it is not what it wrote', () => {
    const odd = [
      'not json',
      '[]',
      JSON.stringify({ ...pending(), q: '' }),
      JSON.stringify({ ...pending(), q: 'u=a' }),
      JSON.stringify({ ...pending(), name: undefined }),
      JSON.stringify({ ...pending(), name: '' }),
      JSON.stringify({ ...pending(), verifier: 64 }),
      JSON.stringify({ ...pending(), redirect: null }),
    ];
    for (const value of odd)
      for (const search of ['?code=the-code&state=the-state', '?error=access_denied&state=the-state']) {
        const p = started(search, { session: { [PKCE_KEY]: value } });
        expect(p.loader.sent).toEqual([]);
        expect(p.status()).toBe(LOST);
        expect(p.window.location.search).toBe('');
        expect(p.window.sessionStorage.getItem(PKCE_KEY)).toBeNull();
      }
  });

  it('says so when the worker fails before it has finished the sign-in, and "Try again" opens the report without it', () => {
    const p = back('?code=the-code&state=the-state');
    p.loader.fail();
    expect(p.status()).toBe(MISSING);
    expect(p.window.location.search).toBe('?u=anna&l=ben');
    p.click('#retry');
    expect(p.loader.sent.slice(1)).toEqual([opening(1, [chess('anna'), lichess('ben')])]);
    expect(p.status()).toBe('Looking up anna + ben…\u00a0Cancel');
    expect(p.said()).toBe(UNFINISHED);
    p.loader.say(strip(1, { signIn: 'ben' }));
    expect(p.strip().note).toBe(UNFINISHED);
    // A token for the sign-in that was given up is given back, and the report stays.
    p.loader.say({ type: 'signed-in', req: 1, token: 'the-token', message: '' });
    expect(p.loader.sent.at(-1)).toEqual({ type: 'sign-out', token: 'the-token' });
    expect(opens(p.loader)).toHaveLength(1);
    expect(p.window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();
  });

  it("says so in the browser's own words when the worker stops on an error of its own", () => {
    const p = back('?code=the-code&state=the-state');
    p.loader.fail('Uncaught RangeError: x');
    expect(p.status()).toBe("Couldn't load games. Uncaught RangeError: xTry again");
    p.click('#retry');
    expect(opens(p.loader)).toEqual([opening(1, [chess('anna'), lichess('ben')])]);
  });

  it('keeps no token that nothing waits for, and gives it back to Lichess', () => {
    const p = started('?u=anna');
    p.loader.say({ type: 'signed-in', req: 3, token: 'a-token', message: '' });
    expect(p.window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(p.loader.sent).toEqual([opening(1, [chess('anna')]), { type: 'sign-out', token: 'a-token' }]);
    // A refusal carries no token, and nothing is given back.
    p.loader.say({ type: 'signed-in', req: 4, token: '', message: 'No.' });
    expect(types(p.loader)).toEqual(['open', 'sign-out']);
  });

  it('can be stopped while the sign-in is being finished: no report opens, and the token is given back', () => {
    const p = back('?code=the-code&state=the-state');
    expect(p.status()).toBe('Looking up your Lichess sign-in…\u00a0Cancel');
    p.click('#cancel');
    expect(p.status()).toBe('Stopped. Enter a username to start again.');
    p.loader.say({ type: 'signed-in', req: 1, token: 'the-token', message: '' });
    expect(p.window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(types(p.loader)).toEqual(['sign-in', 'sign-out']);
    expect(p.loader.sent[1]).toEqual({ type: 'sign-out', token: 'the-token' });
    expect(p.status()).toBe('Stopped. Enter a username to start again.');
  });

  it('gives back a token the tab held from before when the sign-in being finished is stopped: nothing on the page can use it', () => {
    const p = started('?code=the-code&state=the-state', {
      session: { [PKCE_KEY]: JSON.stringify(pending()), ...saved('an-older-token') },
    });
    p.click('#cancel');
    expect(p.status()).toBe(STOPPED);
    expect(p.loader.sent.slice(1)).toEqual([{ type: 'sign-out', token: 'an-older-token' }]);
    p.loader.say({ type: 'signed-in', req: 1, token: 'the-token', message: '' });
    expect(p.loader.sent.slice(2)).toEqual([{ type: 'sign-out', token: 'the-token' }]);
    expect(p.window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();
  });

  it('gives the token back when "Cancel" was pressed before the app arrived: the page is left with nothing that could use it', () => {
    const p = early(
      '?l=ben',
      (doc) => doc.querySelector<HTMLElement>('#cancel')!.click(),
      saved('the-token'),
    );
    expect(p.status()).toBe(STOPPED);
    expect(p.loader.sent).toEqual([{ type: 'sign-out', token: 'the-token' }]);
    expect(p.window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();
  });

  it('gives the token back when "Cancel" stops a lookup the worker has not heard of: no line with "Resume" will come', () => {
    // The worker has not said it is ready, so its connection still holds the lookup, and the stop
    // takes it back (src/worker/connect.ts). The page says "Stopped", and that is all it will say.
    const p = started('?l=ben', { session: saved('the-token') });
    p.click('#cancel');
    expect(p.status()).toBe(STOPPED);
    expect(p.loader.sent.slice(1)).toEqual([
      { type: 'stop', id: 1 },
      { type: 'sign-out', token: 'the-token' },
    ]);
    expect(p.window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();
  });

  it('keeps the token when "Cancel" stops a lookup the worker has heard of: its line comes, with "Resume", which uses it', () => {
    const p = started('?l=ben', { session: saved('the-token') });
    p.loader.say({ type: 'ready', tab: 'this-tab' });
    p.click('#cancel');
    expect(p.status()).toBe(STOPPED);
    expect(types(p.loader)).toEqual(['open', 'stop']);
    expect(held(p)).toEqual({ token: 'the-token', name: 'ben' });
    p.loader.say(strip(1, { phase: 'stopped', title: 'Stopped' }));
    p.click('#strip-resume');
    expect(p.loader.sent[2]).toEqual(
      opening(2, [lichess('ben')], { signedIn: { token: 'the-token', name: 'ben' } }),
    );
    // A worker that fails starts afresh, and has not heard of what is asked of it until it says it is ready.
    p.loader.fail();
    p.click('#retry');
    p.click('#cancel');
    expect(p.loader.sent.slice(3)).toEqual([
      opening(3, [lichess('ben')], { force: true, signedIn: { token: 'the-token', name: 'ben' } }),
      { type: 'stop', id: 3 },
      { type: 'sign-out', token: 'the-token' },
    ]);
  });

  it('is given up for a name looked up while it is being finished: that report stays, and the token is given back', () => {
    const p = back('?code=the-code&state=the-state');
    p.submit('carol');
    expect(p.window.location.search).toBe('?u=carol');
    p.loader.say({ type: 'signed-in', req: 1, token: 'the-token', message: '' });
    expect(p.window.location.search).toBe('?u=carol');
    expect(names(p.loader)).toEqual(['carol']);
    expect(p.loader.sent.at(-1)).toEqual({ type: 'sign-out', token: 'the-token' });
    expect(p.window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    // A refusal that comes late says nothing about a report it is not for.
    const q = back('?code=the-code&state=the-state');
    q.submit('carol');
    q.loader.say({ type: 'signed-in', req: 1, token: '', message: REFUSED });
    expect(q.said()).toBe('');
    expect(names(q.loader)).toEqual(['carol']);
  });

  it('is given up for a file chosen while it is being finished', () => {
    const p = back('?code=the-code&state=the-state');
    const box = p.el<HTMLInputElement>('#pgn');
    const blob = new Blob(['[White "Anna"]\n\n1. e4 1-0\n']);
    Object.defineProperty(box, 'files', { configurable: true, value: [blob] });
    box.dispatchEvent(new p.window.Event('change', { bubbles: true }));
    p.loader.say({ type: 'signed-in', req: 1, token: 'the-token', message: '' });
    expect(types(p.loader)).toEqual(['sign-in', 'file', 'sign-out']);
    expect(p.status()).toBe('Looking up your file…\u00a0Cancel');
    expect(p.window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();
  });

  it.each([
    ['?code=the-code&state=the-state'],
    ['?error=access_denied&error_description=No&state=the-state'],
  ])(
    'is left unfinished when "Cancel" was pressed before the app arrived: the address no longer says the visitor is back, and the secret is forgotten (%s)',
    (search) => {
      const p = early(search, (doc) => doc.querySelector<HTMLElement>('#cancel')!.click());
      expect(p.loader.sent).toEqual([]);
      expect(p.status()).toBe(STOPPED);
      expect(p.window.location.search).toBe('');
      expect(p.window.sessionStorage.getItem(PKCE_KEY)).toBeNull();
    },
  );

  it('is left unfinished when a name was looked up before the app arrived: that name is opened, and the secret is forgotten', () => {
    const p = early('?code=the-code&state=the-state', (doc) => {
      doc.querySelector<HTMLInputElement>('#user')!.value = 'carol';
      doc.querySelector<HTMLElement>('#go button')!.click();
    });
    expect(p.loader.sent).toEqual([opening(1, [chess('carol')])]);
    expect(p.window.location.search).toBe('?u=carol');
    expect(p.window.sessionStorage.getItem(PKCE_KEY)).toBeNull();
  });

  it('says so, and opens nothing, when it comes back from Lichess with a sign-in this tab cannot finish', () => {
    for (const p of [
      back('?code=the-code&state=another-state'),
      back('?code=the-code&state=the-state', null),
    ]) {
      expect(p.loader.sent).toEqual([]);
      expect(p.status()).toBe(
        "The Lichess sign-in couldn't be finished in this tab. Enter the username again: the games load without a sign-in, more slowly.",
      );
      // The code and the state are taken out of the address, so that a reload does not try again.
      expect(p.window.location.search).toBe('');
    }
  });

  it('gives the token back to Lichess once every game is in, and forgets it', () => {
    const p = started('?l=ben', { session: saved('the-token') });
    p.loader.say(strip(1, { phase: 'stopped' }));
    // Stopped is not the end of the download: "Resume" still needs the token.
    expect(held(p)).toEqual({ token: 'the-token', name: 'ben' });
    p.click('#strip-resume');
    expect(p.loader.sent[1]).toEqual(
      opening(2, [lichess('ben')], { signedIn: { token: 'the-token', name: 'ben' } }),
    );
    p.loader.say(report(2, [lichess('ben')]));
    p.loader.say(strip(2, { phase: 'done' }));
    expect(p.window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    expect(p.loader.sent[2]).toEqual({ type: 'sign-out', token: 'the-token' });
    // Once only.
    p.loader.say(strip(2, { phase: 'done' }));
    expect(types(p.loader)).toEqual(['open', 'open', 'sign-out']);
  });

  it('forgets a token the worker says Lichess no longer takes, and gives nothing back for it', () => {
    const p = started('?l=ben', { session: saved('the-token') });
    p.loader.say({ type: 'signed-out', token: 'the-token' });
    expect(p.window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    p.loader.say(report(1, [lichess('ben')]));
    p.loader.say(strip(1, { phase: 'done' }));
    expect(types(p.loader)).toEqual(['open']);
    // "Resume" or "Try now" asks without it.
    p.loader.say(strip(1, { phase: 'stopped' }));
    p.click('#strip-resume');
    expect(p.loader.sent[1]).toEqual(opening(2, [lichess('ben')]));
  });

  it('keeps a token other than the one the worker says Lichess no longer takes: the visitor has signed in again since', () => {
    const p = started('?l=ben', { session: saved('a-newer-token') });
    p.loader.say({ type: 'signed-out', token: 'the-token' });
    expect(held(p)).toEqual({ token: 'a-newer-token', name: 'ben' });
    expect(types(p.loader)).toEqual(['open']);
  });

  it('gives the token back as soon as the report showing has no account it was signed in for', () => {
    const SIGN_OUT = { type: 'sign-out', token: 'the-token' };
    // The account is taken out of the report.
    const p = started('?u=anna&l=ben', { session: saved('the-token') });
    p.loader.say(report(1, [chess('anna'), lichess('ben')], { final: false }));
    p.click('button.drop[data-drop="lichess:ben"]');
    expect(p.loader.sent.slice(1)).toEqual([SIGN_OUT, opening(2, [chess('anna')])]);
    expect(p.window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    // Another report is looked up.
    const q = started('?l=ben', { session: saved('the-token') });
    q.submit('carol', 'lichess');
    expect(q.loader.sent.slice(1)).toEqual([SIGN_OUT, opening(2, [lichess('carol')])]);
    expect(q.window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    // The page opens on another report, or on the sample.
    for (const [search, career] of [
      ['?u=anna', [chess('anna')]],
      ['?l=carol', [lichess('carol')]],
    ] as const) {
      const r = started(search, { session: saved('the-token') });
      expect(r.loader.sent).toEqual([SIGN_OUT, opening(1, [...career])]);
      expect(r.window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    }
    const s = started('?sample', { session: saved('the-token') });
    expect(s.loader.sent).toEqual([SIGN_OUT]);
    expect(s.sample.sent).toEqual([opening(1, SAMPLE)]);
    // A file is read for a report of its own: the report showing goes as the file is chosen.
    const f = started('?l=ben', { session: saved('the-token') });
    f.loader.say(report(1, [lichess('ben')], { final: false }));
    const box = f.el<HTMLInputElement>('#pgn');
    Object.defineProperty(box, 'files', { configurable: true, value: [new Blob(['1. e4 1-0\n'])] });
    box.dispatchEvent(new f.window.Event('change', { bubbles: true }));
    // The lookup showing is stopped as the file takes its place, and the token goes with it.
    expect(f.loader.sent[1]).toEqual({ type: 'stop', id: 1 });
    expect(f.loader.sent[2]).toEqual(SIGN_OUT);
    expect(types(f.loader)).toEqual(['open', 'stop', 'sign-out', 'file']);
    expect(f.window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    // The page opens on no report: its home page, or an address with a name it cannot read.
    for (const search of ['', '?u=a']) {
      const h = started(search, { session: saved('the-token') });
      expect(h.loader.sent).toEqual([SIGN_OUT]);
      expect(h.window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();
    }
    // Whatever else this tab holds there is forgotten with it, and nothing is sent for it.
    const odd = started('?u=anna', { session: { [TOKEN_KEY]: 'not a sign-in' } });
    expect(types(odd.loader)).toEqual(['open']);
    expect(odd.window.sessionStorage.getItem(TOKEN_KEY)).toBeNull();
  });

  it('keeps the token while the report showing has the account it was signed in for, whatever is added to it', () => {
    const p = started('?l=ben', { session: saved('the-token', 'Ben') });
    p.loader.say(report(1, [lichess('ben')], { final: false }));
    p.click('#add-open');
    p.el<HTMLSelectElement>('#add-site').value = 'lichess';
    p.el<HTMLInputElement>('#add-user').value = 'carol';
    p.click('#add button[type="submit"]');
    expect(p.loader.sent.slice(1)).toEqual([
      opening(2, [lichess('ben'), lichess('carol')], { signedIn: { token: 'the-token', name: 'Ben' } }),
    ]);
    expect(held(p)).toEqual({ token: 'the-token', name: 'Ben' });
    // A file added to it.
    const box = p.el<HTMLInputElement>('#add-pgn');
    Object.defineProperty(box, 'files', { configurable: true, value: [new Blob(['1. e4 1-0\n'])] });
    box.dispatchEvent(new p.window.Event('change', { bubbles: true }));
    expect(types(p.loader)).toEqual(['open', 'open', 'file']);
    expect(held(p)).toEqual({ token: 'the-token', name: 'Ben' });
  });

  it('gives back a token the tab held already when a new sign-in comes, and keeps the new one', () => {
    const p = started('?code=the-code&state=the-state', {
      session: { [PKCE_KEY]: JSON.stringify(pending()), ...saved('an-older-token') },
    });
    p.loader.say({ type: 'signed-in', req: 1, token: 'the-token', message: '' });
    expect(p.loader.sent.slice(1)).toEqual([
      { type: 'sign-out', token: 'an-older-token' },
      opening(1, [chess('anna'), lichess('ben')], { signedIn: { token: 'the-token', name: 'ben' } }),
    ]);
    expect(held(p)).toEqual({ token: 'the-token', name: 'ben' });
  });
});

describe('the turns of pages that have gone', () => {
  const gone = (p: Opened): unknown => JSON.parse(p.window.localStorage.getItem(GONE_KEY) ?? 'null');

  it('names its own worker as gone, with when it went, as the page goes for good: closed, reloaded, or left and not kept', () => {
    const p = started();
    p.loader.say({ type: 'ready', tab: 'tab-a' });
    // The sample's worker names no tab: it asks no site.
    p.tick(1234);
    p.hide();
    expect(gone(p)).toEqual([{ t: 'tab-a', at: NOW + 1234 }]);
  });

  it('names no worker as gone while the browser keeps the page to come back to, and names it once the page goes for good', () => {
    // Kept in the back-forward cache, the page's worker is held still with it, and may come back
    // to a turn it holds and use it: given back for it, the turn would go to another tab while
    // this one carries on. Its lease runs out on its own.
    const p = started('', { stored: { [GONE_KEY]: JSON.stringify([{ t: 'other', at: NOW }]) } });
    p.loader.say({ type: 'ready', tab: 'tab-a' });
    p.hide(true);
    expect(gone(p)).toEqual([{ t: 'other', at: NOW }]);
    // Back from the cache, the page is closed.
    p.tick(500);
    p.hide();
    expect(gone(p)).toEqual([
      { t: 'other', at: NOW },
      { t: 'tab-a', at: NOW + 500 },
    ]);
  });

  it('keeps what other pages wrote there while their turns can still be running, and nothing else', () => {
    const stored = [
      { t: 'running', at: NOW - LEASE_MS + 1 },
      { t: 'run-out', at: NOW - LEASE_MS },
      { t: 'from-the-future', at: NOW + 1 },
      { t: 5, at: NOW },
      { t: 'no-time' },
      null,
    ];
    const p = started('', { stored: { [GONE_KEY]: JSON.stringify(stored) } });
    p.loader.say({ type: 'ready', tab: 'tab-a' });
    p.hide();
    expect(gone(p)).toEqual([
      { t: 'running', at: NOW - LEASE_MS + 1 },
      { t: 'tab-a', at: NOW },
    ]);
  });

  it('tells its worker as it starts which pages have gone while their turns can still be running', () => {
    const stored = [
      { t: 'reloaded', at: NOW - 1000 },
      { t: 'long-ago', at: NOW - LEASE_MS - 1 },
    ];
    const p = started('?u=anna', { stored: { [GONE_KEY]: JSON.stringify(stored) } });
    expect(p.loader.sent).toEqual([{ type: 'gone', tabs: ['reloaded'] }, opening(1, [chess('anna')])]);
  });

  it('tells its worker nothing when no page has gone, or what is there cannot be read', () => {
    expect(started().loader.sent).toEqual([]);
    expect(started('', { stored: { [GONE_KEY]: 'not json' } }).loader.sent).toEqual([]);
    expect(started('', { stored: { [GONE_KEY]: '{"t":"x"}' } }).loader.sent).toEqual([]);
  });

  it('tells its worker again when another page writes the list, leaving its own workers out', () => {
    const p = started();
    p.loader.say({ type: 'ready', tab: 'tab-a' });
    p.window.localStorage.setItem(
      GONE_KEY,
      JSON.stringify([
        { t: 'tab-a', at: NOW },
        { t: 'tab-b', at: NOW },
      ]),
    );
    p.storageEvent('ci-careers');
    p.storageEvent(null);
    expect(p.loader.sent).toEqual([]);
    p.storageEvent(GONE_KEY);
    expect(p.loader.sent).toEqual([{ type: 'gone', tabs: ['tab-b'] }]);
  });

  it('carries on when the browser keeps no storage', () => {
    const p = started('?u=anna', { blocked: true });
    p.loader.say({ type: 'ready', tab: 'tab-a' });
    expect(() => {
      p.hide(true);
      p.hide();
      p.storageEvent(GONE_KEY);
    }).not.toThrow();
    expect(p.loader.sent).toEqual([opening(1, [chess('anna')])]);
  });
});

describe('a page that was used before the app arrived', () => {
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
    const p = open(search, {
      stored: stored === null ? {} : { 'ci-users': stored },
      noLoader,
      before: (doc, window) => {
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
    });
    return { ...p, loaded: () => onLoad.forEach((f) => f()) };
  };

  it('has its name looked up when the app starts, and is the app’s from then on', () => {
    const p = early('', (v) => v.submit('Anna'));
    expect(p.status()).toMatch(/^Looking up anna/);
    expect(p.window.location.search).toBe('');
    expect(p.start()).toBeUndefined();
    expect(p.loader.sent).toEqual([opening(1, [chess('anna')])]);
    expect(p.status()).toMatch(/^Looking up anna/);
    expect(p.window.location.search).toBe('?u=anna');
    expect(form(p).onsubmit).toBeNull();
    expect(p.doc.onclick).toBeNull();
    expect(form(p).hasAttribute('data-held')).toBe(false);
    // One lookup for each thing asked from here on: nothing is heard twice.
    p.submit('ben');
    expect(opens(p.loader)).toHaveLength(2);
    p.loader.say(strip(2, { title: 'Loading games for ben' }));
    p.click('#strip-cancel');
    expect(types(p.loader)).toEqual(['open', 'open', 'stop']);
    // The page has finished loading, and has nothing to say about it.
    p.loaded();
    expect(p.status()).toBe('');
    expect(p.strip().title).toBe('Loading games for ben');
  });

  it('looks up a Lichess name that was submitted, on Lichess', () => {
    const p = early('', (v) => {
      v.doc.querySelector<HTMLSelectElement>('#site')!.value = 'lichess';
      v.submit('Ben');
    });
    p.start();
    expect(p.loader.sent).toEqual([opening(1, [lichess('ben')])]);
    expect(p.window.location.search).toBe('?l=ben');
  });

  it('looks up a name that was pressed in the recent list', () => {
    const p = early('', (v) => v.click('#recent [data-q="u=ben"]'), '["anna","ben"]');
    expect(p.status()).toMatch(/^Looking up ben/);
    p.start();
    expect(p.loader.sent).toEqual([opening(1, [chess('ben')])]);
    expect(p.window.location.search).toBe('?u=ben');
  });

  it.each([['?u=someone-else'], ['?sample']])('comes before what the address asks for: %s', (search) => {
    const p = early(search, (v) => v.submit('anna'));
    p.start();
    expect(opens(p.loader)).toEqual([opening(1, [chess('anna')])]);
    expect(p.sample.opened).toBe(0);
    expect(p.window.location.search).toBe('?u=anna');
  });

  it('leaves the box as it is: what was typed after the name was submitted is the visitor’s', () => {
    const p = early('', (v) => {
      v.submit('anna');
      v.doc.querySelector<HTMLInputElement>('#user')!.value = 'be';
    });
    p.start();
    expect(opens(p.loader)).toEqual([opening(1, [chess('anna')])]);
    expect(box(p).value).toBe('be');
  });

  it('is looked up, and the app starts, when what the browser has stored under the old list’s name is not a list', () => {
    // Before step 3 the app stopped there, as the old page did. The roadmap listed it, and
    // the recent list now reads such a value as an empty list.
    const p = early('', (v) => v.submit('anna'), 'null');
    expect(p.start()).toBeUndefined();
    expect(p.loader.sent).toEqual([opening(1, [chess('anna')])]);
    expect(p.el('#recent').innerHTML).toBe('');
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
      p.click('#recent [data-q="u=anna"]');
      expect(p.loader.sent).toEqual([opening(1, [chess('anna')])]);
    },
  );

  it('is left alone when nothing was asked: the address decides', () => {
    const p = early('?u=Someone');
    expect(p.start()).toBeUndefined();
    expect(p.loader.sent).toEqual([opening(1, [chess('someone')])]);
    expect(box(p).value).toBe('someone');
    const s = early('?sample');
    s.start();
    expect(opens(s.sample)).toHaveLength(1);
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
    expect(p.loader.sent).toEqual([opening(1, [chess('someone')])]);
    expect(box(p).value).toBe('somebody el');
  });

  it('stays held when the app cannot start, so that the page can say it did not finish loading', () => {
    // Starting the worker that loads accounts throws, which a browser does where it refuses
    // workers. Nothing on the old page could fail there. The app must not have taken the page
    // by then: the name that waits would be gone, and nothing would ever be said.
    const refused = new Error('Workers are refused here.');
    const p = early('', (v) => v.submit('anna'), '["ben"]', refused);
    expect(p.start()).toBe(refused);
    expect(form(p).dataset.held).toBe('u=anna');
    expect(form(p).onsubmit).not.toBeNull();
    expect(p.doc.onclick).not.toBeNull();
    expect(p.status()).toMatch(/^Looking up anna/);
    expect(p.window.location.search).toBe('');
    p.loaded();
    expect(p.status()).toBe(BROKEN);
    expect(p.doc.querySelector('#status a')!.getAttribute('href')).toBe('?u=anna');
    // The page is still held, and held once: the app left no listener of its own behind.
    p.click('#recent [data-q="u=ben"]');
    expect(p.status()).toBe(BROKEN);
    expect(p.doc.querySelector('#status a')!.getAttribute('href')).toBe('?u=ben');
    expect(p.loader.sent).toEqual([]);
    expect(p.sample.opened).toBe(0);
  });
});

// Defects found while these tests were written. Each test here failed until the page was
// changed, and says what the page does in place of what it did.
describe('what the page leaves a visitor with when what they started cannot go on', () => {
  it('does not go on saying that it is looking up a Lichess sign-in when this tab has none to finish', () => {
    // The lines in the page say so at once, before the app can know whether there is one.
    const painted = (doc: Document, window: JSDOM['window']): void =>
      boot(
        doc,
        { addEventListener: () => undefined, location: window.location } as Pick<
          Window,
          'addEventListener' | 'location'
        >,
        () => window.localStorage,
      );
    const theirs: Pending = {
      verifier: 'v'.repeat(64),
      state: 'the-state',
      q: 'u=anna&l=ben',
      redirect: SITE,
      client: 'example.test',
      name: 'ben',
    };
    // A sign-in from another tab, and one whose secret this tab could not keep (storage blocked).
    // Then addresses that only look like a way back from Lichess: an empty code, error or state.
    for (const p of [
      started('?code=the-code&state=another-state', {
        session: { [PKCE_KEY]: JSON.stringify(theirs) },
        before: painted,
      }),
      started('?code=the-code&state=the-state', { before: painted }),
      ...['?code=&state=the-state', '?error=&state=the-state', '?code=the-code&state='].map((search) =>
        started(search, { session: { [PKCE_KEY]: JSON.stringify(theirs) }, before: painted }),
      ),
    ]) {
      expect(p.loader.sent).toEqual([]);
      expect(p.status()).not.toContain('Looking up your Lichess sign-in');
    }
  });

  it('keeps the keyboard in the page when the button that had it, an account’s "Remove", goes', () => {
    const p = started('?u=anna&l=ben');
    p.loader.say(report(1, [chess('anna'), lichess('ben')]));
    const remove = p.el('button.drop[data-drop="lichess:ben"]');
    remove.focus();
    remove.click();
    p.loader.say(report(2, [chess('anna')], { final: false }));
    const at = p.doc.activeElement;
    expect(at && at !== p.doc.body && at.isConnected && !at.closest('[hidden]')).toBe(true);
  });

  it('keeps the keyboard in the page when the line above the report goes away with it on "Cancel"', () => {
    const p = started('?u=anna');
    p.loader.say(strip(1, { done: 3, total: 12 }));
    p.el('#strip-cancel').focus();
    p.loader.say(report(1, 'Anna'));
    p.loader.say(strip(1, { phase: 'done', title: 'All 12 months are in', done: 12, total: 12 }));
    expect(p.strip().shown).toBe(false);
    const at = p.doc.activeElement;
    expect(at && at !== p.doc.body && at.isConnected && !at.closest('[hidden]')).toBe(true);
  });
});
