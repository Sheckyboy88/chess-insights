// The report: the headline, the tiles, the findings and the eight cards, as HTML.
// Everything here is a pure function of the numbers. Drawing into the page is app.ts's job.

import { merge, sc, topKey } from '../core/agg.ts';
import { findings } from '../core/findings.ts';
import { clockTxt, monthTxt, N, P, P0, side } from '../core/format.ts';
import { fmtLine } from '../core/openings.ts';
import { stats, type RatingPool } from '../core/stats.ts';
import { tcLabel } from '../core/timecontrol.ts';
import type {
  Agg,
  ClockRow,
  Color,
  Filters,
  OpeningRow,
  RatingStats,
  SessionGame,
  Stats,
} from '../core/types.ts';
import { esc } from './esc.ts';

export const scoreRow = (label: string, a: Agg, avg: number, sub?: string): string =>
  a.n
    ? `<div class="srow${a.n < 15 ? ' low' : ''}"><div class="lab">${esc(label)}${sub ? `<small>${sub}</small>` : ''}</div><div class="trk" role="img" aria-label="${esc(label)}: ${P(sc(a))} over ${N(a.n)} games"><i style="width:${(sc(a) * 100).toFixed(2)}%"></i>${isFinite(avg) ? `<b style="left:${(avg * 100).toFixed(2)}%"></b>` : ''}</div><div class="val">${P(sc(a))}</div><div class="cnt">${N(a.n)}</div></div>`
    : '';

export const wdl = (a: Agg): string => {
  if (!a.n) return '';
  const s = (
    [
      ['w', a.w, 'wins'],
      ['d', a.d, 'draws'],
      ['l', a.l, 'losses'],
    ] as [string, number, string][]
  ).filter((x) => x[1]);
  return `<div class="wdl" role="img" aria-label="${s.map((x) => `${P0(x[1] / a.n)} ${x[2]}`).join(', ')}">${s.map(([k, v]) => `<i class="${k}" style="flex:${v} 1 0">${v / a.n >= 0.12 ? P0(v / a.n) : ''}</i>`).join('')}</div>`;
};

const legendWDL = `<div class="legend"><span><i class="cw"></i>Win</span><span><i class="cd"></i>Draw</span><span><i class="cl"></i>Loss</span></div>`;
const avgNote = (avg: number): string =>
  `<div class="axisnote">Bars show your score, 0 to 100%. The dark line marks your overall ${P(avg)}. Faded rows have fewer than 15 games.</div>`;
const card = (id: string, wide: boolean, title: string, desc: string, inner: string): string =>
  `<article class="card${wide ? ' wide' : ''}" id="${id}"><h3>${title}</h3>${desc ? `<p class="desc">${desc}</p>` : ''}${inner}</article>`;

// While games are still arriving each card has a title that states what it shows, not what it
// finds: a conclusion drawn from part of a career could turn round when the rest arrives.

/** Where a rating is from, for a career that spans sites: " on chess.com". '' for one site. */
export const ratingWhere = (R: RatingStats): string =>
  !R.site ? '' : R.site === 'file' ? ' in the PGN files' : ` on ${R.site}`;

/** The kind of game a rating is of, and a space, escaped: "blitz ". '' for games of no kind, as a file from over the board has. */
const ratingKind = (R: RatingStats): string => (R.cls ? `${esc(R.cls)} ` : '');

export function ratingCard(S: Stats, quiet = false): string {
  const R = S.rating;
  if (!R) return '';
  const best = [...R.years.entries()].sort((a, b) => b[1] - a[1])[0];
  const where = ratingWhere(R);
  const kind = ratingKind(R);
  // Two sites' ratings are on two scales: the card says which one it draws, and why only one.
  const why = R.site
    ? ` Each site rates on a scale of its own, so this is the one with the most ${kind}games here.`
    : '';
  return card(
    'c-rating',
    true,
    quiet
      ? `Your ${kind}rating${where} by month`
      : R.peak.v > R.now
        ? `Peak ${R.peak.v} in ${monthTxt(R.peak.t)}, now ${R.now}`
        : `At your peak: ${R.now}`,
    `Your ${kind}rating${where} after each game, by month: the line is where each month ended, the band its low to high.${best ? ` Best year-end: ${best[1]} in ${best[0]}.` : ''}${why}`,
    `<div class="chart" id="rchart"><svg role="img" aria-label="${kind}rating${where} by month"></svg><div class="tip" id="rtip"></div></div>`,
  );
}

