// What the line above the report says: from where each account has got to, in every phase, and
// each sentence for one and for many.

import { describe, expect, it } from 'vitest';
import { PAUSE_MS, type Breaker, type Pause } from '../../../src/data/breaker.ts';
import type { Waiting } from '../../../src/data/client.ts';
import {
  absentNote,
  duration,
  names,
  stripOf,
  troubleNote,
  troubleTitle,
  waitNote,
  years,
  type AccountLine,
  type StripInput,
} from '../../../src/worker/words.ts';

/** One account, loading, with nothing known yet. */
const acct = (over: Partial<AccountLine> = {}): AccountLine => ({
  site: 'chess.com',
  name: 'Hikaru',
  state: 'loading',
  months: 0,
  total: 0,
  stored: 0,
  wait: null,
  pause: null,
  offline: false,
  ...over,
});

const input = (over: Partial<StripInput> = {}): StripInput => ({
  sample: false,
  running: true,
  accounts: [acct()],
  first: 0,
  last: 0,
  games: 0,
  say: '',
  signIn: '',
  now: 0,
  ...over,
});

/** A moment in a year, in seconds, as a game's end is kept. */
const inYear = (y: number): number => Date.UTC(y, 5, 15) / 1000;
const SPAN = { first: inYear(2025), last: inYear(2026) };
/** A pause as it is set, at 0, the clock of `input`: all of it is left. */
const pausedFor = (why: Pause): Breaker => ({ until: PAUSE_MS[why], why });
const wait = (trouble: Waiting['trouble'], ms: number): Waiting => ({ trouble, ms, attempt: 1 });

