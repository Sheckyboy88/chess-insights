// The career section as markup: what it says at the top, the picture's frame, the records, and
// the part of the career that a payment unlocks, open or locked. Pure functions of the numbers.
// The section's worker writes it (data.ts), and the view (career.ts) puts it into the page, draws
// the picture and the streak chart, and listens. The view also writes what names the report: the
// offer, when reports are sold (offer.ts), and the button that downloads it (keep.ts).

import { N, side } from '../../core/format.ts';
import { began, dateOf, localDay, type Career, type Run, type Tz } from '../../core/records.ts';
import type { GameRecord } from '../../core/types.ts';
import { esc } from '../esc.ts';
import {
  busiestHour,
  calendarHtml,
  ratingLine,
  resultBar,
  streakTable,
  weekEmpty,
  weekTable,
  yearsHtml,
} from './charts.ts';
import { clockHtml } from './clock.ts';
import { ratingsHtml } from './ratings.ts';
import { flowOf, riverHtml } from './river.ts';
import {
  compose,
  HAVE,
  KEEP_AT,
  KEPT_AT,
  keyBox,
  SOLD_AT,
  type PassMode,
  type SectionParts,
} from './pass.ts';
import { count, dayTxt, daysTxt, duration, gameLink, monthKeyTxt, resultWord, siteWords } from './words.ts';

/** A record as a tile: what it is, its number, one plain sentence, and what it can show or open. */
export interface Tile {
  /** Also what the tile's button shows on the picture. */
  key: string;
  name: string;
  value: string;
  unit: string;
  when: string;
  /** A small picture of it, or ''. */
  mini: string;
  /** The game it opens, if it is one game. */
  game: GameRecord | null;
  /** Whether it can be shown on the picture. */
  show: boolean;
}

/** The records anyone sees, and the ones a payment adds, in the order they are shown. */
export const FREE = ['win', 'loss', 'peak'] as const;
export const PAID = [
  'unbeaten',
  'days',
  'upset',
  'mate',
  'longest',
  'busiest',
  'sitting',
  'best',
  'worst',
  'climb',
  'gap',
  'hours',
] as const;

/** What each record is called. The locked part shows these names, and nothing of the player's. */
export const NAMES: Record<(typeof FREE)[number] | (typeof PAID)[number], string> = {
  win: 'Longest winning streak',
  loss: 'Longest losing streak',
  peak: 'Peak rating',
  unbeaten: 'Longest run without a loss',
  days: 'Most days in a row',
  upset: 'Biggest upset',
  mate: 'Quickest checkmate',
  longest: 'Longest game',
  busiest: 'Busiest day',
  sitting: 'Longest sitting',
  best: 'Best day',
  worst: 'Worst day',
  climb: 'Biggest climb',
  gap: 'Longest break',
  hours: 'Hours at the board',
};

const MINUS = '\u2212';

/** Squares for the games of a run, up to 40 of them. */
function runSquares(n: number, k: 'w' | 'l'): string {
  const shown = Math.min(n, 40);
  return `<span class="cr-run ${k}" aria-hidden="true">${'<i></i>'.repeat(shown)}${n > shown ? `<em>+${N(n - shown)}</em>` : ''}</span>`;
}

/**
 * One time class's ratings in order, on one site when the career is on more than one, and where
 * two of its games fall among them.
 */
function classLine(c: Career, k: string, site: string, from: number, to: number): string {
  const pts: number[] = [];
  let a = -1;
  let b = -1;
  c.games.forEach((g, i) => {
    if (g.k !== k || !(g.me > 0) || (c.mixed && c.pool(g) !== site)) return;
    if (i === from) a = pts.length;
    if (i === to) b = pts.length;
    pts.push(g.me);
  });
  return ratingLine(pts, a, b);
}

