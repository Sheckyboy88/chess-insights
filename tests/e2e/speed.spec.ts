// Rule 4 of CLAUDE.md: a meaningful result within 3 seconds of a username being submitted, even
// for a 20,000-game account, and a page that stays usable while the rest arrives: the step's
// "done when" asks that the main thread is never blocked for more than 100 ms. Measured in the
// page itself, from the moment the form is submitted: when the report is first drawn, each report
// the worker sends while games arrive and the last, and every stretch the page's main thread was
// busy for 50 ms or more (the browser's long tasks, and its long animation frames where it
// reports them), up to the moment the numbers are read: half a second after the last drawing,
// which is the career section's, put in place and its picture filled in once every game is in.
//
// Before each measurement the observers are shown to work: a task of 120 ms, made on purpose,
// has to be seen. With the processor slowed, the same work is timed on the page's main thread
// before and after, and has to take three times as long at least. Nothing of the test's own runs
// in the page while it is measured: the end is waited for inside the page, and the test's checks
// of the page come after it. What is counted, and the sums made of it, are in ./support/speed.ts,
// which tests/unit/e2e/speed.test.ts holds to values written by hand.
//
// Every mark is taken on the browser's own clock, the one its long tasks and frames are dated by.
// Each visitor's page has Playwright's clock (`context.clock.setFixedTime` in ./support/site.ts),
// which puts a clock of its own in place of the page's performance.now() and
// requestAnimationFrame. Its performance.now() counts from the moment the test set it, across
// pages: it was 50 ms ahead of the browser's on a first page, and seconds ahead on the next. Its
// animation frames are timers. So a mark is the time of a PerformanceMark made for it, and the
// frame the report is first drawn in is the browser's own rendering of it, which a ResizeObserver
// hears once the report has been laid out.
//
// The games come from the stand-in at once. A real visitor waits for chess.com as well, and on
// a first visit the first report waits for three answers: the profile, the list of months, and
// the newest month. The last test brings those three as a phone's connection would, and counts
// the worker's part four times over, as a phone's processor would take it: Chromium slows the
// page's main thread and not its workers.

import { loadavg } from 'node:os';
import { gzipSync } from 'node:zlib';
import type { Page, TestInfo, Worker } from '@playwright/test';
import { API } from './support/address.ts';
import {
  expect,
  NEW,
  note,
  reportDone,
  test,
  USERS,
  type Visitor,
  type VisitorOptions,
} from './support/site.ts';
import {
  during,
  outOfOrder,
  reportsWrong,
  ROUNDS,
  slowedBy,
  summary,
  work,
  type Frame,
  type Speed,
} from './support/speed.ts';

/** What the page offers the test. */
interface Measured {
  /** What it has written down, with every entry the browser has made so far, and when it was asked. */
  __speed: () => Speed;
  /** Settles half a second after the career section has been drawn, once every game is in. */
  __done: Promise<void>;
  /** The browser's own clock, in ms: the one its entries are dated by. */
  __now: () => number;
}

/**
 * Runs in the page before anything else does. `__speed()` gives what it has written down, with
 * every entry the browser has made so far, including those it has not yet handed over.
 */
