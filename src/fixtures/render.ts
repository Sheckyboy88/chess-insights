// A synthetic career written out as chess.com writes a real one: the player profile,
// the list of monthly archives, and each month's games with PGN, tcn and the rest.

import type { ArchiveGame, ArchivePlayer, Profile } from '../core/types.ts';
import { BOOK } from './book.ts';
import { START_FEN } from './board.ts';
import type { Career, SimGame, Termination } from './career.ts';
import { planClocks } from './clocks.ts';
import { boardAfter, loadPool } from './pool.ts';
import { hashSeed, makeRng } from './prng.ts';
import { squareIndex, tcnMove } from './tcn.ts';

export interface Identity {
  /** The username in lower case, as it appears in API addresses. */
  user: string;
  /** The username as the player spells it, as it appears in games. */
  username: string;
  /**
   * "fixture": addresses have chess.com's shape, for tests of the code that reads them.
   * "sample": addresses are plainly not chess.com's, so the site draws no link to them.
   */
  naming: 'fixture' | 'sample';
  /** Extra profile fields. */
  profile?: Partial<Profile>;
}

export interface RenderOptions extends Identity {
  /** The API's address, without a trailing slash. It appears in archive addresses and "@id" fields. */
  api: string;
  /** Seconds added to every time. Whole weeks, so weekdays and hours stay where they were. */
  shift: number;
}

const pad = (n: number, w = 2): string => String(n).padStart(w, '0');
const pgnDate = (t: number): string => {
  const d = new Date(t * 1000);
  return `${d.getUTCFullYear()}.${pad(d.getUTCMonth() + 1)}.${pad(d.getUTCDate())}`;
};
const pgnTime = (t: number): string => {
  const d = new Date(t * 1000);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
};
/** The archive a game is filed in: the month it ended, as "YYYY/MM". */
export const monthKey = (t: number): string => {
  const d = new Date(t * 1000);
  return `${d.getUTCFullYear()}/${pad(d.getUTCMonth() + 1)}`;
};

/** 299.9 to "0:04:59.9". Whole seconds are written without the decimal, as chess.com does. */
export function clockText(seconds: number): string {
  const tenths = Math.round(seconds * 10);
  const s = Math.floor(tenths / 10);
  const t = tenths % 10;
  return `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}${t ? '.' + t : ''}`;
}

/** A stable, made-up identifier in the shape of a UUID. */
function uuid(text: string): string {
  const h = (salt: string): string =>
    hashSeed(salt + text)
      .toString(16)
      .padStart(8, '0');
  const x = h('a') + h('b') + h('c') + h('d');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}

const DRAWS = new Set<Termination>([
  'agreed',
  'repetition',
  'stalemate',
  'insufficient',
  '50move',
  'timevsinsufficient',
]);
const WON_BY: Partial<Record<Termination, string>> = {
  checkmated: 'won by checkmate',
  resigned: 'won by resignation',
  timeout: 'won on time',
  abandoned: 'won - game abandoned',
};
const DRAWN_BY: Partial<Record<Termination, string>> = {
  agreed: 'Game drawn by agreement',
  repetition: 'Game drawn by repetition',
  stalemate: 'Game drawn by stalemate',
  insufficient: 'Game drawn by insufficient material',
  '50move': 'Game drawn by 50-move rule',
  timevsinsufficient: 'Game drawn by timeout vs insufficient material',
};
/**
 * Daily games that ended before 2016 are written without clock comments, and later ones with
 * them. Both shapes turn up in real archives, and the site has to read both. Where chess.com's
 * own line falls could not be checked from a cloud machine.
 */
export const DAILY_CLOCKS_FROM = Date.UTC(2016, 0, 1) / 1000;
const VARIANT: Record<string, string> = {
  chess960: 'Chess960',
  kingofthehill: 'King of the Hill',
  threecheck: '3-check',
};