/** Every record of a career as a tile, keyed by what it is. A record the games do not have is left out. */
export function tiles(c: Career, tz: Tz): Map<string, Tile> {
  const r = c.records;
  const G = c.games;
  const day = (i: number): number => localDay(G[i].t, tz);
  const span = (run: Run): string => `${daysTxt(day(run.i0), day(run.i1))}.`;
  // A rating's kind, and its site when the career is on more than one: "blitz rating on Lichess".
  const rating = (k: string, site: string, tail = ''): string =>
    [k, 'rating', c.mixed ? siteWords(site) : '', tail].filter(Boolean).join(' ');
  const out = new Map<string, Tile>();
  const put = (t: Omit<Tile, 'name' | 'mini' | 'game' | 'show'> & Partial<Tile>): void => {
    out.set(t.key, {
      name: NAMES[t.key as keyof typeof NAMES],
      mini: '',
      game: null,
      show: true,
      ...t,
    });
  };

  if (r.win)
    put({
      key: 'win',
      value: N(r.win.n),
      unit: r.win.n === 1 ? 'win' : 'wins in a row',
      when: span(r.win),
      mini: runSquares(r.win.n, 'w'),
    });
  else put({ key: 'win', value: '0', unit: 'wins', when: 'No wins in this selection.', show: false });
  if (r.loss)
    put({
      key: 'loss',
      value: N(r.loss.n),
      unit: r.loss.n === 1 ? 'loss' : 'losses in a row',
      when: span(r.loss),
      mini: runSquares(r.loss.n, 'l'),
    });
  else put({ key: 'loss', value: '0', unit: 'losses', when: 'No losses in this selection.', show: false });
  if (r.peak)
    put({
      key: 'peak',
      value: N(r.peak.v),
      unit: rating(r.peak.k, r.peak.site),
      when: `After a game on ${dayTxt(day(r.peak.i))}.`,
      mini: classLine(c, r.peak.k, r.peak.site, -1, -1),
      game: G[r.peak.i],
    });
  else
    put({
      key: 'peak',
      value: '–',
      unit: 'rating',
      when: 'No game in this selection has a rating.',
      show: false,
    });

  if (r.unbeaten)
    put({
      key: 'unbeaten',
      value: N(r.unbeaten.n),
      unit: r.unbeaten.n === 1 ? 'game without a loss' : 'games without a loss',
      when: span(r.unbeaten),
    });
  if (r.daysInARow)
    put({
      key: 'days',
      value: N(r.daysInARow.n),
      unit: r.daysInARow.n === 1 ? 'day' : 'days in a row',
      when: `${daysTxt(r.daysInARow.from, r.daysInARow.to)}.`,
    });
  if (r.upset) {
    const g = G[r.upset.i];
    put({
      key: 'upset',
      value: `+${N(r.upset.gap)}`,
      unit: r.upset.gap === 1 ? 'rating point' : 'rating points',
      when: `Beat ${N(g.op)} as ${N(g.me)}${c.mixed ? ` ${siteWords(c.pool(g))}` : ''}, ${dayTxt(day(r.upset.i))}.`,
      game: g,
    });
  }
  if (r.mate) {
    const g = G[r.mate.i];
    put({
      key: 'mate',
      value: N(r.mate.moves),
      unit: r.mate.moves === 1 ? 'move' : 'moves',
      when: `As ${side(g.c)}, ${dayTxt(day(r.mate.i))}.`,
      game: g,
    });
  }
  if (r.longest) {
    const g = G[r.longest.i];
    put({
      key: 'longest',
      value: N(r.longest.moves),
      unit: r.longest.moves === 1 ? 'move' : 'moves',
      when: `A ${resultWord(g.r).toLowerCase()} as ${side(g.c)}, ${dayTxt(day(r.longest.i))}.`,
      game: g,
    });
  }
  if (r.busiest) {
    const a = r.busiest.a;
    put({
      key: 'busiest',
      value: N(a.n),
      unit: a.n === 1 ? 'game' : 'games in a day',
      when: `${dayTxt(r.busiest.day)}: ${N(a.w)} won, ${N(a.d)} drawn, ${N(a.l)} lost.`,
      mini: resultBar(a),
    });
  }
  if (r.sitting) {
    // Dated by the day it began, which can be the day before its first game ended.
    const on = dayTxt(localDay(r.sitting.from, tz));
    put({
      key: 'sitting',
      value: N(r.sitting.at.length),
      unit: 'games in one sitting',
      when: r.sitting.secs >= 60 ? `${duration(r.sitting.secs)}, ${on}.` : `${on}.`,
      mini: resultBar(r.sitting.a),
    });
  }
  if (r.bestDay)
    put({
      key: 'best',
      value: `+${N(r.bestDay.delta)}`,
      unit: rating(r.bestDay.k, r.bestDay.site, 'in a day'),
      when: `${dayTxt(r.bestDay.day)}, over ${count(r.bestDay.at.length, 'rated game')}.`,
    });
  if (r.worstDay)
    put({
      key: 'worst',
      value: `${MINUS}${N(-r.worstDay.delta)}`,
      unit: rating(r.worstDay.k, r.worstDay.site, 'in a day'),
      when: `${dayTxt(r.worstDay.day)}, over ${count(r.worstDay.at.length, 'rated game')}.`,
    });
  if (r.climb) {
    const lo = G[r.climb.i0];
    const hi = G[r.climb.i1];
    const d0 = day(r.climb.i0);
    const d1 = day(r.climb.i1);
    put({
      key: 'climb',
      value: `+${N(r.climb.gain)}`,
      unit: rating(r.climb.k, r.climb.site),
      when:
        d0 === d1
          ? `From ${N(lo.me)} to ${N(hi.me)} on ${dayTxt(d0)}.`
          : `From ${N(lo.me)} on ${dayTxt(d0)} to ${N(hi.me)} on ${dayTxt(d1)}.`,
      mini: classLine(c, r.climb.k, r.climb.site, r.climb.i0, r.climb.i1),
    });
  }
  if (r.gap) {
    // Whole days on the visitor's clock, as the record measures it: one at least.
    const days = Math.floor(r.gap.secs / 86400);
    put({
      key: 'gap',
      value: N(days),
      unit: days === 1 ? 'day without a game' : 'days without a game',
      when: `${daysTxt(day(r.gap.i0), localDay(began(G[r.gap.i1]), tz))}.`,
    });
  }
  if (r.hours) {
    const secs = r.hours.secs;
    const h = secs / 3600;
    const m = Math.round(secs / 60);
    const [value, unit] =
      secs < 60
        ? [N(secs), secs === 1 ? 'second' : 'seconds']
        : m < 60
          ? [N(m), m === 1 ? 'minute' : 'minutes']
          : [h >= 10 ? N(Math.round(h)) : h.toFixed(1), 'hours'];
    put({
      key: 'hours',
      value,
      unit,
      when: `Over ${count(r.hours.n, 'live game')} whose start time is known.`,
      show: false,
    });
  }
  return out;
}

