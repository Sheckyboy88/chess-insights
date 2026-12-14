// What to do when the browser has no picture to give.
//
// Chromium answers a screenshot command with "Unable to capture screenshot" when its copy of
// what was drawn comes back empty. The words are sent from one place in Chromium, the branch
// that finds the captured image empty (PageHandler::ScreenshotCaptured, in
// content/browser/devtools/protocol/page_handler.cc). Two things are known to bring them, and
// in both the browser's GPU process dies while the picture is being taken: a page too tall for
// it to draw, every time, and that process being killed several times during one picture.
//
// It happened on CI on 14 December 2026, in the first run of `main` after step 2. The two pages
// of one comparison had been read and found the same, and the first picture of them stopped on
// those words, on files that had passed 17 minutes before. The deploy waited for a second run.
// What brought it about that once is not known. tests/README.md has the account.
//
// So a picture the browser could not take is taken again, once, after a pause, and that is put
// on the record, with the browser's own count of the GPU processes it has lost. A picture it
// refuses twice fails its test. Any other failure is passed on as it comes. This file has no
// imports, so that tests/unit/e2e/retake.test.ts can run it in Node.

/** The words Chromium answers with when it has no picture to give. */
export const NO_PICTURE = 'Unable to capture screenshot';

/** The pause before a picture is taken again, in milliseconds. */
export const PAUSE_MS = 250;

/**
 * How many pictures one test may have taken again. A comparison takes its two pictures at the
 * same moment in one browser, so two is one comparison's worth.
 */
export const PER_TEST = 2;

export interface Retaking {
  /** Asked when the browser had no picture to give: may this one be taken again? */
  allowed: () => boolean;
  /** Told that a picture is about to be taken again, in words a person can read in a log. Waited for. */
  say: (what: string) => unknown;
  /** Wait this many milliseconds. A test of this function passes a stand-in, and no time goes by. */
  pause: (ms: number) => Promise<unknown>;
}

const firstLine = (e: Error): string => e.message.split('\n')[0].trim();

/**
 * Whether a failure is the browser saying that it had no picture to give: Playwright's first
 * line ends with Chromium's words. The same words further down, in a call log, are another failure.
 */
export function refused(e: unknown): e is Error {
  return e instanceof Error && firstLine(e).endsWith(NO_PICTURE);
}

/**
 * Take a picture with `take`. If the browser answers that it had none to give, and one more
 * is allowed, say so, pause, and take it again, once. `take` is the whole of the taking, with
 * whatever is done to the page first, so that the second picture is taken as the first was.
 */
export async function retake<T>(take: () => Promise<T>, { allowed, say, pause }: Retaking): Promise<T> {
  try {
    return await take();
  } catch (e) {
    if (!refused(e) || !allowed()) throw e;
    await say(`the browser had no picture to give ("${firstLine(e)}")`);
    await pause(PAUSE_MS);
    return take();
  }
}

/** Says yes `limit` times, and then no: what `allowed` is for one test. */
export function allowance(limit: number = PER_TEST): () => boolean {
  let used = 0;
  return () => used++ < limit;
}

/** One of the browser's own counts, as it gives them: how often it saw each value. */
export interface Tally {
  name: string;
  /** `low` is the value counted, and `count` how many times. `high`, where a bucket ends, is not read. */
  buckets: { low: number; high: number; count: number }[];
}

/**
 * How Chromium counts the ways a GPU process ended. Two were seen on 14 December 2026. It
 * counts 2 for a process ended by a kill signal from outside, which is what a machine short of
 * memory sends. It counts 3 for one ended by a signal that a fault raises, as when the process
 * stops itself for a page too tall.
 */
const ENDINGS: Record<number, string> = { 2: 'killed from outside', 3: 'crashed' };

/**
 * The GPU processes a browser has lost, in words, from its own counts: how many, how each
 * ended, and for those that crashed the exit code the browser counted. That code was the
 * signal's number on a machine that keeps no core dump, and 100 on one that does.
 */
export function lostSoFar(tallies: Tally[]): string {
  const counts = (name: string): Tally['buckets'] => tallies.find((t) => t.name === name)?.buckets ?? [];
  const ended = counts('GPU.GPUProcessTerminationStatus2');
  const total = ended.reduce((n, b) => n + b.count, 0);
  if (!total) return 'none';
  const how = ended.map((b) => `${ENDINGS[b.low] ?? `status ${b.low}`}: ${b.count}`);
  const codes = counts('GPU.GPUProcessExitCode').map((b) => `exit code ${b.low}: ${b.count}`);
  return `${total} (${[...how, ...codes].join('; ')})`;
}

/**
 * A line that GitHub's runner turns into a warning on the page of the run that printed it.
 * The runner reads `%`, and a line break, in its own way, so they are written as it asks.
 */
export function gitHubWarning(title: string, message: string): string {
  const plain = (s: string): string => s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
  // In a title, a colon or a comma would end it.
  const titled = plain(title).replace(/:/g, '%3A').replace(/,/g, '%2C');
  return `::warning title=${titled}::${plain(message)}`;
}