describe('the line above the report while games load', () => {
  it('names who is loading and which site is being asked, before the months are known', () => {
    expect(stripOf(input())).toEqual({
      phase: 'loading',
      title: 'Loading games for Hikaru',
      line: 'Asking chess.com for the games…',
      note: '',
      done: 0,
      total: 0,
      valuetext: '',
      say: '',
      signIn: '',
    });
  });

  it('names every account, and each site once', () => {
    const s = stripOf(
      input({
        accounts: [acct(), acct({ site: 'lichess', name: 'DrNykterstein' }), acct({ name: 'Firouzja2003' })],
      }),
    );
    expect(s.title).toBe('Loading games for Hikaru, DrNykterstein and Firouzja2003');
    expect(s.line).toBe('Asking chess.com and Lichess for the games…');
  });

  it('counts the months, and says the years the games so far cover and how many games there are', () => {
    const s = stripOf(input({ accounts: [acct({ months: 12, total: 185 })], games: 1234, ...SPAN }));
    expect(s.line).toBe('12 of 185 months: covers 2025 to 2026 so far · 1,234 games');
    expect([s.done, s.total, s.valuetext]).toEqual([12, 185, '12 of 185 months']);
  });

  it('says one year as one, and one month and one game in the singular', () => {
    const one = inYear(2026);
    const s = stripOf(input({ accounts: [acct({ months: 1, total: 1 })], games: 1, first: one, last: one }));
    expect(s.line).toBe('1 of 1 month: covers 2026 so far · 1 game');
    expect(s.valuetext).toBe('1 of 1 month');
  });

  it('counts the months before any game has arrived', () => {
    expect(stripOf(input({ accounts: [acct({ total: 12 })] })).line).toBe('0 of 12 months');
  });

  it('adds up the months of every account', () => {
    const s = stripOf(
      input({
        accounts: [
          acct({ months: 3, total: 10 }),
          acct({ site: 'lichess', name: 'Dr', months: 5, total: 20 }),
        ],
        games: 80,
        ...SPAN,
      }),
    );
    expect(s.line).toBe('8 of 30 months: covers 2025 to 2026 so far · 80 games');
  });

  it('gives no count until every account has said how many months it has, so the bar never goes back', () => {
    const s = stripOf(
      input({ accounts: [acct({ months: 3, total: 10 }), acct({ site: 'lichess', name: 'Dr' })], games: 80 }),
    );
    expect(s.line).toBe('Asking chess.com and Lichess for the games…');
    expect([s.total, s.valuetext]).toEqual([0, '']);
  });

  it.each(['missing', 'closed', 'empty'] as const)(
    'counts an account that is %s as one with no months to wait for',
    (state) => {
      const s = stripOf(
        input({ accounts: [acct({ months: 3, total: 10 }), acct({ site: 'lichess', name: 'Dr', state })] }),
      );
      expect(s.valuetext).toBe('3 of 10 months');
    },
  );

  it('leaves a file out of the count and out of the sites asked: its games are read, not asked for', () => {
    const s = stripOf(
      input({
        accounts: [
          acct({ months: 3, total: 10 }),
          acct({ site: 'file', name: 'games.pgn', months: 5, stored: 5 }),
        ],
        games: 80,
        ...SPAN,
      }),
    );
    expect(s.line).toBe('3 of 10 months: covers 2025 to 2026 so far · 80 games');
    expect(s.note).toBe('');
  });

  it('says it is reading the games, for a career of files alone', () => {
    const s = stripOf(input({ accounts: [acct({ site: 'file', name: 'games.pgn' })] }));
    expect(s.title).toBe('Loading games for games.pgn');
    expect(s.line).toBe('Reading the games…');
  });

  it('says why it waits, and for how long', () => {
    const s = stripOf(input({ accounts: [acct({ total: 12, wait: wait('slow-down', 2000) })] }));
    expect(s.note).toBe('chess.com asked this browser to slow down. Asking again in 2 seconds.');
  });

  it('says the wait of each account that is waiting, and of none that has stopped loading', () => {
    const s = stripOf(
      input({
        accounts: [
          acct({ wait: wait('no-answer', 1000) }),
          acct({ site: 'lichess', name: 'Dr', wait: wait('slow-down', 60000) }),
          acct({ name: 'Other', state: 'done', wait: wait('server', 4000) }),
        ],
      }),
    );
    expect(s.note).toBe(
      "chess.com didn't answer. Asking again in 1 second. Lichess asked this browser to slow down. Asking again in 1 minute.",
    );
  });

  it.each([
    ['one', 1, '1 month was already in this browser.'],
    ['twelve', 12, '12 months were already in this browser.'],
  ])('says how many months were already in this browser: %s', (_n, stored, said) => {
    const s = stripOf(input({ accounts: [acct({ months: stored, total: 12, stored })] }));
    expect(s.note).toBe(said);
  });

  it('adds the months kept of every account on a site, after what is being waited for', () => {
    const s = stripOf(
      input({
        accounts: [
          acct({ total: 12, stored: 4, wait: wait('server', 4000) }),
          acct({ site: 'lichess', name: 'Dr', total: 20, stored: 7 }),
        ],
      }),
    );
    expect(s.note).toBe(
      'chess.com answered with an error. Asking again in 4 seconds. 11 months were already in this browser.',
    );
  });

  it('names an account with nothing to load beside the others, and says nothing of it when it is the only one', () => {
    const two = stripOf(
      input({ accounts: [acct(), acct({ site: 'lichess', name: 'nobody', state: 'missing' })] }),
    );
    expect(two.note).toBe('There\'s no Lichess player called "nobody".');
    // Alone, the lookup ends in an error that says it.
    expect(stripOf(input({ accounts: [acct({ state: 'missing' })] })).note).toBe('');
  });

  it('says that the Lichess sign-in has ended, after what is being waited for, while the games load and not after', () => {
    const dr = acct({ site: 'lichess', name: 'Dr', months: 3, total: 20 });
    expect(stripOf(input({ accounts: [dr], signedOut: true })).note).toBe(
      'The Lichess sign-in has ended, so the games now load without it, more slowly.',
    );
    expect(
      stripOf(input({ accounts: [{ ...dr, wait: wait('slow-down', 60000), stored: 2 }], signedOut: true }))
        .note,
    ).toBe(
      'Lichess asked this browser to slow down. Asking again in 1 minute. The Lichess sign-in has ended, so the games now load without it, more slowly. 2 months were already in this browser.',
    );
    expect(stripOf(input({ accounts: [dr] })).note).toBe('');
    expect(
      stripOf(input({ running: false, accounts: [{ ...dr, state: 'done', months: 20 }], signedOut: true }))
        .note,
    ).toBe('');
  });

  it('passes on what is to be said aloud, and the name to offer a sign-in for', () => {
    const s = stripOf(input({ say: 'First report: 52 games so far.', signIn: 'drnykterstein' }));
    expect([s.say, s.signIn]).toEqual(['First report: 52 games so far.', 'drnykterstein']);
  });

  it('is loading while any account is, and says nothing yet of another in trouble', () => {
    const s = stripOf(
      input({
        accounts: [
          acct({ state: 'trouble', pause: pausedFor('blocked'), months: 2, total: 12 }),
          acct({ site: 'lichess', name: 'Dr', months: 5, total: 20 }),
        ],
        games: 40,
        ...SPAN,
      }),
    );
    expect(s.phase).toBe('loading');
    expect(s.title).toBe('Loading games for Hikaru and Dr');
    expect(s.note).toBe('');
  });

  it('for the sample, says it is building it, that it writes the games, and that they are synthetic', () => {
    const s = stripOf(input({ sample: true, accounts: [acct({ name: 'Sample Player' })] }));
    expect(s.title).toBe('Building the sample report');
    expect(s.line).toBe('Writing the games…');
    expect(s.note).toBe(
      'These games are synthetic and are written in your browser. Nothing is downloaded from chess.com.',
    );
  });

  it('for the sample, counts its months as an account’s', () => {
    const s = stripOf(
      input({
        sample: true,
        accounts: [acct({ name: 'Sample Player', months: 3, total: 51 })],
        games: 90,
        ...SPAN,
      }),
    );
    expect(s.line).toBe('3 of 51 months: covers 2025 to 2026 so far · 90 games');
  });
});

