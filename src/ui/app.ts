// The page: state, drawing and events. It takes its surroundings as arguments, so the
// same code runs in the browser and, in tests, beside the page it replaced.

import { blunders } from '../core/engine-math.ts';
import { defaultFilters, filterGames } from '../core/filters.ts';
import { sessions } from '../core/sessions.ts';
import { base } from '../core/timecontrol.ts';
import type { Filters, Profile, SessionGame, Stats } from '../core/types.ts';
import { monthOf } from '../data/months.ts';
import type { FromWorker, ToWorker } from '../data/protocol.ts';
import type { Engine } from '../engine/engine.ts';
import type { Connect } from '../worker/connect.ts';
import type * as CareerCode from './career/career.ts';
import { engineErrorHtml, enginePhaseHtml, engineResultHtml, type CheckedGame } from './engine-html.ts';
import { esc } from './esc.ts';
import { filtersView } from './filters-html.ts';
import {
  acceptUsername,
  linkTarget,
  paintLoading,
  paintRecent,
  showStatus,
  takePage,
} from './first-paint.ts';
import { ratingChart } from './rating-chart.ts';
import { rememberUser } from './recent.ts';
import { engineLosses, reportView } from './report-html.ts';
import { sampleBannerHtml, sampleLoadingHtml, sampleLookupHtml } from './sample-html.ts';
import { loadErrorHtml, loadingHtml, lookingUpHtml, PART_MISSING, stoppedHtml } from './status-html.ts';
import { whoHtml } from './who-html.ts';

export type { Connect };

export interface AppEnv {
  doc: Document;
  location: Pick<Location, 'href' | 'search'>;
  history: Pick<History, 'replaceState'>;
  /** localStorage. A function, because touching it can throw where storage is blocked. */
  storage: () => Storage;
  /** navigator.clipboard, or undefined where there is none. */
  clipboard: () => Pick<Clipboard, 'writeText'> | undefined;
  /** The current time in milliseconds. */
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => unknown;
  /** Calls back when the page's width may have changed. */
  onResize: (fn: () => void) => void;
  log: (line: string) => void;
  /** The worker that loads real accounts. It is started with the page. */
  loader: Connect;
  /** The worker that writes the sample. It is started the first time the sample is asked for. */
  sampleLoader: Connect;
  engine: Engine;
  /**
   * The career section's code, fetched when the first lookup starts, so that a first visit to the
   * home page does not pay for it. Left out, the page has no career section: the tests that hold
   * the page to the one it replaced leave it out.
   */
  career?: () => Promise<typeof CareerCode>;
}

/** The username the sample's games are filed under. It has a space, so it can never be a real one. */
export const SAMPLE_USER = 'sample player';

interface State {
  /** The player whose report is showing: the last load that finished. '' for the sample. */
  user: string;
  profile: Profile | null;
  games: SessionGame[];
  variants: number;
  failed: string[];
  f: Filters;
  S: Stats | null;
  /** Whether the report showing is the sample. */
  sample: boolean;
}

