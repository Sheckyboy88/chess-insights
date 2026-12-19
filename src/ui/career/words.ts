// How the career section writes dates, times, lengths of time and games. Dates and times are the
// visitor's local ones: the time zone comes in as an argument, as it does to the records.

import { MON, N, side } from '../../core/format.ts';
import { dateOf, localDay, localTime, moves, type Tz } from '../../core/records.ts';
import { tcLabel } from '../../core/timecontrol.ts';
import type { GameRecord } from '../../core/types.ts';

/** A day number to "Mar 3, 2024". */
export function dayTxt(day: number): string {
  const [y, m, d] = dateOf(day);
  return `${MON[m]} ${d}, ${y}`;
}

/** Two day numbers to "Mar 3 to Mar 5, 2024", or one date when they are the same day. */
export function daysTxt(a: number, b: number): string {
  if (a === b) return dayTxt(a);
  const [ya, ma, da] = dateOf(a);
  const [yb, mb, db] = dateOf(b);
  return ya === yb ? `${MON[ma]} ${da} to ${MON[mb]} ${db}, ${yb}` : `${dayTxt(a)} to ${dayTxt(b)}`;
}

/** A month key (year times 12 plus the month from 0) to "Mar 2024". */
export const monthKeyTxt = (key: number): string => `${MON[key % 12]} ${Math.floor(key / 12)}`;

/** Local seconds since 1970 to "9:41 PM". */
export function clock12(local: number): string {
  const sec = ((local % 86400) + 86400) % 86400;
  const h = Math.floor(sec / 3600);
  const m = Math.floor(sec / 60) % 60;
  return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
}

/** An hour of the day, 0 to 23, to "9 PM". */
export const hourTxt = (h: number): string => `${h % 12 || 12} ${h < 12 ? 'AM' : 'PM'}`;

export const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

/** Seconds to "48 min", "3 h 12 min" or "3 h". */
export function duration(secs: number): string {
  const m = Math.round(secs / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}

/** A count and a noun: "1 game", "2 games". */
export const count = (n: number, one: string, many = one + 's'): string => `${N(n)} ${n === 1 ? one : many}`;

/** "Blitz", from "blitz". */
export const title = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

const WON: Record<string, string> = {
  checkmated: 'by checkmate',
  resigned: 'by resignation',
  timeout: 'on time',
  abandoned: 'by abandonment',
};
const DRAWN: Record<string, string> = {
  agreed: 'by agreement',
  repetition: 'by repetition',
  stalemate: 'by stalemate',
  insufficient: 'by insufficient material',
  '50move': 'by the 50-move rule',
  timevsinsufficient: 'on time against insufficient material',
};

/** "Win", "Draw" or "Loss". */
export const resultWord = (r: number): string => (r === 1 ? 'Win' : r === 0 ? 'Loss' : 'Draw');

/** How a game ended, after the result: "by checkmate", or '' when the archive's code is not one of these. */
export const ending = (g: GameRecord): string => (g.r === 0.5 ? DRAWN[g.m] : WON[g.m]) || '';

/**
 * The address of a game's page on chess.com or Lichess, or '' for anything else: a game from a
 * file names an address of its own choosing, and only these two sites' are opened.
 */
export const gameLink = (g: GameRecord): string =>
  /^https:\/\/(?:www\.chess\.com|lichess\.org)\//.test(g.u) ? g.u : '';

/** A site as `filePool` names it, in a few words: "chess.com", "Lichess", or "PGN files". */
export const siteName = (site: string): string => (site === 'file' ? 'PGN files' : site);

/** Where a site's ratings are: "on Lichess", or "in the PGN files" for ratings a file gives. */
export const siteWords = (site: string): string => (site === 'file' ? 'in the PGN files' : `on ${site}`);

/** What kind of game it is: "Blitz 3|2", "Daily", or '' for a game from a file that does not say. */
export function kindOf(g: GameRecord): string {
  return [title(g.k), g.tc ? tcLabel(g.tc) : ''].filter(Boolean).join(' ');
}

/** A game in a few short lines: what happened, when, what kind of game, and the ratings after it. */
export function gameLines(g: GameRecord, tz: Tz): string[] {
  const how = ending(g);
  const local = localTime(g.t, tz);
  const ratings =
    g.op > 0 && g.me > 0
      ? `Opponent ${N(g.op)}, you ${N(g.me)} after it`
      : g.op > 0
        ? `Opponent ${N(g.op)} after it`
        : '';
  const kind = kindOf(g);
  return [
    `${resultWord(g.r)} as ${side(g.c)}${how ? ` ${how}` : ''}${g.n > 0 ? `, ${count(moves(g.n), 'move')}` : ''}`,
    `${dayTxt(localDay(g.t, tz))}, ${clock12(local)}`,
    kind ? `${kind}${g.ra ? '' : ', unrated'}` : g.ra ? '' : 'Unrated',
    ratings,
  ].filter(Boolean);
}
