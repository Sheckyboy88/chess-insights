// What the career section's worker sends the page: the section's markup, and what the page needs
// to draw the picture and to answer the pointer and the keyboard. Pure: the worker runs it, and so
// do the tests.

import { localDay, dateOf, type Career, type Tz } from '../../core/records.ts';
import type { GameRecord } from '../../core/types.ts';
import { NAMES, parts, type Parts } from './html.ts';
import { count, gameLines, gameLink } from './words.ts';

export interface CareerData extends Parts {
  /** Each game's month, as year times 12 plus the month from 0, in the order of the picture. */
  months: Int32Array;
  /** Each game's result: 1 a win, 0.5 a draw, 0 a loss. */
  results: Float32Array;
  /**
   * What each game's note says. Game `i`'s is `notes.slice(noteAt[i], noteAt[i + 1])`: its address
   * on chess.com or Lichess, or nothing, then its lines, each after a line break.
   */
  notes: string;
  noteAt: Uint32Array;
  /** The games each record covers, as places in the picture, and what is said when it is shown. */
  marks: Record<string, Mark>;
  /** Runs of wins and of losses by length, for the streak chart. */
  runs: Career['runs'];
}

export interface Mark {
  at: Int32Array;
  say: string;
}

/** The games a record covers, as places in `c.games`, or null when the career has no such record. */
export function covered(c: Career, key: string, tz: Tz): number[] | null {
  const r = c.records;
  const G = c.games;
  const at: number[] = [];
  const each = (keep: (g: GameRecord, i: number) => boolean): void =>
    G.forEach((g, i) => {
      if (keep(g, i)) at.push(i);
    });
  const run = key === 'win' ? r.win : key === 'loss' ? r.loss : key === 'unbeaten' ? r.unbeaten : null;
  if (run) for (let i = run.i0; i <= run.i1; i++) at.push(i);
  else if (key === 'peak' && r.peak) at.push(r.peak.i);
  else if (key === 'upset' && r.upset) at.push(r.upset.i);
  else if (key === 'mate' && r.mate) at.push(r.mate.i);
  else if (key === 'longest' && r.longest) at.push(r.longest.i);
  else if (key === 'days' && r.daysInARow) {
    const { from, to } = r.daysInARow;
    each((g) => localDay(g.t, tz) >= from && localDay(g.t, tz) <= to);
  } else if (key === 'busiest' && r.busiest) {
    const day = r.busiest.day;
    each((g) => localDay(g.t, tz) === day);
  } else if (key === 'sitting' && r.sitting) at.push(...[...r.sitting.at].sort((a, b) => a - b));
  else if ((key === 'best' && r.bestDay) || (key === 'worst' && r.worstDay))
    at.push(...[...(key === 'best' ? r.bestDay : r.worstDay)!.at].sort((a, b) => a - b));
  else if (key === 'climb' && r.climb) {
    const { k, site, i0, i1 } = r.climb;
    each((g, i) => g.k === k && (!c.mixed || c.pool(g) === site) && i >= i0 && i <= i1);
  } else if (key === 'gap' && r.gap) at.push(Math.min(r.gap.i0, r.gap.i1), Math.max(r.gap.i0, r.gap.i1));
  else return null;
  return at;
}

/** Every record that can be shown on the picture, with its games and what is said of them. */
function marksOf(c: Career, tz: Tz): Record<string, Mark> {
  const out: Record<string, Mark> = {};
  for (const key of Object.keys(NAMES)) {
    const at = covered(c, key, tz);
    if (!at) continue;
    const name = NAMES[key as keyof typeof NAMES];
    out[key] = {
      at: Int32Array.from(at),
      say: `Showing ${name.charAt(0).toLowerCase() + name.slice(1)}: ${count(at.length, 'game')}.`,
    };
  }
  return out;
}

export interface DataInput {
  c: Career;
  tz: Tz;
  /** Whether to write the paid part: payments are on, or the owner is previewing them. */
  paid: boolean;
  preview: boolean;
  /** Whether reports are sold: the view then writes the offer, and how a report was unlocked. */
  sold?: boolean;
  /** The sample report's career, whose games a generator wrote. */
  sample?: boolean;
}

/** Everything the page needs to show a career. */
export function careerData({ c, tz, paid, preview, sold, sample }: DataInput): CareerData {
  const n = c.games.length;
  const months = new Int32Array(n);
  const results = new Float32Array(n);
  const noteAt = new Uint32Array(n + 1);
  const notes: string[] = [];
  let at = 0;
  c.games.forEach((g, i) => {
    const [y, m] = dateOf(localDay(g.t, tz));
    months[i] = y * 12 + m;
    results[i] = g.r;
    const note = `${gameLink(g)}\n${gameLines(g, tz).join('\n')}`;
    notes.push(note);
    noteAt[i] = at;
    at += note.length;
  });
  noteAt[n] = at;
  return {
    ...parts({ c, tz, paid, preview, sold, sample }),
    months,
    results,
    notes: notes.join(''),
    noteAt,
    marks: marksOf(c, tz),
    runs: c.runs,
  };
}
