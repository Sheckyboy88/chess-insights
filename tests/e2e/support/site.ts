// What every end-to-end test stands on: visitors whose browsers can reach this machine and
// nothing else. chess.com, Google Fonts and the avatar host are answered here, from the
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
  type TestInfo,
} from '@playwright/test';
import { mockPlayers } from '../../../src/fixtures/dev-server.ts';
import { createMockApi, type MockApi } from '../../../src/fixtures/mock-api.ts';
import { FIXTURE_NOW, FIXTURES } from '../../../src/fixtures/standard.ts';
import { API, ORIGIN } from './address.ts';
import { FAKE_ENGINE } from './fake-engine.ts';
import { allowance, gitHubWarning, retake } from './retake.ts';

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

export interface Net {
  /** The stand-in for api.chess.com. `api.log` lists every path asked for, in order. */
  api: MockApi;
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
   * Hold back the answer to a request for the API until the promise this gives is kept. A real
   * network answers four requests in an order of its own, and with this a test chooses the
   * order. A test may set this at any time.
   */
  before: ((path: string) => Promise<void> | undefined) | null;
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
}

export interface Visitor {
  context: BrowserContext;
  page: Page;
  net: Net;
}

/**
 * Give a browser profile its surroundings: the clock, and an answer for every address that
 * is not this machine.
 */
