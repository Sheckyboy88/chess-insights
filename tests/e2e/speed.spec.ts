// Rule 4 of CLAUDE.md: a meaningful result within 3 seconds of a username being submitted, even
// for a 20,000-game account, and a page that stays usable while the rest arrives: the step's
// "done when" asks that the main thread is never blocked for more than 100 ms. Measured in the
// page itself, from the moment the form is submitted: when the report is first drawn, when it is
// drawn for the last time, and every stretch the page's main thread was busy for 50 ms or more
// (the browser's long tasks, and its long animation frames where it reports them).
//
// Before each measurement the observers are shown to work: a task of 120 ms, made on purpose,
// has to be seen. Nothing of the test's own runs in the page while it is measured: the end is
// waited for inside the page, and the test's checks of the page come after it.
//
// The games come from the stand-in at once. A real visitor waits for chess.com as well, and on
// a first visit the first report waits for three answers: the profile, the list of months, and
// the newest month.

import { loadavg } from 'node:os';
import type { Page } from '@playwright/test';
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

/** What the page writes down about itself, from before its own scripts run. */
interface Speed {
  /** performance.now() when the form was submitted. */
  submit: number;
  /** When the report was first on the page, and the frame it was first drawn in. */
  first: number;
  firstFrame: number;
  /** When the line above the report went, every game in: the last drawing. */
  done: number;
  /** When the report's body was written, once for each spell of writing, half a second apart at least. */
  draws: number[];
  tasks: { start: number; duration: number }[];
  /** Long animation frames, where the browser reports them; null where it does not. */
  frames: Frame[] | null;
}

/** A long animation frame: when it began, how long it took, how long it blocked, how long it drew. */
interface Frame {
  start: number;
  duration: number;
  blocking: number;
  /** The rendering at its end: style, layout and paint. */
  render: number;
  /** What ran in it for longest, and for how long. */
  script: string;
}

/** What the page offers the test. */
interface Measured {
  /** What it has written down, with every entry the browser has made so far. */
  __speed: () => Speed;
  /** Settles half a second after the line above the report has gone, every game in. */
  __done: Promise<void>;
}

/**
 * Runs in the page before anything else does. `__speed()` gives what it has written down, with
 * every entry the browser has made so far, including those it has not yet handed over.
 */
