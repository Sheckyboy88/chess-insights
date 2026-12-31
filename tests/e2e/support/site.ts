// What every end-to-end test stands on: visitors whose browsers can reach this machine and
// nothing else. chess.com, Lichess, Google Fonts and the avatar host are answered here, from the
// fixtures and from files in this repository. Anything else is refused and written down, and
// a test fails if its pages asked for anything that was refused.

import { readFileSync } from 'node:fs';
import { freemem, loadavg, totalmem } from 'node:os';
import { fileURLToPath } from 'node:url';
import {
  test as base,
  expect,
  type Browser,
  type BrowserContext,
  type BrowserContextOptions,
  type Page,
  type Request,
  type TestInfo,
} from '@playwright/test';
import { DB_VERSION } from '../../../src/data/store.ts';
import { lichessPlayers, mockPlayers } from '../../../src/fixtures/dev-server.ts';
import { createMockApi, type MockApi } from '../../../src/fixtures/mock-api.ts';
import { createMockLichess, type MockLichess } from '../../../src/fixtures/mock-lichess.ts';
import { FIXTURE_NOW, FIXTURES } from '../../../src/fixtures/standard.ts';
import { API, LICHESS, ORIGIN } from './address.ts';
import { FAKE_ENGINE } from './fake-engine.ts';
import { allowance, gitHubWarning, gpuProcess, retake } from './retake.ts';

export { expect };
export * from './address.ts';

const file = (name: string): string => fileURLToPath(new URL(name, import.meta.url));

/** What Google Fonts answered the old page with, recorded once, and the font files it named. */
const GOOGLE_CSS = readFileSync(file('./google-fonts.css'), 'utf8');
const GOOGLE_FILES = JSON.parse(readFileSync(file('./google-fonts.json'), 'utf8')) as Record<string, string>;
const font = (name: string): Buffer => readFileSync(file(`../../../src/fonts/${name}`));

/** The 300-game fixture's profile has a picture. This is served for it. */
const AVATAR = FIXTURES[300].profile!.avatar!;
const AVATAR_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200"><rect width="200" height="200" fill="#1f3fd6"/><circle cx="100" cy="78" r="38" fill="#fff"/><rect x="38" y="132" width="124" height="90" rx="36" fill="#fff"/></svg>';

/** The three ways the pull request shows every page. */
export const LOOKS = {
  desktop: { viewport: { width: 1440, height: 900 }, colorScheme: 'light' },
  phone: { viewport: { width: 390, height: 844 }, colorScheme: 'light' },
  dark: { viewport: { width: 1440, height: 900 }, colorScheme: 'dark' },
} as const satisfies Record<string, BrowserContextOptions>;
export type Look = keyof typeof LOOKS;

export const USERS = {
  300: FIXTURES[300].user,
  3000: FIXTURES[3000].user,
  20000: FIXTURES[20000].user,
} as const;

/** Accounts the stand-in for Lichess knows (src/fixtures/dev-server.ts, `lichessPlayers`). */
export const LICHESS_USERS = {
  800: 'synthetic-lichess-800-games',
  rateLimited: 'synthetic-lichess-rate-limited',
  streamCut: 'synthetic-lichess-stream-cut',
  closed: 'synthetic-lichess-closed',
} as const;

/** The host each site is asked at, as `Net.most` names it. */
export const HOSTS = { chessCom: new URL(API).host, lichess: new URL(LICHESS).host } as const;

/** A request for chess.com or Lichess, as the browser handed it over. */
export interface Sent {
  /** `HOSTS.chessCom` or `HOSTS.lichess`. */
  host: string;
  method: string;
  /** The path and the query. */
  path: string;
  /** When it was handed over, by the test's own clock, in ms. */
  at: number;
  /** The headers the browser shows for it, with names in lower case. */
  headers: Record<string, string>;
}

