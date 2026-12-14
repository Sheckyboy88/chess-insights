// The line at the top of a report that says whose it is.

import { monthTxt, N } from '../core/format.ts';
import type { GameRecord, Profile } from '../core/types.ts';
import { esc } from './esc.ts';

export function whoHtml(profile: Profile | null, user: string, games: readonly GameRecord[]): string {
  const p = profile || {};
  const name = p.username || user;
  const joined = p.joined ? new Date(p.joined * 1000).getUTCFullYear() : null;
  const first = games[0];
  const last = games[games.length - 1];
  const av =
    p.avatar && /^https:\/\//.test(p.avatar)
      ? `<img src="${esc(p.avatar)}" alt="" referrerpolicy="no-referrer">`
      : `<div class="ph" aria-hidden="true">${esc(name[0].toUpperCase())}</div>`;
  return `${av}<div><h2>${p.title ? `<span class="tt">${esc(p.title)}</span>` : ''}${esc(name)}</h2><p>${p.name ? esc(p.name) + ' · ' : ''}${N(games.length)} games from ${monthTxt(first.t)} to ${monthTxt(last.t)}${joined ? ` · member since ${joined}` : ''}</p></div>
      <div class="acts"><button class="btn" type="button" id="copy">Copy link to this report</button>${p.url && /^https:\/\/www\.chess\.com\//.test(p.url) ? `<a class="btn" style="display:inline-flex;align-items:center;text-decoration:none" href="${esc(p.url)}" rel="noopener" target="_blank">Profile on chess.com</a>` : ''}</div>`;
}
