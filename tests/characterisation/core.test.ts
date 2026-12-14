// What the old analysis says, and that the new analysis says the same.
//
// The old analysis is the script inside the frozen page (tests/legacy/index.html, the site
// as it was at commit 086c8f4). It is run here as it is, beside the modules in src/core
// that replaced it, on the same games, and every result is compared in full: every record,
// every number, every sentence, down to the order of an object's keys.
//
// The files in golden/ are what the OLD code says about each fixture. They are written from
// the old code only (`npm run goldens`), so a refactor cannot "update" them to its own
// numbers. They change only when a fixture changes, and then the diff shows how.
//
// "The old code" is three things, and none of them is in src/: the analysis script of the
// frozen page, run as it is; the page's filter bar, cut from its app script and run as it is
// (`legacyFilter`); and the few steps between reading a game and numbering the sittings,
// which the old page wrote inline in its `load` function and tests/support/archives.ts
// copies by hand (`loadOld`). The page-level tests check that copy against the page itself.

import { describe, expect, it } from 'vitest';
import { filterGames } from '../../src/core/filters.ts';
import { findings } from '../../src/core/findings.ts';
import { stats } from '../../src/core/stats.ts';
import type { Filters, Finding, SessionGame, Stats } from '../../src/core/types.ts';
import { makeRng } from '../../src/fixtures/prng.ts';
import { FIXTURE_NOW } from '../../src/fixtures/standard.ts';
import { download, loadNew, loadOld, SUBJECTS, type Download, type Loaded } from '../support/archives.ts';
import { line, pretty } from '../support/canon.ts';
import { show } from '../support/golden.ts';
import { legacyCore, legacyFilter, sha256 } from '../support/legacy.ts';

const NOW = FIXTURE_NOW / 1000;
const old = legacyCore();
const oldFilter = legacyFilter();

interface Analysis {
  /** The games the filter bar lets through. */
  filter(games: readonly SessionGame[], f: Filters): SessionGame[];
  stats(F: readonly SessionGame[], f?: Pick<Filters, 'cls' | 'tc'> | null): Stats;
  findings(S: Stats): Finding[];
}
const OLD: Analysis = {
  filter: (games, f) => oldFilter(games, f, NOW),
  stats: (F, f) => old.stats(F, f),
  findings: (S) => old.findings(S),
};
const NEW: Analysis = { filter: (games, f) => filterGames(games, f, NOW), stats, findings };

/** Fail with a readable difference unless two values are the same in every detail. */
function same(actual: unknown, expected: unknown, what: string): void {
  if (line(actual) !== line(expected)) expect(pretty(actual), what).toBe(pretty(expected));
}

const loaded = new Map<string, { d: Download; o: Loaded; n: Loaded }>();
function subject(name: string): { d: Download; o: Loaded; n: Loaded } {
  let s = loaded.get(name);
  if (!s) {
    const d = download(SUBJECTS[name]());
    loaded.set(name, (s = { d, o: loadOld(old, d), n: loadNew(d) }));
  }
  return s;
}

const years = (games: readonly SessionGame[]): string[] =>
  [...new Set(games.map((g) => new Date(g.t * 1000).getUTCFullYear()))].sort().map(String);
const uniq = <T>(xs: T[]): T[] => [...new Set(xs)];

/** Every choice the filter bar offers, and a few it does not. */
function grid(games: readonly SessionGame[]): Filters[] {
  const out: Filters[] = [];
  const periods = ['all', '12m', '3m', ...years(games), '1999'];
  for (const cls of ['all', ...uniq(games.map((g) => g.k)), 'classical']) {
    const inClass = games.filter((g) => cls === 'all' || g.k === cls);
    for (const tc of ['all', ...uniq(inClass.map((g) => g.tc)), '7200+60'])
      for (const per of periods) for (const rated of [false, true]) out.push({ cls, tc, per, rated });
  }
  return out;
}

const NAMES = Object.keys(SUBJECTS);

