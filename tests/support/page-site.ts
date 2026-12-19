// The page as a visitor's browser runs it, in one process: index.html as the build fills it in,
// the lines the build writes into it (src/boot.ts), the app (src/ui/app.ts), and on the other
// side of each worker connection the worker's own code (src/worker/host.ts), set up as
// src/worker/loader.worker.ts and src/worker/sample.worker.ts set it up. Messages are copied
// as postMessage copies them, and each arrives in a turn of its own.
//
// chess.com is the mock API of the development server (src/fixtures/dev-server.ts), answering
// on the test's clock. The database is fake-indexeddb, kept in a profile from
// tests/support/browser.ts, so that what a page leaves behind can be read. The engine is the
// fake one from the same file. Nothing leaves the process, and no real time passes.
//
// The career section is left out unless a test asks for it (`career`): its code then comes as the
// app fetches it, and its worker runs the worker's own code (src/ui/career/work.ts) on the test's
// clock, as the two loading workers do.
//
// tests/support/twin.ts runs the page as it is beside the page as it was before step 2, and
// compares the two. This runs the page as it is, alone.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM, VirtualConsole, type DOMWindow } from 'jsdom';
import {
  CHESS_COM_POLICY,
  createClient,
  leaseTurn,
  LICHESS_POLICY,
  makeSleep,
  type Answer,
  type Fetch,
} from '../../src/data/client.ts';
import { LICHESS } from '../../src/data/lichess.ts';
import type { FromWorker, ToWorker } from '../../src/data/protocol.ts';
import { DB_NAME, lazyStore, memoryStore, openStore } from '../../src/data/store.ts';
import { createEngine, ENGINE_FILE } from '../../src/engine/engine.ts';
import { mockPlayers } from '../../src/fixtures/dev-server.ts';
import { createMockApi } from '../../src/fixtures/mock-api.ts';
import { hashSeed } from '../../src/fixtures/prng.ts';
import { answerOf, SAMPLE_API, sampleFetch } from '../../src/fixtures/sample.ts';
import { FIXTURE_NOW } from '../../src/fixtures/standard.ts';
import { startApp, type AppEnv } from '../../src/ui/app.ts';
import * as careerCode from '../../src/ui/career/career.ts';
import type { FromCareer, ToCareer } from '../../src/ui/career/protocol.ts';
import { careerWork } from '../../src/ui/career/work.ts';
import { boot } from '../../src/ui/first-paint.ts';
import { connect, type Connect, type WorkerLike } from '../../src/worker/connect.ts';
import { createHost, type HostEnv } from '../../src/worker/host.ts';
import { fillPage } from '../../tools/page.ts';
import {
  EngineRoom,
  idbGlobals,
  instrument,
  newProfile,
  openClipboard,
  openStorage,
  type ClipboardMode,
  type EngineMode,
  type Profile,
} from './browser.ts';
import { VirtualClock } from './clock.ts';

export const SITE = 'https://sheckyboy88.github.io/chess-insights/';
/** chess.com's API, where the mock answers. */
export const API = 'https://api.chess.com/pub';
const PAGE = fillPage(readFileSync(fileURLToPath(new URL('../../index.html', import.meta.url)), 'utf8'), '');

export interface Visit {
  /** The address the page is opened at. */
  url?: string;
  /** The visitor's clock when the page opens, in milliseconds. */
  now?: number;
  engine?: EngineMode;
  clipboard?: ClipboardMode;
  /** The first time the sample report is built, nothing it asks for arrives. */
  sample?: 'fails-first';
  /** A worker whose file does not arrive the first `times` times it is started. */
  workerMissing?: { which: 'loader' | 'sample'; times: number };
  /** A worker that stops on an error the first time it is asked this, in place of answering. */
  workerFails?: { which: 'loader' | 'sample'; on: ToWorker['type'] };
  /** The app's script has not arrived when the page opens: the test says what becomes of it. */
  script?: 'late';
  /**
   * The career section: its code, fetched by the app, and its worker. With 'missing-once' the code
   * does not arrive the first time it is fetched. Left out, the page has no career section.
   */
  career?: 'on' | 'missing-once';
}

