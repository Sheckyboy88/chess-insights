// The old page and the new one, side by side.
//
// The old page is tests/legacy/index.html, run as it is: jsdom parses it and runs its two
// scripts. The new page is index.html with src/ui/app.ts started on it, and on the other side of
// each worker connection the worker's own code (src/worker/host.ts), set up as
// src/worker/loader.worker.ts and src/worker/sample.worker.ts set it up. Each page has a browser
// of its own made from tests/support/browser.ts, and a clock of its own. A test does the same
// thing to both and moves both clocks on together.
//
// Step 3 rebuilt how games get in, on purpose, so the two pages no longer agree while games load.
// The old page asked for every month four at a time and drew the report once, at the end. The
// new page asks one request at a time, draws a first report after the first month and again as
// months arrive, says how far it has got in a line above the report, and keeps what it loads in a
// database of its own. What a visitor sees once loading is over is meant to be the same, and so is
// everything done to a report on the screen. So the two are compared whenever neither page is in
// the middle of a lookup or of an engine check: at the end of every `finish`, after every `act`,
// and at every moment of a `wait` at which neither is busy. What is compared, and what is left
// out and why, is set out below, at `compare`.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM, VirtualConsole, type DOMWindow } from 'jsdom';
import { expect } from 'vitest';
import {
  CHESS_COM_POLICY,
  createClient,
  leaseTurn,
  LICHESS_POLICY,
  makeSleep,
} from '../../src/data/client.ts';
import { LICHESS } from '../../src/data/lichess.ts';
import type { FromWorker, ToWorker } from '../../src/data/protocol.ts';
import { lazyStore, memoryStore, openStore, type IdbEnv } from '../../src/data/store.ts';
import { createEngine, ENGINE_FILE } from '../../src/engine/engine.ts';
import { mockPlayers } from '../../src/fixtures/dev-server.ts';
import { createMockApi, type MockPlayer } from '../../src/fixtures/mock-api.ts';
import { SAMPLE_API, sampleFetch } from '../../src/fixtures/sample.ts';
import { FIXTURE_NOW } from '../../src/fixtures/standard.ts';
import { startApp, type AppEnv } from '../../src/ui/app.ts';
import { boot } from '../../src/ui/first-paint.ts';
import { connect, type Connect, type WorkerLike } from '../../src/worker/connect.ts';
import { createHost, type HostEnv } from '../../src/worker/host.ts';
import { fillPage } from '../../tools/page.ts';
import { API } from './archives.ts';
import {
  closeStorage,
  EngineRoom,
  idbGlobals,
  instrument,
  Network,
  newProfile,
  openClipboard,
  openStorage,
  type ClipboardMode,
  type EngineMode,
  type NetOptions,
  type Profile,
  type Screen,
  type Write,
} from './browser.ts';
import { settle, VirtualClock } from './clock.ts';
import { legacyHtml } from './legacy.ts';

export const SITE = 'https://sheckyboy88.github.io/chess-insights/';
const PAGE_PATH = fileURLToPath(new URL('../../index.html', import.meta.url));
/** The name the new page's loader worker gives itself among the browser's tabs. One for every visit, as one tab. */
const TAB = 'this-tab';

export interface Visit {
  /** The address the page is opened at. */
  url?: string;
  /** The visitor's clock when the page opens, in milliseconds. */
  now?: number;
  /** The accounts the API knows. Each page gets a mock of its own, so each counts its own requests. */
  players?: () => MockPlayer[];
  net?: Omit<NetOptions, 'mock'>;
  engine?: EngineMode;
  clipboard?: ClipboardMode;
  screen?: Screen;
}

export interface Side {
  kind: 'old' | 'new';
  window: DOMWindow;
  doc: Document;
  clock: VirtualClock;
  /** Every request the page made, and when. The two pages ask in different orders on purpose, so this is not compared. */
  net: Network;
  engine: EngineRoom;
  profile: Profile;
  screen: Screen;
  /** Every write to the parts of the page that change, in order. Not compared: see `compare`. */
  writes: Write[];
  /** What the page logged. */
  logs: string[];
  /** Errors that nothing caught, by kind. */
  errors: string[];
  /** What the page put on the clipboard. */
  copied: string[];
  /**
   * The new page only: how it looked after the few lines the build writes into the HTML
   * had run and before the app started. A visitor on a slow connection sees this first.
   */
  firstPaint?: Snapshot;
  /** Tell the page its width may have changed. */
  resized(): void;
  /** Close the tab: storage goes back to the profile. */
  leave(): void;
}

const kindOf = (e: unknown): string =>
  (e as { name?: string } | null)?.name ?? (e === null ? 'null' : typeof e);

interface Opened {
  clock: VirtualClock;
  net: Network;
  engine: EngineRoom;
  screen: Screen;
  writes: Write[];
  logs: string[];
  errors: string[];
  copied: string[];
  console: VirtualConsole;
}

