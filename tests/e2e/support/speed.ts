// What the speed test makes of what the page writes down about itself (tests/e2e/speed.spec.ts):
// which of the browser's entries are counted, whether the marks came in the order a lookup makes
// them, whether the worker drew the report no more often than it should, and how much slower the
// page's main thread was made. This file has no imports, so that tests/unit/e2e/speed.test.ts can
// hold each of these to values written by hand, in Node.

/** A stretch of the page's main thread: when it began, and how long it took, in ms. */
export interface Span {
  start: number;
  duration: number;
}

/** A long animation frame: when it began, how long it took, how long it blocked, how long it drew. */
export interface Frame extends Span {
  blocking: number;
  /** The rendering at its end: style, layout and paint. */
  render: number;
  /** What ran in it for longest, and for how long. */
  script: string;
}

/** A report the worker sent the page, which the page draws: when it arrived, and whether it was the one in full. */
export interface Drawing {
  at: number;
  final: boolean;
}

/**
 * What the page writes down about itself, from before its own scripts run. Every time is the
 * browser's own clock, the one its long tasks and frames are dated by (tests/e2e/speed.spec.ts
 * says why that is not the page's performance.now()).
 */
export interface Speed {
  /** When the form was submitted. */
  submit: number;
  /** When the report was first on the page, and the frame it was first drawn in. */
  first: number;
  firstFrame: number;
  /** When the line above the report went, every game in. */
  done: number;
  /**
   * When the career section had been drawn, its picture filled in, once every game was in. It is
   * worked out in a worker of its own and put in place after the report, so the page's thread is
   * counted until then.
   */
  career: number;
  /** When the test last asked the page for all this. Every entry the browser had made by then is here. */
  read: number;
  /** Every report the worker sent the page after the submit, in the order they arrived. */
  reports: Drawing[];
  /** The browser's long tasks: 50 ms or more of the page's main thread. */
  tasks: Span[];
  /** Long animation frames, where the browser reports them; null where it does not. */
  frames: Frame[] | null;
}

/**
 * While games arrive, the worker draws the report again at most this often, in ms. Written out
 * here, and not read from REDRAW_MS in src/worker/host.ts, so that a change there is noticed
 * here too. tests/unit/worker/host.test.ts holds REDRAW_MS to the same two seconds.
 */
export const REDRAW = 2000;

/** Allowed for the messages between the worker and the page, in ms. */
export const SLACK = 100;

/**
 * Every entry that ends after the submit: the task that handles the submit began before it, and
 * is one of them. Every entry the browser made before the numbers were read is counted, so the
 * last task of the last drawing is, which comes after the line above the report has gone: the
 * chart fitted to its box, in a task of its own (`fitChart` in src/ui/app.ts), and the career
 * section, put in place and its picture filled in.
 */
export const during = <T extends Span>(s: Speed, list: readonly T[]): T[] =>
  list.filter((e) => e.start + e.duration > s.submit);

/** A mark in the page's clock, and what it marks. A mark that never came is 0. */
interface Mark {
  name: string;
  at: number;
}

/**
 * The marks that did not come in the order a lookup makes them: the submit, the first report
 * from the worker, the report on the page, and the frame it was first drawn in; then the last
 * report from the worker, every game in, the career section drawn, and the numbers read. A mark that never came is said to
 * be missing: a frame that never came would otherwise give the first drawing a time below zero,
 * which is within any limit. Empty when all is well.
 */
export function outOfOrder(s: Speed): string[] {
  const mark = (name: string, at: number | undefined): Mark => ({ name, at: at ?? 0 });
  const submit = mark('the submit', s.submit);
  const sent = mark('the first report from the worker', s.reports[0]?.at);
  const shown = mark('the report on the page', s.first);
  const frame = mark('the frame it was first drawn in', s.firstFrame);
  const last = mark('the last report from the worker', s.reports.at(-1)?.at);
  const done = mark('every game in', s.done);
  const career = mark('the career section drawn', s.career);
  const read = mark('the numbers read', s.read);
  const wrong = [submit, sent, shown, frame, last, done, career, read]
    .filter((m) => !(m.at > 0))
    .map((m) => `${m.name}: missing`);
  // Each pair in the order it comes. A report arrives and is put on the page in one task, so
  // those two can share a moment, and so can the last report and the line above it going.
  const pairs: [Mark, Mark, 'later' | 'no sooner'][] = [
    [submit, sent, 'later'],
    [sent, shown, 'no sooner'],
    [shown, frame, 'later'],
    [shown, done, 'no sooner'],
    [last, done, 'no sooner'],
    [done, career, 'later'],
    [career, read, 'later'],
  ];
  // Said with each mark's time after the submit.
  const at = (m: Mark): string => `${m.name} (${Math.round(m.at - s.submit)} ms)`;
  for (const [a, b, how] of pairs) {
    if (!(a.at > 0 && b.at > 0)) continue;
    if (how === 'later' ? b.at > a.at : b.at >= a.at) continue;
    wrong.push(`${at(b)} came ${how === 'later' ? 'no later than' : 'before'} ${at(a)}`);
  }
  return wrong;
}

/**
 * How many reports the worker may send for one lookup: one as soon as it has games to draw, one
 * at most every two seconds after it while games arrive, and the last, in full, once every game
 * is in. That one is not kept waiting, so it can follow the one before it at once.
 */