export async function surround(context: BrowserContext, options: VisitorOptions = {}): Promise<Net> {
  const net: Net = {
    api: createMockApi(API, mockPlayers(API)),
    fonts: [],
    refused: [],
    uncaught: [],
    console: [],
    instead: options.instead ?? null,
    before: null,
    throws: false,
  };
  const nth = new Map<string, number>();
  // Only Date is fixed. Timers run as they do for a visitor. A worker keeps the real clock, and
  // the loader takes the time from the page for that reason.
  const now = options.now ?? FIXTURE_NOW;
  if (now !== 'real') await context.clock.setFixedTime(now);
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

  await context.route(
    (url) => url.origin !== ORIGIN && url.protocol !== 'data:' && url.protocol !== 'blob:',
    async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      if (url.origin === new URL(API).origin) {
        const n = (nth.get(url.pathname) ?? 0) + 1;
        nth.set(url.pathname, n);
        await net.before?.(url.pathname);
        const other = net.instead?.(url.pathname, n);
        if (other !== undefined) {
          net.api.log.push(url.pathname);
          await route.fulfill({
            status: 200,
            headers: {
              'content-type': 'application/json; charset=utf-8',
              'access-control-allow-origin': '*',
            },
            body: JSON.stringify(other),
          });
          return;
        }
        const r = net.api(url.pathname, request.headers()['if-none-match']);
        if (r === 'network') await route.abort('connectionreset');
        else await route.fulfill({ status: r.status, headers: { ...r.headers }, body: r.body });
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

/** The site's own files that a page fetches after the HTML: its script and its two workers. */
export const PARTS = {
  script: /\/chess-insights\/assets\/index-[^/]*\.js$/,
  loader: /\/chess-insights\/assets\/loader\.worker-[^/]*\.js$/,
  sample: /\/chess-insights\/assets\/sample\.worker-[^/]*\.js$/,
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

/** Open a report by its address and wait until it is on the screen. */
export async function openReport(page: Page, site: string, user: string, timeout = 90_000): Promise<void> {
  await page.goto(`${site}?u=${user}`);
  await expect(page.locator('#report')).toBeVisible({ timeout });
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

/** Start the engine check and wait for its result. */
export async function runEngine(page: Page, losses: 5 | 10 | 20, timeout = 240_000): Promise<void> {
  await startEngine(page, losses);
  await expect(page.locator('#eng .eng-games')).toBeVisible({ timeout });
}

/**
 * Put something else in the browser's cache in place of a month the page stored there.
 * The page must be on the site, so that the cache is the site's.
 */
export function spoilCache(page: Page, key: string, value: unknown): Promise<void> {
  return page.evaluate(
    ([k, v]) =>
      new Promise<void>((res, rej) => {
        const rq = indexedDB.open('chess-insights', 1);
        rq.onerror = () => rej(new Error('The cache did not open.'));
        rq.onsuccess = () => {
          const db = rq.result;
          const tx = db.transaction('months', 'readwrite');
          tx.objectStore('months').put(v, k);
          tx.oncomplete = () => {
            db.close();
            res();
          };
          tx.onerror = () => rej(new Error('The cache could not be written.'));
        };
      }),
    [key, value] as const,
  );
}

/** The keys of every month the browser's cache holds for the site. */
export function cachedMonths(page: Page): Promise<string[]> {
  return page.evaluate(
    () =>
      new Promise<string[]>((res, rej) => {
        const rq = indexedDB.open('chess-insights', 1);
        rq.onupgradeneeded = () => rq.result.createObjectStore('months');
        rq.onerror = () => rej(new Error('The cache did not open.'));
        rq.onsuccess = () => {
          const db = rq.result;
          const all = db.transaction('months').objectStore('months').getAllKeys();
          all.onsuccess = () => {
            db.close();
            res(all.result.map(String));
          };
          all.onerror = () => rej(new Error('The cache could not be read.'));
        };
      }),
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
 * How Chromium counts the ways a GPU process ended (its GPU.GPUProcessTerminationStatus2). Two
 * were seen on 14 December 2026: 2 for a process killed from outside, which is what a machine
 * short of memory does, and 3 for one that stopped itself, as it does for a page too tall. For
 * those it also counts an exit code (GPU.GPUProcessExitCode), which was the signal's number.
 */
const ENDINGS: Record<number, string> = { 2: 'killed from outside', 3: 'crashed' };

/**
 * The browser's GPU process as the browser reports it: its process number and processor time,
 * and the browser's own count of the GPU processes it has lost, with how each ended. A browser
 * in trouble may not answer, and a picture is not kept waiting for it: this never fails, and
 * gives up after two seconds.
 */
async function gpuProcess(browser: Browser): Promise<string> {
  const firstLine = (e: unknown): string => (e instanceof Error ? e.message.split('\n')[0] : String(e));
  const ask = async (): Promise<string> => {
    const cdp = await browser.newBrowserCDPSession();
    try {
      const { processInfo } = await cdp.send('SystemInfo.getProcessInfo');
      const found = processInfo
        .filter((p) => p.type === 'GPU')
        .map((p) => `process ${p.id} with ${p.cpuTime.toFixed(2)} s of processor time`);
      const lost = await cdp.send('Browser.getHistograms', { query: 'GPU.GPUProcess' }).then(
        ({ histograms }) => {
          const counts = (name: string): { low: number; count: number }[] =>
            histograms.find((h) => h.name === name)?.buckets ?? [];
          const ended = counts('GPU.GPUProcessTerminationStatus2');
          const total = ended.reduce((n, b) => n + b.count, 0);
          if (!total) return 'none';
          const how = ended.map((b) => `${ENDINGS[b.low] ?? `status ${b.low}`}: ${b.count}`);
          const codes = counts('GPU.GPUProcessExitCode').map((b) => `exit code ${b.low}: ${b.count}`);
          return `${total} (${[...how, ...codes].join('; ')})`;
        },
        (e: unknown) => `not learned (${firstLine(e)})`,
      );
      return `${found.length ? found.join(', ') : 'none'}; lost so far: ${lost}`;
    } finally {
      await cdp.detach().catch(() => undefined);
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const answer = await Promise.race([
    ask().catch((e: unknown) => `not learned (${firstLine(e)})`),
    new Promise<string>((done) => {
      timer = setTimeout(() => done('not learned in two seconds'), 2_000);
    }),
  ]);
  clearTimeout(timer);
  return answer;
}

/**
 * The months the cache holds for a player, once there are as many as expected. A page hands
 * each month to the cache as it arrives and does not wait for it to be written, so the last
 * one can land a moment after the report is on the screen. (A visitor who leaves in that
 * moment downloads that month again next time. That was so before step 2 as well.)
 */
export async function storedFor(page: Page, user: string, count: number): Promise<string[]> {
  const mine = async (): Promise<string[]> =>
    (await cachedMonths(page)).filter((k) => k.startsWith(`${user}|`));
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