describe('the line above the report once loading has ended', () => {
  const ended = (over: Partial<StripInput>): StripInput => input({ running: false, ...over });

  it('says every month is in, and how many games from which years the report covers', () => {
    const s = stripOf(
      ended({ accounts: [acct({ state: 'done', months: 12, total: 12 })], games: 300, ...SPAN }),
    );
    expect(s).toEqual({
      phase: 'done',
      title: 'All 12 months are in',
      line: '300 games from 2025 to 2026.',
      note: '',
      done: 12,
      total: 12,
      valuetext: '12 of 12 months',
      say: '',
      signIn: '',
    });
  });

  it('says one month and one game in the singular', () => {
    const one = inYear(2026);
    const s = stripOf(
      ended({ accounts: [acct({ state: 'done', months: 1, total: 1 })], games: 1, first: one, last: one }),
    );
    expect(s.title).toBe('All games are in');
    expect(s.line).toBe('1 game from 2026.');
  });

  it('says all games are in when no months were counted', () => {
    const s = stripOf(
      ended({ accounts: [acct({ site: 'file', name: 'games.pgn', state: 'done' })], games: 2, ...SPAN }),
    );
    expect(s.title).toBe('All games are in');
    expect(s.line).toBe('2 games from 2025 to 2026.');
  });

  it("does not say every month is in when some couldn't be loaded", () => {
    const s = stripOf(
      ended({ accounts: [acct({ state: 'done', months: 10, total: 12 })], games: 237, ...SPAN }),
    );
    expect(s.phase).toBe('done');
    expect(s.title).toBe('10 of 12 months are in');
    expect(s.line).toBe('237 games from 2025 to 2026.');
  });

  it('says so when nothing has loaded', () => {
    expect(stripOf(ended({ accounts: [acct({ state: 'stopped', total: 12 })] })).line).toBe(
      'Nothing has loaded yet.',
    );
  });

  it.each([
    ['four months', 4, '4 of 12 months are in: the report covers 2025 to 2026.'],
    ['one month', 1, '1 of 12 months is in: the report covers 2025 to 2026.'],
  ])('after a stop, says it stopped and how far it got: %s', (_n, months, line) => {
    const s = stripOf(
      ended({
        accounts: [acct({ state: 'stopped', months, total: 12 })],
        games: 52,
        ...SPAN,
        say: 'Stopped.',
      }),
    );
    expect([s.phase, s.title, s.line, s.note, s.say]).toEqual(['stopped', 'Stopped', line, '', 'Stopped.']);
  });

  it('after a stop before the months were counted, says how many games from which years', () => {
    const s = stripOf(ended({ accounts: [acct({ state: 'stopped' })], games: 52, ...SPAN }));
    expect(s.line).toBe('52 games from 2025 to 2026.');
  });

  it('after trouble, says what the site did and when to try again, with how far it got', () => {
    const s = stripOf(
      ended({
        accounts: [acct({ state: 'trouble', pause: pausedFor('blocked'), months: 3, total: 12 })],
        games: 26,
        ...SPAN,
      }),
    );
    expect(s.phase).toBe('trouble');
    expect(s.title).toBe('chess.com has stopped serving this browser for now');
    expect(s.line).toBe('3 of 12 months are in: the report covers 2025 to 2026.');
    expect(s.note).toBe(
      'chess.com said the archive crawl was too heavy for its API, which is how it blocks a client for a while. Try again in about an hour.',
    );
  });

  it('names the first account in trouble, over one that was stopped', () => {
    const s = stripOf(
      ended({
        accounts: [
          acct({ state: 'stopped', months: 2, total: 12 }),
          acct({ site: 'lichess', name: 'Dr', state: 'trouble', pause: pausedFor('slow-down'), total: 20 }),
          acct({ name: 'Other', state: 'trouble', pause: pausedFor('refused'), total: 3 }),
        ],
        games: 26,
        ...SPAN,
      }),
    );
    expect(s.phase).toBe('trouble');
    expect(s.title).toBe('Lichess asked this browser to slow down');
    expect(s.note).toBe(
      'It went on answering 429, too many requests, after every wait. Try again in about 10 minutes.',
    );
  });

  it('says no wait once loading has ended', () => {
    const s = stripOf(
      ended({
        accounts: [acct({ state: 'trouble', pause: pausedFor('server'), wait: wait('server', 4000) })],
      }),
    );
    expect(s.note).toBe('Try again in a few minutes.');
  });

  it('names an account with nothing to load, beside the report of the others', () => {
    const s = stripOf(
      ended({
        accounts: [
          acct({ state: 'done', months: 12, total: 12 }),
          acct({ site: 'lichess', name: 'Dr', state: 'closed' }),
        ],
        games: 300,
        ...SPAN,
      }),
    );
    expect(s.title).toBe('All 12 months are in');
    expect(s.note).toBe("Dr's Lichess account has been closed.");
  });
});