/**
 * What chess.com answered a browser on 31 December 2026, for every month it asked for during about
 * a minute, once it had asked for about 75 in a short time (docs/DATA.md): 429, with a wait in
 * `Retry-After`, and without the `Access-Control-Allow-Origin: *` its other answers carry. A page
 * on another origin cannot read it: to the page it is no answer at all. Playwright gives a
 * fulfilled answer that has no such header one that names the page's origin (its issue 12929), so
 * this one names another origin, which the browser refuses the same way.
 */
export const LIMITED = {
  status: 429,
  headers: {
    'content-type': 'application/json',
    'retry-after': '27',
    'cache-control': 'private, max-age=0, no-store, no-cache, must-revalidate, post-check=0, pre-check=0',
    'access-control-allow-origin': 'https://www.chess.com',
  },
  body: JSON.stringify({
    status: 'error',
    message:
      'Too Many Requests — PubAPI monthly game archives allow serial requests; please back off and retry.',
  }),
} as const;

export interface Net {
  /** The stand-in for api.chess.com. `api.log` lists every path asked for, in order. */
  api: MockApi;
  /**
   * Every request for chess.com and for Lichess, in the order the browser handed them over, with
   * when and how. A question the browser asks Lichess before a request (a preflight) is not one.
   */
  sent: Sent[];
  /** The stand-in for lichess.org. `lichess.requests` lists every request, in order: method, address, headers, body. */
  lichess: MockLichess;
  /** Requests answered in place of Google Fonts and its font host. */
  fonts: string[];
  /** Requests for anywhere else. Each was refused. */
  refused: string[];
  /** Errors nothing caught, from every page of this visitor. */
  uncaught: string[];
  /** Every console line of every page, as "type: text". */
  console: string[];
  /**
   * Answer a request for the API with something chess.com would not send. Give back the JSON
   * to answer with, or undefined to let the stand-in answer. `nth` counts the requests for
   * this path, from 1. A test may set this at any time.
   */
  instead: ((path: string, nth: number) => unknown) | null;
  /**
   * Answer a request for the API with a failure: a status, which comes with an empty JSON body
   * as chess.com's own errors do, 'network' for a connection that drops, or 'limit' for what
   * chess.com answers once a browser has asked for many months in a short time (`LIMITED`).
   * Undefined lets the stand-in answer. `nth` counts the requests for this path, from 1. A test
   * may set this at any time.
   */
  fail: ((path: string, nth: number) => number | 'network' | 'limit' | undefined) | null;
  /**
   * Hold back the answer to a request for chess.com or Lichess until the promise this gives is
   * kept. `path` is the address's path ("/pub/player/…" for chess.com, "/api/…" or "/oauth" for
   * Lichess). A test may set this at any time.
   */
  before: ((path: string) => Promise<void> | undefined) | null;
  /**
   * Hold every answer from chess.com and Lichess this many milliseconds, so that requests a page
   * sends together are seen together in `most`. 0 unless a test sets it.
   */
  latency: number;
  /**
   * The most requests one site had waiting for an answer at the same moment, by host
   * (`HOSTS`), across every page of this visitor. A page that keeps to one request at a time
   * has 1. Counted where the browser hands a request over and waits for the answer, so a
   * request counts from the moment it is sent until its answer is given to the browser.
   */
  most: Record<string, number>;
  /** Set by a test that expects its pages to throw. It then checks `uncaught` itself. */
  throws: boolean;
}

export interface VisitorOptions {
  look?: Look;
  /** Every pixel of a screenshot is this many device pixels wide. 1 unless a person will look at it. */
  scale?: number;
  /** The visitor's clock in ms, or 'real'. The fixtures' present by default: 13 December 2026, noon UTC. */
  now?: number | 'real';
  /** Stockfish, or a stand-in that answers at once with made-up scores. */
  engine?: 'real' | 'stand-in';
  /** See `Net.instead`. */
  instead?: Net['instead'];
  /** What the browser already holds in localStorage for the site when the visit begins. */
  stored?: Record<string, string>;
  /** The stand-in for Lichess says no at its consent screen. */
  refuseSignIn?: boolean;
}

export interface Visitor {
  context: BrowserContext;
  page: Page;
  net: Net;
}

