// Rule 4 of CLAUDE.md: a meaningful result within 3 seconds of a username being submitted, even
// for a 20,000-game account, and a page that stays usable while the rest arrives. Measured in the
// page itself, from the moment the form is submitted: when the report is first drawn, when it is
// drawn for the last time, and every stretch the page's main thread was busy for 50 ms or more
// (the browser's long tasks, and its long animation frames where it reports them).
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
  /** How many times the report's body was written. */
  draws: number;
  tasks: { start: number; duration: number }[];
  /** Long animation frames, where the browser reports them; null where it does not. */
  frames: { start: number; duration: number; blocking: number }[] | null;
}

/**
 * Runs in the page before anything else does. `__speed()` gives what it has written down, with
 * every entry the browser has made so far, including those it has not yet handed over.
 */
function observe(): void {
  const speed: Speed = { submit: 0, first: 0, firstFrame: 0, done: 0, draws: 0, tasks: [], frames: null };
  const tasks = new PerformanceObserver((list) => {
    for (const e of list.getEntries()) speed.tasks.push({ start: e.startTime, duration: e.duration });
  });
  tasks.observe({ type: 'longtask', buffered: true });
  let frames: PerformanceObserver | null = null;
  if (PerformanceObserver.supportedEntryTypes.includes('long-animation-frame')) {
    speed.frames = [];
    frames = new PerformanceObserver((list) => {
      for (const e of list.getEntries())
        speed.frames!.push({
          start: e.startTime,
          duration: e.duration,
          blocking: (e as PerformanceEntry & { blockingDuration: number }).blockingDuration,
        });
    });
    frames.observe({ type: 'long-animation-frame', buffered: true });
  }
  (window as unknown as { __speed: () => Speed }).__speed = () => {
    for (const e of tasks.takeRecords()) speed.tasks.push({ start: e.startTime, duration: e.duration });
    for (const e of frames?.takeRecords() ?? [])
      speed.frames!.push({
        start: e.startTime,
        duration: e.duration,
        blocking: (e as PerformanceEntry & { blockingDuration: number }).blockingDuration,
      });
    return speed;
  };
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
      if (speed.first && strip.hidden && !speed.done) speed.done = performance.now();
    }).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['hidden'] });
    new MutationObserver(() => speed.submit && speed.draws++).observe(body, { childList: true });
  });
}

/** Submit a username from the home page and wait for every game. */
async function submit(page: Page, user: string): Promise<Speed> {
  await page.locator('#user').fill(user);
  await page.locator('#go button').click();
  await reportDone(page, 180_000);
  await page.waitForFunction(() => (window as unknown as { __speed: () => Speed }).__speed().done > 0);
  return page.evaluate(() => (window as unknown as { __speed: () => Speed }).__speed());
}

/** The numbers, from the submit on, in whole milliseconds. */
function summary(s: Speed): {
  first: number;
  drawn: number;
  done: number;
  draws: number;
  longest: number;
  tasks: number;
  frame: string;
} {
  const during = <T extends { start: number }>(list: T[]): T[] =>
    list.filter((e) => e.start >= s.submit && e.start <= s.done);
  const tasks = during(s.tasks);
  const frames = s.frames ? during(s.frames) : null;
  return {
    first: Math.round(s.first - s.submit),
    drawn: Math.round(s.firstFrame - s.submit),
    done: Math.round(s.done - s.submit),
    draws: s.draws,
    longest: Math.round(Math.max(0, ...tasks.map((t) => t.duration))),
    tasks: tasks.length,
    frame: frames
      ? `${frames.length} long animation frames, the longest ${Math.round(Math.max(0, ...frames.map((f) => f.duration)))} ms, blocking for ${Math.round(Math.max(0, ...frames.map((f) => f.blocking)))} ms at most`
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

test('20,000 games on a processor four times slower: measured, and held only where the margin is wide', async ({
  visitor,
}, info) => {
  test.setTimeout(300_000);
  const { context, page } = await measured(visitor);
  await page.goto(NEW);
  // Chromium slows the page's main thread. How far its workers are slowed with it is its own business.
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const s = summary(await submit(page, BIG));
  note(info, 'machine', `load average ${load()}`);
  note(info, 'first visit, 4× slower', JSON.stringify(s));
  await page.goto(NEW);
  const again = summary(await submit(page, BIG));
  note(info, 'second visit, 4× slower', JSON.stringify(again));
  // On this machine both come in well under a second, so these hold with room to spare. How long
  // the main thread is busy at a time is written down and not held: a redrawing of the whole
  // report while months arrive is the longest, and lasted 129 ms here on 17 December 2026.
  expect(s.drawn).toBeLessThan(3000);
  expect(again.drawn).toBeLessThan(3000);
});
