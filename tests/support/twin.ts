// The old page and the new one, side by side.
//
// The old page is tests/legacy/index.html, run as it is: jsdom parses it and runs its two
// scripts. The new page is index.html with src/ui/app.ts started on it, and the code that
// runs in a worker in the browser (src/worker/host.ts) wired to it in the same process.
// Each has a browser of its own made from tests/support/browser.ts, and a clock of its own.
//
// A test does the same thing to both, moves both clocks on together, and at every moment
// at which anything happens it compares them: the page, what was written to it and in what
// order, every request and when it was made, what was logged, copied and stored.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM, VirtualConsole, type DOMWindow } from 'jsdom';
import { expect } from 'vitest';
import { makeSleep } from '../../src/data/api.ts';
import { idbCache, noCache } from '../../src/data/cache.ts';
import { createEngine, ENGINE_FILE } from '../../src/engine/engine.ts';
import { mockPlayers } from '../../src/fixtures/dev-server.ts';
import { createMockApi, type MockPlayer } from '../../src/fixtures/mock-api.ts';
import { sampleFetch } from '../../src/fixtures/sample.ts';
import { FIXTURE_NOW } from '../../src/fixtures/standard.ts';
import { startApp, type AppEnv } from '../../src/ui/app.ts';
import { boot } from '../../src/ui/first-paint.ts';
import { connect, type Connect, type WorkerLike } from '../../src/worker/connect.ts';
import { createHost, type HostDeps } from '../../src/worker/host.ts';
import { fillPage } from '../../tools/page.ts';
import { API } from './archives.ts';
import {
  closeStorage,
  dumpCache,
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
import { line } from './canon.ts';
import { settle, VirtualClock } from './clock.ts';
import { legacyHtml } from './legacy.ts';

export const SITE = 'https://sheckyboy88.github.io/chess-insights/';
const PAGE_PATH = fileURLToPath(new URL('../../index.html', import.meta.url));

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
  /** The new page only: the first time the sample report is built, nothing it asks for arrives. */
  sample?: 'fails-first';
  /**
   * The new page only: a worker whose file does not arrive the first `times` times it is
   * started, as when the connection drops or a release has replaced the file.
   */
  workerMissing?: { which: 'loader' | 'sample'; times: number };
  /**
   * The new page only: the app's script has not arrived when the page opens. The test says
   * what becomes of it, with `arrive()` or `scriptFails()` on the side.
   */
  script?: 'late';
}