function observe(): void {
  const speed: Speed = { submit: 0, first: 0, firstFrame: 0, done: 0, draws: [], tasks: [], frames: null };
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
  page.__speed = () => {
    for (const e of tasks.takeRecords()) speed.tasks.push({ start: e.startTime, duration: e.duration });
    for (const e of frames?.takeRecords() ?? []) speed.frames!.push(frame(e));
    return speed;
  };
  let finished = (): void => undefined;
  page.__done = new Promise((resolve) => (finished = resolve));
  document.addEventListener('submit', () => (speed.submit = performance.now()), true);
  document.addEventListener('DOMContentLoaded', () => {
    const report = document.getElementById('report')!;
    const strip = document.getElementById('strip')!;
    const body = document.getElementById('body')!;
    new MutationObserver(() => {
      if (!speed.submit) return;
      if (!report.hidden && !speed.first) {
        speed.first = performance.now();
        requestAnimationFrame(() => (speed.firstFrame = performance.now()));
      }
      if (speed.first && strip.hidden && !speed.done) {
        speed.done = performance.now();
        setTimeout(finished, 500);
      }
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
    // A report put in place a piece at a time is one drawing: its pieces follow each other closely.
    let last = 0;
    new MutationObserver(() => {
      if (!speed.submit) return;
      const now = performance.now();
      if (!last || now - last > 500) speed.draws.push(now);
      last = now;
    }).observe(body, { subtree: true, childList: true, characterData: true });
  });
}

/**
 * Show that the observers see a long task: one of 120 ms, made on purpose, before the form is
 * submitted. Where the browser reports long animation frames, the frame has to be seen too.
 */
async function observersWork(page: Page): Promise<void> {
  // In a task of the page's own: the browser does not count the test's evaluating as the page's.
  await page.evaluate(() =>
    setTimeout(() => {
      const t = performance.now();
      while (performance.now() - t < 120);
    }, 0),
  );
  await page.waitForFunction(
    () => {
      const s = (window as unknown as Measured).__speed();
      return s.tasks.some((t) => t.duration >= 110) && (!s.frames || s.frames.some((f) => f.duration >= 110));
    },
    null,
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

/** The numbers, from the submit on, in whole milliseconds. */
function summary(s: Speed): {
  first: number;
  drawn: number;
  done: number;
  draws: number;
  longest: number;
  tasks: string;
  frames: string;
  frame: string;
} {
  // Every entry that ends after the submit: the task that handles the submit is one of them.
  const during = <T extends { start: number; duration: number }>(list: T[]): T[] =>
    list.filter((e) => e.start + e.duration > s.submit && e.start <= s.done);
  const tasks = during(s.tasks);
  const frames = s.frames ? during(s.frames) : null;
  return {
    first: Math.round(s.first - s.submit),
    drawn: Math.round(s.firstFrame - s.submit),
    done: Math.round(s.done - s.submit),
    draws: s.draws.length,
    longest: Math.round(Math.max(0, ...tasks.map((t) => t.duration))),
    // Each long task as its length, and when it began after the submit: "64 ms at -12".
    tasks: tasks.map((t) => `${Math.round(t.duration)} ms at ${Math.round(t.start - s.submit)}`).join(', '),
    frames: (frames ?? [])
      .filter((f) => f.duration >= 80)
      .map(
        (f) =>
          `${Math.round(f.duration)} ms at ${Math.round(f.start - s.submit)} (drawing ${Math.round(f.render)}; ${f.script})`,
      )
      .join(', '),
    frame: frames
      ? `${frames.length} long animation frames, the longest ${Math.round(Math.max(0, ...frames.map((f) => f.duration)))} ms, blocking for ${Math.round(Math.max(0, ...frames.map((f) => f.blocking)))} ms and drawing for ${Math.round(Math.max(0, ...frames.map((f) => f.render)))} ms at most`
      : 'no long animation frames reported by this browser',
  };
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
  const s = summary(await submit(page, BIG));
  note(info, 'machine', `load average ${load()}`);
  note(info, 'first visit', JSON.stringify(s));
  expect(s.drawn).toBeLessThan(3000);
  expect(s.longest).toBeLessThan(100);
  // While months arrive the report is drawn again at most every 2 seconds, and once at the end.
  // (A tenth of a second is allowed for the messages between the worker and the page.)
  expect(s.draws).toBeLessThanOrEqual(2 + Math.floor((s.done - s.first + 100) / 2000));
  await expect(page.locator('#who p')).toContainText('20,000 games');

  // A second visit: every finished month is in the browser, and the first report is drawn from them.
  await page.goto(NEW);
  const again = summary(await submit(page, BIG));
  note(info, 'second visit', JSON.stringify(again));
  expect(again.drawn).toBeLessThan(3000);
  expect(again.longest).toBeLessThan(100);
});

test('20,000 games on a processor four times slower: the first report within 3 seconds, and the page never busy for 100 ms', async ({
  visitor,
}, info) => {
  test.setTimeout(300_000);
  const { context, page } = await measured(visitor);
  await page.goto(NEW);
  // Chromium slows the page's main thread, as a phone's would be. How far its workers are slowed
  // with it is its own business.
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const s = summary(await submit(page, BIG));
  note(info, 'machine', `load average ${load()}`);
  note(info, 'first visit, 4× slower', JSON.stringify(s));
  await page.goto(NEW);
  const again = summary(await submit(page, BIG));
  note(info, 'second visit, 4× slower', JSON.stringify(again));
  expect(s.drawn).toBeLessThan(3000);
  expect(again.drawn).toBeLessThan(3000);
  expect(s.longest).toBeLessThan(100);
  expect(again.longest).toBeLessThan(100);
});