export function colorCard(S: Stats, quiet = false): string {
  const w = S.col.w;
  const b = S.col.b;
  const d = sc(w) - sc(b);
  const title =
    w.n && b.n && !quiet
      ? Math.abs(d) < 0.02
        ? 'About even with either color'
        : d > 0
          ? `${(d * 100).toFixed(1)} points better with White`
          : `${(-d * 100).toFixed(1)} points better with Black`
      : 'Results by color';
  const row = (lab: string, a: Agg): string =>
    a.n
      ? `<div class="crow"><div class="lab">${lab}<small>${N(a.n)} games</small></div>${wdl(a)}<div class="val">${P(sc(a))}</div></div>`
      : '';
  return card(
    'c-color',
    false,
    title,
    'Score with each color. White moves first, so most players score a little better with it.',
    legendWDL + row('White', w) + row('Black', b),
  );
}

const END: Record<string, string> = {
  checkmated: 'Checkmate',
  resigned: 'Resignation',
  timeout: 'Time',
  abandoned: 'Abandoned',
  agreed: 'Agreement',
  repetition: 'Repetition',
  stalemate: 'Stalemate',
  insufficient: 'Insufficient material',
  '50move': '50-move rule',
  timevsinsufficient: 'Time vs. insufficient material',
};

export function endCard(S: Stats, quiet = false): string {
  const panel = (obj: Record<string, number>, cls: string, title: string): string => {
    const tot = Object.values(obj).reduce((a, b) => a + b, 0);
    if (!tot) return `<div><h4>${title}</h4><p class="empty">None in this selection.</p></div>`;
    const rows = Object.entries(obj)
      .map(([k, v]): [string, number] => [END[k] || 'Other', v])
      .reduce<Record<string, number>>((m, [k, v]) => ((m[k] = (m[k] || 0) + v), m), {});
    return `<div><h4>${title} <span class="empty">(${N(tot)})</span></h4>${Object.entries(rows)
      .sort((a, b) => b[1] - a[1])
      .map(
        ([k, v]) =>
          `<div class="srow e3"><div class="lab">${esc(k)}</div><div class="trk"><i style="width:${((v / tot) * 100).toFixed(2)}%;background:var(--${cls})"></i></div><div class="val">${P0(v / tot)}</div></div>`,
      )
      .join('')}</div>`;
  };
  const L = Object.values(S.end[0]).reduce((a, b) => a + b, 0);
  const lt = S.end[0].timeout || 0;
  const top = Object.entries(S.end[0]).sort((a, b) => b[1] - a[1])[0];
  const title =
    L >= 20 && !quiet
      ? lt / L >= 0.25
        ? `${P0(lt / L)} of your losses are on time`
        : `Your losses most often end by ${(END[top[0]] || 'other').toLowerCase()} (${P0(top[1] / L)})`
      : 'How games end';
  const D = Object.entries(S.end[0.5]).sort((a, b) => b[1] - a[1]);
  return card(
    'c-end',
    false,
    title,
    'How your wins and losses finish. A win on time means your opponent ran out.',
    `<div class="endl">${panel(S.end[1], 'win', 'How you win')}${panel(S.end[0], 'loss', 'How you lose')}</div>${D.length ? `<p class="axisnote">Draws: ${D.map(([k, v]) => `${esc(END[k] || k)} ${N(v)}`).join(' · ')}</p>` : ''}`,
  );
}

