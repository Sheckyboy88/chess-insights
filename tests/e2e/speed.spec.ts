// Rule 4 of CLAUDE.md: a meaningful result within 3 seconds of a username being submitted, even
// for a 20,000-game account, and a page that stays usable while the rest arrives: the step's
// "done when" asks that the main thread is never blocked for more than 100 ms. Measured in the
// page itself, from the moment the form is submitted: when the report is first drawn, each report
// the worker sends while games arrive and the last, and every stretch the page's main thread was
// busy for 50 ms or more (the browser's long tasks, and its long animation frames where it
// reports them), up to the moment the numbers are read, half a second after the last drawing.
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
// the newest month.

import { loadavg } from 'node:os';
import type { Page, TestInfo } from '@playwright/test';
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
  /** Settles half a second after the line above the report has gone, every game in. */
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
    new MutationObserver(() => {
      if (!speed.submit) return;
      if (!report.hidden && !speed.first) {
        speed.first = now();
        // Heard when the browser renders the report for the first time, once it is laid out.
        new ResizeObserver((_, heard) => {
          speed.firstFrame = now();
          heard.disconnect();
        }).observe(report);
      }
      if (speed.first && strip.hidden && !speed.done) {
        speed.done = now();
        setTimeout(finished, 500);
      }
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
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
  return s;
}

/**
 * Put what one lookup measured on the record, and hold it to the limits: the marks in the order a
 * lookup makes them, the first report drawn within 3 seconds of the submit, no long task of
 * 100 ms or more, and the report drawn again at most every 2 seconds while games arrive, and once
 * in full at the end. Every limit missed is said, and not only the first.
 */
function hold(info: TestInfo, visit: string, s: Speed): void {
  const sum = summary(s);
  note(info, visit, JSON.stringify(sum));
  expect.soft(outOfOrder(s), `${visit}: the marks, in the order a lookup makes them`).toEqual([]);
  expect.soft(sum.drawn, `${visit}: the first report drawn, in ms after the submit`).toBeLessThan(3000);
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