/** The workers that load games, in the build: the clock is set in front of their scripts (`workerClock`). */
const WORKERS = /\/chess-insights\/assets\/(?:loader|sample)\.worker-[^/]*\.js$/;

/** Wait this many milliseconds of real time, in the test's own process. */
const hold = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/**
 * A few lines put in front of a worker's script, which set its clock to the visitor's: the
 * time the page is given, moving on from the moment the visitor arrived. Playwright fixes the
 * clock of a page and not of the workers it starts, and the worker that loads games reads its
 * own clock to tell a finished month from the month in progress, to date what it keeps, and to
 * time the pauses it takes and the turns it shares with other tabs. Left on the machine's own
 * clock, a test of the month in progress would change its answer on the first days of a month,
 * and in January 2027 for good. Every worker of one visitor gets the same `offset`, so that
 * the turns two tabs share are timed alike.
 */
export const workerClock = (offset: number): string =>
  `self.Date = (function (Real, offset) {
  function Date() {
    if (!new.target) return new Real(Real.now() + offset).toString();
    return Reflect.construct(Real, arguments.length ? arguments : [Real.now() + offset], new.target);
  }
  Date.prototype = Real.prototype;
  Date.now = function () { return Real.now() + offset; };
  Date.UTC = Real.UTC;
  Date.parse = Real.parse;
  return Date;
})(Date, ${offset});
`;

/**
 * Give a browser profile its surroundings: the clock, and an answer for every address that
 * is not this machine.
 */