describe.each(NAMES)('%s: old analysis against new', (name) => {
  it('reads every game of the archive the same way', () => {
    const { d, o, n } = subject(name);
    const total = d.months.reduce((a, m) => a + m.games.length, 0);
    expect(o.parsed).toHaveLength(total);
    expect(n.parsed).toHaveLength(total);
    for (let i = 0; i < total; i++) same(n.parsed[i], o.parsed[i], `game ${i} of the archive`);
    expect(n.variants).toBe(o.variants);
  });

  it('keeps the same games, in the same order, with the same place in a sitting', () => {
    const { o, n } = subject(name);
    expect(n.games).toHaveLength(o.games.length);
    expect(n.sittings).toBe(o.sittings);
    for (let i = 0; i < o.games.length; i++) same(n.games[i], o.games[i], `game ${i}`);
  });

  it('gives the same numbers and the same sentences for every choice of filters', () => {
    const { o, n } = subject(name);
    let checked = 0;
    let withGames = 0;
    // Each side's games are filtered by its own code. The two lists hold the same games in
    // the same order (the test above), so the same choice must let through the same places.
    const placeOld = new Map(o.games.map((g, i) => [g, i]));
    const placeNew = new Map(n.games.map((g, i) => [g, i]));
    for (const f of grid(o.games)) {
      const Fo = OLD.filter(o.games, f);
      const Fn = NEW.filter(n.games, f);
      expect(Fn).toHaveLength(Fo.length);
      for (let i = 0; i < Fo.length; i++)
        if (placeNew.get(Fn[i]) !== placeOld.get(Fo[i]))
          expect.fail(`${JSON.stringify(f)}: the new filter let through another game at place ${i}`);
      const So = OLD.stats(Fo, f);
      const Sn = NEW.stats(Fn, f);
      same(Sn, So, `stats for ${JSON.stringify(f)}`);
      same(NEW.findings(Sn), OLD.findings(So), `findings for ${JSON.stringify(f)}`);
      checked++;
      if (Fo.length) withGames++;
    }
    expect(checked).toBeGreaterThan(100);
    expect(withGames).toBeGreaterThan(20);
  });

  it('gives the same numbers when the page passes no filters at all', () => {
    const { o, n } = subject(name);
    same(NEW.stats(n.games), OLD.stats(o.games), 'stats with no filters');
    same(NEW.stats(n.games, null), OLD.stats(o.games, null), 'stats with null filters');
    same(NEW.findings(NEW.stats(n.games)), OLD.findings(OLD.stats(o.games)), 'findings with no filters');
  });

  it('gives the same numbers for any part of the games', () => {
    // Small and odd selections, where the thresholds in the findings sit: a window of the
    // career, a random handful, every third game, one opening, one sitting position.
    const { o, n } = subject(name);
    const rng = makeRng(`subsets:${name}`);
    const classes = ['all', ...uniq(o.games.map((g) => g.k))];
    const controls = ['all', ...uniq(o.games.map((g) => g.tc))];
    for (let round = 0; round < 160; round++) {
      const kind = round % 5;
      const size = [5, 15, 30, 60, 150, 400][rng.int(6)];
      const from = rng.int(Math.max(1, o.games.length - size));
      const step = rng.between(2, 7);
      const p = rng.next() * 0.2;
      const slug = o.games[rng.int(o.games.length)].e;
      const sn = rng.between(1, 7);
      const keep = (g: SessionGame, i: number): boolean =>
        kind === 0
          ? i >= from && i < from + size
          : kind === 1
            ? i % step === 0
            : kind === 2
              ? g.e === slug
              : kind === 3
                ? g.sn === sn
                : i >= from && i < from + size * 4 && (i * 2654435761) % 1000 < p * 5000;
      const f = { cls: rng.pick(classes), tc: rng.pick(controls) };
      const Fo = o.games.filter(keep);
      const Fn = n.games.filter(keep);
      const So = OLD.stats(Fo, f);
      const Sn = NEW.stats(Fn, f);
      same(Sn, So, `stats, round ${round}`);
      same(NEW.findings(Sn), OLD.findings(So), `findings, round ${round}`);
    }
  });
});

// ---------- what the old code says, kept in files ----------

const GOLDEN = ['fixture-300', 'fixture-3000', 'fixture-20000', 'awkward'];
const count = (n: number): string => n.toLocaleString('en-US');