describe('what a wait is for', () => {
  it.each([
    ['chess.com', 'slow-down', 2000, 'chess.com asked this browser to slow down. Asking again in 2 seconds.'],
    ['lichess', 'slow-down', 60000, 'Lichess asked this browser to slow down. Asking again in 1 minute.'],
    ['chess.com', 'server', 1000, 'chess.com answered with an error. Asking again in 1 second.'],
    [
      'lichess',
      'unreadable',
      4000,
      "Lichess sent something this page can't read. Asking again in 4 seconds.",
    ],
    ['chess.com', 'no-answer', 120000, "chess.com didn't answer. Asking again in 2 minutes."],
    // Waits for the turn at a site, before a request is sent.
    ['lichess', 'quiet', 45000, 'Lichess asked this browser to slow down. Asking again in 45 seconds.'],
    ['chess.com', 'tab', 0, 'Another tab is asking chess.com, so this one waits its turn.'],
    // A month that got no answer, waited for before it is asked for once more (LIMIT_MS).
    [
      'chess.com',
      'limit',
      60000,
      "chess.com didn't answer. It stops answering for about a minute once a browser has asked for many months in a short time, which may be why. Asking again in a minute.",
    ],
  ] as const)('%s, %s, %i ms', (site, trouble, ms, said) => {
    expect(waitNote(site, wait(trouble, ms))).toBe(said);
  });
});