export async function surround(context: BrowserContext, options: VisitorOptions = {}): Promise<Net> {
  const net: Net = {
    api: createMockApi(API, mockPlayers(API)),
    sent: [],
    lichess: createMockLichess(LICHESS, lichessPlayers(), { refuse: !!options.refuseSignIn }),
    fonts: [],
    refused: [],
    uncaught: [],
    console: [],
    instead: options.instead ?? null,
    fail: null,
    before: null,
    latency: 0,
    most: {},
    throws: false,
  };
  const nth = new Map<string, number>();
  // Only Date is fixed in the page. Timers run as they do for a visitor.
  const now = options.now ?? FIXTURE_NOW;
  if (now !== 'real') {
    await context.clock.setFixedTime(now);
    // The workers' clocks start at the same time and move on from there: see `workerClock`.
    const shim = workerClock(now - Date.now());
    await context.route(WORKERS, async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: shim + (await response.text()) });
    });
  }
  context.on('weberror', (e) => net.uncaught.push(String(e.error())));
  // Time every search the engine makes: see `engineSearches`.
  await context.addInitScript(() => {
    const record = { searches: 0, slowest: 0 };
    (window as unknown as { __engineSearches: typeof record }).__engineSearches = record;
    const Real = window.Worker;
    window.Worker = class extends Real {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        if (!String(url).includes('stockfish')) return;
        let asked = 0;
        const post = this.postMessage.bind(this);
        this.postMessage = (message: unknown) => {
          if (String(message).startsWith('go')) asked = performance.now();
          post(message);
        };
        this.addEventListener('message', (e: MessageEvent) => {
          if (!String(e.data).startsWith('bestmove')) return;
          record.searches++;
          record.slowest = Math.max(record.slowest, performance.now() - asked);
        });
      }
    };
  });
  context.on('console', (m) => net.console.push(`${m.type()}: ${m.text()}`));

  /** Requests waiting for an answer, by host. */
  const waiting: Record<string, number> = {};
  /** Count a request to a site while it waits for its answer, and hold the answer `net.latency` ms. */
  const counted = async (request: Request, answer: () => Promise<void>): Promise<void> => {
    const url = new URL(request.url());
    const host = url.host;
    net.sent.push({
      host,
      method: request.method(),
      path: url.pathname + url.search,
      at: Date.now(),
      headers: request.headers(),
    });
    waiting[host] = (waiting[host] ?? 0) + 1;
    net.most[host] = Math.max(net.most[host] ?? 0, waiting[host]);
    try {
      if (net.latency) await hold(net.latency);
      await answer();
    } finally {
      waiting[host]--;
    }
  };

  await context.route(
    (url) => url.origin !== ORIGIN && url.protocol !== 'data:' && url.protocol !== 'blob:',
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === new URL(API).origin) {
        await counted(request, async () => {
          const n = (nth.get(url.pathname) ?? 0) + 1;
          nth.set(url.pathname, n);
          await net.before?.(url.pathname);
          const failure = net.fail?.(url.pathname, n);
          const other = failure === undefined ? net.instead?.(url.pathname, n) : undefined;
          if (failure !== undefined || other !== undefined) {
            net.api.log.push(url.pathname);
            if (failure === 'network') await route.abort('connectionreset');
            else if (failure === 'limit') await route.fulfill(LIMITED);
            else
              await route.fulfill({
                status: failure ?? 200,
                headers: {
                  'content-type': 'application/json; charset=utf-8',
                  'access-control-allow-origin': '*',
                },
                body: JSON.stringify(failure === undefined ? other : { code: 0, message: 'Error' }),
              });
            return;
          }
          const r = net.api(url.pathname, request.headers()['if-none-match']);
          if (r === 'network') await route.abort('connectionreset');
          else await route.fulfill({ status: r.status, headers: { ...r.headers }, body: r.body });
        });
      } else if (url.origin === LICHESS) {
        // A request with a header a page may not send without asking (Authorization, or the
        // form's Content-Type) is asked about first. Lichess answers such a question, and its
        // stand-in does not, so it is answered here, and is not a request to the site.
        if (request.method() === 'OPTIONS') {
          await route.fulfill({
            status: 204,
            headers: {
              'access-control-allow-origin': '*',
              'access-control-allow-headers': 'authorization, content-type, accept',
              'access-control-allow-methods': 'GET, POST, DELETE',
            },
          });
          return;
        }
        await counted(request, async () => {
          await net.before?.(url.pathname);
          const r = net.lichess({
            method: request.method() as 'GET' | 'POST' | 'DELETE',
            url: url.href,
            headers: request.headers(),
            body: request.postData() ?? undefined,
          });
          // A stream the stand-in cuts off ends where it cuts it, half way through a game: the
          // page reads what came, and knows it is not the end because the last line is not whole.
          if (r === 'network') await route.abort('connectionreset');
          else await route.fulfill({ status: r.status, headers: { ...r.headers }, body: r.body });
        });
      } else if (url.origin === 'https://fonts.googleapis.com') {
        net.fonts.push(url.href);
        await route.fulfill({
          status: 200,
          headers: { 'content-type': 'text/css; charset=utf-8', 'access-control-allow-origin': '*' },
          body: GOOGLE_CSS,
        });
      } else if (url.href in GOOGLE_FILES) {
        net.fonts.push(url.href);
        await route.fulfill({
          status: 200,
          headers: { 'content-type': 'font/woff2', 'access-control-allow-origin': '*' },
          body: font(GOOGLE_FILES[url.href]),
        });
      } else if (url.href === AVATAR) {
        await route.fulfill({ status: 200, headers: { 'content-type': 'image/svg+xml' }, body: AVATAR_SVG });
      } else {
        net.refused.push(url.href);
        await route.abort('blockedbyclient');
      }
    },
  );
  if (options.engine === 'stand-in')
    await context.route(/\/engine\/stockfish-18-lite-single\.js$/, (route) =>
      route.fulfill({
        status: 200,
        headers: { 'content-type': 'text/javascript; charset=utf-8' },
        body: FAKE_ENGINE,
      }),
    );
  return net;
}

interface Fixtures {
  /** A new visitor: a browser profile of their own, with one page open on nothing yet. */
  visitor: (options?: VisitorOptions) => Promise<Visitor>;
}