/** One game as it appears in a monthly archive. */
export function renderGame(g: SimGame, o: RenderOptions): ArchiveGame {
  const s = loadPool().all[g.skeleton];
  const live = g.timeClass !== 'daily';
  const start = g.start + o.shift;
  const end = g.end + o.shift;
  const white = g.color === 'w';
  const me = { name: o.username, rating: g.ratingAfter };
  const them = { name: g.opponent.name, rating: g.opponent.ratingAfter };
  const w = white ? me : them;
  const b = white ? them : me;
  const draw = DRAWS.has(g.termination);
  const whiteWon = !draw && (g.result === 1) === white;
  const code = (isWhite: boolean): string =>
    draw ? g.termination : isWhite === whiteWon ? 'win' : g.termination;
  const result = draw ? '1/2-1/2' : whiteWon ? '1-0' : '0-1';
  const fen = boardAfter(s, g.plies).fen();
  const link =
    o.naming === 'sample'
      ? `sample:game/${g.id}`
      : `https://www.chess.com/game/${live ? 'live' : 'daily'}/${g.id}`;
  const line = g.line >= 0 && g.named ? BOOK[g.line] : null;
  const ecoUrl = line ? `https://www.chess.com/openings/${line.slug}` : null;

  const tags: [string, string][] = [
    ['Event', live ? 'Live Chess' : "Let's Play!"],
    ['Site', 'Chess.com'],
    ['Date', pgnDate(start)],
    ['Round', '-'],
    ['White', w.name],
    ['Black', b.name],
    ['Result', result],
  ];
  if (g.rules !== 'chess') tags.push(['Variant', VARIANT[g.rules]]);
  if (s.fen) tags.push(['SetUp', '1'], ['FEN', s.fen]);
  tags.push(['CurrentPosition', fen], ['Timezone', 'UTC']);
  if (line && ecoUrl) tags.push(['ECO', line.eco], ['ECOUrl', ecoUrl]);
  tags.push(
    ['UTCDate', pgnDate(start)],
    ['UTCTime', pgnTime(start)],
    ['WhiteElo', String(w.rating)],
    ['BlackElo', String(b.rating)],
    ['TimeControl', g.timeControl],
    [
      'Termination',
      draw ? DRAWN_BY[g.termination]! : `${whiteWon ? w.name : b.name} ${WON_BY[g.termination]}`,
    ],
    ['StartTime', pgnTime(start)],
    ['EndDate', pgnDate(end)],
    ['EndTime', pgnTime(end)],
    ['Link', link],
  );

  let text = '';
  if (live) {
    const [base, inc] = g.timeControl.split('+');
    const flagged =
      g.termination === 'timeout' || g.termination === 'timevsinsufficient' ? flaggedSide(g) : null;
    const { clk } = planClocks(makeRng(g.clockSeed), {
      base: +base,
      inc: +(inc || 0),
      plies: g.plies,
      flagged,
      useW: g.useW,
      useB: g.useB,
    });
    for (let i = 0; i < g.plies; i++)
      text += `${Math.floor(i / 2) + 1}${i % 2 ? '...' : '.'} ${s.san[i]} {[%clk ${clockText(clk[i])}]} `;
  } else if (g.end >= DAILY_CLOCKS_FROM) {
    // A daily game's clock is the time left for that one move, out of the days allowed for it.
    const allowed = +g.timeControl.split('/')[1];
    const pace = (g.end - g.start) / Math.max(1, g.plies);
    const rng = makeRng(g.clockSeed);
    for (let i = 0; i < g.plies; i++) {
      const took = Math.min(allowed - 60, Math.max(20, Math.round(-pace * Math.log(1 - rng.next()))));
      text += `${Math.floor(i / 2) + 1}${i % 2 ? '...' : '.'} ${s.san[i]} {[%clk ${clockText(allowed - took)}]} `;
    }
  } else {
    for (let i = 0; i < g.plies; i++) text += `${i % 2 ? '' : `${i / 2 + 1}. `}${s.san[i]} `;
  }

  let tcn = s.tcn.slice(0, g.plies * 2);
  if (!live) {
    // Daily games write castling as the king taking its own rook.
    let out = '';
    for (let i = 0; i < g.plies; i++) {
      const san = s.san[i];
      if (san.startsWith('O-O')) {
        const rank = i % 2 ? '8' : '1';
        out += tcnMove(squareIndex('e' + rank), squareIndex((san.startsWith('O-O-O') ? 'a' : 'h') + rank));
      } else out += tcn.slice(i * 2, i * 2 + 2);
    }
    tcn = out;
  }

  const player = (p: { name: string; rating: number }, isWhite: boolean): ArchivePlayer => ({
    rating: p.rating,
    result: code(isWhite),
    '@id': `${o.api}/player/${p.name.toLowerCase()}`,
    username: p.name,
    uuid: uuid('player:' + p.name),
  });
  const game: ArchiveGame = {
    url: link,
    pgn: tags.map(([k, v]) => `[${k} "${v}"]`).join('\n') + '\n\n' + text + result + '\n',
    time_control: g.timeControl,
    end_time: end,
    rated: g.rated,
  };
  if (g.accuracies) game.accuracies = { white: g.accuracies[0], black: g.accuracies[1] };
  game.tcn = tcn;
  game.uuid = uuid('game:' + g.id);
  game.initial_setup = s.fen ?? START_FEN;
  game.fen = fen;
  if (!live) game.start_time = start;
  game.time_class = g.timeClass;
  game.rules = g.rules;
  game.white = player(w, true);
  game.black = player(b, false);
  if (ecoUrl) game.eco = ecoUrl;
  return game;
}

/** Who ran out of time: the loser, or in a draw the side that was to move. */
function flaggedSide(g: SimGame): 'w' | 'b' {
  if (g.termination === 'timevsinsufficient') return g.plies % 2 === 0 ? 'w' : 'b';
  return (g.result === 1) === (g.color === 'w') ? 'b' : 'w';
}

/** The months that have games, as "YYYY/MM", oldest first. */
export function archiveMonths(career: Career, o: Pick<RenderOptions, 'shift'>): string[] {
  const seen = new Set<string>();
  for (const g of career.games) seen.add(monthKey(g.end + o.shift));
  return [...seen].sort();
}

/** One month's archive. */
export function renderMonth(career: Career, ym: string, o: RenderOptions): { games: ArchiveGame[] } {
  return { games: career.games.filter((g) => monthKey(g.end + o.shift) === ym).map((g) => renderGame(g, o)) };
}

export function renderArchives(career: Career, o: RenderOptions): { archives: string[] } {
  return {
    archives: archiveMonths(career, o).map(
      (ym) => `${o.api}/player/${encodeURIComponent(o.user)}/games/${ym}`,
    ),
  };
}

/** The player profile. The sample's says less: it has no chess.com address and no joining date. */
export function renderProfile(career: Career, o: RenderOptions): Profile & Record<string, unknown> {
  if (o.naming === 'sample') return { username: o.username, ...o.profile };
  const last = career.games[career.games.length - 1];
  return {
    player_id: 900_000_000 + (hashSeed(o.user) % 1_000_000),
    '@id': `${o.api}/player/${o.user}`,
    url: `https://www.chess.com/member/${o.username}`,
    username: o.user,
    followers: hashSeed('followers' + o.user) % 40,
    country: `${o.api}/country/XX`,
    last_online: last.end + o.shift + 600,
    joined: career.joined + o.shift,
    status: 'basic',
    is_streamer: false,
    verified: false,
    league: 'Wood',
    streaming_platforms: [],
    ...o.profile,
  };
}