export interface Side {
  kind: 'old' | 'new';
  window: DOMWindow;
  doc: Document;
  clock: VirtualClock;
  net: Network;
  engine: EngineRoom;
  profile: Profile;
  screen: Screen;
  /** Every write to the parts of the page that change, in order. */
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
  /** The new page opened with `script: 'late'`: the app's script arrives now, and the page finishes loading. */
  arrive?: () => void;
  /** The new page opened with `script: 'late'`: the app's script never arrives, and the page finishes loading without it. */
  scriptFails?: () => void;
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

/** The new page: index.html as the build fills it in, and the app started on it. */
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
  const cache = idbCache(() => idbGlobals(profile));
  // What a worker is to the page: messages are copied as postMessage copies them, and
  // each arrives in a turn of its own. The page's side of it is the site's own code
  // (src/worker/connect.ts), so a worker that fails is handled here as it is in a browser.
  const started = { loader: 0, sample: 0 };
  const worker = (which: 'loader' | 'sample', deps: (now: number) => HostDeps): Connect =>
    connect(() => {
      let alive = true;
      const w: WorkerLike = {
        onmessage: null,
        onerror: null,
        terminate: () => {
          alive = false;
        },
        postMessage: (m) => {
          const copy = structuredClone(m);
          clock.setTimeout(() => {
            if (alive && host) host(copy);
          }, 0);
        },
      };
      // A worker whose file does not arrive runs nothing, and the browser says so with an
      // event that carries no words.
      const missing = v.workerMissing?.which === which && started[which]++ < v.workerMissing.times;
      if (missing) clock.setTimeout(() => w.onerror?.({}), 0);
      const host = missing
        ? null
        : createHost(deps, (m) => {
            const copy = structuredClone(m);
            clock.setTimeout(() => {
              if (alive) w.onmessage?.({ data: copy });
            }, 0);
          });
      return w;
    });
  const resizers: (() => void)[] = [];
  let sampleLoads = 0;
  const env: AppEnv = {
    doc,
    location: window.location,
    history: window.history,
    storage: () => window.localStorage,
    clipboard: () => window.navigator.clipboard,
    now: clock.now,
    setTimeout: clock.setTimeout,
    onResize: (fn) => resizers.push(fn),
    log: (text) => o.logs.push(`info: ${text}`),
    loader: worker('loader', () => ({
      net: { fetch: o.net.fetch, sleep },
      cache,
      api: API,
      clock: clock.now,
    })),
    sampleLoader: worker('sample', (now) => ({
      net: {
        fetch:
          v.sample === 'fails-first' && !sampleLoads++
            ? () => Promise.reject(new TypeError('Failed to fetch'))
            : sampleFetch(API, now, (fn) => clock.setTimeout(fn, 0)),
        sleep,
      },
      cache: noCache,
      api: API,
      clock: clock.now,
    })),
    engine: createEngine({
      make: () => o.engine.make(new window.URL(ENGINE_FILE, window.location.href)),
      ...timers,
    }),
  };
  // src/boot.ts, which the build writes into the page. A browser carries on if it throws.
  // The window's "load" event is the test's to send: a browser sends it once the app's script
  // has run or has failed to arrive, and jsdom knows nothing of that script.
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
  // src/main.ts. A script that throws stops there, and the page stays as it is. Either way
  // the page has then finished loading.
  const arrive = (): void => {
    try {
      startApp(env);
    } catch (e) {
      o.errors.push(kindOf(e));
    }
    loaded();
  };
  if (v.script === 'late') {
    side.arrive = arrive;
    side.scriptFails = loaded;
  } else {
    // The app paints the same things again when it starts. From here on, every write is the app's.
    o.writes.length = 0;
    arrive();
  }
  return side;
}

// ---------- looking at a page ----------

export interface Snapshot {
  url: string;
  title: string;
  /** The body, an element to a line, without scripts and without what only the new page has. */
  body: string[];
  /** Every form control and what it holds. */
  controls: string[];
  storage: [string, string][] | 'blocked';
}

/** The body as lines, its form controls, and whether the page has changed since they were found. */
interface Watched {
  observer: MutationObserver;
  changed: boolean;
  body: string[];
  controls: (HTMLInputElement | HTMLSelectElement)[];
  /** The page's script elements as text, each with the white space before it. They never change. */
  scripts: string[];
  /**
   * The line that links to the sample report. Only the new page has it, so it is left out of
   * the comparison, and so is the note above a sample report (#sample-note). The link is part
   * of the page as served. The note comes and goes.
   */
  sampleLink: Element | null;
  /**
   * The career section (#career), which only the new page has. It is part of the page as served,
   * hidden and empty. A page started without the section's code, as every page in these tests is,
   * leaves it so. It is left out of the comparison whatever it holds.
   */
  career: Element | null;
}

/** An element as it appears in its parent's HTML, with the white space before it when that is all there is before it. */
function asWritten(el: Element): string {
  const before = el.previousSibling;
  const lead = before?.nodeType === 3 && !before.textContent?.trim() ? (before.textContent ?? '') : '';
  return lead.replaceAll('\u00a0', '&nbsp;') + el.outerHTML;
}

/** Take one piece of text out of the page's HTML. It must be there. */
function without(html: string, piece: string): string {
  const at = html.indexOf(piece);
  if (at < 0)
    throw new Error(`The page's HTML does not hold this, which was to be left out: ${piece.slice(0, 80)}`);
  return html.slice(0, at) + html.slice(at + piece.length);
}