export interface Page {
  window: DOMWindow;
  doc: Document;
  clock: VirtualClock;
  profile: Profile;
  /** Every request the page made, with when it was made. */
  requests: { at: number; url: string }[];
  /** What the app logged. */
  logs: string[];
  /** Errors that nothing caught, by kind. */
  errors: string[];
  /** What the page put on the clipboard. */
  copied: string[];
  engine: EngineRoom;
  /**
   * What the status area and the line above the report said, each time either changed, in
   * order: what a visitor saw. An entry is '' while both are hidden.
   */
  seen: string[];
  /** The body as the lines in the page left it, before the app started. */
  firstPaint: string;
  /** Opened with `script: 'late'`: the app's script arrives now, and the page finishes loading. */
  arrive?: () => void;
  /** Opened with `script: 'late'`: the script never arrives, and the page finishes loading without it. */
  scriptFails?: () => void;
  /** How many times the app fetched the career section's code, and what its worker was asked. */
  career: { fetched: number; asked: ToCareer[] };
}

const kindOf = (e: unknown): string =>
  (e as { name?: string } | null)?.name ?? (e === null ? 'null' : typeof e);

const aborted = (): DOMException => new DOMException('The operation was aborted.', 'AbortError');

/** The status area and the line above the report, as a visitor reads them. */
export function view(doc: Document): string {
  const status = doc.getElementById('status')!;
  const strip = doc.getElementById('strip')!;
  const parts: string[] = [];
  if (!status.hidden) parts.push(`status: ${status.textContent ?? ''}`);
  if (!strip.hidden) {
    const text = (id: string): string => {
      const el = doc.getElementById(id)!;
      return el.hidden ? '' : (el.textContent ?? '');
    };
    parts.push(
      `strip: ${[text('strip-title'), text('strip-line'), text('strip-note')].filter(Boolean).join(' · ')}`,
    );
  }
  return parts.join(' | ');
}