export const test = base.extend<Fixtures>({
  visitor: async ({ browser }, use) => {
    const visitors: Visitor[] = [];
    await use(async (options = {}) => {
      const context = await browser.newContext({
        ...LOOKS[options.look ?? 'desktop'],
        deviceScaleFactor: options.scale ?? 1,
        storageState: {
          cookies: [],
          origins: [
            {
              origin: ORIGIN,
              localStorage: Object.entries(options.stored ?? {}).map(([name, value]) => ({ name, value })),
            },
          ],
        },
      });
      const net = await surround(context, options);
      const v = { context, page: await context.newPage(), net };
      visitors.push(v);
      return v;
    });
    for (const v of visitors) await v.context.close();
    for (const v of visitors) {
      expect(v.net.refused, 'requests for somewhere other than this machine').toEqual([]);
      if (!v.net.throws) expect(v.net.uncaught, 'errors nothing caught').toEqual([]);
    }
  },
});

/**
 * The site's own files that a page fetches after the HTML: its script, its two workers, and the
 * career section's script and worker.
 */
export const PARTS = {
  script: /\/chess-insights\/assets\/index-[^/]*\.js$/,
  loader: /\/chess-insights\/assets\/loader\.worker-[^/]*\.js$/,
  sample: /\/chess-insights\/assets\/sample\.worker-[^/]*\.js$/,
  career: /\/chess-insights\/assets\/career-[^/]*\.js$/,
  careerWorker: /\/chess-insights\/assets\/career\.worker-[^/]*\.js$/,
} as const;

/**
 * Keep one of the site's own files from arriving, the first `times` times it is asked for.
 * "gone" answers that there is no such file, as a server does once a release has replaced it.
 * "dropped" breaks the connection. Gives back a count of how often the file was asked for.
 */
export async function lose(
  context: BrowserContext,
  file: RegExp,
  times: number,
  how: 'gone' | 'dropped' = 'gone',
): Promise<{ asked: number }> {
  const seen = { asked: 0 };
  await context.route(file, async (route) => {
    if (seen.asked++ >= times) await route.fallback();
    else if (how === 'gone')
      await route.fulfill({ status: 404, contentType: 'text/plain; charset=utf-8', body: 'Not found\n' });
    else await route.abort('connectionreset');
  });
  return seen;
}

/**
 * Wait until a page that was told to load a report has finished: the report is on the screen,
 * and on the new page the line above it, which says how far loading has got, has gone. The new
 * page draws a report after the first month and again as months arrive, and takes that line
 * away once every game is in. The old page drew one report, at the end, and has no such line.
 * Not for a report that stays on the screen while another lookup starts: there the old report
 * is up and the line not yet drawn.
 */
export async function reportDone(page: Page, timeout = 90_000): Promise<void> {
  await expect(page.locator('#report')).toBeVisible({ timeout });
  // The line above the report goes once every game is in. It is told by its own `hidden`, not by
  // whether it is drawn: a comparison with the old page keeps it out of the layout all along, and
  // the old page has none.
  await page.waitForFunction(() => document.getElementById('strip')?.hidden !== false, null, { timeout });
}

/** Open a report by its address and wait until it has finished loading. */
export async function openReport(page: Page, site: string, user: string, timeout = 90_000): Promise<void> {
  await page.goto(`${site}?u=${user}`);
  await reportDone(page, timeout);
}

/** The line above the new page's report, as a visitor reads it: its title, its line and its note. */
export async function stripText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const text = (id: string): string => {
      const el = document.getElementById(id);
      return !el || el.hidden ? '' : (el.textContent ?? '').trim();
    };
    return document.getElementById('strip')?.hidden
      ? ''
      : [text('strip-title'), text('strip-line'), text('strip-note')].filter(Boolean).join(' · ');
  });
}

/** Wait until nothing on the page is still arriving: fonts loaded, and two frames drawn since. */
export async function settled(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const frame = (): Promise<void> => new Promise((r) => requestAnimationFrame(() => r()));
    for (let quiet = 0; quiet < 2;) {
      await document.fonts.ready;
      await frame();
      await frame();
      quiet = document.fonts.status === 'loaded' ? quiet + 1 : 0;
    }
    await Promise.all(
      [...document.images]
        .filter((i) => !i.complete)
        .map((i) => new Promise((r) => (i.onload = i.onerror = r))),
    );
  });
}

