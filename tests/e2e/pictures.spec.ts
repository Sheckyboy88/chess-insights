// A picture the browser could not take is taken again, once: `capture` in support/site.ts,
// in a real browser. tests/unit/e2e/retake.test.ts holds the rule itself, with a stand-in.
//
// The first test brings about a real refusal. A page far too tall for Chromium to draw is
// refused every time, in the words retake.ts looks for. As far as one machine can show, the
// limit is a size, and the build's and not the machine's (tests/README.md has the sum). Each
// such refusal costs the browser its GPU process two or three times over, and a browser that
// has lost it six times gives up altogether, so that test starts a browser of its own and asks
// it once. If a later Chromium gives a picture of that page, or refuses it in other words, the
// test fails, and retake.ts is then looking for words the browser no longer says. The other
// tests make the refusal up, and their first line says so.
//
// A warning on a run's page on GitHub has to mean that a picture was really taken again. So
// nothing `capture` prints in this file reaches the run's output: each test keeps it and reads it.

import type { Page } from '@playwright/test';
import { refused } from './support/retake.ts';
import { capture, expect, test } from './support/site.ts';

/** At 1440 px wide, Chromium gives no picture of a page taller than 364,352 px. This one is 1,000,000 px. */
const TOO_TALL = '<body style="margin:0;background:#888"><div style="height:1000000px"></div></body>';
const ORDINARY = '<body style="margin:0;background:#888"><p>An ordinary page.</p></body>';
/** How a PNG file begins. */
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

/** A refusal in Chromium's words that this file made up, as its first line says. */
const madeUp = (): Error =>
  new Error(
    'made up by this test: page.screenshot: Protocol error (Page.captureScreenshot): Unable to capture screenshot\n' +
      'Call log:\n  - none: no browser was asked',
  );
const SAID_MADE_UP =
  'the browser had no picture to give ("made up by this test: page.screenshot: Protocol error (Page.captureScreenshot): Unable to capture screenshot")';

/** A taking that is refused the first time, in made-up words, and gives a real picture after that. */
function refusedOnce(page: Page): { take: () => Promise<Buffer>; takes: () => number } {
  let n = 0;
  return {
    takes: () => n,
    take: () => {
      if (n++ === 0) throw madeUp();
      // eslint-disable-next-line no-restricted-syntax -- this is the taking that `capture` is given
      return page.screenshot();
    },
  };
}

/** Run `act`, keeping what it prints out of the run's output and in `lines`. */
async function quietly<T>(lines: string[], act: () => Promise<T>): Promise<T> {
  const print = console.info;
  console.info = (...words: unknown[]): void => void lines.push(words.join(' '));
  try {
    return await act();
  } finally {
    console.info = print;
  }
}

/** Run `act` as a run on GitHub would, or as one elsewhere would, wherever this run is. */
async function onGitHub<T>(there: boolean, act: () => Promise<T>): Promise<T> {
  const was = process.env.GITHUB_ACTIONS;
  if (there) process.env.GITHUB_ACTIONS = 'true';
  else delete process.env.GITHUB_ACTIONS;
  try {
    return await act();
  } finally {
    if (was === undefined) delete process.env.GITHUB_ACTIONS;
    else process.env.GITHUB_ACTIONS = was;
  }
}