/** Open the page. */
export function openPage(v: Visit = {}, profile: Profile = newProfile()): Page {
  const clock = new VirtualClock(v.now ?? FIXTURE_NOW);
  const errors: string[] = [];
  const logs: string[] = [];
  const copied: string[] = [];
  const requests: { at: number; url: string }[] = [];
  const vc = new VirtualConsole();
  // An error thrown by a script or an event handler, which a browser would print and carry on.
  vc.on('jsdomError', (e: Error & { cause?: unknown; detail?: unknown }) => {
    errors.push(kindOf(e.cause ?? e.detail ?? e));
  });
  const { window } = new JSDOM(PAGE, { url: v.url ?? SITE, virtualConsole: vc });
  const doc = window.document;
  instrument(window, clock, { body: 0, chart: 0 }, []);
  openClipboard(window, v.clipboard ?? 'missing', copied);
  openStorage(window, profile);
  const engine = new EngineRoom(clock, v.engine ?? 'ok');
  const timers = { setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout };
  const sleep = makeSleep(timers);

  // chess.com, as the mock answers it, after 20 to 80 ms fixed by the address and the attempt.
  const mock = createMockApi(API, mockPlayers(API));
  const attempts = new Map<string, number>();
  const network: Fetch = (url, init) => {
    requests.push({ at: clock.time, url });
    const attempt = (attempts.get(url) ?? 0) + 1;
    attempts.set(url, attempt);
    return new Promise<Answer>((res, rej) => {
      if (init.signal.aborted) return rej(aborted());
      const answer = url.startsWith(API + '/') ? mock(new URL(url).pathname) : 'network';
      const onAbort = (): void => {
        clock.clearTimeout(timer);
        rej(aborted());
      };
      const timer = clock.setTimeout(
        () => {
          init.signal.removeEventListener('abort', onAbort);
          if (answer === 'network') rej(new TypeError('Failed to fetch'));
          else res(answerOf(answer));
        },
        20 + (hashSeed(`${url}#${attempt}`) % 61),
      );
      init.signal.addEventListener('abort', onAbort, { once: true });
    });
  };

  const started = { loader: 0, sample: 0 };
  const failed = { loader: 0, sample: 0 };
  /** A worker: the host on one side, the site's own connection on the other. */
  const worker = (
    which: 'loader' | 'sample',
    host: (post: (m: FromWorker) => void) => (m: ToWorker) => void,
    ready: FromWorker,
  ): Connect =>
    connect(() => {
      let alive = true;
      let handle: ((m: ToWorker) => void) | null = null;
      const w: WorkerLike = {
        onmessage: null,
        onerror: null,
        terminate: () => {
          alive = false;
        },
        postMessage: (m) => {
          const copy = structuredClone(m);
          clock.setTimeout(() => {
            if (!alive || !handle) return;
            if (v.workerFails?.which === which && m.type === v.workerFails.on && !failed[which]++)
              w.onerror?.({ message: 'Uncaught RangeError: Out of memory' });
            else handle(copy);
          }, 0);
        },
      };
      const post = (m: FromWorker): void => {
        const copy = structuredClone(m);
        clock.setTimeout(() => {
          if (alive) w.onmessage?.({ data: copy });
        }, 0);
      };
      // A worker whose file does not arrive runs nothing, and the browser says so with an
      // event that carries no words.
      if (v.workerMissing?.which === which && started[which]++ < v.workerMissing.times)
        clock.setTimeout(() => w.onerror?.({}), 0);
      else {
        handle = host(post);
        post(ready);
      }
      return w;
    });

  // src/worker/loader.worker.ts: one store and one environment for the worker's life.
  const loaderHost = (post: (m: FromWorker) => void): ((m: ToWorker) => void) => {
    const store = lazyStore(openStore(idbGlobals(profile)));
    const env: HostEnv = {
      store,
      client: createClient({
        fetch: network,
        sleep,
        policy: (host) => (host === 'lichess.org' ? LICHESS_POLICY : CHESS_COM_POLICY),
        // The site's own server answers.
        probe: () => Promise.resolve(true),
        turn: leaseTurn(store, 'this-tab', clock.now, sleep),
      }),
      now: clock.now,
      sleep,
      ...timers,
      chessCom: API,
      lichess: LICHESS,
      read: (file, start, end) => file.slice(start, end).arrayBuffer(),
    };
    return createHost(() => env, post);
  };
  // src/worker/sample.worker.ts: a new environment for each sample it writes.
  let samples = 0;
  const sampleHost = (post: (m: FromWorker) => void): ((m: ToWorker) => void) =>
    createHost(
      (now): HostEnv => ({
        store: memoryStore(),
        client: createClient({
          fetch:
            v.sample === 'fails-first' && !samples++
              ? (_url, init) =>
                  new Promise<Answer>((_res, rej) => {
                    if (init.signal.aborted) return rej(aborted());
                    clock.setTimeout(() => rej(new TypeError('Failed to fetch')), 0);
                  })
              : sampleFetch(SAMPLE_API, now, (fn) => clock.setTimeout(fn, 0)),
          sleep,
          policy: () => CHESS_COM_POLICY,
        }),
        now: clock.now,
        sleep,
        ...timers,
        chessCom: SAMPLE_API,
        lichess: LICHESS,
        read: () => Promise.reject(new Error('The sample reads no files.')),
        sample: true,
      }),
      post,
    );

  // The career section's code, already loaded, as a fetch that keeps its promise at once. Its
  // worker answers a turn after it is asked, on the test's clock, with a copy as postMessage makes.
  const career = { fetched: 0, asked: [] as ToCareer[] };
  const careerWorker = (): WorkerLike<ToCareer, FromCareer> => {
    const work = careerWork((t) => -new Date(t * 1000).getTimezoneOffset());
    let alive = true;
    const w: WorkerLike<ToCareer, FromCareer> = {
      onmessage: null,
      onerror: null,
      terminate: () => {
        alive = false;
      },
      postMessage: (m) => {
        career.asked.push(m);
        const copy = structuredClone(m);
        clock.setTimeout(() => {
          if (!alive) return;
          const said = structuredClone(work(copy));
          clock.setTimeout(() => alive && w.onmessage?.({ data: said }), 0);
        }, 0);
      },
    };
    clock.setTimeout(() => alive && w.onmessage?.({ data: { type: 'ready' } }), 0);
    return w;
  };

  const env: AppEnv = {
    doc,
    location: window.location,
    history: window.history,
    storage: () => window.localStorage,
    session: () => window.sessionStorage,
    clipboard: () => window.navigator.clipboard,
    crypto: () => {
      throw new Error('These tests do not sign in with Lichess.');
    },
    navigate: () => {
      throw new Error('These tests go nowhere.');
    },
    lichess: LICHESS,
    now: clock.now,
    setTimeout: clock.setTimeout,
    onResize: () => undefined,
    log: (line) => logs.push(line),
    loader: worker('loader', loaderHost, { type: 'ready', tab: 'this-tab' }),
    sampleLoader: worker('sample', sampleHost, { type: 'ready' }),
    engine: createEngine({
      make: () => engine.make(new window.URL(ENGINE_FILE, window.location.href)),
      ...timers,
    }),
    onHide: () => undefined,
    onStorage: () => undefined,
    ...(v.career && {
      career: () =>
        career.fetched++ === 0 && v.career === 'missing-once'
          ? Promise.reject(new TypeError('Failed to fetch dynamically imported module'))
          : Promise.resolve(careerCode),
      careerWorker,
    }),
  };

  // What a visitor sees, each time it changes.
  const seen: string[] = [];
  const note = (): void => {
    const now = view(doc);
    if (seen[seen.length - 1] !== now) seen.push(now);
  };
  const watch = new window.MutationObserver(note);
  for (const id of ['status', 'strip'])
    watch.observe(doc.getElementById(id)!, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });

  // src/boot.ts, which the build writes into the page. A browser carries on if it throws.
  // The window's "load" event is the test's to send: a browser sends it once the app's script
  // has run or has failed to arrive.
  const onLoad: (() => void)[] = [];
  const loaded = (): void => onLoad.forEach((f) => f());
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
    // The app below meets the same trouble and reports it.
  }
  const page: Page = {
    window,
    doc,
    clock,
    profile,
    requests,
    logs,
    errors,
    copied,
    engine,
    seen,
    firstPaint: doc.body.innerHTML,
    career,
  };
  // src/main.ts. A script that throws stops there, and the page stays as it is. Either way
  // the page has then finished loading.
  const arrive = (): void => {
    try {
      startApp(env);
    } catch (e) {
      errors.push(kindOf(e));
    }
    loaded();
  };
  if (v.script === 'late') {
    page.arrive = arrive;
    page.scriptFails = loaded;
  } else arrive();
  return page;
}