export function startApp(env: AppEnv): void {
  const { doc } = env;
  const $ = <T extends Element = HTMLElement>(s: string): T | null => doc.querySelector<T>(s);
  const state: State = {
    user: '',
    profile: null,
    games: [],
    variants: 0,
    failed: [],
    f: defaultFilters(),
    S: null,
    sample: false,
  };
  const store: Pick<Storage, 'getItem' | 'setItem'> = {
    getItem: (k) => env.storage().getItem(k),
    setItem: (k, v) => env.storage().setItem(k, v),
  };

  // ---------- loading ----------
  /** The newest load, in progress or finished: its id, who it is for, and where its messages go. */
  let load: { id: number; user: string; sample: boolean; send: (m: ToWorker) => void } | null = null;
  /** Every load that has been started and has not ended: who it is for, and which worker has it. */
  const going = new Map<number, { user: string; sample: boolean }>();
  let seq = 0;
  let engineSeq = 0;
  const waitingMoves = new Map<
    number,
    { sample: boolean; res: (m: FromWorker & { type: 'moves' }) => void; rej: (e: Error) => void }
  >();

  /** What a worker says. `sample` tells which worker: the sample's, or the one that loads accounts. */
  const onMessage =
    (sample: boolean) =>
    (m: FromWorker): void => {
      if (m.type === 'moves' || m.type === 'moves-error') {
        const w = waitingMoves.get(m.id);
        waitingMoves.delete(m.id);
        if (w) {
          if (m.type === 'moves') w.res(m);
          else w.rej(new Error(m.message));
        }
        return;
      }
      if (!load) return;
      const user = going.get(m.id)?.user ?? load.user;
      // Anything but progress is the last word on its load.
      if (m.type !== 'progress') going.delete(m.id);
      // A reply about a load that a newer load has replaced.
      //
      // From the worker that has the newer load, it is acted on as it comes. The old page was
      // one script, and a load that had been replaced went on writing to the page as it wound
      // down: it said "Stopped", or, when every month was in the cache and nothing was left to
      // ask for, it drew its report and took first place in the recent list. A worker sends
      // its replies in the order the old page did those things, so the page still does them
      // in that order. A reply takes a moment to cross, though, so one that was already on its
      // way when the newer load began (a line of progress, an error, a report) is now written
      // after the newer load's first line and not before it. The roadmap lists all of this as
      // a defect for step 3, which rebuilds loading.
      //
      // From the other worker it is dropped, and every reply from the other worker is about
      // a load that has been replaced. Such a reply can come at any moment, even after the
      // newer report is drawn, which nothing could do before there were two workers.
      if (sample !== load.sample) return;
      if (m.type === 'progress') {
        showStatus(doc, sample ? sampleLoadingHtml({ ...m }) : loadingHtml({ ...m }));
        return;
      }
      if (m.type === 'stopped') showStatus(doc, stoppedHtml());
      else if (m.type === 'error') showStatus(doc, loadErrorHtml(m.message));
      else {
        try {
          finish(user, sample, m);
        } catch (e) {
          showStatus(doc, loadErrorHtml((e as Error).message || String(e)));
        }
      }
    };

  /**
   * A worker could not start, or stopped on an error of its own. It will answer nothing it was
   * asked, so everything that waits on it ends here. `why` is the browser's text, and is empty
   * when the worker's file did not arrive.
   */
  const onFailure =
    (sample: boolean) =>
    (why: string): void => {
      const message = why || PART_MISSING;
      for (const [id, w] of waitingMoves)
        if (w.sample === sample) {
          waitingMoves.delete(id);
          w.rej(new Error(message));
        }
      const wasLoading = load !== null && load.sample === sample && going.has(load.id);
      for (const [id, g] of going) if (g.sample === sample) going.delete(id);
      if (wasLoading) showStatus(doc, loadErrorHtml(message));
    };
  const sendLoader = env.loader(onMessage(false), onFailure(false));
  let sendSample: ((m: ToWorker) => void) | null = null;

  function start(user: string, sample: boolean): void {
    if (load) load.send({ type: 'cancel' });
    const send = sample ? (sendSample ??= env.sampleLoader(onMessage(true), onFailure(true))) : sendLoader;
    load = { id: ++seq, user, sample, send };
    going.set(load.id, { user, sample });
    void loadCareer()?.catch(() => undefined);
    paintLoading(doc, sample ? sampleLookupHtml() : lookingUpHtml(user));
    send({ type: 'load', id: load.id, user, now: env.now() });
  }

  function finish(user: string, sample: boolean, m: FromWorker & { type: 'done' }): void {
    const arrived = env.now();
    Object.assign(state, {
      user: sample ? '' : user,
      profile: m.profile,
      games: sessions(m.games).games,
      variants: m.variants,
      failed: m.failed,
      S: null,
      sample,
    });
    state.f = defaultFilters();
    if (!sample) remember(user);
    $('#status')!.hidden = true;
    $('#report')!.hidden = false;
    $('#sample-note')?.remove();
    if (sample) $('#who')!.insertAdjacentHTML('beforebegin', sampleBannerHtml(state.games.length));
    renderWho();
    renderFilters();
    careerFresh = true;
    renderBody();
    env.log(`[CI] ${state.games.length} games in ${(m.seconds + (env.now() - arrived) / 1000).toFixed(1)}s`);
  }

  function remember(user: string): void {
    const dropped = rememberUser(store, user);
    if (dropped.length) sendLoader({ type: 'drop', users: dropped });
    paintRecent(doc, store);
  }

  // ---------- report ----------
  const filtered = (): SessionGame[] => filterGames(state.games, state.f, env.now() / 1000);

  function renderFilters(): void {
    const v = filtersView(state.games, state.f);
    state.f.tc = v.tc;
    $('#filters')!.innerHTML = v.html;
  }

  function renderWho(): void {
    $('#who')!.innerHTML = whoHtml(state.profile, state.sample ? SAMPLE_USER : state.user, state.games);
  }

  function renderBody(): void {
    const F = filtered();
    const v = reportView({ F, f: state.f, variants: state.variants, failed: state.failed });
    if (v.S) state.S = v.S;
    $('#body')!.innerHTML = v.html;
    if (v.S?.rating) drawRating();
    renderCareer(F);
  }

  // ---------- the career section ----------
  let careerCode: Promise<typeof CareerCode> | null = null;
  let careerView: CareerCode.CareerView | null = null;
  /** Whether the next drawing of the career section is a new report's, whose picture fills in. */
  let careerFresh = false;
  let careerSeq = 0;

  /** The career section's code, fetched once. A fetch that fails is tried again the next time. */
  function loadCareer(): Promise<typeof CareerCode> | null {
    if (!env.career) return null;
    return (careerCode ??= env.career().catch((e: unknown) => {
      careerCode = null;
      throw e;
    }));
  }

  function renderCareer(F: SessionGame[]): void {
    const box = $('#career');
    const code = loadCareer();
    if (!box || !code) return;
    const input = {
      shown: F,
      every: state.games,
      main: state.S?.rating?.cls ?? null,
      search: env.location.search,
      fresh: careerFresh,
    };
    careerFresh = false;
    const want = ++careerSeq;
    const say = (html: string): void => {
      box.innerHTML = html;
      box.hidden = false;
    };
    code.then(
      (m) => {
        if (want !== careerSeq) return;
        try {
          careerView = m.showCareer(box, input);
        } catch (e) {
          careerView = null;
          say(`<p class="err">${esc((e as Error).message || String(e))}</p>`);
        }
      },
      () => {
        if (want === careerSeq)
          say(
            `<p class="err">Part of this page didn't download: the career section. Reload the page to try again.</p>`,
          );
      },
    );
  }

  function drawRating(): void {
    const R = state.S?.rating;
    const box = $('#rchart');
    if (!R || !box) return;
    const svg = box.querySelector('svg')!;
    const tip = $('#rtip')!;
    const chart = ratingChart(R, box.clientWidth);
    const { W, H } = chart;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('height', String(H));
    svg.innerHTML = chart.markup;
    const hit = svg.querySelector('#rhit')!;
    const rx = svg.querySelector('#rx')!;
    hit.addEventListener('pointermove', (ev) => {
      const rect = svg.getBoundingClientRect();
      const t = chart.tipAt(((ev as PointerEvent).clientX - rect.left) * (W / rect.width));
      rx.setAttribute('x1', String(t.cx));
      rx.setAttribute('x2', String(t.cx));
      rx.setAttribute('opacity', '.35');
      tip.textContent = t.text;
      tip.style.left = Math.min(Math.max((t.cx / W) * rect.width, 120), rect.width - 120) + 'px';
      tip.style.top = (t.y / H) * rect.height + 'px';
      tip.style.opacity = '1';
    });
    hit.addEventListener('pointerleave', () => {
      tip.style.opacity = '0';
      rx.setAttribute('opacity', '0');
    });
  }

  // ---------- engine ----------
  async function runEngine(): Promise<void> {
    const box = $('#eng')!;
    const F = filtered();
    const want = Number($<HTMLSelectElement>('#eng-n')?.value) || 10;
    const sample = engineLosses(F).slice(-want).reverse();
    const user = state.sample ? SAMPLE_USER : state.user;
    // A report is on the page, so a load has been started: the newest one is asked.
    const from = load!;
    const say = (t: string, pct?: number): void => {
      box.innerHTML = enginePhaseHtml(t, pct);
    };
    try {
      say(env.engine.loaded ? 'Starting the engine…' : 'Downloading the engine (7 MB, first time only)…', 2);
      await env.engine.load();
      say('Fetching the games…', 4);
      const months = new Map<string, SessionGame[]>();
      for (const g of sample) {
        const k = monthOf(g.t);
        if (!months.has(k)) months.set(k, []);
        months.get(k)!.push(g);
      }
      const byUrl = new Map(sample.map((g) => [g.u, g]));
      const reply = await new Promise<FromWorker & { type: 'moves' }>((res, rej) => {
        const id = ++engineSeq;
        waitingMoves.set(id, { sample: from.sample, res, rej });
        from.send({
          type: 'moves',
          id,
          load: from.id,
          user,
          wanted: [...months].map(([month, gs]) => ({ month, games: gs.map((g) => ({ u: g.u, c: g.c })) })),
        });
      });
      const full = reply.games.map((x) => ({ ...x, g: byUrl.get(x.u)! }));
      if (!full.length) throw new Error("Couldn't read the moves of these games.");
      full.sort((a, b) => b.g.t - a.g.t);
      const totalPos = full.reduce((a, x) => a + x.uci.length + 1, 0);
      let doneP = 0;
      const out: CheckedGame[] = [];
      for (const x of full) {
        env.engine.newGame();
        const ev: number[] = [];
        for (let i = 0; i <= x.uci.length; i++) {
          ev.push(await env.engine.evalPos(x.uci.slice(0, i), 12));
          doneP++;
          if (doneP % 8 === 0)
            say(
              `Analyzing game ${out.length + 1} of ${full.length}: move ${Math.floor(i / 2) + 1}…`,
              5 + (doneP / totalPos) * 95,
            );
        }
        // The archive always names the opponent. If it did not, drawing the result fails below, as it always has.
        out.push({ g: x.g, san: x.san, opp: x.opp!, an: blunders(ev, x.g.c, x.clk, base(x.g.tc)) });
      }
      $('#eng')!.innerHTML = engineResultHtml(out);
    } catch (e) {
      box.innerHTML = engineErrorHtml((e as Error).message || String(e));
    }
  }

  // ---------- events ----------
  /** Look a username up, and put it in the address. */
  function open(u: string): void {
    try {
      const url = new URL(env.location.href);
      url.searchParams.delete('sample');
      url.searchParams.set('u', u);
      env.history.replaceState(null, '', url);
    } catch {
      // The address could not be changed. The report still loads.
    }
    start(u, false);
  }

  /** What was typed, pressed or carried by a link: look it up if it is a username. */
  function go(raw: string, keepBox = false): void {
    const u = acceptUsername(doc, raw, keepBox);
    if (u) open(u);
  }

  /** The address that opens the report on the page now. */
  function reportLink(): string {
    let link = env.location.href;
    try {
      const url = new URL(env.location.href);
      if (state.sample) {
        url.search = '?sample';
        url.hash = '';
      } else {
        url.searchParams.set('u', state.user);
        // The preview of the lock is the owner's: a link to pass on leaves it out.
        url.searchParams.delete('pass');
      }
      link = url.toString();
    } catch {
      // Keep the address as it is.
    }
    return link;
  }

  // The page is the app's from here on. Had anything above failed, the page would still be
  // held, and the lines that hold it would say that it did not finish loading. Nothing above
  // could fail on the old page. What can fail below failed there too, with the form working.
  const held = takePage(doc);
  $('#go')!.addEventListener('submit', (e) => {
    e.preventDefault();
    go($<HTMLInputElement>('#user')!.value);
  });
  doc.addEventListener('click', (e) => {
    const t = (e.target as Element).closest('button');
    if (!t) return;
    if (t.id === 'cancel' && load) load.send({ type: 'cancel' });
    else if (t.id === 'retry') {
      if (load?.sample) start(SAMPLE_USER, true);
      else go(state.user || $<HTMLInputElement>('#user')!.value);
    } else if (t.dataset.u) go(t.dataset.u);
    else if (t.dataset.cls) {
      state.f.cls = t.dataset.cls;
      renderFilters();
      renderBody();
    } else if (t.id === 'eng-go') void runEngine();
    else if (t.id === 'copy') {
      const link = reportLink();
      const done = (ok: boolean): void => {
        t.textContent = ok ? 'Link copied' : link;
        env.setTimeout(() => {
          t.textContent = 'Copy link to this report';
        }, 2500);
      };
      try {
        env
          .clipboard()!
          .writeText(link)
          .then(
            () => done(true),
            () => done(false),
          );
      } catch {
        done(false);
      }
    }
  });
  doc.addEventListener('change', (e) => {
    const t = e.target as HTMLInputElement;
    if (t.id === 'f-tc') state.f.tc = t.value;
    else if (t.id === 'f-per') state.f.per = t.value;
    else if (t.id === 'f-rated') state.f.rated = t.checked;
    else return;
    renderBody();
  });
  let rw = 0;
  env.onResize(() => {
    const w = doc.body.clientWidth;
    if (w !== rw) {
      rw = w;
      drawRating();
      careerView?.resize();
    }
  });
  // What the visitor asked of the page before this script arrived comes before whatever the
  // address asks for. A name is looked up even when drawing the recent list throws on what the
  // browser has stored. The box is left as it is: the name was put there when it was asked
  // for, and anything typed since is the visitor's. When "Cancel" was pressed, nothing is
  // looked up: what the address asks for stays stopped.
  try {
    paintRecent(doc, store);
  } finally {
    if (held && 'user' in held) open(held.user);
  }
  if (held) return;
  const target = linkTarget(env.location.search);
  if (target && 'user' in target) go(target.user, true);
  else if (target) start(SAMPLE_USER, true);
}
