// The engine check's card while it runs, when it fails, and its results.

import { BLUNDER_DROP } from '../core/engine-math.ts';
import { clockTxt, MON, N, P, side } from '../core/format.ts';
import type { ArchivePlayer, BlunderReport, GameRecord } from '../core/types.ts';
import { esc } from './esc.ts';

export const enginePhaseHtml = (text: string, pct?: number | null): string =>
  `<p>${text}</p>${pct != null ? `<div class="prog"><i style="width:${pct}%"></i></div>` : ''}`;

export const engineErrorHtml = (message: string): string =>
  `<div class="err"><p><b>Engine check stopped.</b> ${esc(message)}</p></div><p><button class="btn" type="button" id="eng-go">Try again</button></p>`;

/** One loss after the engine has been through it. */
export interface CheckedGame {
  g: GameRecord;
  /** Every move of the game in SAN. */
  san: readonly string[];
  /** The opponent as the archive names them. */
  opp: ArchivePlayer;
  /** The opening's family, as the worker named it. */
  fam: string;
  an: BlunderReport;
}

export interface EngineSummary {
  /** Blunders in all the games together. */
  nB: number;
  /** Games with at least one blunder. */
  withB: number;
  /** Games where the player was two pawns or more up at some point. */
  win: number;
  /** The median move number of the first blunder, or null when there were none. */
  med: number | null;
  /** Blunder rate by time left on the clock: label, moves, blunders. */
  buckets: { l: string; m: number; bl: number }[];
  maxRate: number;
}

export function engineSummary(out: readonly CheckedGame[]): EngineSummary {
  const nB = out.reduce((a, x) => a + x.an.blunders.length, 0);
  const withB = out.filter((x) => x.an.blunders.length).length;
  const win = out.filter((x) => x.an.winning).length;
  const firstMoves = out
    .filter((x) => x.an.blunders.length)
    .map((x) => Math.floor(x.an.blunders[0].i / 2) + 1)
    .sort((a, b) => a - b);
  const med = firstMoves.length ? firstMoves[Math.floor(firstMoves.length / 2)] : null;
  const buckets = (
    [
      ['2 min or more', 120, Infinity],
      ['1 to 2 min', 60, 120],
      ['30 to 60 sec', 30, 60],
      ['Under 30 sec', 0, 30],
    ] as [string, number, number][]
  ).map(([l, a, b]) => {
    let m = 0;
    let bl = 0;
    for (const x of out)
      if (x.g.k !== 'daily')
        for (const mv of x.an.moves)
          if (mv.left >= a && mv.left < b) {
            m++;
            if (mv.drop >= BLUNDER_DROP) bl++;
          }
    return { l, m, bl };
  });
  const maxRate = Math.max(0.05, ...buckets.map((b) => (b.m ? b.bl / b.m : 0)));
  return { nB, withB, win, med, buckets, maxRate };
}

/** A White-view evaluation in centipawns as the page writes it: "+1.3", "−0.4", "mate". */
export const fmtEv = (cp: number): string =>
  Math.abs(cp) >= 9000
    ? cp > 0
      ? 'mate'
      : 'mated'
    : (cp > 0 ? '+' : cp < 0 ? '−' : '') + Math.abs(cp / 100).toFixed(1);

const SELECT_STYLE =
  'min-height:44px;font-size:16px;border-radius:10px;border:1px solid var(--line);background:var(--bg);color:var(--ink);padding:0 8px';
const HOW: Record<string, string> = {
  checkmated: 'checkmated',
  resigned: 'resigned',
  timeout: 'lost on time',
  abandoned: 'abandoned',
};

export function engineResultHtml(out: readonly CheckedGame[]): string {
  const { nB, withB, win, med, buckets, maxRate } = engineSummary(out);
  const games = out
    .map((x) => {
      const d = new Date(x.g.t * 1000);
      const opp = x.opp;
      const bl = x.an.blunders
        .slice(0, 4)
        .map(
          (b) =>
            `<span>${Math.floor(b.i / 2) + 1}${b.i % 2 ? '…' : '.'}${esc(x.san[b.i])} ${fmtEv(b.before)} → ${fmtEv(b.after)}, ${clockTxt(b.left)} left</span>`,
        )
        .join('');
      const link = /^https:\/\/www\.chess\.com\//.test(x.g.u)
        ? `<a href="${esc(x.g.u)}" target="_blank" rel="noopener">Open game</a>`
        : '';
      const how = HOW[x.g.m] || 'lost';
      return `<div class="eg"><div class="top"><div><b>vs ${esc(opp.username)}</b> (${Number(opp.rating) || '?'}) <span class="m">· ${MON[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()} · ${side(x.g.c)} · ${esc(x.fam)} · ${how}</span></div>${link}</div><div class="bl">${x.an.blunders.length ? bl + (x.an.blunders.length > 4 ? `<span>+${x.an.blunders.length - 4} more</span>` : '') : '<span>No blunders found</span>'}${x.an.winning ? '<span>Was +2 or better at some point</span>' : ''}</div></div>`;
    })
    .join('');
  return `<ul class="facts" style="grid-template-columns:repeat(auto-fit,minmax(180px,1fr))"><li><b>${(nB / out.length).toFixed(1)}</b>blunders per game (${N(nB)} in ${out.length} losses)</li><li><b>${win} of ${out.length}</b>losses where you were up two pawns or more at some point</li>${med ? `<li><b>Move ${med}</b>is when the first blunder usually came</li>` : ''}<li><b>${withB} of ${out.length}</b>losses had at least one blunder</li></ul>
      <h4>Blunder rate by time on your clock</h4>${buckets.map((b) => (b.m ? `<div class="srow e4"><div class="lab">${b.l}</div><div class="trk"><i style="width:${((b.bl / b.m / maxRate) * 100).toFixed(2)}%;background:var(--loss)"></i></div><div class="val">${P(b.bl / b.m)}</div><div class="cnt">${N(b.m)} moves</div></div>` : '')).join('')}<p class="axisnote">Share of your moves that were blunders, by how much time you had before the move. Bars are scaled to the highest rate.</p>
      <h4>The games</h4><div class="eng-games">${games}</div><p style="margin-top:14px"><button class="btn" type="button" id="eng-go">Run again</button> <label style="display:inline-flex;gap:8px;align-items:center;margin-left:8px">Losses <select id="eng-n" style="${SELECT_STYLE}">${[5, 10, 20].map((n) => `<option${n === out.length ? ' selected' : ''}>${n}</option>`).join('')}</select></label></p>`;
}
