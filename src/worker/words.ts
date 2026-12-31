// What the line above the report says, from where each account has got to. Plain sentences,
// numbers first, and always what happens next: what is being waited for, or when to try again.

import { N } from '../core/format.ts';
import type { Site } from '../core/types.ts';
import type { Breaker } from '../data/breaker.ts';
import type { Waiting } from '../data/client.ts';
import type { Strip } from '../data/protocol.ts';

/** Where an account has got to. */
export type HeldState =
  /** Not asked yet. */
  | 'new'
  | 'loading'
  /** Up to date. */
  | 'done'
  /** The visitor stopped it. */
  | 'stopped'
  /** The site refused, said to slow down, or stopped answering. */
  | 'trouble'
  /** No such player. */
  | 'missing'
  | 'closed'
  /** No games. */
  | 'empty';

export interface AccountLine {
  site: Site;
  /** The name to show: the profile's spelling, or what was asked for. */
  name: string;
  state: HeldState;
  /** Months in, and months in all (0 while not known). */
  months: number;
  total: number;
  /** How many of the months in came from this browser. */
  stored: number;
  wait: Waiting | null;
  /** The pause on the site, for an account in trouble. */
  pause: Breaker | null;
  /** In trouble because nothing answered, the site's own address included: the browser is offline. */
  offline: boolean;
}

export interface StripInput {
  sample: boolean;
  /** Some account is still being asked. */
  running: boolean;
  accounts: readonly AccountLine[];
  /** The first and last game's end, in seconds; 0 with no games. */
  first: number;
  last: number;
  games: number;
  say: string;
  signIn: string;
  /** Lichess stopped taking the visitor's sign-in during this lookup. */
  signedOut?: boolean;
  /** The clock, in ms: a pause is said by the time it has left. */
  now: number;
}

const SITE: Readonly<Record<Site, string>> = {
  'chess.com': 'chess.com',
  lichess: 'Lichess',
  file: 'The file',
};

/** Said, and shown while the games load, when Lichess stops taking the visitor's sign-in. */
export const SIGNED_OUT = 'The Lichess sign-in has ended, so the games now load without it, more slowly.';

/** "Hikaru", "Hikaru and DrNykterstein", "A, B and C". */
export const names = (list: readonly string[]): string =>
  list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`;

/** "2025 to 2026", or "2026" for one year. */
export function years(first: number, last: number): string {
  const a = new Date(first * 1000).getUTCFullYear();
  const b = new Date(last * 1000).getUTCFullYear();
  return a === b ? String(a) : `${a} to ${b}`;
}

/** "8 seconds", "1 minute", "2 minutes". */
export function duration(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 60) return `${s} second${s > 1 ? 's' : ''}`;
  const m = Math.round(s / 60);
  return `${m} minute${m > 1 ? 's' : ''}`;
}

/** How long a pause has left, in words: "about an hour", "about 10 minutes", "a few minutes", "a minute". */
export function timeLeft(ms: number): string {
  const m = Math.ceil(ms / 60000);
  if (m > 55) return 'about an hour';
  if (m > 5) return `about ${m} minutes`;
  if (m > 1) return 'a few minutes';
  return 'a minute';
}

/** What a wait is for, and how long it is. */
export function waitNote(site: Site, w: Waiting): string {
  const s = SITE[site];
  // Another tab of this browser has the site: how long its turn lasts is not known.
  if (w.trouble === 'tab') return `Another tab is asking ${s}, so this one waits its turn.`;
  // What chess.com does once a browser has asked for many months: the page cannot see that it was
  // this, only that a month got no answer while this site's own server did (LIMIT_MS in
  // chesscom.ts), so it says that this may be why. The line can be drawn again during the wait, as
  // another account loads, so it says "a minute" and does not count the seconds down.
  if (w.trouble === 'limit')
    return `${s} didn't answer. It stops answering for about a minute once a browser has asked for many months in a short time, which may be why. Asking again in ${timeLeft(w.ms)}.`;
  const why =
    w.trouble === 'slow-down' || w.trouble === 'quiet'
      ? `${s} asked this browser to slow down.`
      : w.trouble === 'server'
        ? `${s} answered with an error.`
        : w.trouble === 'unreadable'
          ? `${s} sent something this page can't read.`
          : `${s} didn't answer.`;
  return `${why} Asking again in ${duration(w.ms)}.`;
}

/** Why an account in trouble stopped being asked, as a title. */
export function troubleTitle(a: AccountLine): string {
  const s = SITE[a.site];
  if (a.offline) return 'This browser seems to be offline';
  switch (a.pause?.why) {
    case 'blocked':
      return `${s} has stopped serving this browser for now`;
    case 'refused':
      return `${s} refused this browser's requests`;
    case 'slow-down':
    case 'later':
      return `${s} asked this browser to slow down`;
    case 'error':
      return `${s} answered with an error`;
    default:
      return `${s} stopped answering`;
  }
}