/** The selections whose numbers are written out in full. */
function chosen(games: readonly SessionGame[]): [string, Filters][] {
  const live = new Map<string, number>();
  for (const g of games) if (g.k !== 'daily' && g.tc) live.set(g.tc, (live.get(g.tc) ?? 0) + 1);
  const second = [...live].sort((a, b) => b[1] - a[1])[1]?.[0] ?? 'all';
  return [
    ['every game', { cls: 'all', tc: 'all', per: 'all', rated: false }],
    ['rated rapid games', { cls: 'rapid', tc: 'all', per: 'all', rated: true }],
    [
      'the second most played live control, in the last 12 months',
      { cls: 'all', tc: second, per: '12m', rated: false },
    ],
  ];
}

/** The selections of which only the size, the headline and a fingerprint are written. */
function listed(games: readonly SessionGame[]): Filters[] {
  const out: Filters[] = [];
  const classes = [
    'all',
    ...['bullet', 'blitz', 'rapid', 'daily'].filter((k) => games.some((g) => g.k === k)),
  ];
  for (const cls of classes)
    for (const per of ['all', '12m', '3m'])
      for (const rated of [false, true]) out.push({ cls, tc: 'all', per, rated });
  for (const per of years(games)) out.push({ cls: 'all', tc: 'all', per, rated: false });
  for (const tc of uniq(games.map((g) => g.tc)).sort())
    out.push({ cls: 'all', tc, per: 'all', rated: false });
  return out;
}

function golden(d: Download, L: Loaded, an: Analysis): string {
  const archive = d.months.reduce((a, m) => a + m.games.length, 0);
  const out: string[] = [
    `What the analysis in the page of commit 086c8f4 makes of ${d.user}.`,
    'Written from that old code by `npm run goldens`. Never edit this file by hand.',
    `The clock is set to ${new Date(FIXTURE_NOW).toISOString()}.`,
    '',
    `archive: ${count(archive)} games in ${d.months.length} months, ${d.months[0].ym} to ${d.months[d.months.length - 1].ym}`,
    `archive as JSON, sha256: ${sha256(JSON.stringify(d.months))}`,
    `read: ${count(L.parsed.filter((r) => r).length)} standard games, ${count(L.variants)} variants left out, ${count(L.parsed.filter((r) => r === null).length)} not counted`,
    `every record, sha256: ${sha256(L.parsed.map(line).join('\n'))}`,
    `kept: ${count(L.games.length)} games in ${count(L.sittings)} sittings`,
    `every kept game with its place in a sitting, sha256: ${sha256(L.games.map(line).join('\n'))}`,
    '',
    'the first three games and the last three, as the site keeps them:',
    ...[...L.games.slice(0, 3), ...L.games.slice(-3)].map((g) => `  ${line(g)}`),
  ];
  for (const [title, f] of chosen(L.games)) {
    const F = an.filter(L.games, f);
    out.push('', `=== ${title}: ${JSON.stringify(f)}, ${count(F.length)} games`);
    if (!F.length) {
      out.push('No games match these filters.');
      continue;
    }
    const S = an.stats(F, f);
    out.push('findings (weight, kind, sentence):');
    for (const x of an.findings(S)) out.push(`  ${x.w.toFixed(2).padStart(6)}  ${x.k.padEnd(6)}  ${x.t}`);
    out.push('stats:', show(S, '  '));
  }
  out.push(
    '',
    '=== other selections: class, control, period, rated only | games | fingerprint of the stats | headline',
  );
  for (const f of listed(L.games)) {
    const F = an.filter(L.games, f);
    const S = F.length ? an.stats(F, f) : null;
    out.push(
      `  ${f.cls.padEnd(6)} ${f.tc.padEnd(9)} ${f.per.padEnd(4)} ${f.rated ? 'rated' : 'any  '} | ${count(F.length).padStart(6)} | ${
        S ? sha256(line(S)).slice(0, 16) : '-'.repeat(16)
      } | ${S ? an.findings(S)[0].t : 'No games match these filters.'}`,
    );
  }
  return out.join('\n') + '\n';
}

describe.each(GOLDEN)('%s: what the old page said, kept in a file', (name) => {
  it('is still what the old code says, and the new code says it word for word', async () => {
    const { d, o, n } = subject(name);
    const was = golden(d, o, OLD);
    await expect(was).toMatchFileSnapshot(`./golden/${name}.txt`);
    expect(golden(d, n, NEW)).toBe(was);
  });
});