describe('the line above the report while this tab waits for its turn at a site', () => {
  const turn = (trouble: 'tab' | 'quiet', ms: number): Waiting => ({ trouble, ms, attempt: 0 });

  it('says it waits for a turn, and why, not that it is asking, when every account loading waits so', () => {
    const s = stripOf(input({ accounts: [acct({ wait: turn('tab', 0) })] }));
    expect([s.line, s.note]).toEqual([
      'Waiting for a turn to ask chess.com…',
      'Another tab is asking chess.com, so this one waits its turn.',
    ]);
    const q = stripOf(
      input({ accounts: [acct({ site: 'lichess', name: 'Dr', wait: turn('quiet', 52_000) })] }),
    );
    expect([q.line, q.note]).toEqual([
      'Waiting for a turn to ask Lichess…',
      'Lichess asked this browser to slow down. Asking again in 52 seconds.',
    ]);
  });

  it('says it is asking while any account is being asked, and names only the sites it is asking', () => {
    const s = stripOf(
      input({ accounts: [acct({ wait: turn('tab', 0) }), acct({ site: 'lichess', name: 'Dr' })] }),
    );
    expect(s.line).toBe('Asking Lichess for the games…');
    expect(s.note).toBe('Another tab is asking chess.com, so this one waits its turn.');
    // An account that has all its games is not being asked.
    const done = stripOf(
      input({ accounts: [acct({ state: 'done' }), acct({ site: 'lichess', name: 'Dr' })] }),
    );
    expect(done.line).toBe('Asking Lichess for the games…');
  });

  it('counts the months while it waits, once it knows them', () => {
    const s = stripOf(
      input({ accounts: [acct({ months: 2, total: 12, wait: turn('tab', 0) })], games: 9, ...SPAN }),
    );
    expect(s.line).toBe('2 of 12 months: covers 2025 to 2026 so far · 9 games');
    expect(s.note).toBe('Another tab is asking chess.com, so this one waits its turn.');
  });

  it('says it looks in this browser first, and not that it is asking, before any account is being asked', () => {
    const s = stripOf(
      input({ accounts: [acct({ state: 'new' }), acct({ site: 'lichess', name: 'Dr', state: 'new' })] }),
    );
    expect(s.line).toBe('Looking in this browser first…');
  });
});

describe("the line above the report while chess.com's limit on months is waited out", () => {
  it('counts the months, and says why it may be waiting and for how long', () => {
    const s = stripOf(
      input({
        accounts: [acct({ months: 80, total: 194, wait: { trouble: 'limit', ms: 60_000, attempt: 0 } })],
        games: 7_120,
        ...SPAN,
      }),
    );
    expect([s.title, s.line, s.note]).toEqual([
      'Loading games for Hikaru',
      '80 of 194 months: covers 2025 to 2026 so far · 7,120 games',
      "chess.com didn't answer. It stops answering for about a minute once a browser has asked for many months in a short time, which may be why. Asking again in a minute.",
    ]);
  });
});

describe('why an account stopped being asked, and when to try again', () => {
  const troubled = (site: AccountLine['site'], why: Pause | null, offline = false): AccountLine =>
    acct({ site, state: 'trouble', pause: why ? pausedFor(why) : null, offline });

  it.each([
    [
      'blocked',
      'chess.com has stopped serving this browser for now',
      'chess.com said the archive crawl was too heavy for its API, which is how it blocks a client for a while. Try again in about an hour.',
    ],
    [
      'refused',
      "chess.com refused this browser's requests",
      'It answered 403, which means no. Try again in about an hour.',
    ],
    [
      'slow-down',
      'chess.com asked this browser to slow down',
      'It went on answering 429, too many requests, after every wait. Try again in about 10 minutes.',
    ],
    [
      'twice',
      'chess.com stopped answering',
      'Two months in a row failed to load. Try again in a few minutes.',
    ],
    [
      'later',
      'chess.com asked this browser to slow down',
      'It answered 429, too many requests, and asked for a wait of more than five minutes. Try again in about 10 minutes.',
    ],
    ['server', 'chess.com stopped answering', 'Try again in a few minutes.'],
    ['error', 'chess.com answered with an error', 'Try again in a few minutes.'],
    ['no-answer', 'chess.com stopped answering', 'Try again in a few minutes.'],
    ['unreadable', 'chess.com stopped answering', 'Try again in a few minutes.'],
    [null, 'chess.com stopped answering', 'Try again in a few minutes.'],
  ] as const)('chess.com, %s', (why, title, note) => {
    const a = troubled('chess.com', why);
    expect([troubleTitle(a), troubleNote(a, 0)]).toEqual([title, note]);
  });

  it('names the status of an error', () => {
    const a = acct({ state: 'trouble', pause: { until: PAUSE_MS.error, why: 'error', status: 400 } });
    expect([troubleTitle(a), troubleNote(a, 0)]).toEqual([
      'chess.com answered with an error',
      'It answered 400. Try again in a few minutes.',
    ]);
  });

  it.each([
    [60 * 60_000, 'about an hour'],
    [56 * 60_000, 'about an hour'],
    [55 * 60_000, 'about 55 minutes'],
    [10 * 60_000, 'about 10 minutes'],
    [6 * 60_000 - 1, 'about 6 minutes'],
    [5 * 60_000, 'a few minutes'],
    [60_001, 'a few minutes'],
    [60_000, 'a minute'],
    [1, 'a minute'],
  ])('says when to try again by the time the pause has left: %i ms is %s', (left, said) => {
    const now = 7 * 24 * 60 * 60_000;
    const a = acct({ state: 'trouble', pause: { until: now + left, why: 'refused' } });
    expect(troubleNote(a, now)).toBe(`It answered 403, which means no. Try again in ${said}.`);
    // And the line above the report says the same, by its own clock.
    expect(stripOf(input({ running: false, now, accounts: [a] })).note).toBe(troubleNote(a, now));
  });

  it('names Lichess in its own trouble', () => {
    const a = troubled('lichess', 'slow-down');
    expect(troubleTitle(a)).toBe('Lichess asked this browser to slow down');
    expect(troubleTitle(troubled('lichess', 'refused'))).toBe("Lichess refused this browser's requests");
  });

  it('says the browser seems to be offline when nothing answered, not even the page’s own server', () => {
    const a = troubled('chess.com', 'no-answer', true);
    expect([troubleTitle(a), troubleNote(a, 0)]).toEqual([
      'This browser seems to be offline',
      'Try again once it is back online.',
    ]);
  });
});