function observe(): void {
  // Not performance.now(), which is Playwright's clock in this page: see the top of this file.
  const now = (): number => new PerformanceMark('speed').startTime;
  const speed: Speed = {
    submit: 0,
    first: 0,
    firstFrame: 0,
    done: 0,
    career: 0,
    read: 0,
    reports: [],
    tasks: [],
    frames: null,
  };
  const frame = (e: PerformanceEntry): Frame => {
    const f = e as PerformanceEntry & {
      blockingDuration: number;
      renderStart: number;
      scripts: {
        invoker: string;
        duration: number;
        startTime: number;
        forcedStyleAndLayoutDuration: number;
      }[];
    };
    const top = [...f.scripts].sort((a, b) => b.duration - a.duration)[0];
    return {
      start: f.startTime,
      duration: f.duration,
      blocking: f.blockingDuration,
      render: f.renderStart ? f.startTime + f.duration - f.renderStart : 0,
      script: top
        ? `${top.invoker} at ${Math.round(top.startTime)} for ${Math.round(top.duration)} ms, laying out for ${Math.round(top.forcedStyleAndLayoutDuration)}`
        : 'no script',
    };
  };
  const tasks = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) speed.tasks.push({ start: e.startTime, duration: e.duration });
  });
  tasks.observe({ type: 'longtask', buffered: true });
  let frames: PerformanceObserver | null = null;
  if (PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')) {
    speed.frames = [];
    frames = new PerformanceObserver((list) => {
      for (const e of list.getEntries()) speed.frames!.push(frame(e));
    });
    frames.observe({ type: 'long-animation-frame', buffered: true });
  }
  const page = window as unknown as Measured;
  page.__now = now;
  page.__speed = () => {
    for (const e of tasks.takeRecords()) speed.tasks.push({ start: e.startTime, duration: e.duration });
    for (const e of frames?.takeRecords() ?? []) speed.frames!.push(frame(e));
    speed.read = now();
    return speed;
  };
  let finished = (): void => undefined;
  page.__done = new Promise((resolve) => (finished = resolve));
  // Each report the worker sends is one drawing of the report. Each is heard as it arrives, before
  // the page's own listener hears it (src/worker/connect.ts sets `onmessage` once a worker is made).
  const Made = window.Worker;
  window.Worker = class extends Made {
    constructor(url: string | URL, options?: WorkerOptions) {
      super(url, options);
      this.addEventListener('message', (e: MessageEvent) => {
        const m = e.data as { type?: unknown; final?: unknown } | null;
        if (speed.submit && m?.type === 'report') speed.reports.push({ at: now(), final: m.final === true });
      });
    }
  };
  document.addEventListener('submit', () => (speed.submit = now()), true);
  document.addEventListener('DOMContentLoaded', () => {
    const report = document.getElementById('report')!;
    const strip = document.getElementById('strip')!;
    const career = document.getElementById('career')!;
    const seen = new MutationObserver(() => {
      if (!speed.submit) return;
      if (!report.hidden && !speed.first) {
        speed.first = now();
        // Heard when the browser renders the report for the first time, once it is laid out.
        new ResizeObserver((_, heard) => {
          speed.firstFrame = now();
          heard.disconnect();
        }).observe(report);
      }
      if (speed.first && strip.hidden && !speed.done) speed.done = now();
      // The career section is worked out once every game is in, and drawn after the report: its
      // picture filled in, or what went wrong said in its place, which the test then refuses.
      if (speed.done && !speed.career && career.querySelector('#cr-c[data-drawn="1"], .err')) {
        speed.career = now();
        setTimeout(finished, 500);
      }
    });
    seen.observe(document.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ['hidden', 'data-drawn'],
    });
    seen.observe(career, { subtree: true, childList: true });
  });
}

/**
 * Show that the observers see a long task: one of 120 ms, made on purpose, before the form is
 * submitted. Where the browser reports long animation frames, the frame has to be seen too.
 */
async function observersWork(page: Page): Promise<void> {
  // In a task of the page's own: the browser does not count the test's evaluating as the page's.
  const asked = await page.evaluate(() => {
    const now = (window as unknown as Measured).__now;
    setTimeout(() => {
      const t = now();
      while (now() - t < 120);
    }, 0);
    return now();
  });
  // Seen once it has ended, which is after it was asked for: a long task the page had before,
  // such as the work timed on a processor slowed, is not taken for it.
  await page.waitForFunction(
    (asked) => {
      const s = (window as unknown as Measured).__speed();
      const seen = (e: { start: number; duration: number }): boolean =>
        e.duration >= 110 && e.start + e.duration > asked;
      return s.tasks.some(seen) && (!s.frames || s.frames.some(seen));
    },
    asked,
    { timeout: 10_000 },
  );
}

/** Submit a username from the home page and wait for every game. */
async function submit(page: Page, user: string): Promise<Speed> {
  await observersWork(page);
  await page.locator('#user').fill(user);
  await page.locator('#go button').click();
  // Waited for in the page, so that nothing of the test's own runs there while it is measured.
  await page.evaluate(() => (window as unknown as Measured).__done);
  const s = await page.evaluate(() => (window as unknown as Measured).__speed());
  await reportDone(page, 180_000);
  await expect(page.locator('#cr-c'), 'the career section, its picture filled in').toHaveAttribute(
    'data-drawn',
    '1',
  );
  return s;
}

/**
 * Put what one lookup measured on the record, and hold it to the limits: the marks in the order a
 * lookup makes them, the first report drawn within 3 seconds of the submit (or `drawn` ms), no
 * long task of 100 ms or more, and the report drawn again at most every 2 seconds while games
 * arrive, and once in full at the end. Every limit missed is said, and not only the first.
 */
function hold(info: TestInfo, visit: string, s: Speed, drawn = 3000): void {
  const sum = summary(s);
  note(info, visit, JSON.stringify(sum));
  expect.soft(outOfOrder(s), `${visit}: the marks, in the order a lookup makes them`).toEqual([]);
  expect.soft(sum.drawn, `${visit}: the first report drawn, in ms after the submit`).toBeLessThan(drawn);
  expect.soft(sum.longest, `${visit}: the longest task of the page's main thread, in ms`).toBeLessThan(100);
  expect.soft(reportsWrong(s), `${visit}: the reports the worker sent`).toEqual([]);
}