function open(v: Visit): Opened {
  const clock = new VirtualClock(v.now ?? FIXTURE_NOW);
  const errors: string[] = [];
  const logs: string[] = [];
  const vc = new VirtualConsole();
  // An error thrown by a script or an event handler, which a browser would print and carry on.
  vc.on('jsdomError', (e: Error & { cause?: unknown; detail?: unknown }) => {
    errors.push(kindOf(e.cause ?? e.detail ?? e));
  });
  for (const level of ['log', 'info', 'warn', 'error'] as const)
    vc.on(level, (...args: unknown[]) => logs.push(`${level}: ${args.map(String).join(' ')}`));
  return {
    clock,
    net: new Network(
      clock,
      { ...v.net, mock: createMockApi(API, (v.players ?? (() => mockPlayers(API)))()) },
      API,
      SITE,
    ),
    engine: new EngineRoom(clock, v.engine ?? 'ok'),
    screen: { ...(v.screen ?? { body: 0, chart: 0 }) },
    writes: [],
    logs,
    errors,
    copied: [],
    console: vc,
  };
}

/** The frozen page, with its own scripts running. */
export function openOld(v: Visit, profile: Profile): Side {
  const o = open(v);
  const { clock } = o;
  const resizers: (() => void)[] = [];
  const dom = new JSDOM(legacyHtml(), {
    url: v.url ?? SITE,
    runScripts: 'dangerously',
    virtualConsole: o.console,
    beforeParse(window) {
      const w = window as unknown as Record<string, unknown>;
      instrument(window, clock, o.screen, o.writes);
      // The clock. The class is made inside the page, so that its dates are the page's own.
      w.__now = clock.now;
      window.eval(
        `(() => { const now = window.__now; const Real = Date;
          class ClockDate extends Real {
            constructor(...a) { if (a.length) super(...a); else super(now()); }
            static now() { return now(); }
          }
          window.Date = ClockDate; delete window.__now; })()`,
      );
      w.setTimeout = (fn: () => void, ms?: number) => clock.setTimeout(fn, ms);
      w.clearTimeout = (id: unknown) => clock.clearTimeout(id);
      w.fetch = o.net.fetch;
      if (profile.trouble.indexedDB !== 'missing') {
        const g = idbGlobals(profile);
        w.indexedDB = g.indexedDB;
        w.IDBKeyRange = g.IDBKeyRange;
      }
      w.ResizeObserver = class {
        private cb: (entries: unknown[], self: unknown) => void;
        constructor(cb: (entries: unknown[], self: unknown) => void) {
          this.cb = cb;
        }
        observe(): void {
          resizers.push(() => this.cb([], this));
        }
        unobserve(): void {
          // Nothing to stop.
        }
        disconnect(): void {
          // Nothing to stop.
        }
      };
      w.Worker = function (address: unknown) {
        return o.engine.make(address);
      };
      // The old page starts its second copy of the engine from a blob address.
      (window.URL as unknown as { createObjectURL: () => string }).createObjectURL = () =>
        `blob:${window.location.origin}/engine-from-a-cdn`;
      openClipboard(window, v.clipboard ?? 'missing', o.copied);
      openStorage(window, profile);
    },
  });
  const window = dom.window;
  return {
    kind: 'old',
    window,
    doc: window.document,
    ...o,
    profile,
    resized: () => resizers.forEach((f) => f()),
    leave: () => {
      closeStorage(window, profile);
      window.close();
    },
  };
}

/**
 * The new page: index.html as the build fills it in, the lines the build writes into it
 * (src/boot.ts), and the app (src/main.ts) started on it.
 */