describe('an account with nothing to load', () => {
  it.each([
    ['chess.com', 'missing', 'There\'s no chess.com player called "nobody-here".'],
    ['lichess', 'missing', 'There\'s no Lichess player called "nobody-here".'],
    ['lichess', 'closed', "nobody-here's Lichess account has been closed."],
    ['chess.com', 'empty', "nobody-here hasn't finished any games on chess.com yet."],
    ['lichess', 'empty', "nobody-here hasn't finished any games on Lichess yet."],
  ] as const)('on %s, %s', (site, state, said) => {
    expect(absentNote(acct({ site, state, name: 'nobody-here' }))).toBe(said);
  });

  it("says a file's games are not in this browser, and to add the file again", () => {
    expect(absentNote(acct({ site: 'file', state: 'missing', name: 'a PGN file' }))).toBe(
      "The games of a PGN file aren't in this browser. Add the file again to see them.",
    );
  });

  it.each(['new', 'loading', 'done', 'stopped', 'trouble'] as const)(
    'is nothing to say for one that is %s',
    (state) => {
      expect(absentNote(acct({ state }))).toBe('');
    },
  );
});

describe('names, years and durations', () => {
  it.each([
    [[], ''],
    [['Hikaru'], 'Hikaru'],
    [['Hikaru', 'DrNykterstein'], 'Hikaru and DrNykterstein'],
    [['A', 'B', 'C'], 'A, B and C'],
    [['A', 'B', 'C', 'D'], 'A, B, C and D'],
  ])('names %j as "%s"', (list, said) => {
    expect(names(list)).toBe(said);
  });

  it('gives one year once, and two as a span, in UTC', () => {
    expect(years(inYear(2026), inYear(2026))).toBe('2026');
    expect(years(inYear(2025), inYear(2026))).toBe('2025 to 2026');
    // The last minutes of a year are that year's wherever the visitor is.
    expect(years(Date.UTC(2025, 11, 31, 23, 59) / 1000, Date.UTC(2026, 0, 1, 0, 1) / 1000)).toBe(
      '2025 to 2026',
    );
  });

  it.each([
    [0, '1 second'],
    [499, '1 second'],
    [1000, '1 second'],
    [1500, '2 seconds'],
    [8000, '8 seconds'],
    [59_499, '59 seconds'],
    [59_500, '1 minute'],
    [60_000, '1 minute'],
    [89_499, '1 minute'],
    [89_500, '2 minutes'],
    [90_000, '2 minutes'],
    [600_000, '10 minutes'],
  ])('%i ms is said as "%s"', (ms, said) => {
    expect(duration(ms)).toBe(said);
  });
});
