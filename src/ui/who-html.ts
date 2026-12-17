// The line at the top of a report that says whose it is.

import { monthTxt, N } from '../core/format.ts';
import type { GameRecord, Profile, Site } from '../core/types.ts';
import { esc } from './esc.ts';

const PROFILE_LINKS: [RegExp, string][] = [
  [/^https:\/\/www\.chess\.com\//, 'Profile on chess.com'],
  [/^https:\/\/lichess\.org\//, 'Profile on Lichess'],
];

/**
 * Where a player's picture may come from: chess.com's image host, which is where its profiles
 * point. A profile's picture is drawn from that host or not at all, so the page asks nothing of a
 * host that `docs/DATA.md` does not name. (Lichess profiles have no picture.)
 */
export const AVATAR_HOST = /^https:\/\/images\.chesscomfiles\.com\//;

/** A link to the player's profile, on the site that profile is on and no other. */
const profileLink = (url: string | undefined): string => {
  const hit = url ? PROFILE_LINKS.find(([re]) => re.test(url)) : undefined;
  return hit
    ? `<a class="btn" style="display:inline-flex;align-items:center;text-decoration:none" href="${esc(url!)}" rel="noopener" target="_blank">${hit[1]}</a>`
    : '';
};

/** The button that opens the form for another account. */
export const ADD_BUTTON =
  '<button class="btn" type="button" id="add-open" aria-expanded="false">Add an account</button>';

/**
 * One account's report. `more` goes after the buttons: the button that adds an account, where
 * the report can take one.
 */
export function whoHtml(
  profile: Profile | null,
  user: string,
  games: readonly GameRecord[],
  more = '',
  from = '',
): string {
  const p = profile || {};
  const name = p.username || user;
  const joined = p.joined ? new Date(p.joined * 1000).getUTCFullYear() : null;
  const first = games[0];
  const last = games[games.length - 1];
  const av =
    p.avatar && AVATAR_HOST.test(p.avatar)
      ? `<img src="${esc(p.avatar)}" alt="" referrerpolicy="no-referrer">`
      : `<div class="ph" aria-hidden="true">${esc(name[0].toUpperCase())}</div>`;
  return `${av}<div><h2>${p.title ? `<span class="tt">${esc(p.title)}</span>` : ''}${esc(name)}</h2><p>${from ? esc(from) + ' · ' : p.name ? esc(p.name) + ' · ' : ''}${N(games.length)} games from ${monthTxt(first.t)} to ${monthTxt(last.t)}${joined ? ` · member since ${joined}` : ''}</p></div>
      <div class="acts"><button class="btn" type="button" id="copy">Copy link to this report</button>${profileLink(p.url)}${more}</div>`;
}

/** One account of a career, as the line at the top names it. */
export interface WhoAccount {
  /** What the store files it under, which the button that removes it carries. */
  key: string;
  site: Site;
  /** The name asked for: a username in lower case, or a file's player. */
  name: string;
  profile: Profile | null;
  /** A file's name. */
  file?: string;
  /**
   * It has no games in the report, yet or at all: still loading its first month, no such player,
   * a closed account, or one whose loading ended before any arrived. It is listed with the rest,
   * so that it can be taken out, but the report is named after one that has games.
   */
  noGames?: boolean;
}

const where = (a: WhoAccount): string =>
  a.site === 'file'
    ? `${esc(a.profile?.username || a.name)} in ${esc(a.file || 'a PGN file')}`
    : `${esc(a.profile?.username || a.name)} on ${a.site === 'lichess' ? 'Lichess' : 'chess.com'}`;

/**
 * A career's report. One account looks as one account's report always has, with the button that
 * adds another; several list each, whatever became of it, with a button that takes it out, and
 * the report is named after the first that has games, on a site before a file. `addable` is false
 * for the sample, which is no one's career.
 */
export function careerWhoHtml(
  list: readonly WhoAccount[],
  games: readonly GameRecord[],
  addable: boolean,
): string {
  const more = addable ? ADD_BUTTON : '';
  if (list.length === 1) {
    const a = list[0];
    return whoHtml(a.profile, a.name, games, more, a.site === 'file' ? `From ${a.file || 'a PGN file'}` : '');
  }
  const lead = list.find((a) => a.site !== 'file' && !a.noGames) || list.find((a) => !a.noGames) || list[0];
  const p = lead.profile || {};
  const name = p.username || lead.name;
  const first = games[0];
  const last = games[games.length - 1];
  const av =
    p.avatar && AVATAR_HOST.test(p.avatar)
      ? `<img src="${esc(p.avatar)}" alt="" referrerpolicy="no-referrer">`
      : `<div class="ph" aria-hidden="true">${esc(name[0].toUpperCase())}</div>`;
  // The button's name begins with the word it shows, so that speech input can press it by that word.
  const items = list
    .map(
      (a) =>
        `<li>${where(a)} <button type="button" class="drop" data-drop="${esc(a.key)}" aria-label="Remove ${where(a)} from this report">Remove</button></li>`,
    )
    .join('');
  return `${av}<div><h2>${p.title ? `<span class="tt">${esc(p.title)}</span>` : ''}${esc(name)}</h2><p>${N(games.length)} games from ${monthTxt(first.t)} to ${monthTxt(last.t)}, from ${list.length} accounts</p><ul class="accts">${items}</ul></div>
      <div class="acts"><button class="btn" type="button" id="copy">Copy link to this report</button>${list.length < 4 ? more : ''}</div>`;
}