test('a picture Chromium could not give is taken again, and the run says where and in what state', async ({
  playwright,
  launchOptions,
}, info) => {
  const own = await playwright.chromium.launch(launchOptions);
  try {
    const page = await own.newPage({ viewport: { width: 1440, height: 900 } });
    await page.setContent(TOO_TALL);
    const cdp = await own.newBrowserCDPSession();
    const gpuProcesses = async (): Promise<number[]> =>
      (await cdp.send('SystemInfo.getProcessInfo')).processInfo
        .filter((p) => p.type === 'GPU')
        .map((p) => p.id);
    const before = await gpuProcesses();
    expect(before).toHaveLength(1);

    const began: number[] = [];
    const ended: number[] = [];
    const lines: string[] = [];
    const picture = await quietly(lines, () =>
      onGitHub(true, () =>
        capture(page, async () => {
          began.push(Date.now());
          try {
            // Too tall the first time, and an ordinary page from then on.
            if (began.length > 1) await page.setContent(ORDINARY);
            return await page.screenshot({ fullPage: true });
          } finally {
            ended.push(Date.now());
          }
        }),
      ),
    );

    // Two takes, the second a quarter of a second after the first was refused, and a picture.
    expect(began).toHaveLength(2);
    expect(began[1] - ended[0]).toBeGreaterThanOrEqual(240);
    expect(picture.subarray(0, 4)).toEqual(PNG);

    // In the test's report: the browser's own words, where it was, and what may explain it.
    const notes = info.annotations.filter((a) => a.type === 'picture taken again');
    expect(notes).toHaveLength(1);
    const said = notes[0].description ?? '';
    const gpu = /process \d+ with \d+\.\d\d s of processor time/.source;
    const state = new RegExp(
      [
        /^the browser had no picture to give \("page\.screenshot: Protocol error \(Page\.captureScreenshot\): Unable to capture screenshot"\), at about:blank\./
          .source,
        // Asked in the moment between two GPU processes, the browser has none to name.
        ` The browser's GPU process: (?<now>none|${gpu}(?:, ${gpu})*); lost so far: (?<lost>\\d+) \\((?<how>[^)]*)\\)\\.`,
        / Before this browser took its first picture for this worker: process (?<first>\d+) with \d+\.\d\d s of processor time; lost so far: none\./
          .source,
        / The machine: load \d+\.\d, \d+ of \d+ MB free\.$/.source,
      ].join(''),
    ).exec(said);
    expect(state, said).not.toBeNull();
    // Before its first picture the browser had the process it was started with, and had lost
    // none. That one died of the page, so the process the browser has now, if it has one yet,
    // is another.
    expect(state?.groups?.first).toBe(String(before[0]));
    expect(state?.groups?.now).not.toContain(`process ${before[0]} `);
    // By the browser's own count it has lost its GPU process since, and each one stopped itself.
    // The code is the signal that ended them. On a cloud machine it was 5: another machine may
    // count it otherwise, so the test holds only that there is one, for as many as were lost.
    const lost = Number(state?.groups?.lost);
    expect(lost).toBeGreaterThanOrEqual(1);
    expect(state?.groups?.how).toMatch(new RegExp(`^crashed: ${lost}; exit code \\d+: ${lost}$`));

    // In the run's output: the note, and for GitHub a warning that names the test.
    expect(lines).toEqual([
      `  chromium · ${info.title} · picture taken again: ${said}`,
      `::warning title=A picture was taken again::chromium › pictures.spec.ts › ${info.title}: ${said}`,
    ]);
  } finally {
    await own.close().catch(() => undefined);
  }
});

test('a picture refused twice fails its test in the words of the browser, and off GitHub no warning is written', async ({
  page,
}, info) => {
  await page.setContent(ORDINARY);
  let takes = 0;
  const second = madeUp();
  const lines: string[] = [];
  const failure = await quietly(lines, () =>
    onGitHub(false, () =>
      capture(page, () => {
        throw ++takes === 2 ? second : madeUp();
      }).then(
        () => null,
        (e: unknown) => e,
      ),
    ),
  );
  expect(failure).toBe(second);
  expect(refused(failure)).toBe(true);
  expect(takes).toBe(2);
  const notes = info.annotations.filter((a) => a.type === 'picture taken again');
  expect(notes).toHaveLength(1);
  expect(notes[0].description).toContain(`${SAID_MADE_UP}, at about:blank. `);
  expect(lines).toEqual([`  chromium · ${info.title} · picture taken again: ${notes[0].description}`]);
});

test('a test has two of its pictures taken again, on whichever pages, and a third refusal fails it at once', async ({
  page,
}, info) => {
  // Two pages, as a comparison has. The limit is the test's and not each page's: the third
  // refusal is on a page that has had only one of its pictures taken again.
  const other = await page.context().newPage();
  await Promise.all([page.setContent(ORDINARY), other.setContent(ORDINARY)]);
  const lines: string[] = [];
  const [first, second, third] = [refusedOnce(page), refusedOnce(other), refusedOnce(page)];
  await quietly(lines, async () => {
    expect((await capture(page, first.take)).subarray(0, 4)).toEqual(PNG);
    expect((await capture(other, second.take)).subarray(0, 4)).toEqual(PNG);
    const failure: unknown = await capture(page, third.take).then(
      () => null,
      (e: unknown) => e,
    );
    expect(refused(failure)).toBe(true);
    // A picture the browser gives is still taken, on either page.
    expect((await capture(page, () => page.screenshot())).subarray(0, 4)).toEqual(PNG);
    expect((await capture(other, () => other.screenshot())).subarray(0, 4)).toEqual(PNG);
  });
  expect([first.takes(), second.takes(), third.takes()]).toEqual([2, 2, 1]);
  expect(info.annotations.filter((a) => a.type === 'picture taken again')).toHaveLength(2);
});
