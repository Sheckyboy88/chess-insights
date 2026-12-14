// A picture the browser could not take is taken again (tests/e2e/support/retake.ts). The
// browser cannot be made to fail on demand, so these tests stand in for it: `take` answers as
// Chromium did on CI, in Playwright's words, and nothing here waits for a clock.

import { describe, expect, it } from 'vitest';
import { gitHubWarning, NO_PICTURE, PAUSE_MS, retake, TAKES } from '../../e2e/support/retake.ts';

/** What Playwright threw on CI on 14 December 2026, call log and all, copied from the run's log. */
const noPicture = (): Error =>
  new Error(
    'page.screenshot: Protocol error (Page.captureScreenshot): Unable to capture screenshot\n' +
      'Call log:\n' +
      '  - taking page screenshot\n' +
      '    - disabled all CSS animations\n' +
      '  - waiting for fonts to load...\n' +
      '  - fonts loaded\n',
  );

/** A browser that answers with each of `answers` in turn, and a record of everything that happened. */
function browser(answers: (string | Error | (() => never))[]) {
  const events: string[] = [];
  const said: string[] = [];
  let n = 0;
  return {
    events,
    said,
    take: (): Promise<string> => {
      events.push('take');
      const answer = answers[n++];
      if (answer === undefined) throw new Error('The test asked for more pictures than it has answers.');
      if (typeof answer === 'function') return Promise.resolve().then(answer);
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
    },
    with: {
      pause: (ms: number): Promise<void> => {
        events.push(`pause ${ms}`);
        return Promise.resolve();
      },
      say: (what: string): void => {
        events.push('say');
        said.push(what);
      },
    },
  };
}

describe('a picture', () => {
  it('is the one the browser gave, and nothing is said about it', async () => {
    const b = browser(['the picture']);
    await expect(retake(b.take, b.with)).resolves.toBe('the picture');
    expect(b.events).toEqual(['take']);
  });

  it('is taken again, a quarter of a second later, when the browser had none to give', async () => {
    const b = browser([noPicture(), 'the second picture']);
    await expect(retake(b.take, b.with)).resolves.toBe('the second picture');
    // It is said first, so that the record has it even if the pause is never returned from.
    expect(b.events).toEqual(['take', 'say', 'pause 250', 'take']);
  });

  it('is said to have been taken again in one line, in the words of the browser and without the call log', async () => {
    const b = browser([noPicture(), 'the second picture']);
    await retake(b.take, b.with);
    expect(b.said).toEqual([
      'the browser had no picture to give on take 1 of 3 ("page.screenshot: Protocol error (Page.captureScreenshot): Unable to capture screenshot")',
    ]);
  });

  it('is waited for twice as long before the third take', async () => {
    const b = browser([noPicture(), noPicture(), 'the third picture']);
    await expect(retake(b.take, b.with)).resolves.toBe('the third picture');
    expect(b.events).toEqual(['take', 'say', 'pause 250', 'take', 'say', 'pause 500', 'take']);
    expect(b.said.map((s) => /on take \d of \d/.exec(s)?.[0])).toEqual(['on take 1 of 3', 'on take 2 of 3']);
  });

  it('that the browser can never give fails its test, in the words of the browser', async () => {
    const last = noPicture();
    const b = browser([noPicture(), noPicture(), last, 'a fourth picture that must not be asked for']);
    await expect(retake(b.take, b.with)).rejects.toBe(last);
    // Three takes and no more, and neither a word nor a pause after the last.
    expect(b.events).toEqual(['take', 'say', 'pause 250', 'take', 'say', 'pause 500', 'take']);
  });

  it('is taken as often, and waited for as long, as the documents say', () => {
    // tests/README.md and CLAUDE.md say "up to three times in all".
    expect(TAKES).toBe(3);
    expect(PAUSE_MS).toBe(250);
    expect(NO_PICTURE).toBe('Unable to capture screenshot');
  });
});

describe('any other failure', () => {
  const others: [string, unknown][] = [
    [
      'a page that has been closed',
      new Error('page.screenshot: Target page, context or browser has been closed'),
    ],
    ['a picture that took too long', new Error('page.screenshot: Timeout 30000ms exceeded.')],
    ['a page that crashed', new Error('page.screenshot: Target crashed')],
    [
      'a picture that could not be encoded',
      new Error('page.screenshot: Protocol error (Page.captureScreenshot): Unable to encode screenshot'),
    ],
    ['something thrown that is not an error', 'Unable to capture screenshot'],
  ];
  for (const [name, failure] of others)
    it(`is passed on as it comes: ${name}`, async () => {
      const b = browser([
        () => {
          throw failure;
        },
        'a second picture that must not be asked for',
      ]);
      await expect(retake(b.take, b.with)).rejects.toBe(failure);
      expect(b.events).toEqual(['take']);
    });

  it('is passed on as it comes on a second take as well', async () => {
    const closed = new Error('page.screenshot: Target page, context or browser has been closed');
    const b = browser([noPicture(), closed, 'a third picture that must not be asked for']);
    await expect(retake(b.take, b.with)).rejects.toBe(closed);
    expect(b.events).toEqual(['take', 'say', 'pause 250', 'take']);
  });
});

describe("a warning for the run's page on GitHub", () => {
  it('is one line the runner reads as a warning with a title', () => {
    expect(
      gitHubWarning('A picture was taken again', 'chromium › parity.spec.ts › the home page, dark: none'),
    ).toBe(
      '::warning title=A picture was taken again::chromium › parity.spec.ts › the home page, dark: none',
    );
  });

  it('keeps what the runner would read in its own way out of the message', () => {
    // A line break would end the warning, and the runner reads %0A as one, so % is written first.
    expect(gitHubWarning('t', '100% of it\r\nand %0A more')).toBe(
      '::warning title=t::100%25 of it%0D%0Aand %250A more',
    );
  });

  it('keeps a colon and a comma out of the title, where either would end it', () => {
    expect(gitHubWarning('one, two: three', 'a, b: c')).toBe('::warning title=one%2C two%3A three::a, b: c');
  });
});