/**
 * Whether the games the clock card has no clock for are daily games: their time control, chosen or
 * the one most played, is a daily one; or they have none, and every game is a daily game, as
 * Lichess's correspondence games with no limit are. The games of a file from over the board have
 * no time control either, and are not daily games.
 */
function daily(S: Stats, f: Pick<Filters, 'tc'>): boolean {
  const tc = f.tc && f.tc !== 'all' ? f.tc : topKey(S.tcN);
  return tc ? tc.includes('/') : Object.keys(S.clsN).every((k) => k === 'daily');
}

export function clockCard(S: Stats, f: Pick<Filters, 'tc'>, quiet = false): string {
  const C = S.clock;
  if (!C || !C.rows.length)
    return card(
      'c-clock',
      true,
      'Clock',
      '',
      `<p class="empty">No clock data for this selection${C || !daily(S, f) ? '' : ' (daily games have no clock)'}.</p>`,
    );
  const max = Math.max(C.base, ...C.rows.map((r) => Math.max(r.my, r.op))) * 1.02;
  const dumb = (r: ClockRow): string => {
    const a = (r.my / max) * 100;
    const b = (r.op / max) * 100;
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    const tag = (v: number, x: number, left: boolean): string =>
      `<span class="tag" style="${left ? `right:${(100 - x).toFixed(2)}%` : `left:${x.toFixed(2)}%`}">${clockTxt(v)}</span>`;
    return `<div class="db"><div class="lab">Move ${r.mv}</div><div class="dtrk" role="img" aria-label="Move ${r.mv}: you ${clockTxt(r.my)}, opponent ${clockTxt(r.op)}, ${N(r.n)} games"><i class="seg" style="left:${lo.toFixed(2)}%;width:${(hi - lo).toFixed(2)}%"></i><i class="dot opp" style="left:${b.toFixed(2)}%"></i><i class="dot you" style="left:${a.toFixed(2)}%"></i>${tag(r.my, a, a <= b)}${tag(r.op, b, b < a)}</div></div>`;
  };
  const grp = (res: number): string => {
    const rows = C.rows.filter((r) => r.res === res);
    return rows.length
      ? `<div class="grp">${res ? 'Wins' : 'Losses'} <span class="empty">(${N(rows[0].n)} games reached move 10)</span></div>${rows.map(dumb).join('')}`
      : '';
  };
  const r30 =
    C.rows.find((r) => r.res === 0 && r.mv === 30) || C.rows.find((r) => r.res === 0 && r.mv === 20);
  const title = quiet
    ? 'Clock: you vs your opponents'
    : r30 && r30.op - r30.my >= C.base * 0.08
      ? `In losses you fall ${clockTxt(r30.op - r30.my)} behind on the clock by move ${r30.mv}`
      : r30 && r30.my - r30.op >= C.base * 0.08
        ? `You keep more time than your opponents, even in losses`
        : 'Clock: you vs your opponents';
  const fact = (v: number, t: string): string => (isFinite(v) ? `<li><b>${P0(v)}</b>${t}</li>` : '');
  return card(
    'c-clock',
    true,
    title,
    `Average time left on each clock in your ${N(C.n)} ${esc(tcLabel(C.tc))} games${f.tc === 'all' ? ' (your most played control; pick another above)' : ''}.`,
    `<div class="two"><div><div class="legend"><span><i class="cy"></i>You</span><span><i class="co"></i>Opponent</span></div>${grp(1)}${grp(0)}</div><ul class="facts">${fact(C.lessT, 'of losses ended with you on less time than your opponent')}${fact(C.under, `of losses ended with you under ${clockTxt(C.thr)}`)}${fact(C.onTime, 'of losses were on time')}${fact(C.wOnTime, 'of wins came on time')}</ul></div>`,
  );
}

