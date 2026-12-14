// A picture the browser could not take is taken again, once (tests/e2e/support/retake.ts).
// These tests stand in for the browser: `take` answers as Chromium did on CI, in Playwright's
// words, and nothing here waits for a clock. tests/e2e/pictures.spec.ts does the same with a
// real browser and a real refusal.

import { describe, expect, it } from 'vitest';
import {
  allowance,
  gitHubWarning,
  lostSoFar,
  NO_PICTURE,
  PAUSE_MS,
  PER_TEST,
  refused,
  retake,
} from '../../e2e/support/retake.ts';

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
function browser(answers: (string | Error | (() => never))[], allowed = true) {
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
      allowed: (): boolean => {
        events.push('allowed?');
        return allowed;
      },
      say: (what: string): void => {
        events.push('say');
        said.push(what);
      },
      pause: (ms: number): Promise<void> => {
        events.push(`pause ${ms}`);
        return Promise.resolve();
      },
    },
  };
}

/** Everything that can happen without a promise the test holds being settled has happened by then. */
const turn = (): Promise<void> => new Promise((done) => setImmediate(done));

describe('a picture', () => {
  it('is the one the browser gave, and nothing is asked or said about it', async () => {
    const b = browser(['the picture']);
    await expect(retake(b.take, b.with)).resolves.toBe('the picture');
    expect(b.events).toEqual(['take']);
  });

  it('is taken again, a quarter of a second later, when the browser had none to give', async () => {
    const b = browser([noPicture(), 'the second picture']);
    await expect(retake(b.take, b.with)).resolves.toBe('the second picture');
    // It is said first, so that the record has it even if the pause is never returned from.
    expect(b.events).toEqual(['take', 'allowed?', 'say', 'pause 250', 'take']);
  });

  it('is said to be taken again in one line, in the words of the browser and without the call log', async () => {
    const b = browser([noPicture(), 'the second picture']);
    await retake(b.take, b.with);
    expect(b.said).toEqual([
      'the browser had no picture to give ("page.screenshot: Protocol error (Page.captureScreenshot): Unable to capture screenshot")',
    ]);
  });

  it('is not taken again until what is said has been said, and the pause is over', async () => {
    const events: string[] = [];
    const answers: (string | Error)[] = [noPicture(), 'the second picture'];
    let said: () => void = () => undefined;
    let over: () => void = () => undefined;
    const done = retake(
      () => {
        events.push('take');
        const answer = answers.shift() ?? 'none';
        return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
      },
      {
        allowed: () => true,
        say: () =>
          new Promise<void>((resolve) => {
            events.push('saying');
            said = resolve;
          }),
        pause: () =>
          new Promise<void>((resolve) => {
            events.push('pausing');
            over = resolve;
          }),
      },
    );
    await turn();
    expect(events).toEqual(['take', 'saying']);
    said();
    await turn();
    expect(events).toEqual(['take', 'saying', 'pausing']);
    over();
    await expect(done).resolves.toBe('the second picture');
    expect(events).toEqual(['take', 'saying', 'pausing', 'take']);
  });

  it('that the browser refuses twice fails its test, in the words of the browser', async () => {
    const second = noPicture();
    const b = browser([noPicture(), second, 'a third picture that must not be asked for']);
    await expect(retake(b.take, b.with)).rejects.toBe(second);
    // Two takes and no more, and neither a word nor a pause after the second.
    expect(b.events).toEqual(['take', 'allowed?', 'say', 'pause 250', 'take']);
  });

  it('is not taken again when its test has no more allowed, and nothing is said', async () => {
    const first = noPicture();
    const b = browser([first, 'a second picture that must not be asked for'], false);
    await expect(retake(b.take, b.with)).rejects.toBe(first);
    expect(b.events).toEqual(['take', 'allowed?']);
  });

  it('is waited for as long as the documents say, and looked for in the words Chromium uses', () => {
    // tests/README.md and CLAUDE.md say "a quarter of a second" and "two pictures" in a test.
    expect(PAUSE_MS).toBe(250);
    expect(PER_TEST).toBe(2);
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
    [
      "the same words further down, in another failure's call log",
      new Error(
        'locator.screenshot: Timeout 30000ms exceeded.\nCall log:\n  - Unable to capture screenshot\n',
      ),
    ],
    ['the same words with more after them', new Error('Unable to capture screenshot of a closed page')],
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
      // It does not count against what the test is allowed, either.
      expect(b.events).toEqual(['take']);
      expect(refused(failure)).toBe(false);
    });

  it('is passed on as it comes on the second take as well', async () => {
    const closed = new Error('page.screenshot: Target page, context or browser has been closed');
    const b = browser([noPicture(), closed, 'a third picture that must not be asked for']);
    await expect(retake(b.take, b.with)).rejects.toBe(closed);
    expect(b.events).toEqual(['take', 'allowed?', 'say', 'pause 250', 'take']);
  });

  it('is passed on when the second take throws before it has begun', async () => {
    const broken = new Error('The picture could not even be asked for.');
    let n = 0;
    const take = (): Promise<string> => {
      if (n++ === 0) return Promise.reject(noPicture());
      throw broken;
    };
    await expect(retake(take, browser([]).with)).rejects.toBe(broken);
  });
});

