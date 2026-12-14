// A picture the browser could not take is taken again, once (tests/e2e/support/retake.ts).
// These tests stand in for the browser: `take` answers as Chromium did on CI, in Playwright's
// words, and nothing here waits for a clock. Where the code waits for one, the test has a clock
// that it moves by hand. tests/e2e/pictures.spec.ts does the same with a real browser and a
// real refusal.

import { describe, expect, it, vi } from 'vitest';
import {
  allowance,
  gitHubWarning,
  gpuProcess,
  lostSoFar,
  NO_PICTURE,
  PAUSE_MS,
  PER_TEST,
  refused,
  retake,
  type After,
  type AskedBrowser,
  type BrowserSession,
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

describe('what a browser says of its GPU process', () => {
  /** A browser that does not answer. */
  const never = (): Promise<never> => new Promise<never>(() => undefined);

  /** A clock that the test moves by hand. */
  function clock() {
    const timers: { ms: number; then: () => void; state: 'running' | 'ran out' | 'taken back' }[] = [];
    const after: After = (ms, then) => {
      const timer: (typeof timers)[number] = { ms, then, state: 'running' };
      timers.push(timer);
      return () => {
        if (timer.state === 'running') timer.state = 'taken back';
      };
    };
    return {
      after,
      /** Every timer that was set, in the order it was set: how long, and what became of it. */
      timers: (): [number, string][] => timers.map((t) => [t.ms, t.state]),
      /** Let every timer of this length run out that is still running. */
      runOut: (ms: number): void => {
        for (const t of timers) {
          if (t.ms !== ms || t.state !== 'running') continue;
          t.state = 'ran out';
          t.then();
        }
      },
    };
  }

  // The processes are written as Chromium 153 named them on 14 December 2026, and the counts as
  // it gave them after a page too tall.
  const PROCESSES = {
    processInfo: [
      { type: 'browser', id: 4300, cpuTime: 3.21 },
      { type: 'GPU', id: 4321, cpuTime: 1.5 },
      { type: 'renderer', id: 4400, cpuTime: 0.75 },
    ],
  };
  const COUNTS = {
    histograms: [
      { name: 'GPU.GPUProcessExitCode', buckets: [{ low: 5, high: 6, count: 2 }] },
      { name: 'GPU.GPUProcessTerminationStatus2', buckets: [{ low: 3, high: 4, count: 2 }] },
    ],
  };
  const SAID = 'process 4321 with 1.50 s of processor time; lost so far: 2 (crashed: 2; exit code 5: 2)';
  const ALL_ASKED = [
    'session',
    'SystemInfo.getProcessInfo',
    'Browser.getHistograms GPU.GPUProcess',
    'detach',
  ];

  /** How each thing asked of the browser is answered. What is left out is answered at once, as above. */
  interface Answers {
    session?: () => Promise<unknown>;
    processes?: () => Promise<unknown>;
    counts?: () => Promise<unknown>;
    detach?: () => Promise<unknown>;
  }

  /** A browser that answers as it is told to, and a record of everything asked of it. */
  function browserThat(answers: Answers = {}) {
    const asked: string[] = [];
    const session = {
      send: (method: string, params?: { query: string }): Promise<unknown> => {
        asked.push(params ? `${method} ${params.query}` : method);
        return method === 'SystemInfo.getProcessInfo'
          ? (answers.processes ?? (() => Promise.resolve(PROCESSES)))()
          : (answers.counts ?? (() => Promise.resolve(COUNTS)))();
      },
      detach: (): Promise<unknown> => {
        asked.push('detach');
        return (answers.detach ?? (() => Promise.resolve()))();
      },
    } as BrowserSession;
    const browser: AskedBrowser = {
      newBrowserCDPSession: async () => {
        asked.push('session');
        await (answers.session ?? (() => Promise.resolve()))();
        return session;
      },
    };
    return { browser, asked };
  }

  /** Start a reading and keep what comes of it, so that no test waits for one that never ends. */
  function reading(browser: AskedBrowser, after?: After): { said?: string; failed?: unknown } {
    const outcome: { said?: string; failed?: unknown } = {};
    void gpuProcess(browser, after).then(
      (said) => {
        outcome.said = said;
      },
      (e: unknown) => {
        outcome.failed = e;
      },
    );
    return outcome;
  }

  it('is its number and its processor time, and what the browser has lost by its own count', async () => {
    const b = browserThat();
    const c = clock();
    await expect(gpuProcess(b.browser, c.after)).resolves.toBe(SAID);
    // One session, the two questions in that order, and the session closed.
    expect(b.asked).toEqual(ALL_ASKED);
    // Two seconds for all of it and one for the count, and neither timer left running.
    expect(c.timers()).toEqual([
      [2_000, 'taken back'],
      [1_000, 'taken back'],
    ]);
  });

  it('is "none" when the browser names no GPU process, and each one when it names several', async () => {
    const none = browserThat({
      processes: () => Promise.resolve({ processInfo: [{ type: 'browser', id: 4300, cpuTime: 3.21 }] }),
      counts: () => Promise.resolve({ histograms: [] }),
    });
    await expect(gpuProcess(none.browser, clock().after)).resolves.toBe('none; lost so far: none');
    const two = browserThat({
      processes: () =>
        Promise.resolve({
          processInfo: [
            { type: 'GPU', id: 1, cpuTime: 0 },
            { type: 'utility', id: 2, cpuTime: 9 },
            { type: 'GPU', id: 3, cpuTime: 12.346 },
          ],
        }),
      counts: () => Promise.resolve({ histograms: [] }),
    });
    await expect(gpuProcess(two.browser, clock().after)).resolves.toBe(
      'process 1 with 0.00 s of processor time, process 3 with 12.35 s of processor time; lost so far: none',
    );
  });

  it('keeps what it learned of the process when the count is refused, and says why in one line', async () => {
    const b = browserThat({
      counts: () =>
        Promise.reject(
          new Error(
            'cdpSession.send: Protocol error (Browser.getHistograms): Not allowed\nCall log:\n  - none',
          ),
        ),
    });
    const c = clock();
    await expect(gpuProcess(b.browser, c.after)).resolves.toBe(
      'process 4321 with 1.50 s of processor time; lost so far: not learned (cdpSession.send: Protocol error (Browser.getHistograms): Not allowed)',
    );
    expect(b.asked).toEqual(ALL_ASKED);
    expect(c.timers()).toEqual([
      [2_000, 'taken back'],
      [1_000, 'taken back'],
    ]);
  });

  it('keeps it when what comes in place of the count is not a count', async () => {
    const b = browserThat({ counts: () => Promise.resolve({}) });
    await expect(gpuProcess(b.browser, clock().after)).resolves.toMatch(
      /^process 4321 with 1\.50 s of processor time; lost so far: not learned \(.+\)$/,
    );
    expect(b.asked).toEqual(ALL_ASKED);
  });

  it('waits a second for the count and no longer, and keeps what it learned of the process', async () => {
    const b = browserThat({ counts: never });
    const c = clock();
    const r = reading(b.browser, c.after);
    await turn();
    expect(r).toEqual({});
    expect(c.timers()).toEqual([
      [2_000, 'running'],
      [1_000, 'running'],
    ]);
    c.runOut(1_000);
    await turn();
    expect(r).toEqual({
      said: 'process 4321 with 1.50 s of processor time; lost so far: not learned in a second',
    });
    expect(b.asked).toEqual(ALL_ASKED);
    expect(c.timers()).toEqual([
      [2_000, 'taken back'],
      [1_000, 'ran out'],
    ]);
  });

  it('gives up after two seconds when the browser does not say which processes it has', async () => {
    let answer = (): void => undefined;
    const b = browserThat({
      processes: () =>
        new Promise((done) => {
          answer = () => done(PROCESSES);
        }),
    });
    const c = clock();
    const r = reading(b.browser, c.after);
    await turn();
    expect(r).toEqual({});
    // The count has not been asked for yet, so one timer is running.
    expect(c.timers()).toEqual([[2_000, 'running']]);
    c.runOut(2_000);
    await turn();
    expect(r).toEqual({ said: 'not learned in two seconds' });
    expect(b.asked).toEqual(['session', 'SystemInfo.getProcessInfo', 'detach']);

    // An answer that comes after that is dropped: the session is closed, and is asked no more.
    answer();
    await turn();
    expect(b.asked).toEqual(['session', 'SystemInfo.getProcessInfo', 'detach']);
    expect(c.timers()).toEqual([[2_000, 'ran out']]);
    expect(r).toEqual({ said: 'not learned in two seconds' });
  });

  it('gives up after two seconds in all, when the count is still awaited then', async () => {
    let answer = (): void => undefined;
    const b = browserThat({
      processes: () =>
        new Promise((done) => {
          answer = () => done(PROCESSES);
        }),
      counts: never,
    });
    const c = clock();
    const r = reading(b.browser, c.after);
    await turn();
    // The processes come late, so the count's second begins late, and the two seconds end first.
    answer();
    await turn();
    expect(c.timers()).toEqual([
      [2_000, 'running'],
      [1_000, 'running'],
    ]);
    c.runOut(2_000);
    await turn();
    expect(r).toEqual({ said: 'not learned in two seconds' });
    expect(b.asked).toEqual(ALL_ASKED);

    // The count's timer is still running. When it runs out, nothing more is said or asked.
    c.runOut(1_000);
    await turn();
    expect(r).toEqual({ said: 'not learned in two seconds' });
    expect(b.asked).toEqual(ALL_ASKED);
  });

  it('gives up after two seconds when no session comes, and has none to close', async () => {
    const b = browserThat({ session: never });
    const c = clock();
    const r = reading(b.browser, c.after);
    await turn();
    expect(r).toEqual({});
    c.runOut(2_000);
    await turn();
    expect(r).toEqual({ said: 'not learned in two seconds' });
    expect(b.asked).toEqual(['session']);
  });

  it('closes a session that comes after it gave up, and asks nothing of it', async () => {
    let come = (): void => undefined;
    const b = browserThat({
      session: () =>
        new Promise<void>((done) => {
          come = done;
        }),
    });
    const c = clock();
    const r = reading(b.browser, c.after);
    await turn();
    c.runOut(2_000);
    await turn();
    expect(r).toEqual({ said: 'not learned in two seconds' });
    expect(b.asked).toEqual(['session']);
    come();
    await turn();
    expect(b.asked).toEqual(['session', 'detach']);
    expect(c.timers()).toEqual([[2_000, 'ran out']]);
  });

  it('says why, in one line, when the browser gives no session or will not name its processes', async () => {
    const noSession = browserThat({
      session: () =>
        Promise.reject(
          new Error(
            'browser.newBrowserCDPSession: Target page, context or browser has been closed\nCall log:\n  - none',
          ),
        ),
    });
    const c = clock();
    await expect(gpuProcess(noSession.browser, c.after)).resolves.toBe(
      'not learned (browser.newBrowserCDPSession: Target page, context or browser has been closed)',
    );
    expect(noSession.asked).toEqual(['session']);
    expect(c.timers()).toEqual([[2_000, 'taken back']]);

    const noProcesses = browserThat({
      processes: () => Promise.reject(new Error('cdpSession.send: Target closed')),
    });
    await expect(gpuProcess(noProcesses.browser, clock().after)).resolves.toBe(
      'not learned (cdpSession.send: Target closed)',
    );
    expect(noProcesses.asked).toEqual(['session', 'SystemInfo.getProcessInfo', 'detach']);
  });

  it('says what was thrown when it is not an error', async () => {
    const b = browserThat({
      session: () => {
        // eslint-disable-next-line @typescript-eslint/only-throw-error -- a browser's library may throw anything
        throw 'no browser';
      },
    });
    await expect(gpuProcess(b.browser, clock().after)).resolves.toBe('not learned (no browser)');
  });

  it('is not failed by a session that will not close', async () => {
    const refuses = browserThat({
      detach: () => Promise.reject(new Error('cdpSession.detach: Target closed')),
    });
    await expect(gpuProcess(refuses.browser, clock().after)).resolves.toBe(SAID);
    expect(refuses.asked).toEqual(ALL_ASKED);
    const cannotBeAsked = browserThat({
      detach: () => {
        throw new Error('The session could not even be asked to close.');
      },
    });
    await expect(gpuProcess(cannotBeAsked.browser, clock().after)).resolves.toBe(SAID);
    expect(cannotBeAsked.asked).toEqual(ALL_ASKED);
    // A refusal that nothing caught would fail the run here.
    await turn();
  });

  it('waits by the clock of the machine when a test hands it no other', async () => {
    // The machine's timers are stood in for here, and moved by hand as well.
    vi.useFakeTimers();
    try {
      const silent = browserThat({ session: never });
      const r = reading(silent.browser);
      await vi.advanceTimersByTimeAsync(1_999);
      expect(r).toEqual({});
      await vi.advanceTimersByTimeAsync(1);
      expect(r).toEqual({ said: 'not learned in two seconds' });
      expect(vi.getTimerCount()).toBe(0);

      const slow = browserThat({ counts: never });
      const s = reading(slow.browser);
      await vi.advanceTimersByTimeAsync(999);
      expect(s).toEqual({});
      await vi.advanceTimersByTimeAsync(1);
      expect(s).toEqual({
        said: 'process 4321 with 1.50 s of processor time; lost so far: not learned in a second',
      });
      // The timer for all of it had a second left, and was taken back.
      expect(vi.getTimerCount()).toBe(0);

      // A browser that answers at once has no timer left running either.
      await expect(gpuProcess(browserThat().browser)).resolves.toBe(SAID);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