export function openingCard(S: Stats, quiet = false): string {
  const tab = (c: Color): string => {
    const O = S.openings[c];
    const cs = sc(S.col[c]);
    if (!O.rows.length) return `<p class="empty">Not enough ${side(c)} games here.</p>`;
    const tr = (a: OpeningRow): string => {
      const d = sc(a) - cs;
      return `<tr><td class="nm"><b>${esc(a.name)}</b><span class="mv">${esc(fmtLine(a.line))}</span></td><td class="num" data-l="Games">${N(a.n)}</td><td class="num" data-l="Score">${P(sc(a))}${Math.abs(d) >= 0.03 ? `<span class="delta ${d > 0 ? 'up' : 'dn'}">${d > 0 ? '+' : '−'}${Math.abs(d * 100).toFixed(1)}</span>` : ''}</td><td data-l="Results">${wdl(a)}</td></tr>`;
    };
    const firsts = O.firsts.length
      ? `<h4>${c === 'w' ? 'Your first move' : "Against White's first move"}</h4>${O.firsts.map((a) => scoreRow(c === 'w' ? `1.${a.mv}` : `vs 1.${a.mv}`, a, cs)).join('')}`
      : '';
    return `<div class="scroll"><table class="stack"><thead><tr><th>Opening (usual moves)</th><th class="num">Games</th><th class="num">Score</th><th>Results</th></tr></thead><tbody>${O.rows.map(tr).join('')}</tbody></table></div>${O.more ? `<p class="axisnote">${O.more} more openings with at least ${O.min} games aren't shown. Green and red numbers compare with your ${P(cs)} overall as ${side(c)}.</p>` : `<p class="axisnote">Green and red numbers compare with your ${P(cs)} overall as ${side(c)}.</p>`}${firsts}`;
  };
  const W = S.openings.w;
  const B = S.openings.b;
  const picks: [OpeningRow, string][] = [];
  if (W.best) picks.push([W.best, 'White']);
  if (B.best) picks.push([B.best, 'Black']);
  const pick = picks.sort((a, b) => sc(b[0]) - sc(a[0]))[0] as [OpeningRow, string] | undefined;
  const title =
    pick && !quiet ? `Best opening: ${pick[0].name} as ${pick[1]}, ${P(sc(pick[0]))}` : 'Openings';
  return card(
    'c-open',
    true,
    esc(title),
    'Your most played openings, grouped by name. Only openings with at least 1% of your games for that color are listed.',
    `<div class="two op"><div><h4 style="margin-top:0">As White</h4>${legendWDL}${tab('w')}</div><div><h4 style="margin-top:0">As Black</h4>${legendWDL}${tab('b')}</div></div>`,
  );
}

export function lengthCard(S: Stats, quiet = false): string {
  const L = S.len;
  const A = sc(merge(...L));
  const names = ['20 moves or fewer', '21 to 30', '31 to 40', '41 to 60', 'Over 60'];
  const ok = L.filter((a) => a.n >= 30);
  const best = L.map((a, i): [Agg, number] => [a, i])
    .filter(([a]) => a.n >= 30)
    .sort((a, b) => sc(b[0]) - sc(a[0]));
  const rising = ok.length >= 3 && ok.every((a, i) => !i || sc(a) >= sc(ok[i - 1]) - 0.01);
  const falling = ok.length >= 3 && ok.every((a, i) => !i || sc(a) <= sc(ok[i - 1]) + 0.01);
  const spread = best.length >= 2 ? sc(best[0][0]) - sc(best[best.length - 1][0]) : 0;
  const phr = [
    'games of 20 moves or fewer',
    'games of 21 to 30 moves',
    'games of 31 to 40 moves',
    'games of 41 to 60 moves',
    'games past move 60',
  ];
  const title = quiet
    ? 'Score by game length'
    : spread < 0.05
      ? 'Game length makes little difference'
      : rising
        ? 'The longer the game, the better you score'
        : falling
          ? 'The longer the game, the worse you score'
          : `You score best in ${phr[best[0][1]]}`;
  return card(
    'c-len',
    false,
    title,
    'Score by how many moves the game lasted.',
    L.map((a, i) => scoreRow(names[i], a, A)).join('') + avgNote(A),
  );
}