/**
 * Some HTML of a page without one element of it, as it is written there, with the white space
 * before it. An element that is not in the page leaves the HTML as it is.
 */
export function leaveOut(html: string, el: Element | null): string {
  return el?.isConnected ? without(html, asWritten(el)) : html;
}

const watched = new WeakMap<Side, Watched>();

/**
 * The page's body, an element to a line, and its form controls. Finding them is the slow part
 * of a comparison, and an engine check compares the pages thousands of times, so they are kept
 * until the page changes. A MutationObserver on the page itself says when it has. What a
 * control holds is read afresh every time, because typing into a box changes no markup.
 */
function look(s: Side): Watched {
  let w = watched.get(s);
  if (!w) {
    const made: Watched = {
      observer: new s.window.MutationObserver(() => {
        made.changed = true;
      }),
      changed: true,
      body: [],
      controls: [],
      scripts: [...s.doc.body.querySelectorAll('script')].map(asWritten),
      sampleLink: s.doc.body.querySelector('.note.sample'),
      career: s.doc.getElementById('career'),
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
  // The page's HTML as text, without its scripts and without what only the new page has.
  let html = s.doc.body.innerHTML;
  for (const script of w.scripts) html = without(html, script);
  const note = s.doc.getElementById('sample-note');
  for (const el of [w.sampleLink, note, w.career]) html = leaveOut(html, el);
  w.body = html.trimEnd().split(/(?<=>)(?=<)/);
  w.controls = [...s.doc.querySelectorAll<HTMLInputElement | HTMLSelectElement>('input, select')];
  w.changed = false;
  return w;
}

export function snapshot(s: Side): Snapshot {
  const seen = look(s);
  let storage: Snapshot['storage'];
  try {
    const ls = s.window.localStorage;
    storage = Array.from({ length: ls.length }, (_, i): [string, string] => {
      const k = ls.key(i)!;
      return [k, ls.getItem(k)!];
    }).sort();
  } catch {
    storage = 'blocked';
  }
  return {
    url: s.window.location.href,
    title: s.doc.title,
    body: seen.body,
    controls: seen.controls.map(
      (el) =>
        `${el.id}: ${el instanceof s.window.HTMLInputElement && el.type === 'checkbox' ? String(el.checked) : el.value}`,
    ),
    storage,
  };
}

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
};

// ---------- the two together ----------

export class Twin {
  readonly old: Side;
  readonly neu: Side;
  private visit: Visit;
  private seen = { writes: 0, requests: 0, logs: 0, errors: 0, copied: 0, heard: 0 };
  /** How many times the two were compared. */
  compared = 0;

  private constructor(visit: Visit, old: Side, neu: Side) {
    this.visit = visit;
    this.old = old;
    this.neu = neu;
  }

  /** Open both pages. `profiles` carries storage over from an earlier visit. */
  static async open(
    visit: Visit = {},
    profiles: { old: Profile; neu: Profile } = { old: newProfile(), neu: newProfile() },
  ): Promise<Twin> {
    const old = openOld(visit, profiles.old);
    await old.clock.advanceTo(old.clock.time);
    const neu = openNew(visit, profiles.neu);
    await neu.clock.advanceTo(neu.clock.time);
    const t = new Twin(visit, old, neu);
    t.compare('on opening');
    return t;
  }

  get profiles(): { old: Profile; neu: Profile } {
    return { old: this.old.profile, neu: this.neu.profile };
  }

  /** Milliseconds since the pages opened. */
  get elapsed(): number {
    return this.old.clock.time - (this.visit.now ?? FIXTURE_NOW);
  }

  /** Fail unless the two pages are the same in everything a visitor, the network or the disk could tell. */
  compare(what: string): void {
    const { old, neu, seen } = this;
    const at = `${what} (+${this.elapsed} ms)`;
    expect(neu.clock.time, `${at}: the clocks`).toBe(old.clock.time);
    expect(snapshot(neu), `${at}: the page`).toEqual(snapshot(old));
    expect(neu.writes.slice(seen.writes), `${at}: what was written to the page, in order`).toEqual(
      old.writes.slice(seen.writes),
    );
    expect(neu.net.log.slice(seen.requests), `${at}: the requests, in order`).toEqual(
      old.net.log.slice(seen.requests),
    );
    expect(neu.logs.slice(seen.logs), `${at}: the console`).toEqual(old.logs.slice(seen.logs));
    expect(neu.errors.slice(seen.errors), `${at}: uncaught errors`).toEqual(old.errors.slice(seen.errors));
    expect(neu.copied.slice(seen.copied), `${at}: the clipboard`).toEqual(old.copied.slice(seen.copied));
    // The engine is started differently on purpose (see the engine tests), so what the two
    // say to it is only the same when it works at the first attempt.
    if ((this.visit.engine ?? 'ok') === 'ok')
      expect(neu.engine.heard.slice(seen.heard), `${at}: what the engine was told`).toEqual(
        old.engine.heard.slice(seen.heard),
      );
    this.seen = {
      writes: old.writes.length,
      requests: old.net.log.length,
      logs: old.logs.length,
      errors: old.errors.length,
      copied: old.copied.length,
      heard: old.engine.heard.length,
    };
    this.compared++;
  }

  /** Do the same thing to both pages, let each do what follows at once, and compare. */
  async act(what: string, f: (side: Side) => void): Promise<void> {
    for (const side of [this.old, this.neu]) {
      f(side);
      await side.clock.advanceTo(side.clock.time);
    }
    this.compare(what);
  }

  /** Let time pass on both pages, comparing them at every moment at which either does anything. */
  async wait(ms: number, what = 'while waiting'): Promise<void> {
    const until = this.old.clock.time + ms;
    for (;;) {
      const next = Math.min(this.old.clock.nextAt ?? Infinity, this.neu.clock.nextAt ?? Infinity);
      if (next > until) break;
      await this.old.clock.advanceTo(next);
      await this.neu.clock.advanceTo(next);
      this.compare(what);
    }
    await this.old.clock.advanceTo(until);
    await this.neu.clock.advanceTo(until);
  }

  /** Let time pass until neither page is waiting for anything. Returns how long that took. */
  async finish(what = 'while finishing', limit = 30 * 60_000): Promise<number> {
    const from = this.old.clock.time;
    for (;;) {
      const next = Math.min(this.old.clock.nextAt ?? Infinity, this.neu.clock.nextAt ?? Infinity);
      if (next === Infinity) break;
      if (next - from > limit) throw new Error(`Still busy ${limit} ms later: ${what}.`);
      await this.wait(next - this.old.clock.time, what);
    }
    await settle();
    return this.old.clock.time - from;
  }

  /** The text of the first element that matches, on the old page. Tests use it to check that a scenario got where it meant to. */
  text(selector: string): string {
    return this.old.doc.querySelector(selector)?.textContent ?? '';
  }

  has(selector: string): boolean {
    return !!this.old.doc.querySelector(selector);
  }

  /** The status area's text on the old page, or '' when it is hidden. */
  get status(): string {
    const el = this.old.doc.querySelector<HTMLElement>('#status')!;
    return el.hidden ? '' : (el.textContent ?? '');
  }

  /** Compare once more, compare what each left on disk, and close both tabs. */
  async close(expectErrors = false): Promise<void> {
    this.compare('at the end');
    const [o, n] = [await dumpCache(this.old.profile), await dumpCache(this.neu.profile)];
    expect(
      n.map(([k, v]) => [k, line(v)]),
      'the cache each page left behind',
    ).toEqual(o.map(([k, v]) => [k, line(v)]));
    if (!expectErrors) expect(this.old.errors, 'errors nothing caught').toEqual([]);
    this.old.leave();
    this.neu.leave();
  }
}