/**
 * A tile as markup. `pressed` is the record the picture is showing, if any. `level` is its
 * heading's: 3 under the section's heading, 4 under "The full career".
 */
export function tileHtml(t: Tile, pressed: string, level: 3 | 4): string {
  const link = t.game ? gameLink(t.game) : '';
  const acts =
    (t.show
      ? `<button class="cr-show" type="button" data-show="${t.key}" aria-pressed="${t.key === pressed}">Show on the picture<span class="sr">: ${esc(t.name)}</span></button>`
      : '') +
    (link
      ? `<a class="cr-open" href="${esc(link)}" target="_blank" rel="noopener">Open the game<span class="sr">: ${esc(t.name)}</span></a>`
      : '');
  return `<li class="cr-rec" data-rec="${t.key}"><h${level}>${esc(t.name)}</h${level}><p class="cr-v"><b>${t.value}</b> <span>${esc(t.unit)}</span></p>${t.mini}<p class="cr-when">${esc(t.when)}</p>${acts ? `<p class="cr-acts">${acts}</p>` : ''}</li>`;
}

/** The section's markup, in the parts the view puts together (`compose` in pass.ts). */
export interface Parts extends SectionParts {
  /** What it says at the top, the picture's frame and the free records. */
  top: string;
  /** The paid part, open, and the locked part at its two steps: the offer, and the box for a key. '' when not written. */
  open: string;
  offer: string;
  key: string;
  /** The line at the bottom. */
  about: string;
  /**
   * What the charts that answer the pointer and the keyboard say of each place, by the `data-read`
   * of their box: the months of the river and of every rating, and the hours of the clock.
   */
  reads: Record<string, string[]>;
}