/** Choose how many losses the engine checks and press the button. */
export async function startEngine(page: Page, losses: 5 | 10 | 20): Promise<void> {
  await page.locator('#eng-n').selectOption(String(losses));
  await page.locator('#eng-go').click();
}

/** Start the engine check and wait for its result. A check that brings none writes down what its card said. */
export async function runEngine(page: Page, losses: 5 | 10 | 20, timeout = 240_000): Promise<void> {
  await startEngine(page, losses);
  try {
    await expect(page.locator('#eng .eng-games')).toBeVisible({ timeout });
  } catch (e) {
    // The error says only that no result came. The card says where the check was: the engine
    // still loading, a game being analysed, or the page's own words for what went wrong.
    const card = await page
      .locator('#eng')
      .innerText({ timeout: 5_000 })
      .catch((why: unknown) => `could not be read (${String(why)})`);
    note(base.info(), 'engine card', card.replace(/\s+/g, ' ').trim());
    throw e;
  }
}

/** The database the new page keeps games in (src/data/store.ts), and the one the page before step 3 kept. */
export const DB = { now: 'chess-insights-2', before: 'chess-insights' } as const;

/**
 * Leave the new page's database as a newer release of the site leaves it: before any script of
 * a page runs, it is opened at the next version, which upgrades it. The worker that loads games
 * then asks for the version it knows, is refused, and keeps everything in memory (`openStore` in
 * src/data/store.ts). Every page of the visitor does the same as it opens, a reload included.
 */
export async function newerRelease(context: BrowserContext): Promise<void> {
  await context.addInitScript(
    ([name, version]) => {
      const rq = indexedDB.open(name, version);
      rq.onsuccess = () => rq.result.close();
    },
    [DB.now, DB_VERSION + 1] as const,
  );
}

/** The names of the IndexedDB databases the site has in this browser. */
export function databases(page: Page): Promise<string[]> {
  return page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name ?? '').sort());
}

/**
 * Every key and value in one store of one of the site's databases, as [key, value] pairs, in the
 * order of their keys. Empty when there is no such database: one that is not there is not made.
 * The page must be on the site, so that the databases are the site's.
 */
export function storeEntries(page: Page, db: string, store: string): Promise<[string, unknown][]> {
  return page.evaluate(
    async ([name, storeName]) => {
      if (!(await indexedDB.databases()).some((d) => d.name === name)) return [];
      return new Promise<[string, unknown][]>((res, rej) => {
        const rq = indexedDB.open(name);
        rq.onerror = () => rej(new Error(`${name} did not open.`));
        rq.onsuccess = () => {
          const d = rq.result;
          if (!d.objectStoreNames.contains(storeName)) {
            d.close();
            res([]);
            return;
          }
          const tx = d.transaction(storeName);
          const keys = tx.objectStore(storeName).getAllKeys();
          const values = tx.objectStore(storeName).getAll();
          tx.oncomplete = () => {
            d.close();
            // The site's keys are all text.
            res(keys.result.map((k, i) => [k as string, values.result[i]]));
          };
          tx.onerror = () => rej(new Error(`${name} could not be read.`));
        };
      });
    },
    [db, store] as const,
  );
}

/** The keys of every month a database holds: the new page's by default. */
export async function storedMonths(page: Page, db: string = DB.now): Promise<string[]> {
  return (await storeEntries(page, db, 'months')).map(([k]) => k);
}

/**
 * Put a value in one of the new page's stores in place of what is there, as any script on the
 * site's origin could. The database must be there already: the page makes it as it starts.
 */
export function putStored(page: Page, store: string, key: string, value: unknown): Promise<void> {
  return page.evaluate(
    ([name, storeName, k, v]) =>
      new Promise<void>((res, rej) => {
        const rq = indexedDB.open(name);
        rq.onerror = () => rej(new Error(`${name} did not open.`));
        rq.onsuccess = () => {
          const d = rq.result;
          const tx = d.transaction(storeName, 'readwrite');
          tx.objectStore(storeName).put(v, k);
          tx.oncomplete = () => {
            d.close();
            res();
          };
          tx.onerror = () => rej(new Error(`${name} could not be written.`));
        };
      }),
    [DB.now, store, key, value] as const,
  );
}

