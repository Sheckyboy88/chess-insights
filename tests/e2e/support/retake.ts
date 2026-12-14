// What to do when the browser has no picture to give.
//
// To take a picture of a whole page, Chromium makes the page's view as large as the picture
// and copies what was drawn there. When the copy comes back empty, it answers the command
// with "Unable to capture screenshot". The words are sent from one place in Chromium, the
// branch that finds the captured image empty (PageHandler::ScreenshotCaptured, in
// content/browser/devtools/protocol/page_handler.cc). Nothing of the page has been looked at
// by then: a test that stops there has learned nothing about it. The change that brought that
// copy into Chromium, in 2017, already tried an empty copy again five times at once, because
// a copy "may fail for some reason and retrying would likely help" (Chromium code review
// 2732923002).
//
// It happened on CI on 14 December 2026, in the first run of `main` after step 2. One
// comparison of the home page stopped on those words, on files that had passed a quarter of
// an hour before, and the deploy had to wait for a second run. tests/README.md has the account.
//
// So a picture the browser could not take is taken again after a pause, a set number of
// times, and every such time is put on the record. A picture that can never be taken still
// fails its test, in the browser's own words. Any other failure is passed on as it comes.

/** The words Chromium answers with when it has no picture to give. */
export const NO_PICTURE = 'Unable to capture screenshot';

/** How many times a picture is taken before the browser's answer is believed. */
export const TAKES = 3;

/** The pause before the second take, in milliseconds. The pause before the third is twice as long. */
export const PAUSE_MS = 250;

export interface Retaking {
  /** Wait this many milliseconds. A test of this function passes a stand-in, and no time goes by. */
  pause: (ms: number) => Promise<unknown>;
  /** Told each time a picture has to be taken again, in words a person can read in a log. */
  say: (what: string) => void;
}

const firstLine = (e: Error): string => e.message.split('\n')[0].trim();

/**
 * Take a picture with `take`. If the browser answers that it had none to give, pause and take
 * it again, up to `TAKES` times in all. `take` is the whole of the taking, with whatever is
 * done to the page first, so that a second picture is taken as the first one was.
 */
export async function retake<T>(take: () => Promise<T>, { pause, say }: Retaking): Promise<T> {
  for (let n = 1; ; n++) {
    try {
      return await take();
    } catch (e) {
      if (n === TAKES || !(e instanceof Error) || !e.message.includes(NO_PICTURE)) throw e;
      say(`the browser had no picture to give on take ${n} of ${TAKES} ("${firstLine(e)}")`);
      await pause(PAUSE_MS * n);
    }
  }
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
