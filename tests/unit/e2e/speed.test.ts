// What the speed test counts, and the sums it makes of what a page wrote down about itself
// (tests/e2e/support/speed.ts), held to values written by hand. tests/e2e/speed.spec.ts makes the
// same sums of what a real page wrote down, in Chromium.

import { describe, expect, it } from 'vitest';
import {
  allowedReports,
  outOfOrder,
  REDRAW,
  reportsWrong,
  ROUNDS,
  shortestBetween,
  slowedBy,
  summary,
  work,
  type Drawing,
  type Speed,
} from '../../e2e/support/speed.ts';
import { REDRAW_MS } from '../../../src/worker/host.ts';

/** Reports sent while games arrive, at these moments, and the last, in full, at `last`. */
const sent = (partial: readonly number[], last: number): Drawing[] => [
  ...partial.map((at) => ({ at, final: false })),
  { at: last, final: true },
];

/**
 * A lookup that went as it should, in the page's clock: submitted at 1,000 ms, a first report
 * 140 ms later and one every two seconds after it, the last at 7,900 ms, every game in at
 * 8,000 ms, the career section drawn at 8,800 ms, and the numbers read half a second after that.
 */
const lookup = (over: Partial<Speed> = {}): Speed => ({
  submit: 1000,
  first: 1150,
  firstFrame: 1160,
  done: 8000,
  career: 8800,
  read: 9310,
  reports: sent([1140, 3150, 5160, 7170], 7900),
  tasks: [],
  frames: [],
  ...over,
});

/** A long animation frame, beginning at `start`. */
const frame = (start: number, duration: number) => ({
  start,
  duration,
  blocking: duration - 50,
  render: 20,
  script: 'TimerHandler:setTimeout at 0 for 0 ms, laying out for 0',
});

describe('the long tasks and frames the speed test counts', () => {
  it('counts a long task that begins after the line above the report has gone, before the numbers are read', () => {
    // The chart fitted to its box, in a task of its own once every game is in (fitChart in src/ui/app.ts).
    const s = summary(lookup({ tasks: [{ start: 8001, duration: 130 }] }));
    expect(s.longest).toBe(130);
    expect(s.tasks).toBe('130 ms at 7001');
  });

  it('counts the career section’s tasks, which come after every game is in', () => {
    const s = summary(lookup({ tasks: [{ start: 8400, duration: 70 }] }));
    expect(s.longest).toBe(70);
    expect(s.tasks).toBe('70 ms at 7400');
  });

  it('counts the task that handles the submit, which began before it', () => {
    expect(summary(lookup({ tasks: [{ start: 990, duration: 60 }] })).longest).toBe(60);
  });

  it('leaves out what ended before the submit: the check that the observers work, and the work timed on a processor slowed', () => {
    const s = summary(
      lookup({
        tasks: [
          { start: 300, duration: 500 },
          { start: 870, duration: 120 },
        ],
        frames: [frame(300, 520), frame(870, 125)],
      }),
    );
    expect(s.longest).toBe(0);
    expect(s.tasks).toBe('');
    expect(s.frame).toBe(
      '0 long animation frames, the longest 0 ms, blocking for 0 ms and drawing for 0 ms at most',
    );
  });

  it('counts the long animation frames of the same stretch, and lists those of 80 ms or more', () => {
    const s = summary(lookup({ frames: [frame(870, 125), frame(1200, 60), frame(8001, 140)] }));
    expect(s.frame).toBe(
      '2 long animation frames, the longest 140 ms, blocking for 90 ms and drawing for 20 ms at most',
    );
    expect(s.frames).toBe(
      '140 ms at 7001 (drawing 20; TimerHandler:setTimeout at 0 for 0 ms, laying out for 0)',
    );
  });

  it('says so of a browser that reports no long animation frames', () => {
    expect(summary(lookup({ frames: null })).frame).toBe('no long animation frames reported by this browser');
  });

  it('gives each mark from the submit on', () => {
    expect(summary(lookup())).toMatchObject({
      first: 150,
      drawn: 160,
      done: 7000,
      career: 7800,
      read: 8310,
      reports: 5,
      allowed: 5,
      between: 2010,
    });
  });
});