/** Put a measurement on the record: in the test's report, and in the run's output. */
export function note(info: TestInfo, type: string, description: string): void {
  info.annotations.push({ type, description });
  console.info(`  ${info.project.name} · ${info.title} · ${type}: ${description}`);
}

/** What each test has left of its allowance of pictures taken again (retake.ts). */
const allowances = new WeakMap<TestInfo, () => boolean>();

/** What each browser said of its GPU process before a test of this worker first took a picture in it. */
const gpuAtFirst = new WeakMap<Browser, Promise<string>>();

/**
 * Take a picture of `page` with `take`, and take it again, once, if the browser answers that
 * it had none to give: see retake.ts. `take` is the whole of the taking. A picture taken again
 * is put on the record with what may explain it, and on GitHub it is a warning on the run's
 * own page, so that nobody has to read a log to learn that it happened.
 */
export async function capture<T>(page: Page, take: () => Promise<T>): Promise<T> {
  const info = base.info();
  const allowed = allowances.get(info) ?? allowance();
  allowances.set(info, allowed);
  const browser = page.context().browser();
  const chromium = browser?.browserType().name() === 'chromium' ? browser : null;
  if (chromium) {
    // Read before the browser's first picture is asked for, so that it is the process the
    // browser had before any picture could cost it one. After that it is there already.
    if (!gpuAtFirst.has(chromium)) gpuAtFirst.set(chromium, gpuProcess(chromium));
    await gpuAtFirst.get(chromium);
  }
  return retake(take, {
    allowed,
    say: async (what) => {
      // Chromium refuses a picture when its GPU process dies while the picture is taken. So
      // the record says which process the browser has now and which it had to begin with, and
      // how many it has lost by its own count, with how each ended. Another number, with next
      // to no processor time, is a process that has just been started.
      const gpu = chromium
        ? ` The browser's GPU process: ${await gpuProcess(chromium)}. Before this browser took its first picture for this worker: ${await gpuAtFirst.get(chromium)}.`
        : '';
      // What might have stopped that process.
      const mb = (bytes: number): number => Math.round(bytes / 2 ** 20);
      const machine = ` The machine: load ${loadavg()[0].toFixed(1)}, ${mb(freemem())} of ${mb(totalmem())} MB free.`;
      const said = `${what}, at ${page.url()}.${gpu}${machine}`;
      note(info, 'picture taken again', said);
      if (process.env.GITHUB_ACTIONS) {
        const where = [info.project.name, ...info.titlePath].join(' › ');
        console.info(gitHubWarning('A picture was taken again', `${where}: ${said}`));
      }
    },
    // The one place where a test waits for a clock. It is the browser that needs the time.
    pause: (ms) => page.waitForTimeout(ms),
  });
}

/**
 * The months a database holds for one account, once there are as many as expected. The page
 * before step 3 handed each month to its cache as it arrived and did not wait for it to be
 * written, so its last one could land a moment after the report was on the screen. The new page
 * keeps each month before its report hears of it, so there the count is right at once.
 * `account` is the key the database files it under: "chess.com:<name>" in the new page's,
 * "<name>" in the old page's.
 */
export async function storedFor(
  page: Page,
  account: string,
  count: number,
  db: string = DB.now,
): Promise<string[]> {
  const mine = async (): Promise<string[]> =>
    (await storedMonths(page, db)).filter((k) => k.startsWith(`${account}|`));
  await expect.poll(async () => (await mine()).length).toBe(count);
  return mine();
}

/**
 * How many positions the engine has searched on this page, and how long the slowest took in ms.
 * The page asks for depth 12 and gives each position 400 ms at most. A search that ends
 * well inside that time ended because it reached the depth, and gives the same answer every
 * time. One that ran out of time gives whatever it had, which differs from run to run.
 */
export function engineSearches(page: Page): Promise<{ searches: number; slowest: number }> {
  return page.evaluate(
    () => (window as unknown as { __engineSearches: { searches: number; slowest: number } }).__engineSearches,
  );
}