export function allowedReports(s: Speed): number {
  const r = s.reports;
  return r.length ? 2 + Math.floor((r[r.length - 1].at - r[0].at + SLACK) / REDRAW) : 0;
}

/** What is wrong with the reports the worker sent for one lookup (`allowedReports`). Empty when all is well. */
export function reportsWrong(s: Speed): string[] {
  const r = s.reports;
  // At the least, a first report while games arrive and the last in full: fewer, and the count
  // below has seen nothing to count.
  if (r.length < 2)
    return [
      `the worker sent ${r.length} report${r.length === 1 ? '' : 's'}, where two at least were expected`,
    ];
  const wrong: string[] = [];
  const full = r.filter((d) => d.final).length;
  if (full !== 1 || !r[r.length - 1].final)
    wrong.push(
      `the worker sent ${full} report${full === 1 ? '' : 's'} in full, and the last ${r[r.length - 1].final ? 'was' : 'was not'} one: one, the last, was expected`,
    );
  const allowed = allowedReports(s);
  if (r.length > allowed)
    wrong.push(
      `the worker sent ${r.length} reports in ${Math.round(r[r.length - 1].at - r[0].at)} ms, where ${allowed} at most were expected`,
    );
  return wrong;
}

/** The shortest time between two reports sent while games arrived, or null where there were not two. */
export function shortestBetween(s: Speed): number | null {
  const partial = s.reports.filter((d) => !d.final);
  if (partial.length < 2) return null;
  return Math.min(...partial.slice(1).map((d, i) => d.at - partial[i].at));
}

/** The numbers, from the submit on, in whole milliseconds. */
export interface Summary {
  /** From the submit to the report on the page, and to the frame it was first drawn in. */
  first: number;
  drawn: number;
  /** From the submit to every game in, to the career section drawn, and to the numbers read. */
  done: number;
  career: number;
  read: number;
  /** How many reports the worker sent, how many it could have, and the shortest time between two while games arrived. */
  reports: number;
  allowed: number;
  between: number | null;
  /** The longest of the long tasks counted (`during`), or 0 where there were none. */
  longest: number;
  /** Each long task counted, as its length and when it began after the submit: "64 ms at -12". */
  tasks: string;
  /** Each long animation frame of 80 ms or more counted, with what it spent its time on. */
  frames: string;
  /** The long animation frames counted, in one line. */
  frame: string;
}

export function summary(s: Speed): Summary {
  const tasks = during(s, s.tasks);
  const frames = s.frames ? during(s, s.frames) : null;
  const most = (list: readonly number[]): number => Math.round(Math.max(0, ...list));
  const between = shortestBetween(s);
  return {
    first: Math.round(s.first - s.submit),
    drawn: Math.round(s.firstFrame - s.submit),
    done: Math.round(s.done - s.submit),
    career: Math.round(s.career - s.submit),
    read: Math.round(s.read - s.submit),
    reports: s.reports.length,
    allowed: allowedReports(s),
    between: between === null ? null : Math.round(between),
    longest: most(tasks.map((t) => t.duration)),
    tasks: tasks.map((t) => `${Math.round(t.duration)} ms at ${Math.round(t.start - s.submit)}`).join(', '),
    frames: (frames ?? [])
      .filter((f) => f.duration >= 80)
      .map(
        (f) =>
          `${Math.round(f.duration)} ms at ${Math.round(f.start - s.submit)} (drawing ${Math.round(f.render)}; ${f.script})`,
      )
      .join(', '),
    frame: frames
      ? `${frames.length} long animation frames, the longest ${most(frames.map((f) => f.duration))} ms, blocking for ${most(frames.map((f) => f.blocking))} ms and drawing for ${most(frames.map((f) => f.render))} ms at most`
      : 'no long animation frames reported by this browser',
  };
}

/**
 * The same work for the page's main thread, `rounds` times, each timed by the browser's own clock
 * (a PerformanceMark's time: in the page, performance.now() is Playwright's clock). The same sums
 * every time, so that only how fast the thread runs can change how long it takes. It runs in the
 * page (page.evaluate), so it names nothing outside itself.
 */
export function work(rounds: number): { times: number[]; sum: number } {
  const now = (): number => new PerformanceMark('work').startTime;
  const times: number[] = [];
  let sum = 0;
  for (let r = 0; r < rounds; r++) {
    const start = now();
    let x = r;
    for (let i = 0; i < 20000000; i++) x = (Math.imul(x, 31) + i) | 0;
    times.push(now() - start);
    // Used, so that the loop cannot be left out.
    sum = (sum + x) | 0;
  }
  return { times, sum };
}

/** How many rounds of `work` are timed each time: most of them after the compiler has finished with it. */
export const ROUNDS = 11;

/** The middle one of some times. */
function median(times: readonly number[]): number {
  const t = [...times].sort((a, b) => a - b);
  const m = Math.floor(t.length / 2);
  return t.length % 2 ? t[m] : (t[m - 1] + t[m]) / 2;
}

/**
 * How many times longer the same work took after than before: the middle round of each. A round
 * takes five times as long while the work is still being compiled, the first three in Chromium
 * 158, and a round can be slowed for only part of its time: on 17 December 2026 one slowed round
 * took 61 ms where the others took 98 to 111. Neither is the speed of the thread.
 */
export const slowedBy = (before: readonly number[], after: readonly number[]): number =>
  median(after) / median(before);