export function sessionCard(S: Stats, quiet = false): string {
  const s = S.ses;
  const T = S.tilt;
  const live = merge(...s);
  const A = sc(live);
  if (!live.n)
    return card(
      'c-ses',
      false,
      'Sessions',
      '',
      '<p class="empty">Sessions only count live games, and this selection has none.</p>',
    );
  const labels = ['1st game', '2nd', '3rd', '4th', '5th', '6th or later'];
  const two = merge(T.l2, T.l3);
  const title = quiet
    ? 'Sessions and streaks'
    : two.n >= 30 && T.win.n >= 30 && sc(T.win) - sc(two) >= 0.04
      ? 'Losing streaks carry over into the next game'
      : s[5].n >= 30 && sc(s[0]) - sc(s[5]) >= 0.04
        ? 'Long sessions cost you points'
        : 'Sessions and streaks';
  return card(
    'c-ses',
    false,
    title,
    `Score by game number within a sitting, and by what happened in the game before. ${N(S.nSess)} sessions in this selection.`,
    `<h4 style="margin-top:0">Game number in the session</h4>${s.map((a, i) => scoreRow(labels[i], a, A)).join('')}<h4>Right after…</h4>${scoreRow('a win', T.win, A)}${scoreRow('a draw', T.draw, A)}${scoreRow('1 loss', T.l1, A)}${scoreRow('2 losses in a row', T.l2, A)}${scoreRow('3+ losses in a row', T.l3, A)}${avgNote(A)}`,
  );
}

/** The losses the engine check can replay: at least 8 moves long. */
export const engineLosses = <T extends { r: number; n: number }>(F: readonly T[]): T[] =>
  F.filter((g) => g.r === 0 && g.n >= 16);

const ENGINE_SELECT_STYLE =
  'min-height:44px;font-size:16px;border-radius:10px;border:1px solid var(--line);background:var(--bg);color:var(--ink);padding:0 8px';

export function engineCard(F: readonly SessionGame[], quiet = false): string {
  const L = engineLosses(F);
  const desc = `Stockfish replays your most recent losses in this selection and flags blunders: moves that throw away a big part of your winning chances. It runs on your device and downloads a 7 MB engine the first time.`;
  // The losses it would pick are the newest, and an older month arriving can change none of them,
  // but a filter for a year that has not arrived yet would find none: it opens when loading ends.
  if (quiet)
    return card(
      'c-eng',
      true,
      'Engine check',
      desc,
      '<p class="empty">The engine check opens once every game is in.</p>',
    );
  if (!L.length)
    return card(
      'c-eng',
      true,
      'Engine check',
      desc,
      '<p class="empty">No losses with at least 8 moves in this selection.</p>',
    );
  return card(
    'c-eng',
    true,
    'Where your losses turn: engine check',
    desc,
    `<div id="eng"><p><label style="display:inline-flex;gap:8px;align-items:center;margin-right:10px">Losses to check <select id="eng-n" style="${ENGINE_SELECT_STYLE}">${[
      5, 10, 20,
    ]
      .filter((n) => n <= Math.max(5, L.length))
      .map((n) => `<option${n === 10 ? ' selected' : ''}>${n}</option>`)
      .join(
        '',
      )}</select></label><button class="btn pri" type="button" id="eng-go">Run engine check</button></p><p class="axisnote">Ten losses take about a minute on a laptop.</p></div>`,
  );
}