export interface PartsInput {
  c: Career;
  tz: Tz;
  /** Whether to write the paid part: payments are on, or the owner is previewing them. */
  paid: boolean;
  preview: boolean;
  /**
   * Whether reports are sold: the view then puts the offer, or how the report was unlocked, where
   * the markup marks it. A build that does not sell leaves it out (`VITE_SELLS`).
   */
  sold?: boolean;
  /** The sample report's career, whose games a generator wrote. */
  sample?: boolean;
  /** The record shown on the picture, or ''. The view marks it again whenever it puts a part in place. */
  pressed?: string;
}

/** What the header says of games with no date, which are left out of the section. */
const undated = (c: Career): string =>
  c.undated ? ` ${count(c.undated, 'game')} with no date ${c.undated === 1 ? 'is' : 'are'} left out.` : '';

/** Whose ratings they are, in the sentence at the bottom. */
function whose(c: Career, sample = false): string {
  // The sample's games come to the report through the chess.com source, and chess.com never saw them.
  if (sample) return 'Ratings are as the generator wrote them, after each game.';
  if (c.sites.length > 1)
    return "Ratings are as each site recorded them after each game, and a site's are compared only with its own.";
  const site = c.sites[0];
  if (site === 'file') return 'Ratings are as the PGN files give them, after each game.';
  return site
    ? `Ratings are as ${site} recorded them after each game.`
    : 'Ratings are as recorded after each game.';
}

/** The section in parts, but the picture itself and the streak chart, which the view draws at the size of their boxes. */
export function parts(x: PartsInput): Parts {
  const { c } = x;
  const pressed = x.pressed ?? '';
  if (!c.games.length)
    return {
      top: `<header class="cr-head"><p class="cr-kick">The whole career</p><h2 id="cr-h">No games in this selection</h2><p class="cr-sub">Change the filters above to see the career.${undated(c)}</p></header>`,
      open: '',
      offer: '',
      key: '',
      about: '',
      reads: {},
    };
  const t = tiles(c, x.tz);
  const first = c.games[0];
  const last = c.games[c.games.length - 1];
  const m = (g: GameRecord): number => {
    const [y, mo] = dateOf(localDay(g.t, x.tz));
    return y * 12 + mo;
  };
  const a = c.all;
  const head = `<header class="cr-head"><p class="cr-kick">The whole career</p><h2 id="cr-h">${count(a.n, 'game')}, ${monthKeyTxt(m(first)) === monthKeyTxt(m(last)) ? `in ${monthKeyTxt(m(first))}` : `${monthKeyTxt(m(first))} to ${monthKeyTxt(m(last))}`}</h2><p class="cr-sub">${count(c.days.size, 'day')} played. ${count(a.w, 'win')}, ${count(a.d, 'draw')}, ${count(a.l, 'loss', 'losses')}.${undated(c)}</p></header>`;
  const legend = `<div class="cr-legend"><span><i class="w"></i>Win</span><span><i class="d"></i>Draw</span><span><i class="l"></i>Loss</span></div>`;
  const opens = c.games.some((g) => gameLink(g) !== '');
  const label = `Every game as one square, ${count(a.n, 'game')} in the order they were played, one row a month. Arrow keys move from game to game${opens ? ', and Enter opens the one with the cursor' : ''}.`;
  const picture = `<figure class="cr-pic"><figcaption>${legend}<p>Every game, one square each, in the order they were played. One row a month: a thin line is a month without games.</p></figcaption><p class="cr-hl" id="cr-hl" hidden></p><div class="cr-pic-box" id="cr-pic-box"><canvas id="cr-c" tabindex="0" role="application" aria-label="${esc(label)}"></canvas><div class="cr-tip" id="cr-tip" hidden></div></div><p class="sr" id="cr-say" aria-live="polite"></p></figure>`;
  const free = `<ul class="cr-recs cr-free">${FREE.map((k) => tileHtml(t.get(k)!, pressed, 3)).join('')}</ul>`;
  const about = `<p class="cr-about">Records follow the filters above. Dates and hours are in your time zone. ${whose(c, x.sample)}</p>`;
  const sold = !!(import.meta.env.VITE_SELLS && x.sold);
  // The month by month river and every rating are free, and share their months.
  const reads: Record<string, string[]> = {};
  const fl = flowOf(c, x.tz);
  const river = riverHtml(fl);
  const rated = ratingsHtml(c, x.tz, fl);
  let charts = '';
  if (river) {
    reads.river = river.reads;
    charts += card('cr-river', true, 3, 'Month by month', river.desc, river.html);
  }
  if (rated) {
    Object.assign(reads, rated.reads);
    charts += card('cr-ratings', true, 3, 'Every rating', rated.desc, rated.html);
  }
  const clock = x.paid ? clockHtml(c) : null;
  if (clock) reads.clock = clock.reads;
  return {
    top: head + picture + free + (charts ? `<div class="grid cr-cards">${charts}</div>` : ''),
    open: x.paid ? openHtml(x, t, pressed, sold, clock ? clock.html : '') : '',
    offer: x.paid ? lockedHtml(x, t, 'offer', sold) : '',
    key: x.paid ? lockedHtml(x, t, 'key', sold) : '',
    about,
    reads,
  };
}

