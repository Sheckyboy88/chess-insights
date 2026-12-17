// The numbers as sentences. Fixed thresholds decide which ones are said; the first is the headline.
// Rule 1 of the brief: nothing is added here until docs/EVIDENCE.md exists. Step 4 rewrites this file.

import { merge, sc } from './agg.ts';
import { clockTxt, monthTxt, N, P, P0, side } from './format.ts';
import { tcLabel } from './timecontrol.ts';
import type { Color, Finding, Stats } from './types.ts';

const COLORS: readonly Color[] = ['w', 'b'];

/** Plain-language findings, strongest first. */
export function findings(S: Stats): Finding[] {
  const out: Finding[] = [];
  const A = sc(S.all);
  const cw = S.col.w;
  const cb = S.col.b;
  if (cw.n >= 30 && cb.n >= 30) {
    const d = sc(cw) - sc(cb);
    if (Math.abs(d) >= 0.03)
      out.push({
        w: Math.abs(d) * 100,
        k: 'color',
        t:
          d > 0
            ? `You score ${P(sc(cw))} with White but ${P(sc(cb))} with Black.`
            : `You score ${P(sc(cb))} with Black but only ${P(sc(cw))} with White.`,
      });
  }
  const C = S.clock;
  if (C) {
    const r =
      C.rows.find((x) => x.res === 0 && x.mv === 30 && x.n >= 20) ||
      C.rows.find((x) => x.res === 0 && x.mv === 20 && x.n >= 20);
    if (r && r.op - r.my >= C.base * 0.08)
      out.push({
        w: ((r.op - r.my) / C.base) * 50,
        k: 'clock',
        t: `In your ${tcLabel(C.tc)} losses you're down to ${clockTxt(r.my)} by move ${r.mv}, while your opponent still has ${clockTxt(r.op)}.`,
      });
    if (C.L >= 30 && C.onTime >= 0.25)
      out.push({
        w: C.onTime * 25,
        k: 'time',
        t: `${P0(C.onTime)} of your ${tcLabel(C.tc)} losses are on time.`,
      });
  }
  const long = S.len[4];
  const short = S.len[0];
  if (long.n >= 30 && sc(long) - A >= 0.05)
    out.push({
      w: (sc(long) - A) * 100,
      k: 'len',
      t: `Long games are your strength: you score ${P(sc(long))} once a game passes move 60.`,
    });
  else if (long.n >= 30 && A - sc(long) >= 0.05)
    out.push({
      w: (A - sc(long)) * 100,
      k: 'len',
      t: `You fade in long games: ${P(sc(long))} once a game passes move 60.`,
    });
  if (short.n >= 30 && A - sc(short) >= 0.05)
    out.push({
      w: (A - sc(short)) * 90,
      k: 'short',
      t: `Quick games go badly: you score ${P(sc(short))} in games over by move 20.`,
    });
  for (const c of COLORS) {
    const O = S.openings[c];
    const cs = sc(S.col[c]);
    if (O.best && sc(O.best) - cs >= 0.08)
      out.push({
        w: (sc(O.best) - cs) * 80,
        k: 'op',
        t: `Best opening as ${side(c)}: ${O.best.name}, ${P(sc(O.best))} in ${N(O.best.n)} games.`,
      });
    if (O.worst && cs - sc(O.worst) >= 0.08)
      out.push({
        w: (cs - sc(O.worst)) * 80,
        k: 'op',
        t: `Weakest opening as ${side(c)}: ${O.worst.name}, ${P(sc(O.worst))} in ${N(O.worst.n)} games.`,
      });
  }
  const T = S.tilt;
  const two = merge(T.l2, T.l3);
  if (two.n >= 30 && T.win.n >= 30 && sc(T.win) - sc(two) >= 0.04)
    out.push({
      w: (sc(T.win) - sc(two)) * 100,
      k: 'tilt',
      t: `After two or more losses in a row you score ${P(sc(two))}, against ${P(sc(T.win))} right after a win.`,
    });
  const s6 = S.ses[5];
  const s1 = S.ses[0];
  if (s6.n >= 30 && s1.n >= 30 && sc(s1) - sc(s6) >= 0.04)
    out.push({
      w: (sc(s1) - sc(s6)) * 90,
      k: 'ses',
      t: `Your score drops to ${P(sc(s6))} from the 6th game of a session, from ${P(sc(s1))} in the first.`,
    });
  out.sort((a, b) => b.w - a.w);
  if (S.rating && S.rating.n >= 20) {
    const R = S.rating;
    // The kind of game, when the games have one: a file from over the board has none.
    const cls = R.cls ? `${R.cls} ` : '';
    const t =
      R.peak.v > R.now
        ? `Your ${cls}peak was ${R.peak.v} in ${monthTxt(R.peak.t)}; you're at ${R.now} now.`
        : `You're at your ${cls}peak right now: ${R.now}.`;
    // A career on two sites: say whose rating it is, as the rating card does.
    const on = !R.site ? '' : R.site === 'file' ? 'In the PGN files, ' : `On ${R.site}, `;
    out.push({ w: 0, k: 'rating', t: on ? on + t[0].toLowerCase() + t.slice(1) : t });
  }
  if (!out.length || out[0].k === 'rating')
    out.unshift({ w: 0, k: 'base', t: `You score ${P(A)} across ${N(S.all.n)} games.` });
  return out;
}