const load = (): string =>
  loadavg()
    .map((n) => n.toFixed(2))
    .join(', ');

const BIG = USERS[20000];

/** A visitor whose page writes down its own speed. */
async function measured(visitor: (options?: VisitorOptions) => Promise<Visitor>): Promise<Visitor> {
  const v = await visitor();
  await v.context.addInitScript(observe);
  return v;
}

test('20,000 games: the first report within 3 seconds of the submit, and the page never busy for 100 ms', async ({
  visitor,
}, info) => {
  test.setTimeout(240_000);
  const { page } = await measured(visitor);
  await page.goto(NEW);
  const s = await submit(page, BIG);
  note(info, 'machine', `load average ${load()}`);
  hold(info, 'first visit', s);
  await expect(page.locator('#who p')).toContainText('20,000 games');

  // A second visit: every finished month is in the browser, and the first report is drawn from them.
  await page.goto(NEW);
  hold(info, 'second visit', await submit(page, BIG));
});

test('20,000 games on a processor four times slower: the first report within 3 seconds, and the page never busy for 100 ms', async ({
  visitor,
}, info) => {
  test.setTimeout(300_000);
  const { context, page } = await measured(visitor);
  await page.goto(NEW);
  // Chromium slows the page's main thread, as a phone's would be. How far its workers are slowed
  // with it is its own business. Its clock is not slowed, so a check that waits for time to pass
  // passes at any speed: the same work is timed before and after, and on the next page too.
  const full = await page.evaluate(work, ROUNDS);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const slowed = await page.evaluate(work, ROUNDS);
  const s = await submit(page, BIG);
  note(info, 'machine', `load average ${load()}`);
  await page.goto(NEW);
  const slowedAgain = await page.evaluate(work, ROUNDS);
  const again = await submit(page, BIG);
  const times = (t: number[]): string => t.map(Math.round).join(', ');
  note(
    info,
    'the same work on the main thread',
    `${times(full.times)} ms at full speed; ${times(slowed.times)} ms slowed, ${slowedBy(full.times, slowed.times).toFixed(1)}×; ${times(slowedAgain.times)} ms on the second visit's page, ${slowedBy(full.times, slowedAgain.times).toFixed(1)}×`,
  );
  expect
    .soft(slowedBy(full.times, slowed.times), 'how many times slower the main thread was')
    .toBeGreaterThanOrEqual(3);
  expect
    .soft(slowedBy(full.times, slowedAgain.times), "how many times slower the second visit's main thread was")
    .toBeGreaterThanOrEqual(3);
  hold(info, 'first visit, 4× slower', s);
  hold(info, 'second visit, 4× slower', again);
});

/**
 * Runs in the page: settles once the career section holds `selector`, no longer reads `unlike`
 * (its text before a change, or '' for any), and has not changed for half a second, so that every
 * piece of it is in place and its picture drawn. Waited for in the page, as `submit` waits.
 */
function settled([selector, unlike]: [string, string]): Promise<void> {
  const box = document.getElementById('career')!;
  return new Promise((resolve) => {
    let quiet = 0;
    const seen = new MutationObserver(() => wait());
    const wait = (): void => {
      clearTimeout(quiet);
      quiet = window.setTimeout(() => {
        if (!box.querySelector(selector) || (unlike && box.textContent === unlike)) return;
        seen.disconnect();
        resolve();
      }, 500);
    };
    seen.observe(box, { subtree: true, childList: true, attributes: true, characterData: true });
    wait();
  });
}