/** A card of charts. `level` is its heading's: 3 under the section's heading, 4 under "The full career". */
const card = (id: string, wide: boolean, level: 3 | 4, title: string, desc: string, inner: string): string =>
  `<article class="card cr-card${wide ? ' wide' : ''}" id="${id}"><h${level}>${title}</h${level}><p class="desc">${desc}</p>${inner}</article>`;

export interface SectionInput {
  c: Career;
  tz: Tz;
  mode: PassMode;
  preview: boolean;
  /** Whether reports are sold, the sentence the open part then begins with, and the offer or the box for a key. */
  sold?: boolean;
  kept?: string;
  offer?: string;
  /** The step of unlocking a locked section: the offer, or the box for a key. */
  step: 'offer' | 'key';
  /** The record shown on the picture, or ''. */
  pressed: string;
  /** The button that downloads the report. */
  keep?: string;
}

/** The whole section as the view leaves it once every part is in place. */
export const sectionHtml = (x: SectionInput): string =>
  compose(parts({ ...x, paid: x.mode !== 'off' }), x.mode, x.step, x.kept, x.offer, x.keep);

function openHtml(
  x: PartsInput,
  t: Map<string, Tile>,
  pressed: string,
  sold: boolean,
  clock: string,
): string {
  const { c } = x;
  // A report that is sold says how it was unlocked, which the view knows (`KEPT_AT` in pass.ts).
  // The button that downloads it follows (`KEEP_AT`): the first thing a buyer may want of it.
  const banner = x.preview
    ? `<p class="warn cr-preview">Preview: this report is unlocked in this tab only, and no payment was taken. Reload the page to lock it again.</p>`
    : import.meta.env.VITE_SELLS && sold
      ? KEPT_AT
      : '';
  const wall = `<ul class="cr-recs cr-wall">${PAID.filter((k) => t.has(k))
    .map((k) => tileHtml(t.get(k)!, pressed, 4))
    .join('')}</ul>`;
  const wins = c.runs.win.reduce((s, n, len) => (len >= 2 ? s + n : s), 0);
  const losses = c.runs.loss.reduce((s, n, len) => (len >= 2 ? s + n : s), 0);
  const top = [...c.years].sort((p, q) => q.a.n - p.a.n)[0];
  const hour = busiestHour(c);
  const cards =
    card(
      'cr-streaks',
      false,
      4,
      'Every streak',
      `${count(wins, 'run')} of two or more wins in a row, and ${count(losses, 'run')} of two or more losses.`,
      `<div class="cr-legend"><span><i class="w"></i>Runs of wins</span><span><i class="l"></i>Runs of losses</span></div><div class="chart" id="cr-streaks-box"></div>${streakTable(c)}`,
    ) +
    card(
      'cr-years',
      false,
      4,
      'Year by year',
      top ? `The busiest year was ${top.y}: ${count(top.a.n, 'game')} on ${count(top.days, 'day')}.` : '',
      `<div class="scroll">${yearsHtml(c)}</div>`,
    ) +
    card(
      'cr-cal',
      true,
      4,
      'Every day played',
      `${count(c.days.size, 'day')} with at least one game.`,
      calendarHtml(c),
    ) +
    card(
      'cr-week',
      true,
      4,
      'When you play',
      hour
        ? `Live games by the hour they began. The busiest hour of the week: ${hour}.`
        : 'Live games by the hour they began.',
      weekEmpty(c) ||
        `${clock}<details class="cr-table"><summary>Every hour of the week, as a table</summary>${weekTable(c)}</details>`,
    );
  return `<section class="cr-full" aria-labelledby="cr-full-h"><h3 class="cr-full-h" id="cr-full-h" tabindex="-1">The full career</h3>${banner}${KEEP_AT}${wall}<div class="grid cr-cards">${cards}</div></section>`;
}