/** Open the page and let everything it starts finish. */
export async function loadedPage(v: Visit = {}, profile: Profile = newProfile()): Promise<Page> {
  const page = openPage(v, profile);
  await page.clock.runAll();
  return page;
}

// ---------- reading a page ----------

export const text = (p: Page, selector: string): string => p.doc.querySelector(selector)?.textContent ?? '';
export const html = (p: Page, selector: string): string => p.doc.querySelector(selector)?.innerHTML ?? '';
/** The status area's text, or '' when it is hidden. */
export const status = (p: Page): string => {
  const el = p.doc.getElementById('status')!;
  return el.hidden ? '' : (el.textContent ?? '');
};
/** Whether the report is showing. */
export const reportShowing = (p: Page): boolean => !p.doc.getElementById('report')!.hidden;
/** localStorage, as key and value, in key order. */
export const stored = (p: Page): [string, string][] => {
  const ls = p.window.localStorage;
  return Array.from({ length: ls.length }, (_, i): [string, string] => [
    ls.key(i)!,
    ls.getItem(ls.key(i)!)!,
  ]).sort();
};

const done = <T>(rq: IDBRequest<T>): Promise<T> =>
  new Promise((res, rej) => {
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error ?? new Error('The database request failed.'));
  });

/**
 * The keys of everything the site keeps in a profile's database, by store, or null when the
 * site has opened no database there.
 */
export async function database(p: Profile): Promise<Record<string, string[]> | null> {
  const all = await p.idb.databases();
  if (!all.some((d) => d.name === DB_NAME)) return null;
  const db = await done(p.idb.open(DB_NAME));
  try {
    const out: Record<string, string[]> = {};
    for (const name of [...db.objectStoreNames].sort())
      out[name] = (await done(db.transaction(name).objectStore(name).getAllKeys())).map(String);
    return out;
  } finally {
    db.close();
  }
}

// ---------- doing things to a page ----------

const find = <T extends Element>(p: Page, selector: string): T => {
  const el = p.doc.querySelector<T>(selector);
  if (!el) throw new Error(`The page has nothing that matches ${selector}.`);
  return el;
};

/** What a visitor can do. Each takes the page to do it on. */
export const ui = {
  /** Type into the username box and press the button. */
  submit: (p: Page, typed: string): void => {
    find<HTMLInputElement>(p, '#user').value = typed;
    find<HTMLButtonElement>(p, '#go button').click();
  },
  click: (p: Page, selector: string): void => find<HTMLElement>(p, selector).click(),
  /** Pick a value in a select. */
  choose: (p: Page, selector: string, value: string): void => {
    const el = find<HTMLSelectElement>(p, selector);
    el.value = value;
    el.dispatchEvent(new p.window.Event('change', { bubbles: true }));
  },
  check: (p: Page, selector: string, on: boolean): void => {
    const el = find<HTMLInputElement>(p, selector);
    el.checked = on;
    el.dispatchEvent(new p.window.Event('change', { bubbles: true }));
  },
};

/** Do something on the page and let everything it starts finish. */
export async function act(p: Page, f: (p: Page) => void): Promise<void> {
  f(p);
  await p.clock.runAll();
}