/** When to try again, after trouble: when the pause ends, said at `now`. */
export function troubleNote(a: AccountLine, now: number): string {
  const s = SITE[a.site];
  if (a.offline) return 'Try again once it is back online.';
  const p = a.pause;
  const again = `Try again in ${p ? timeLeft(p.until - now) : 'a few minutes'}.`;
  switch (p?.why) {
    case 'blocked':
      return `${s} said the archive crawl was too heavy for its API, which is how it blocks a client for a while. ${again}`;
    case 'refused':
      return `It answered 403, which means no. ${again}`;
    case 'slow-down':
      return `It went on answering 429, too many requests, after every wait. ${again}`;
    case 'later':
      return `It answered 429, too many requests, and asked for a wait of more than five minutes. ${again}`;
    case 'error':
      return p.status ? `It answered ${p.status}. ${again}` : again;
    case 'twice':
      return `Two months in a row failed to load. ${again}`;
    default:
      return again;
  }
}

/** What is wrong with an account that has nothing to load. */
export function absentNote(a: AccountLine): string {
  const s = SITE[a.site];
  if (a.state === 'missing')
    return a.site === 'file'
      ? `The games of ${a.name} aren't in this browser. Add the file again to see them.`
      : `There's no ${s} player called "${a.name}".`;
  if (a.state === 'closed') return `${a.name}'s ${s} account has been closed.`;
  if (a.state === 'empty') return `${a.name} hasn't finished any games on ${s} yet.`;
  return '';
}

export function stripOf(x: StripInput): Strip {
  const online = x.accounts.filter((a) => a.site !== 'file');
  const known = online.every(
    (a) => a.total || a.state === 'missing' || a.state === 'closed' || a.state === 'empty',
  );
  const done = online.reduce((s, a) => s + a.months, 0);
  const total = known ? online.reduce((s, a) => s + a.total, 0) : 0;
  const span = x.games ? years(x.first, x.last) : '';
  const troubled = x.accounts.find((a) => a.state === 'trouble');
  const phase: Strip['phase'] = x.running
    ? 'loading'
    : troubled
      ? 'trouble'
      : x.accounts.some((a) => a.state === 'stopped')
        ? 'stopped'
        : 'done';
  const notes: string[] = [];
  for (const a of x.accounts) {
    if (a.wait && a.state === 'loading') notes.push(waitNote(a.site, a.wait));
    const absent = absentNote(a);
    if (absent && x.accounts.length > 1) notes.push(absent);
  }
  const count = total ? `${done} of ${total} month${total > 1 ? 's' : ''}` : '';
  // The accounts a site is being asked for. While every one of them waits for its turn, another tab
  // has the site, or the site asked for quiet: this tab is asking nothing.
  const asking = online.filter((a) => a.state === 'loading');
  const turnWait = (a: AccountLine): boolean => a.wait?.trouble === 'tab' || a.wait?.trouble === 'quiet';
  const sitesOf = (list: readonly AccountLine[]): string =>
    names([...new Set(list.map((a) => SITE[a.site]))]);
  /** "4 of 12 months are in", "1 of 12 months is in". */
  const countIn = `${count} ${done === 1 ? 'is' : 'are'} in`;
  const games = `${N(x.games)} game${x.games === 1 ? '' : 's'}`;
  let title: string;
  let line: string;
  if (phase === 'loading') {
    title = x.sample
      ? 'Building the sample report'
      : `Loading games for ${names(x.accounts.map((a) => a.name))}`;
    line = count
      ? `${count}${span ? `: covers ${span} so far` : ''}${x.games ? ` · ${games}` : ''}`
      : x.sample
        ? 'Writing the games…'
        : !online.length
          ? // A career of files alone: their games are read from this browser, and no site is asked.
            'Reading the games…'
          : !asking.length
            ? // What this browser has kept is read first, before any site is asked, if one is.
              'Looking in this browser first…'
            : asking.every(turnWait)
              ? `Waiting for a turn to ask ${sitesOf(asking)}…`
              : `Asking ${sitesOf(asking.filter((a) => !turnWait(a)))} for the games…`;
    if (x.signedOut) notes.push(SIGNED_OUT);
    if (x.sample)
      notes.push(
        'These games are synthetic and are written in your browser. Nothing is downloaded from chess.com.',
      );
    const stored = online.reduce((s, a) => s + a.stored, 0);
    if (stored) notes.push(`${stored} month${stored > 1 ? 's were' : ' was'} already in this browser.`);
  } else {
    const all = !troubled && x.accounts.every((a) => a.state !== 'stopped');
    title =
      phase === 'trouble'
        ? troubleTitle(troubled!)
        : phase === 'stopped'
          ? 'Stopped'
          : // Months that failed to load leave the count short, and the report says which.
            total && done < total
            ? countIn
            : total > 1
              ? `All ${total} months are in`
              : 'All games are in';
    line = !x.games
      ? 'Nothing has loaded yet.'
      : all || !count
        ? `${games} from ${span}.`
        : `${countIn}: the report covers ${span}.`;
    if (troubled) notes.push(troubleNote(troubled, x.now));
  }
  return {
    phase,
    title,
    line,
    note: notes.join(' '),
    done,
    total,
    valuetext: count,
    say: x.say,
    signIn: x.signIn,
  };
}