// The part of the career section a visitor would pay for is the most the page puts in place at
// once: about 1,700 elements for the 20,000-game career, where the part anyone sees is under 200.
// Payments are off, so today only the preview of the lock shows it (`pass=preview`), and a visitor
// who had paid would see it in every report. Counted from just before "Unlock the full career" is
// pressed, through the key and the part unlocked, to the career drawn again for one time class.
// While it is measured, the test's own work in the page is the presses, an observer that waits
// for the page to settle, and a few short reads between the steps. Each is counted with the
// page's own tasks, so it can only make the figure worse.
test('20,000 games, the paid part of the career unlocked in the preview, on a processor four times slower: the page never busy for 100 ms', async ({
  visitor,
}, info) => {
  test.setTimeout(300_000);
  const { context, page } = await measured(visitor);
  await page.goto(NEW);
  const full = await page.evaluate(work, ROUNDS);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  await page.goto(`${NEW}?u=${BIG}&pass=preview`);
  await reportDone(page, 180_000);
  await expect(page.locator('#cr-c')).toHaveAttribute('data-drawn', '1');
  await expect(page.locator('#cr-buy')).toBeVisible();
  await page.evaluate(settled, ['.cr-locked', ''] as [string, string]);
  // Timed on the page that is measured: the slowing has to have lasted through its loading.
  const slowed = await page.evaluate(work, ROUNDS);
  note(info, 'machine', `load average ${load()}`);
  await observersWork(page);
  const from = await page.evaluate(() => (window as unknown as Measured).__now());
  await page.locator('#cr-buy').click();
  await page.evaluate(settled, ['#cr-key-in', ''] as [string, string]);
  await expect(page.locator('#cr-key-in')).toBeFocused();
  await page.keyboard.press('Enter');
  await page.evaluate(settled, ['.cr-full:not(.cr-locked)', ''] as [string, string]);
  const opened = await page.evaluate(
    () => document.getElementById('career')!.getElementsByTagName('*').length,
  );
  const before = await page.evaluate(() => document.getElementById('career')!.textContent);
  await page.locator('#filters [data-cls="blitz"]').click();
  await page.evaluate(settled, ['.cr-full:not(.cr-locked)', before] as [string, string]);
  const s = await page.evaluate(() => (window as unknown as Measured).__speed());
  const tasks = during({ ...s, submit: from }, s.tasks);
  const frames = s.frames ? during({ ...s, submit: from }, s.frames) : [];
  const longest = Math.round(Math.max(0, ...tasks.map((t) => t.duration)));
  note(
    info,
    'unlocked, then blitz',
    JSON.stringify({
      elements: opened,
      read: Math.round(s.read - from),
      longest,
      tasks: tasks.map((t) => `${Math.round(t.duration)} ms at ${Math.round(t.start - from)}`).join(', '),
      frames: frames
        .filter((f) => f.duration >= 80)
        .map(
          (f) =>
            `${Math.round(f.duration)} ms at ${Math.round(f.start - from)} (drawing ${Math.round(f.render)}; ${f.script})`,
        )
        .join(', '),
    }),
  );
  note(info, 'the same work on the main thread', `${slowedBy(full.times, slowed.times).toFixed(1)}× slower`);
  expect
    .soft(slowedBy(full.times, slowed.times), 'how many times slower the main thread was')
    .toBeGreaterThanOrEqual(3);
  // The part unlocked was drawn, and for blitz games alone afterwards.
  expect.soft(opened, 'elements in the career section, unlocked').toBeGreaterThan(1000);
  await expect(page.locator('#filters [data-cls="blitz"]')).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('#cr-c')).toHaveAttribute('data-drawn', '1');
  expect.soft(longest, "the longest task of the page's main thread, in ms").toBeLessThan(100);
});

// A phone on a mobile connection, as Lighthouse's phone profile has it (its "slow 4G"): each
// answer from chess.com comes 150 ms after it is asked for, and its body at 1.6 Mbit/s, gzipped
// as chess.com sends it. Only the three answers a first report waits for are held so: the
// profile, the list of months and the newest month, which are asked for one after another. The
// rest come at once, as in the tests above, so that the page is as busy as they make it while
// the report is drawn again.
const RTT_MS = 150;
const BITS_PER_S = 1_638_400;

/** In the worker that loads games: when the newest month's answer came, and when the first report went, on its own clock. */
interface Share {
  month: number;
  report: number;
}

/**
 * Runs in the worker that loads games. Chromium slows the page's main thread and not its workers
 * (seen in Chromium 153 and 158: a loop that took 130 ms took 130 ms slowed, in a worker, and 520
 * ms on the main thread), so the worker's part of the first report is timed here and counted four
 * times over: from the newest month's answer, which the worker then reads, keeps and works the
 * report out from, to the report it sends. Its clock is the browser's: Playwright's clock is a
 * page's only.
 */
function watch(): void {
  const w = self as unknown as {
    fetch: typeof fetch;
    postMessage: (...a: unknown[]) => void;
    __share: Share;
  };
  const share: Share = { month: 0, report: 0 };
  w.__share = share;
  const asked = w.fetch;
  w.fetch = (...a: Parameters<typeof fetch>) =>
    asked.apply(w, a).then((r) => {
      if (
        !share.month &&
        /\/games\/\d{4}\/\d\d$/.test(a[0] instanceof Request ? a[0].url : `${a[0] as string}`)
      )
        share.month = performance.now();
      return r;
    });
  const post = w.postMessage;
  w.postMessage = (...a: unknown[]) => {
    if (!share.report && (a[0] as { type?: unknown } | null)?.type === 'report')
      share.report = performance.now();
    post.apply(w, a);
  };
}