export interface ReportInput {
  /** The games that passed the filters. */
  F: readonly SessionGame[];
  f: Filters;
  /** How many variant games were left out. */
  variants: number;
  /** Months that could not be loaded, as "YYYY/MM", sorted. */
  failed: readonly string[];
  /** Months chess.com no longer has (it answered 410 Gone), as "YYYY/MM", sorted. */
  gone?: readonly string[];
  /** Games are still arriving: the numbers are shown, and no sentence draws a conclusion from them. */
  partial?: boolean;
  /** How many games could not be read. */
  unreadable?: number;
  /** Sentences for the note under the headline, in plain text: what is missing from the report, and why. */
  notes?: readonly string[];
  /** Whose rating each game carries, for a career on more than one site. See `stats`. */
  pool?: (g: SessionGame) => RatingPool;
  /** This browser is not keeping the games, which a site will send again on the next visit: the report says so. */
  notKept?: boolean;
}

/** The headline while games are still arriving. */
export const PARTIAL_HEADLINE = 'Findings come once every game is in.';

export interface ReportView {
  html: string;
  /** The numbers behind it. null when no games passed the filters. */
  S: Stats | null;
}

export const noGamesHtml = (): string =>
  `<p class="empty" style="padding:30px 0">No games match these filters.</p>`;

export function reportView({
  F,
  f,
  variants,
  failed,
  gone = [],
  partial = false,
  unreadable = 0,
  notes = [],
  pool,
  notKept,
}: ReportInput): ReportView {
  if (!F.length) return { html: noGamesHtml(), S: null };
  const S = stats(F, f, pool);
  const fs = partial ? [{ t: PARTIAL_HEADLINE }] : findings(S);
  const A = sc(S.all);
  const R = S.rating;
  const kpi = (v: string | number, l: string): string =>
    `<div class="kpi"><b>${v}</b><span>${l}</span></div>`;
  let html = `<div class="lead"><h2 id="headline">${esc(fs[0].t)}</h2><div class="kpis">${kpi(N(S.all.n), 'games')}${kpi(P(A), 'score (wins + half of draws)')}${kpi(`${P0(S.all.w / S.all.n)} won`, `${P0(S.all.d / S.all.n)} drawn, ${P0(S.all.l / S.all.n)} lost`)}${R ? kpi(R.now, `${ratingKind(R)}rating now${ratingWhere(R)}`) + kpi(R.peak.v, `peak${partial ? ' so far' : ''}, ${monthTxt(R.peak.t)}`) : ''}</div>${
    fs.length > 1
      ? `<ul class="finds">${fs
          .slice(1, 7)
          .map((x) => `<li>${esc(x.t)}</li>`)
          .join('')}</ul>`
      : ''
  }</div>`;
  let warn = `${variants ? `${N(variants)} variant games (like Chess960) are left out. ` : ''}${unreadable ? `${N(unreadable)} game${unreadable > 1 ? "s couldn't be read, so they are" : " couldn't be read, so it is"} left out. ` : ''}${failed.length ? `Couldn't load ${failed.length} month${failed.length > 1 ? 's' : ''} (${esc(failed.slice(0, 4).join(', '))}${failed.length > 4 ? '…' : ''}), so those games are missing.` : ''}`;
  const more = (sentence: string): void => {
    warn += (warn && !warn.endsWith(' ') ? ' ' : '') + sentence;
  };
  if (gone.length)
    more(
      `chess.com no longer has ${gone.length} month${gone.length > 1 ? 's' : ''} (${esc(gone.slice(0, 4).join(', '))}${gone.length > 4 ? '…' : ''}), so those games are missing.`,
    );
  for (const n of notes) more(esc(n));
  if (warn) html += `<p class="warn">${warn}</p>`;
  // A note of its own: it is about this browser, and not about what the report is missing.
  if (notKept)
    html += `<p class="warn" id="not-kept">This browser isn't keeping these games, so the next visit downloads them again.</p>`;
  html += '<div class="grid">';
  html +=
    ratingCard(S, partial) +
    colorCard(S, partial) +
    endCard(S, partial) +
    clockCard(S, f, partial) +
    openingCard(S, partial) +
    lengthCard(S, partial) +
    sessionCard(S, partial) +
    engineCard(F, partial);
  html += '</div>';
  return { html, S };
}