/**
 * The locked part: the names of the records it holds, and nothing of their values, faded under
 * the offer. Only the records these games have are named, so the offer never promises one that
 * would be missing.
 */
function lockedHtml(x: PartsInput, t: Map<string, Tile>, step: 'offer' | 'key', sold: boolean): string {
  const held = PAID.filter((k) => t.has(k));
  const ghost = `<div class="cr-ghost" aria-hidden="true"><ul class="cr-recs cr-wall">${held
    .map(
      (k, i) =>
        `<li class="cr-rec"><h4>${esc(NAMES[k])}</h4><p class="cr-v"><i style="width:${38 + ((i * 37) % 40)}%"></i></p><p class="cr-when"><i></i></p></li>`,
    )
    .join('')}</ul></div>`;
  const some = held
    .slice(0, 2)
    .map((k) => NAMES[k].toLowerCase())
    .join(' and ');
  const what = `<ul class="cr-pass-list"><li>${count(held.length, 'more record')}, such as your ${some}</li><li>Every winning and losing streak in one chart</li><li>A calendar of every day played</li><li>Year by year: games, results and peak rating</li><li>A clock of when you play, by day and hour</li></ul>`;
  const body =
    import.meta.env.VITE_SELLS && sold
      ? SOLD_AT
      : step === 'key'
        ? `<form class="cr-key" id="cr-key" novalidate>${x.preview ? `<p>On the live site the payment page opens in a new tab, and gives you a key to paste here. This preview takes no payment: use the key below.</p>` : ''}${keyBox(x.preview ? 'PREVIEW' : '')}</form>`
        : `<div class="cr-pass-acts"><button class="btn pri" type="button" id="cr-buy">Unlock this report</button>${HAVE}</div>`;
  const note = x.preview
    ? `<p class="cr-pass-note">Preview: no payment is taken and nothing is stored.</p>`
    : '';
  return `<section class="cr-full cr-locked" aria-labelledby="cr-full-h"><h3 class="cr-full-h" id="cr-full-h" tabindex="-1">The full career</h3><div class="cr-lock-in">${ghost}<div class="cr-pass"><p class="cr-pass-kick">Locked</p><h4>See the rest of the career</h4>${what}${body}${note}</div></div></section>`;
}
