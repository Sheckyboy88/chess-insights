// Naming an opening from chess.com's opening slug, and the moves most of its games share.

const KEY = new Set(['Opening', 'Defense', 'Defence', 'Game', 'Gambit', 'Attack', 'System', 'Countergambit']);
const SPECIAL: readonly (readonly [string, string])[] = [
  ['Jobava', 'Jobava London'],
  ['London-System', 'London System'],
  ['Colle', 'Colle System'],
  ['Stonewall-Attack', 'Stonewall Attack'],
  ['Torre-Attack', 'Torre Attack'],
  ['Trompowsky', 'Trompowsky Attack'],
  ['Veresov', 'Veresov Attack'],
  ['Kings-Indian-Attack', "King's Indian Attack"],
];
const famMemo = new Map<string, string>();

/** Opening family from chess.com's opening slug, for example "Italian-Game-Two-Knights..." to "Italian Game". */
export function family(slug: string): string {
  if (!slug) return 'Unnamed opening';
  let f = famMemo.get(slug);
  if (f) return f;
  for (const [k, v] of SPECIAL)
    if (slug.includes(k)) {
      f = v;
      break;
    }
  if (!f) {
    const parts = slug.split('-');
    const out: string[] = [];
    for (let i = 0; i < parts.length && i < 7; i++) {
      const p = parts[i];
      if (!p || /\d|\.\.\./.test(p)) break;
      out.push(p);
      if (KEY.has(p)) {
        if (/^(Accepted|Declined)$/.test(parts[i + 1] || '')) out.push(parts[i + 1]);
        break;
      }
    }
    f = (out.join(' ') || slug.replace(/-/g, ' '))
      .replace(
        /\b(Queens|Kings|Bishops|Petrovs|Alekhines|Owens|Birds|Larsens)\b/g,
        (x) => x.slice(0, -1) + "'s",
      )
      .replace(/\bCaro Kann\b/, 'Caro-Kann')
      .replace(/\bNimzo (Indian|Larsen)\b/, 'Nimzo-$1')
      .replace(/\bBogo Indian\b/, 'Bogo-Indian')
      .replace(/\bSemi Slav\b/, 'Semi-Slav')
      .replace(/\bRichter Veresov\b/, 'Richter-Veresov')
      .replace(/\bBlackmar Diemer\b/, 'Blackmar-Diemer')
      .replace(/\bVan Geet\b/, 'Van Geet')
      .replace(/\bSt George\b/, 'St. George');
  }
  famMemo.set(slug, f);
  return f;
}

/** "e4 e5 Nf3" to "1.e4 e5 2.Nf3". */
export const fmtLine = (p: string | undefined): string =>
  p
    ? p
        .split(' ')
        .map((s, i) => (i % 2 ? s : `${i / 2 + 1}.${s}`))
        .join(' ')
    : '';

/** The longest opening sequence, up to 8 plies, that at least half of the games share. */
export function commonLine(gs: readonly { p: string }[]): string {
  const half = gs.length / 2;
  const split = gs.map((g) => g.p.split(' '));
  let best = '';
  for (let k = 1; k <= 8; k++) {
    const cnt = new Map<string, number>();
    let top = '';
    let tn = 0;
    for (const pl of split) {
      if (pl.length < k) continue;
      const key = pl.slice(0, k).join(' ');
      const v = (cnt.get(key) || 0) + 1;
      cnt.set(key, v);
      if (v > tn) {
        tn = v;
        top = key;
      }
    }
    if (tn >= half && tn > 0) best = top;
    else break;
  }
  return best;
}