/** The worker that loads games, which the page starts as it opens. */
async function loaderOf(page: Page): Promise<Worker> {
  await expect
    .poll(() => page.workers().some((w) => w.url().includes('loader')), { timeout: 10_000 })
    .toBe(true);
  return page.workers().find((w) => w.url().includes('loader'))!;
}

// The 20,000-game fixture's newest month is small (70 KB, 17 KB gzipped). A player can have a
// month far heavier: the fixture's heaviest, 529 games and 1.9 MB, is made the newest in the
// second visit, its games sent for the newest month. On the phone's connection that month alone
// takes over 2 seconds to arrive, which nothing the page does can shorten: there the first report
// is held to 3 seconds once the three answers have come (`held`), and the figures are written
// down. docs/ROADMAP.md says what would bring it under 3 seconds.
test('20,000 games on a phone, its connection and its worker: the first report within 3 seconds, and with the heaviest month the newest, within 3 seconds of its arrival', async ({
  visitor,
}, info) => {
  test.setTimeout(300_000);
  const base = `${new URL(API).pathname}/player/${BIG}`;
  for (const heaviest of [false, true]) {
    const visit = heaviest ? 'the heaviest month the newest' : 'the fixture as it is';
    const { context, page, net } = await measured(visitor);
    const body = (path: string): string => {
      const r = net.api(path);
      if (r === 'network') throw new Error(`the stand-in has no ${path}`);
      return r.body;
    };
    const months = (JSON.parse(body(`${base}/games/archives`)) as { archives: string[] }).archives.map(
      (u) => new URL(u).pathname,
    );
    const newest = months.at(-1)!;
    const heavy = months.reduce((a, b) => (body(b).length > body(a).length ? b : a));
    const first = heaviest ? body(heavy) : body(newest);
    if (heaviest) net.instead = (path) => (path === newest ? (JSON.parse(first) as unknown) : undefined);
    const sizes = new Map([
      [base, gzipSync(body(base)).length],
      [`${base}/games/archives`, gzipSync(body(`${base}/games/archives`)).length],
      [newest, gzipSync(first).length],
    ]);
    /** How long the stand-in held each of the three answers, in ms: the connection's part. */
    let held = 0;
    net.before = (path) => {
      const bytes = sizes.get(path);
      if (bytes === undefined) return undefined;
      const ms = RTT_MS + ((bytes * 8) / BITS_PER_S) * 1000;
      held += ms;
      return new Promise((r) => setTimeout(r, ms));
    };
    await page.goto(NEW);
    const loader = await loaderOf(page);
    await loader.evaluate(watch);
    const full = await page.evaluate(work, ROUNDS);
    const cdp = await context.newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const slowed = await page.evaluate(work, ROUNDS);
    const s = await submit(page, BIG);
    const share = await loader.evaluate(() => (self as unknown as { __share: Share }).__share);
    const worker = share.report - share.month;
    const drawn = summary(s).drawn;
    const phone = drawn + 3 * worker;
    const limit = heaviest ? 3000 + held : 3000;
    note(info, 'machine', `load average ${load()}`);
    note(
      info,
      visit,
      `the newest month ${Math.round(first.length / 1024)} KB, ${Math.round(sizes.get(newest)! / 1024)} KB gzipped (month ${months.indexOf(heaviest ? heavy : newest) + 1} of ${months.length}); the three answers held ${Math.round(held)} ms; first report drawn ${drawn} ms after the submit, the main thread ${slowedBy(full.times, slowed.times).toFixed(1)}× slower; the worker took ${Math.round(worker)} ms from the newest month's answer to the first report, so ${Math.round(phone)} ms with the worker counted four times over, ${Math.round(phone - held)} ms of it the page's own`,
    );
    hold(info, visit, s, limit);
    expect
      .soft(slowedBy(full.times, slowed.times), `${visit}: how many times slower the main thread was`)
      .toBeGreaterThanOrEqual(3);
    expect.soft(held, `${visit}: the three answers were held`).toBeGreaterThan(3 * RTT_MS);
    expect.soft(share.month, `${visit}: the worker heard the newest month's answer`).toBeGreaterThan(0);
    expect.soft(share.report, `${visit}: the worker sent a report after it`).toBeGreaterThan(share.month);
    expect
      .soft(
        phone,
        `${visit}: the first report drawn, the worker's part counted four times, in ms after the submit`,
      )
      .toBeLessThan(limit);
  }
});