describe('the words of a refusal', () => {
  it('are at the end of the first line of what Playwright throws, for a page and for one element', () => {
    expect(refused(noPicture())).toBe(true);
    expect(
      refused(
        new Error(
          'locator.screenshot: Protocol error (Page.captureScreenshot): Unable to capture screenshot',
        ),
      ),
    ).toBe(true);
    // A line that ends in a space or a carriage return is still that line.
    expect(refused(new Error('Unable to capture screenshot \r\nCall log:'))).toBe(true);
  });
});

describe('what one test is allowed', () => {
  it('is two pictures taken again, and then no more', () => {
    const allowed = allowance();
    expect([allowed(), allowed(), allowed(), allowed()]).toEqual([true, true, false, false]);
  });

  it('is counted for each test on its own', () => {
    const one = allowance();
    const other = allowance();
    expect([one(), one(), one()]).toEqual([true, true, false]);
    expect(other()).toBe(true);
  });

  it('can be set to another number', () => {
    const none = allowance(0);
    expect(none()).toBe(false);
    const one = allowance(1);
    expect([one(), one()]).toEqual([true, false]);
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

describe('the GPU processes a browser has lost, by its own count', () => {
  // The counts are written as Chromium 153 gave them on 14 December 2026: a bucket's `low` is
  // the value counted, and its `high` is one more.
  const launches = { name: 'GPU.GPUProcessLaunchTime', buckets: [{ low: 8, high: 10, count: 3 }] };

  it('are none when the browser has counted no ending', () => {
    expect(lostSoFar([])).toBe('none');
    expect(lostSoFar([launches])).toBe('none');
    expect(lostSoFar([{ name: 'GPU.GPUProcessTerminationStatus2', buckets: [] }])).toBe('none');
  });

  it('are said to have crashed, with the exit code, as after a page too tall', () => {
    expect(
      lostSoFar([
        { name: 'GPU.GPUProcessExitCode', buckets: [{ low: 5, high: 6, count: 2 }] },
        launches,
        { name: 'GPU.GPUProcessTerminationStatus2', buckets: [{ low: 3, high: 4, count: 2 }] },
      ]),
    ).toBe('2 (crashed: 2; exit code 5: 2)');
  });

  it('are said to have been killed from outside, with no exit code, as after a kill', () => {
    expect(
      lostSoFar([
        launches,
        { name: 'GPU.GPUProcessTerminationOrigin', buckets: [{ low: 0, high: 1, count: 1 }] },
        { name: 'GPU.GPUProcessTerminationStatus2', buckets: [{ low: 2, high: 3, count: 1 }] },
      ]),
    ).toBe('1 (killed from outside: 1)');
  });

  it('are added up over every way they ended', () => {
    expect(
      lostSoFar([
        { name: 'GPU.GPUProcessExitCode', buckets: [{ low: 5, high: 6, count: 3 }] },
        {
          name: 'GPU.GPUProcessTerminationStatus2',
          buckets: [
            { low: 2, high: 3, count: 1 },
            { low: 3, high: 4, count: 3 },
          ],
        },
      ]),
    ).toBe('4 (killed from outside: 1; crashed: 3; exit code 5: 3)');
  });

  it('are given by number when they ended in a way that has no word here', () => {
    expect(
      lostSoFar([
        {
          name: 'GPU.GPUProcessTerminationStatus2',
          buckets: [
            { low: 1, high: 2, count: 2 },
            { low: 7, high: 8, count: 1 },
          ],
        },
        {
          name: 'GPU.GPUProcessExitCode',
          buckets: [
            { low: 11, high: 12, count: 1 },
            { low: 100, high: 101, count: 1 },
          ],
        },
      ]),
    ).toBe('3 (status 1: 2; status 7: 1; exit code 11: 1; exit code 100: 1)');
  });

  it('are read from the count the browser keeps under that name and no other', () => {
    expect(
      lostSoFar([
        { name: 'GPU.GPUProcessTerminationStatus', buckets: [{ low: 3, high: 4, count: 9 }] },
        { name: 'GPU.GPUProcessTerminationStatus2.Other', buckets: [{ low: 3, high: 4, count: 9 }] },
        { name: 'GPU.GPUProcessExitCode2', buckets: [{ low: 5, high: 6, count: 9 }] },
        { name: 'GPU.GPUProcessTerminationStatus2', buckets: [{ low: 3, high: 4, count: 1 }] },
      ]),
    ).toBe('1 (crashed: 1)');
  });
});
