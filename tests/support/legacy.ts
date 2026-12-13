// The page as it was at commit 086c8f4, kept byte for byte in tests/legacy/index.html.
// These helpers read it and run its analysis script, so that tests can ask the old code
// what it would have said.

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type * as Core from '../../src/core/index.ts';
import type { ArchiveGame, GameRecord, SessionGame, Stats } from '../../src/core/types.ts';

export const LEGACY_PATH = fileURLToPath(new URL('../legacy/index.html', import.meta.url));

/** SHA-256 of the frozen page. It is the file `git show 086c8f4:index.html` gives. */
export const LEGACY_SHA256 = '20471575684db8c5e7da32b9dbcb833b5fed2feef2b76002d2075a44e2d0f5a6';

export const legacyHtml = (): string => readFileSync(LEGACY_PATH, 'utf8');
export const sha256 = (text: string | Uint8Array): string => createHash('sha256').update(text).digest('hex');

/** The text of one of the page's two scripts. */
export function legacyScript(id: 'core' | 'app'): string {
  const html = legacyHtml();
  const open = `<script id="${id}">`;
  const from = html.indexOf(open);
  const to = html.indexOf('</script>', from);
  if (from < 0 || to < 0) throw new Error(`The frozen page has no script called ${id}.`);
  return html.slice(from + open.length, to);
}

/** The page's stylesheet, as written between its style tags. */
export function legacyStyle(): string {
  const html = legacyHtml();
  const from = html.indexOf('<style>');
  const to = html.indexOf('</style>');
  return html.slice(from + '<style>'.length, to);
}

/** `window.CI` as the old page built it. Its `sessions` writes onto the games it is given. */
export interface LegacyCore {
  moves: typeof Core.moves;
  parseGame: (g: ArchiveGame, me: string) => GameRecord | null | 0;
  family: typeof Core.family;
  fmtLine: typeof Core.fmtLine;
  commonLine: typeof Core.commonLine;
  base: typeof Core.base;
  tcLabel: typeof Core.tcLabel;
  /** Numbers the games in place and returns how many sittings there are. */
  sessions: (all: GameRecord[]) => number;
  stats: (F: readonly SessionGame[], f?: { cls: string; tc: string } | null) => Stats;
  findings: typeof Core.findings;
  sc: typeof Core.sc;
  merge: typeof Core.merge;
  agg: typeof Core.agg;
  P: typeof Core.P;
  P0: typeof Core.P0;
  N: typeof Core.N;
  clockTxt: typeof Core.clockTxt;
  monthTxt: typeof Core.monthTxt;
  side: typeof Core.side;
  tcnDecode: typeof Core.tcnDecode;
  sanDest: typeof Core.sanDest;
  /** Corrects the list it is given, and returns it. */
  fixCastle: (uci: string[] | null, san: readonly string[]) => string[] | null;
  checkMoves: typeof Core.checkMoves;
  wc: typeof Core.wc;
  blunders: typeof Core.blunders;
  MON: string[];
}

/**
 * Run the old analysis script and return what it exports. `source` is the script's text:
 * the frozen one unless a test passes an altered copy.
 */
export function legacyCore(source: string = legacyScript('core')): LegacyCore {
  const window: { CI?: LegacyCore } = {};
  // The script is the site's own code from an earlier commit, read from this repository.
  // eslint-disable-next-line @typescript-eslint/no-implied-eval
  (new Function('window', source) as (w: typeof window) => void)(window);
  if (!window.CI) throw new Error('The old analysis script did not set window.CI.');
  return window.CI;
}