export function openNew(v: Visit, profile: Profile): Side {
  const o = open(v);
  const { clock } = o;
  // The few lines the build inlines are left out here and run below, as the same function call.
  const dom = new JSDOM(fillPage(readFileSync(PAGE_PATH, 'utf8'), ''), {
    url: v.url ?? SITE,
    virtualConsole: o.console,
  });
  const window = dom.window;
  const doc = window.document;
  instrument(window, clock, o.screen, o.writes);
  openClipboard(window, v.clipboard ?? 'missing', o.copied);
  openStorage(window, profile);

  const timers = { setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout };
  const sleep = makeSleep(timers);
  // What a worker is to the page: messages are copied as postMessage copies them, and each
  // arrives in a turn of its own. The page's side of it is the site's own code
  // (src/worker/connect.ts), which holds what it sends until the worker says it is ready.
  const worker = (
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
            if (alive && handle) handle(copy);
          }, 0);
        },
      };
      const post = (m: FromWorker): void => {
        const copy = structuredClone(m);
        clock.setTimeout(() => {
          if (alive) w.onmessage?.({ data: copy });
        }, 0);
      };
      handle = host(post);
      post(ready);
      return w;
    });

  // src/worker/loader.worker.ts: one store and one set of surroundings for the worker's life.
  // chess.com is answered by this page's network, which answers as the old page's does.
  const loaderHost = (post: (m: FromWorker) => void): ((m: ToWorker) => void) => {
    // A worker in a browser with no IndexedDB finds none there, and the store keeps everything in memory.
    const store = lazyStore(
      openStore(profile.trouble.indexedDB === 'missing' ? ({} as IdbEnv) : idbGlobals(profile)),
    );
    const env: HostEnv = {
      store,
      client: createClient({
        fetch: o.net.clientFetch,
        sleep,
        policy: (host) => (host === 'lichess.org' ? LICHESS_POLICY : CHESS_COM_POLICY),
        // Did the site's own server answer? The worker asks at its own address, through the
        // visit's network, which answers there unless the visit has no connection at all.
        probe: () => o.net.reaches(`${SITE}assets/loader.worker.js`),
        turn: leaseTurn(store, TAB, clock.now, sleep),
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
  // src/worker/sample.worker.ts: new surroundings for each sample it writes. No test here asks for
  // the sample, which the old page did not have; it is wired as the page wires it all the same.
  const sampleHost = (post: (m: FromWorker) => void): ((m: ToWorker) => void) =>
    createHost(
      (now): HostEnv => ({
        store: memoryStore(),
        client: createClient({
          fetch: sampleFetch(SAMPLE_API, now, (fn) => clock.setTimeout(fn, 0)),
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

  const resizers: (() => void)[] = [];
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
    onResize: (fn) => resizers.push(fn),
    log: (text) => o.logs.push(`info: ${text}`),
    loader: worker(loaderHost, { type: 'ready', tab: TAB }),
    sampleLoader: worker(sampleHost, { type: 'ready' }),
    engine: createEngine({
      make: () => o.engine.make(new window.URL(ENGINE_FILE, window.location.href)),
      ...timers,
    }),
    // A tab that goes, or hears from another tab: neither happens in these tests, which open one
    // tab at a time.
    onHide: () => undefined,
    onStorage: () => undefined,
  };
  // src/boot.ts, which the build writes into the page. A browser carries on if it throws.
  // The window's "load" event is the test's to send: a browser sends it once the app's script
  // has run, and jsdom knows nothing of that script.
  const onLoad: (() => void)[] = [];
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
  const side: Side = {
    kind: 'new',
    window,
    doc,
    ...o,
    profile,
    resized: () => resizers.forEach((f) => f()),
    leave: () => {
      closeStorage(window, profile);
      window.close();
    },
  };
  side.firstPaint = snapshot(side);
  // The app paints the same things again when it starts. From here on, every write is the app's.
  o.writes.length = 0;
  // src/main.ts. A script that throws stops there, and the page stays as it is. Either way the
  // page has then finished loading.
  try {
    startApp(env);
  } catch (e) {
    o.errors.push(kindOf(e));
  }
  onLoad.forEach((f) => f());
  return side;
}

// ---------- what is compared, and what is left out ----------

/**
 * What only the new page has. Each is left out of the comparison where it stands, with the
 * white space before it, and so is every form control in it.
 */
const NEW_PARTS: readonly (readonly [selector: string, why: string])[] = [
  ['.note.sample', 'The line that offers the sample report. New in step 2.'],
  ['#sample-note', 'The note above a sample report. New in step 2.'],
  ['label[for="site"]', "The hero's choice of site, chess.com or Lichess, and its label. New in step 3."],
  ['#site', "The hero's choice of site itself."],
  ['.note.file', 'The line in the hero that reads a PGN file. New in step 3.'],
  [
    '#strip',
    'The line above the report that says how far loading has got, with "Cancel", "Resume" and "Try now". New in step 3.',
  ],
  ['#say', 'What is said to a screen reader as loading goes. New in step 3.'],
  ['#add', 'The form that adds an account to the report. New in step 3.'],
  ['#add-open', 'The button at the top of a report that opens that form. New in step 3.'],
  [
    '#not-kept',
    'The note under a report in a browser that keeps nothing, which says so. The old page said nothing. New in step 3.',
  ],
  [
    '#career',
    "The career section, between the filters and the cards: the career picture and its records. Added on 17 December 2026, at the owner's request.",
  ],
];
const NEW_SELECTOR = NEW_PARTS.map(([s]) => s).join(', ');

/**
 * The new page's title, which names the site by the name the owner chose (decision A, carried out
 * with the new look on 21 December 2026) and names Lichess, a second source, and the old page's
 * title in its place.
 */
const CHANGED_TITLE = [
  'One Long Game · analyze any chess.com or Lichess player',
  'Chess Insights · analyze any chess.com player',
] as const;

/**
 * Words of the page that the new page changed on purpose, each with the old page's words in its
 * place. Every one must be in the new page once, exactly as written here, so that nothing else
 * can change unseen.
 */
const CHANGED_WORDS: readonly (readonly [now: string, before: string, why: string])[] = [
  [
    '<label class="sr" for="user">Username</label>',
    '<label class="sr" for="user">Chess.com username</label>',
    'The box is a username on whichever site is chosen beside it.',
  ],
  [
    'Free and private: no sign-up. Your games come from chess.com or Lichess straight to this browser and stay in it. Not affiliated with Chess.com or Lichess.',
    "Free and private: no sign-up, and nothing is sent to any server except chess.com's public API. Not affiliated with Chess.com.",
    'The privacy sentence names Lichess, and the statement that the site is not affiliated names it too.',
  ],
  [
    ' and <a href="https://lichess.org/api" rel="noopener">Lichess\'s API</a>, and is fetched directly by your browser. The games you look up are kept in your browser, so repeat visits load fast. A PGN file you read never leaves your browser.',
    ' and is fetched directly by your browser. Finished months are cached in your browser so repeat visits load fast.',
    'The footer names Lichess, says what the browser now keeps (the games looked up, where it kept finished months), and that a PGN file stays in the browser.',
  ],
  [
    'One Long Game is not affiliated with or endorsed by Chess.com or Lichess.',
    'Chess Insights is not affiliated with or endorsed by Chess.com.',
    'The footer names the site by the name the owner chose, and says it is not affiliated with Lichess either.',
  ],
  [
    'use the opening name the site gives each game',
    'use the opening name chess.com gives each game',
    'Openings are named by whichever site a game came from.',
  ],
];

/** The new page's HTML with the old page's words where it changed them. Each changed passage must be there once. */
function asBefore(html: string): string {
  for (const [now, before] of CHANGED_WORDS) {
    const at = html.indexOf(now);
    if (at < 0 || html.includes(now, at + 1))
      throw new Error(`The new page does not hold this once, which was to be read as the old words: ${now}`);
    html = html.slice(0, at) + before + html.slice(at + now.length);
  }
  return html;
}

export interface Snapshot {
  url: string;
  title: string;
  /**
   * The page around the status area, the report and the recent list, an element to a line, then
   * its form controls: whether the hero is folded away and what the site does hidden, each as a
   * line of its own, the form and the privacy sentence from the hero, and the footer.
   */
  page: string[];
  /** The status area, an element to a line, while it is shown. null while it is hidden. */
  status: string[] | null;
  /**
   * The report: the section itself, hidden or not, then #who, #filters and #body, an element to a
   * line, then their form controls. The engine check's box (#eng) is in it, empty: see `engine`.
   */
  report: string[];
  /** What the engine check's box holds, an element to a line, then its form controls: the button, the progress, the result or why it stopped. */
  engine: string[];
  /** The recent list: what it shows, and what the page keeps of it. */
  recent: { shown: string[]; kept: unknown };
}

/** What a snapshot is made from, kept until the page changes. */
interface Watched {
  observer: MutationObserver;
  changed: boolean;
  page: string[];
  status: string[] | null;
  report: string[];
  engine: string[];
  shown: string[];
}

const lines = (html: string): string[] => html.trimEnd().split(/(?<=>)(?=<)/);

/** Take an element out with the white space before it, as it sits in its parent's HTML. */
function drop(el: Element): void {
  const before = el.previousSibling;
  if (before?.nodeType === 3 && !before.textContent?.trim()) before.remove();
  el.remove();
}

const watched = new WeakMap<Side, Watched>();

/**
 * The page's parts, an element to a line. Finding them is the slow part of a comparison, so they
 * are kept until the page changes, which a MutationObserver on the page says. What a control
 * holds is read afresh every time, because typing into a box changes no markup.
 */
function look(s: Side): Watched {
  let w = watched.get(s);
  if (!w) {
    const made: Watched = {
      observer: new s.window.MutationObserver(() => {
        made.changed = true;
      }),
      changed: true,
      page: [],
      status: null,
      report: [],
      engine: [],
      shown: [],
    };
    made.observer.observe(s.doc.body, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true,
    });
    watched.set(s, (w = made));
  }
  // Changes made in this very turn have not been reported yet. Ask for them.
  if (w.observer.takeRecords().length) w.changed = true;
  if (!w.changed) return w;
  const body = s.doc.body.cloneNode(true) as HTMLElement;
  for (const el of [...body.querySelectorAll('script')]) drop(el);
  // Which option of the filter row, and whether "Rated only", is marked as chosen in the markup.
  // The new page draws the row again whenever it draws the report, so what was chosen since
  // carries the mark; the old page drew it again only when a kind of game was pressed. What each
  // control holds is compared below, as a control.
  for (const el of body.querySelectorAll('#filters option')) el.removeAttribute('selected');
  for (const el of body.querySelectorAll('#filters input')) el.removeAttribute('checked');
  if (s.kind === 'new') {
    for (const el of [...body.querySelectorAll(NEW_SELECTOR)]) drop(el);
    // The recent list names each report by the address that opens it ("u=name"), where the old
    // page named the username. The name is read back, so that the names, their order and how many
    // are shown are still compared.
    for (const b of body.querySelectorAll<HTMLElement>('#recent button[data-q]')) {
      const q = [...new URLSearchParams(b.dataset.q)];
      if (q.length !== 1 || q[0][0] !== 'u') continue;
      b.removeAttribute('data-q');
      b.setAttribute('data-u', q[0][1]);
    }
  }
  // The three parts that are compared apart are taken out of the page, each in place of a mark.
  const take = (id: string): HTMLElement => {
    const el = body.querySelector<HTMLElement>(`#${id}`)!;
    el.replaceWith(s.doc.createComment(id));
    return el;
  };
  const status = take('status');
  const report = take('report');
  const recent = take('recent');
  // The hero and the list of what the report shows were drawn anew with the site's new look, on
  // purpose (21 December 2026): their words, their order and their markup are the new page's own.
  // What the look did not change is still compared: whether a lookup has folded the hero away and
  // hidden the list, read from their classes, the form and the privacy sentence, which are taken
  // out of the hero first and read as they are, and every control, below, with the recent list
  // apart.
  const hero = body.querySelector('#hero')!;
  const kept = [hero.querySelector('#go')!, hero.querySelector('.note.legal')!];
  const heroRead = s.doc.createComment(`hero: ${hero.className}`);
  hero.replaceWith(heroRead);
  heroRead.after(...kept);
  const what = body.querySelector('#what')!;
  what.replaceWith(s.doc.createComment(`what: ${what.className}`));
  w.page = lines(s.kind === 'new' ? asBefore(body.innerHTML) : body.innerHTML);
  // What a hidden status area holds is no one's to see: the old page leaves its last line of
  // progress there, the new page its "Looking up". Whether it is hidden is compared.
  w.status = status.hidden ? null : lines(status.innerHTML);
  // The engine check's box is compared apart from the rest of the report, in place of a mark.
  const eng = report.querySelector('#eng');
  w.engine = eng ? lines(eng.innerHTML) : [];
  eng?.replaceChildren(s.doc.createComment('eng'));
  w.report = lines(report.outerHTML);
  w.shown = lines(recent.innerHTML);
  w.changed = false;
  return w;
}

/** The recent list the page keeps. The new page keeps it under another name, as the queries of reports: read back as the old page's list of names. */
function kept(s: Side): unknown {
  let ls: Storage;
  try {
    ls = s.window.localStorage;
  } catch {
    return 'blocked';
  }
  const read = (key: string): unknown => {
    const raw = ls.getItem(key);
    if (raw === null) return null;
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      return { unreadable: raw };
    }
  };
  if (s.kind === 'old' || ls.getItem('ci-careers') === null) return read('ci-users');
  // The new page leaves the old list as it found it, and reads it only while it has none of its own.
  const list = read('ci-careers');
  return Array.isArray(list)
    ? list.map((r: { q?: string }) => {
        const q = [...new URLSearchParams(r?.q ?? '')];
        return q.length === 1 && q[0][0] === 'u' ? q[0][1] : r;
      })
    : list;
}

/** A form control and what it holds, as a line. */
const control = (s: Side, el: HTMLInputElement | HTMLSelectElement): string =>
  `${el.id}: ${el instanceof s.window.HTMLInputElement && el.type === 'checkbox' ? String(el.checked) : el.value}`;

export function snapshot(s: Side): Snapshot {
  const seen = look(s);
  const inReport: string[] = [];
  const inEngine: string[] = [];
  const inPage: string[] = [];
  const report = s.doc.getElementById('report')!;
  for (const el of s.doc.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')) {
    if (s.kind === 'new' && el.closest(NEW_SELECTOR)) continue;
    (el.closest('#eng') ? inEngine : report.contains(el) ? inReport : inPage).push(control(s, el));
  }
  return {
    url: s.window.location.href,
    title: s.kind === 'new' && s.doc.title === CHANGED_TITLE[0] ? CHANGED_TITLE[1] : s.doc.title,
    page: [...seen.page, ...inPage],
    status: seen.status,
    report: [...seen.report, ...inReport],
    engine: [...seen.engine, ...inEngine],
    recent: { shown: seen.shown, kept: kept(s) },
  };
}

/**
 * Whether a page is in the middle of a lookup or of an engine check: "Looking up" or a line of
 * progress with "Cancel", an engine check's progress bar, a request on its way, or an engine
 * that has an answer to give (a check goes on after its card has been drawn again). Those moments
 * are not compared: the two pages load in different orders and at different speeds, and check
 * losses after loading their moves in different ways, on purpose.
 */
export function busy(s: Side): boolean {
  const status = s.doc.getElementById('status')!;
  if (!status.hidden && status.querySelector('#cancel')) return true;
  const strip = s.doc.getElementById('strip');
  if (strip && !strip.hidden && !s.doc.getElementById('strip-cancel')!.hidden) return true;
  if (s.doc.querySelector('#eng .prog')) return true;
  return s.net.inFlight > 0 || s.engine.owed > 0;
}

/** The console line that says how long a report took. The two pages load at different speeds, so the time is left out. */
const consoleOf = (logs: readonly string[]): string[] =>
  logs.map((l) => l.replace(/^(info: \[CI\] \d+ games in )\d+\.\ds$/, '$1…s'));

/** The names under which an address carries the accounts of a report: chess.com, Lichess, a PGN file. */
const CAREER = new Set(['u', 'l', 'p']);

/**
 * An address with the parts that name the report's accounts moved to the front of its query,
 * each part written exactly as it was, and the rest in their order after them. The new page
 * writes the report's accounts first on purpose (tests/unit/ui/app-workers.test.ts, "the
 * address", 'names the career: chess.com as "u" and Lichess as "l", ahead of anything else it
 * says'), where the old page put a "u" it added at the end. Nothing else is changed.
 */
function careerFirst(href: string): string {
  const url = new URL(href);
  if (url.search.length <= 1) return href;
  const parts = url.search.slice(1).split('&');
  const name = (part: string): string => {
    try {
      return decodeURIComponent(part.split('=')[0].replace(/\+/g, ' '));
    } catch {
      return part;
    }
  };
  const query = [...parts.filter((p) => CAREER.has(name(p))), ...parts.filter((p) => !CAREER.has(name(p)))];
  return `${href.slice(0, href.indexOf('?'))}?${query.join('&')}${url.hash}`;
}

/**
 * The parts a comparison can be told to leave out, each with the reason, where a test's scenario
 * ends differently on the two pages on purpose. Everything else is still compared.
 */
export type LeaveOut = Partial<
  Record<
    'address' | 'page' | 'box' | 'status' | 'report' | 'engine' | 'heard' | 'recent' | 'console' | 'errors',
    string
  >
>;

// ---------- doing things to a page ----------

const find = <T extends Element>(s: Side, selector: string): T => {
  const el = s.doc.querySelector<T>(selector);
  if (!el) throw new Error(`The ${s.kind} page has nothing that matches ${selector}.`);
  return el;
};

/** The page's own PointerEvent class. jsdom has one, and its types do not say so. */
const pointerEvent = (s: Side): typeof PointerEvent =>
  (s.window as unknown as { PointerEvent: typeof PointerEvent }).PointerEvent;

/** What a visitor can do. Each takes the page to do it on. */
export const ui = {
  /** Type into the username box and press the button. */
  submit: (s: Side, text: string): void => {
    find<HTMLInputElement>(s, '#user').value = text;
    find<HTMLButtonElement>(s, '#go button').click();
  },
  click: (s: Side, selector: string): void => find<HTMLElement>(s, selector).click(),
  /** Pick a value in a select. */
  choose: (s: Side, selector: string, value: string): void => {
    const el = find<HTMLSelectElement>(s, selector);
    el.value = value;
    el.dispatchEvent(new s.window.Event('change', { bubbles: true }));
  },
  check: (s: Side, selector: string, on: boolean): void => {
    const el = find<HTMLInputElement>(s, selector);
    el.checked = on;
    el.dispatchEvent(new s.window.Event('change', { bubbles: true }));
  },
  /** Move the pointer over the rating chart, `x` pixels from the left edge of the window. */
  point: (s: Side, x: number): void => {
    find(s, '#rhit').dispatchEvent(new (pointerEvent(s))('pointermove', { clientX: x, bubbles: true }));
  },
  unpoint: (s: Side): void => {
    find(s, '#rhit').dispatchEvent(new (pointerEvent(s))('pointerleave'));
  },
  /** Change the window's size. */
  resize: (s: Side, screen: Screen): void => {
    Object.assign(s.screen, screen);
    s.resized();
  },
  /**
   * Press the "Cancel" a visitor sees. On the new page that is the one in the line above the
   * report once the line is drawn, and the one in the status area before.
   */
  cancel: (s: Side): void => {
    const strip = s.doc.getElementById('strip');
    const inStrip = s.doc.getElementById('strip-cancel');
    if (s.kind === 'new' && strip && !strip.hidden && inStrip && !inStrip.hidden) inStrip.click();
    else find<HTMLElement>(s, '#cancel').click();
  },
  /** Press a name in the recent list. The new page names each report there by the address that opens it. */
  recent: (s: Side, name: string): void =>
    find<HTMLElement>(
      s,
      s.kind === 'old'
        ? `#recent [data-u="${name}"]`
        : `#recent [data-q="${new URLSearchParams({ u: name }).toString()}"]`,
    ).click(),
};

/** The text of the first element that matches, on one page. */
export const textOf = (s: Side, selector: string): string => s.doc.querySelector(selector)?.textContent ?? '';

/** The status area's text on one page, or '' when it is hidden. */
export const statusOf = (s: Side): string => {
  const el = s.doc.getElementById('status')!;
  return el.hidden ? '' : (el.textContent ?? '');
};

/** The new page's line above the report, as a visitor reads it: title, line and note. '' while it is hidden. */
export const stripOf = (s: Side): string => {
  const strip = s.doc.getElementById('strip');
  if (!strip || strip.hidden) return '';
  const text = (id: string): string => {
    const el = s.doc.getElementById(id)!;
    return el.hidden ? '' : (el.textContent ?? '');
  };
  return [text('strip-title'), text('strip-line'), text('strip-note')].filter(Boolean).join(' · ');
};

// ---------- the two together ----------

export class Twin {
  readonly old: Side;
  readonly neu: Side;
  private visit: Visit;
  /** How far into each page's console, errors, clipboard and engine the last comparison went. */
  private seen = {
    old: { logs: 0, errors: 0, copied: 0, heard: 0 },
    neu: { logs: 0, errors: 0, copied: 0, heard: 0 },
  };
  /** How many times the two were compared. */
  compared = 0;

  private constructor(visit: Visit, old: Side, neu: Side) {
    this.visit = visit;
    this.old = old;
    this.neu = neu;
  }

  /**
   * Open both pages. `profiles` carries storage over from an earlier visit. Two pages that open
   * on nothing to do are compared at once, leaving out `leaveOut`; a page that opens on a lookup
   * is compared once it has finished.
   */
  static async open(
    visit: Visit = {},
    profiles: { old: Profile; neu: Profile } = { old: newProfile(), neu: newProfile() },
    leaveOut?: LeaveOut,
  ): Promise<Twin> {
    const old = openOld(visit, profiles.old);
    await old.clock.advanceTo(old.clock.time);
    const neu = openNew(visit, profiles.neu);
    await neu.clock.advanceTo(neu.clock.time);
    const t = new Twin(visit, old, neu);
    if (t.idle) t.compare('on opening', leaveOut);
    return t;
  }

  get profiles(): { old: Profile; neu: Profile } {
    return { old: this.old.profile, neu: this.neu.profile };
  }

  /** Milliseconds since the pages opened. */
  get elapsed(): number {
    return this.old.clock.time - (this.visit.now ?? FIXTURE_NOW);
  }

  /** Neither page is in the middle of a lookup or an engine check. */
  get idle(): boolean {
    return !busy(this.old) && !busy(this.neu);
  }

  /**
   * Fail unless the two pages are the same in everything a visitor could tell, apart from what
   * step 3 changed on purpose. Compared:
   *
   * - the address and the title (the new title read as the old one, see CHANGED_TITLE);
   * - the page around the report: whether the hero is folded away and what the site does hidden,
   *   the form and the privacy sentence from the hero, the footer, an element to a line, and the
   *   username box;
   * - the status area, while it is shown, and whether it is;
   * - the report: whether it is shown, whose it is (#who), the filters, the headline, the tiles,
   *   the findings, every card, and every form control in them;
   * - the engine check's box, apart: its button, its progress, its result or why it stopped;
   * - the recent list: the names it shows, and the names it keeps;
   * - the console, with the time in its report line left out;
   * - uncaught errors, the clipboard, and every line the engine was told.
   *
   * Left out, because step 3 changed them on purpose:
   *
   * - the moments while either page loads games or checks losses (see `busy`): the new page asks
   *   one request at a time where the old asked four, draws a first report after the first month
   *   and again as months arrive, and reads the engine's games from what it holds where the old
   *   page downloaded their months again. So neither when anything is written nor the order of
   *   the writes is compared, and nor is the time in the console line;
   * - the requests: their order, their timing and how many (each page's are in `net.log`);
   * - what is kept in IndexedDB: the new page keeps a database of its own, "chess-insights-2";
   * - what only the new page has (NEW_PARTS), and the words it changed (CHANGED_WORDS);
   * - the rest of the hero's markup, and what the site does, which the new look drew anew (see
   *   `look`);
   * - what a hidden status area holds;
   * - the recent list's own markup: the new page names each report in it by the address that
   *   opens it, which is read back as the name it opens;
   * - what each page keeps in localStorage, but for the recent list: the new page keeps its
   *   reports under "ci-careers", each by the address that opens it, and these are read back as
   *   the names they open and compared with the old page's "ci-users". The new page leaves
   *   "ci-users" as it found it, and can keep a note of closed tabs and a Lichess sign-in there,
   *   which no test here makes;
   * - which option of the filter row's selects, and whether its "Rated only" box, is marked as
   *   chosen in the markup: the new page draws the row again each time it draws the report. What
   *   each control holds is compared;
   * - the order of the parts of the address: the new page writes the report's accounts first.
   *
   * `leaveOut` leaves out more, for a scenario that ends differently on purpose. Each part comes
   * with the reason.
   */
  compare(what: string, leaveOut: LeaveOut = {}): void {
    const { old, neu } = this;
    const at = `${what} (+${this.elapsed} ms)`;
    expect(neu.clock.time, `${at}: the clocks`).toBe(old.clock.time);
    const [o, n] = [snapshot(old), snapshot(neu)];
    if (!leaveOut.address) expect(careerFirst(n.url), `${at}: the address`).toBe(careerFirst(o.url));
    expect(n.title, `${at}: the title`).toBe(o.title);
    // What the username box holds is the last line of the page's controls.
    const page = (lines: string[]): string[] =>
      leaveOut.box ? lines.filter((l) => !l.startsWith('user: ')) : lines;
    if (!leaveOut.page) expect(page(n.page), `${at}: the page around the report`).toEqual(page(o.page));
    if (!leaveOut.status) expect(n.status, `${at}: the status area`).toEqual(o.status);
    if (!leaveOut.report) expect(n.report, `${at}: the report`).toEqual(o.report);
    if (!leaveOut.engine) expect(n.engine, `${at}: the engine check's box`).toEqual(o.engine);
    if (!leaveOut.recent) expect(n.recent, `${at}: the recent list`).toEqual(o.recent);
    const s = this.seen;
    if (!leaveOut.console)
      expect(consoleOf(neu.logs.slice(s.neu.logs)), `${at}: the console`).toEqual(
        consoleOf(old.logs.slice(s.old.logs)),
      );
    if (!leaveOut.errors)
      expect(neu.errors.slice(s.neu.errors), `${at}: uncaught errors`).toEqual(
        old.errors.slice(s.old.errors),
      );
    expect(neu.copied.slice(s.neu.copied), `${at}: the clipboard`).toEqual(old.copied.slice(s.old.copied));
    // The engine is started differently on purpose (see the engine tests), so what the two
    // say to it is only the same when it works at the first attempt.
    if (!leaveOut.heard && (this.visit.engine ?? 'ok') === 'ok')
      expect(neu.engine.heard.slice(s.neu.heard), `${at}: what the engine was told`).toEqual(
        old.engine.heard.slice(s.old.heard),
      );
    const mark = (side: Side): typeof s.old => ({
      logs: side.logs.length,
      errors: side.errors.length,
      copied: side.copied.length,
      heard: side.engine.heard.length,
    });
    this.seen = { old: mark(old), neu: mark(neu) };
    this.compared++;
  }

  /**
   * Do the same thing to both pages, let each do what follows at once, and compare. For what a
   * visitor does to a page that is not loading: a report on the screen, the form, the recent list.
   */
  async act(what: string, f: (side: Side) => void, leaveOut?: LeaveOut): Promise<void> {
    await this.both(what, f);
    for (const side of [this.old, this.neu])
      if (busy(side))
        throw new Error(
          `${what}: the ${side.kind} page is loading or checking losses, so the two cannot be compared yet. Use both(), and compare once both have finished.`,
        );
    this.compare(what, leaveOut);
  }

  /**
   * Do the same thing to both pages and let each do what follows at once, comparing nothing: for
   * what starts, stops or replaces a lookup or an engine check, whose moments differ on purpose.
   * `what` names it, as for `act`, in the error when a page has nothing to do it to.
   */
  async both(what: string, f: (side: Side) => void): Promise<void> {
    for (const side of [this.old, this.neu]) {
      try {
        f(side);
      } catch (e) {
        throw new Error(`${what}: ${e instanceof Error ? e.message : String(e)}`, { cause: e });
      }
      await side.clock.advanceTo(side.clock.time);
    }
  }

  /** Let time pass on both pages, comparing them at every moment at which either does anything and neither is busy. */
  async wait(ms: number, what = 'while waiting', leaveOut?: LeaveOut): Promise<void> {
    const until = this.old.clock.time + ms;
    for (;;) {
      const next = Math.min(this.old.clock.nextAt ?? Infinity, this.neu.clock.nextAt ?? Infinity);
      if (next > until) break;
      await this.old.clock.advanceTo(next);
      await this.neu.clock.advanceTo(next);
      if (this.idle) this.compare(what, leaveOut);
    }
    await this.old.clock.advanceTo(until);
    await this.neu.clock.advanceTo(until);
  }

  /**
   * Let time pass until neither page is waiting for anything, comparing them as `wait` does, and
   * once more at the end, whatever either shows. Returns how long that took.
   */
  async finish(what = 'once both have finished', leaveOut?: LeaveOut, limit = 30 * 60_000): Promise<number> {
    const from = this.old.clock.time;
    for (;;) {
      const next = Math.min(this.old.clock.nextAt ?? Infinity, this.neu.clock.nextAt ?? Infinity);
      if (next === Infinity) break;
      if (next - from > limit) throw new Error(`Still busy ${limit} ms later: ${what}.`);
      await this.wait(next - this.old.clock.time, what, leaveOut);
    }
    await settle();
    this.compare(what, leaveOut);
    return this.old.clock.time - from;
  }

  /** The text of the first element that matches, on the old page. Tests use it to check that a scenario got where it meant to. */
  text(selector: string): string {
    return textOf(this.old, selector);
  }

  has(selector: string): boolean {
    return !!this.old.doc.querySelector(selector);
  }

  /** The status area's text on the old page, or '' when it is hidden. */
  get status(): string {
    return statusOf(this.old);
  }

  /** Compare once more and close both tabs. */
  close({ leaveOut, errors = false }: { leaveOut?: LeaveOut; errors?: boolean } = {}): Promise<void> {
    this.compare('at the end', leaveOut);
    if (!errors) expect(this.old.errors, 'errors nothing caught').toEqual([]);
    this.old.leave();
    this.neu.leave();
    return Promise.resolve();
  }
}