describe('the marks, in the order a lookup makes them', () => {
  it('finds nothing wrong with a lookup that went as it should', () => {
    expect(outOfOrder(lookup())).toEqual([]);
  });

  it('says the frame is missing when the first report was never drawn, which would give a time below zero', () => {
    const s = lookup({ firstFrame: 0 });
    expect(summary(s).drawn).toBe(-1000);
    expect(outOfOrder(s)).toEqual(['the frame it was first drawn in: missing']);
  });

  it('says the submit is missing when it was not seen, and a report from the worker when none came', () => {
    expect(outOfOrder(lookup({ submit: 0 }))).toEqual(['the submit: missing']);
    expect(outOfOrder(lookup({ reports: [] }))).toEqual([
      'the first report from the worker: missing',
      'the last report from the worker: missing',
    ]);
  });

  it('says so when the report was on the page before the worker sent it, or drawn no later than it was put there', () => {
    expect(outOfOrder(lookup({ first: 1130, firstFrame: 1130 }))).toEqual([
      'the report on the page (130 ms) came before the first report from the worker (140 ms)',
      'the frame it was first drawn in (130 ms) came no later than the report on the page (130 ms)',
    ]);
  });

  it('says so when the first report came no later than the submit', () => {
    expect(outOfOrder(lookup({ reports: sent([1000], 7900) }))).toEqual([
      'the first report from the worker (0 ms) came no later than the submit (0 ms)',
    ]);
  });

  it('says so when every game was in before the last report came, or the numbers were read before it', () => {
    expect(outOfOrder(lookup({ done: 7800 }))).toEqual([
      'every game in (6800 ms) came before the last report from the worker (6900 ms)',
    ]);
    expect(outOfOrder(lookup({ done: 7800, career: 7800, read: 7800 }))).toEqual([
      'every game in (6800 ms) came before the last report from the worker (6900 ms)',
      'the career section drawn (6800 ms) came no later than every game in (6800 ms)',
      'the numbers read (6800 ms) came no later than the career section drawn (6800 ms)',
    ]);
  });

  it('says so when the career section was drawn no later than every game was in, or never', () => {
    expect(outOfOrder(lookup({ career: 8000 }))).toEqual([
      'the career section drawn (7000 ms) came no later than every game in (7000 ms)',
    ]);
    expect(outOfOrder(lookup({ career: 0 }))).toEqual(['the career section drawn: missing']);
  });

  it('lets a report be put on the page in the moment it arrives, and the line above it go in the moment the last arrives', () => {
    expect(outOfOrder(lookup({ first: 1140, done: 7900 }))).toEqual([]);
  });
});

describe('the reports the worker sent for one lookup', () => {
  it('holds them to the same two seconds as the worker', () => {
    expect(REDRAW).toBe(2000);
    expect(REDRAW_MS).toBe(REDRAW);
  });

  it('allows one at once, one every two seconds while games arrive, and the last, in full, as soon as every game is in', () => {
    expect(allowedReports(lookup())).toBe(5);
    expect(reportsWrong(lookup())).toEqual([]);
  });

  it('refuses a report every 400 ms', () => {
    const every400 = Array.from({ length: 16 }, (_, i) => 1140 + 400 * i);
    expect(reportsWrong(lookup({ reports: sent(every400, 7900) }))).toEqual([
      'the worker sent 17 reports in 6760 ms, where 5 at most were expected',
    ]);
  });

  it('allows a tenth of a second for the messages between the worker and the page, and no more', () => {
    // Every report 50 ms early: 100 ms short in all, and allowed.
    expect(reportsWrong(lookup({ reports: sent([1000, 2950, 4900], 4950) }))).toEqual([]);
    // Every report 150 ms early: 300 ms short, and not allowed.
    expect(reportsWrong(lookup({ reports: sent([1000, 2850, 4700], 4750) }))).toEqual([
      'the worker sent 4 reports in 3750 ms, where 3 at most were expected',
    ]);
  });

  it('wants one report in full, and that it is the last', () => {
    const wrongWith = (reports: Drawing[]): string[] => reportsWrong(lookup({ reports }));
    expect(wrongWith(sent([1140, 3150], 3200).slice(0, 2))).toEqual([
      'the worker sent 0 reports in full, and the last was not one: one, the last, was expected',
    ]);
    expect(
      wrongWith([
        { at: 1140, final: true },
        { at: 1200, final: false },
      ]),
    ).toEqual(['the worker sent 1 report in full, and the last was not one: one, the last, was expected']);
    expect(
      wrongWith([
        { at: 1140, final: true },
        { at: 1200, final: true },
      ]),
    ).toEqual(['the worker sent 2 reports in full, and the last was one: one, the last, was expected']);
  });

  it('wants two at least, so that a count that saw none is not taken for a page that drew little', () => {
    expect(reportsWrong(lookup({ reports: [] }))).toEqual([
      'the worker sent 0 reports, where two at least were expected',
    ]);
    expect(reportsWrong(lookup({ reports: [{ at: 1140, final: true }] }))).toEqual([
      'the worker sent 1 report, where two at least were expected',
    ]);
  });

  it('gives the shortest time between two reports while games arrived, leaving out the last, which is not kept waiting', () => {
    expect(shortestBetween(lookup({ reports: sent([1140, 3150, 5100, 7170], 7200) }))).toBe(1950);
    expect(shortestBetween(lookup({ reports: sent([1140], 1300) }))).toBeNull();
  });
});

describe('how much slower the main thread ran', () => {
  it('compares the middle round of each, so that neither a round still being compiled nor one slowed for part of its time decides', () => {
    // As in Chromium 158 on 17 December 2026: three rounds of five times as long while the work
    // was compiled, and, slowed, a round of 61 ms among rounds of about 108.
    const full = [150, 142, 132, 27, 27, 27, 26, 27, 27, 26, 27];
    const slowed = [469, 597, 110, 98, 61, 111, 106, 108, 108, 107, 108];
    expect(slowedBy(full, slowed)).toBe(4);
    expect(slowedBy(full, full)).toBe(1);
  });

  it('times the same work in every round, whatever the clock says: the same sum, every time', () => {
    const once = work(1);
    expect(once.times).toHaveLength(1);
    expect(once.times[0]).toBeGreaterThan(0);
    // 20,000,000 steps of the same sum, from 0.
    expect(once.sum).toBe(1818990208);
  });

  it('times enough rounds that the middle one comes after three rounds still being compiled, and three more out of the way', () => {
    expect(ROUNDS).toBeGreaterThanOrEqual(7);
    expect(ROUNDS % 2).toBe(1);
  });
});
