// Reading PGN files that a visitor uploads: exports of their own games from chess.com, from
// Lichess, or from any other program. This only reads the text. It does not know the rules of
// chess, and does not check that a move is legal.
//
// A file can be 200 MB, so the text is taken in pieces, as it is read, and a game is given back
// as soon as the line that ends it is complete. The start of a line whose end has not arrived
// waits, untouched, for the rest: only new text is searched, so the work grows in step with the
// file, whatever the size of the pieces.
//
// What the reader holds stays small, whatever the file. A game it gives back shares no memory
// with the text it was read from (see `flat`), so a value kept from it does not keep the file.
// A line is held until its end arrives, and a comment until its closing brace, but no line is
// held past LONGEST_LINE and no comment past LONGEST_NOTE, and no game past MAX_PLIES plies.
//
// Where a game ends, which a file does not always say:
// - At its result: "1-0", "0-1", "1/2-1/2" or "*".
// - Failing that, at the next tag that comes after a move. A blank line means nothing, and tags
//   that follow tags are one game's: a game with no moves needs its result to stand apart.
// - Text that is neither a tag nor a move, such as a line a website puts between two games,
//   becomes a game of its own with no tags and with `bad` set, and ends at the next tag. Inside a
//   game, after its tags or among its moves, such text sets `bad` on that game.
// - A result with no tag and no move before it is not a game, and neither is a comment.
// - Never inside a comment in braces, which ends at its closing brace and nowhere else. One that
//   never closes takes the rest of the file with it.

export interface PgnGame {
  /** Tag pairs by name, values unescaped. Later duplicates of a name win. */
  tags: Record<string, string>;
  /**
   * The main line's moves in SAN, in order, with move numbers, annotation marks (! ?), NAGs ($1),
   * comments and side variations removed. Written as in the file otherwise ("0-0" is left as it is).
   */
  san: string[];
  /**
   * The clock after each ply, in hundredths of a second, from "[%clk h:mm:ss]" or
   * "[%clk h:mm:ss.d]" inside the comment that follows the move. A ply without one leaves a hole
   * (the array is sparse, `clk[i]` is undefined), as in src/core/pgn.ts.
   */
  clk: (number | undefined)[];
  /**
   * How the movetext ends: "1-0", "0-1", "1/2-1/2" or "*". When the movetext has no terminator,
   * the Result tag if it is one of those, else "*".
   */
  result: string;
  /**
   * Set when the movetext holds something that is not a move this reader understands (a null move
   * "--" or "Z0", an unbalanced comment or variation that ran to the end of the game, a token that
   * is not SAN-shaped), when a game goes on past MAX_PLIES plies, or when something among the tags
   * is not a tag. `san` then holds the moves before it. The value is what was found, cut to 40
   * characters: the token (for a game too long, the first move past the limit), or "{", "(" or "["
   * for a comment, a variation or a tag that never closed.
   */
  bad?: string;
}

/**
 * The most plies a game is read for. Played to the fifty-move rule, as both sites play it, no game
 * can last beyond about 5,950 moves, under 12,000 plies, and the longest ever played over the board
 * was 269 moves. A longer game is not a game of chess, and replaying it would hold the worker up:
 * each ply takes a few microseconds.
 */
export const MAX_PLIES = 12000;

/**
 * The longest line held whole: 4 MB of text. A game's moves can be on one line, and a game of
 * MAX_PLIES plies with a clock and an evaluation after every move comes to about half a megabyte.
 * A longer line is read in parts, as if it ended at its last space, so that a file with no line
 * ends is not held whole. A game such a cut goes through can be lost, and is then unreadable.
 */
const LONGEST_LINE = 1 << 22;

/**
 * The most of a comment that is held, and searched for a clock: 64 KB. A clock is a few characters
 * near the start of a short comment. A brace that never closes takes the rest of the file with it,
 * and none of that is held.
 */
const LONGEST_NOTE = 1 << 16;

/**
 * The same text, in memory of its own. A JavaScript engine may keep a part of a string as a view of
 * the whole, and a string built a piece at a time as a chain of its pieces. V8 does both: a tag's
 * value read from a piece of a file keeps the megabyte it was found in, and a move code built two
 * letters at a time takes ten times the room its letters need. Written out and read back as JSON,
 * a string is made again, letter for letter, as one string of its own.
 */
export const flat = (s: string): string => JSON.parse(JSON.stringify(s)) as string;

// One token of PGN text. No token but a brace comment goes past the end of its line, which is
// what lets the reader take whole lines without knowing what follows them. What lies between two
// tokens is space, and to JavaScript a byte-order mark is space. The numbers are the groups a
// token fills in.
const TOKEN = new RegExp(
  [
    // A line that starts with "%" is not PGN: the format's own way of hiding a line. A byte-order
    // mark may stand before it, at the start of a file or of one that was added to another.
    /^\uFEFF?%.*/,
    // A comment that runs to the end of its line.
    /;.*/,
    // 1 and 2: a brace comment, and its closing brace if that is in the text.
    /\{([^}]*)(\}?)/,
    // 3 and 4: a tag pair's name and its value. Not every program escapes what it writes into a
    // value, so a quote that "]" does not follow is part of the value, and so is a backslash before
    // the closing quote when the tag would not close otherwise. A value may be 4,000 characters,
    // where the format allows 255. Without a limit, a line of many megabytes with the start of a
    // tag in it takes more room than a browser gives a regular expression, and the read fails.
    // A tag that does not close on its line takes the rest of the line, and has no 4.
    /\[[ \t]*([A-Za-z0-9][\w+#=:-]*)[ \t]*"(?:((?:[^"\\\r\n]|\\.|\\(?="[ \t]*\])|"(?![ \t]*\])){0,4000})"[ \t]*\]|.*)/,
    // A NAG.
    /\$\d*/,
    // A move number: "1.", "1...", "..." or a bare "1".
    /\d*\.+|\d+(?![^\s{}()[\];$*])/,
    // 5: a move, a result, or something that is neither.
    /([^\s{}()[\];$*]+)/,
    // 6: a parenthesis, the asterisk, or a bracket or brace with no partner.
    /(\S)/,
  ]
    .map((part) => part.source)
    .join('|'),
  'gm',
);
/** 1: the move, without "e.p." and without the marks an annotator glued to it. */
const SAN =
  /^((?:[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=?[QRBN])?|O-O(?:-O)?|0-0(?:-0)?)[+#]*)(?:e\.p\.)?[!?]*$/;
/** "e.p." and annotation marks, standing on their own. */
const ASIDE = /^(?:e\.p\.)?[!?]*$/;
/** 1, 2 and 3: the hours, the minutes and the seconds of a clock. */
const CLK = /\[%clk\s+(\d+):(\d\d):(\d\d(?:\.\d+)?)\]/;
/** The results a game can end with, in its moves or in its Result tag. "*" says there is none yet. */
const isResult = (w: string | undefined): boolean => w === '1-0' || w === '0-1' || w === '1/2-1/2';

const blank = (): PgnGame => ({ tags: {}, san: [], clk: [], result: '*' });

/**
 * Feed it a file's text in pieces, in order. Each call gives back the games that the text so far
 * completes. `end()` gives back the last game, if the file did not end on a boundary, and leaves
 * the reader ready for another file.
 */
export class PgnReader {
  /** The pieces of a line whose end has not arrived. Kept apart, so that none is copied twice. */
  private rest: string[] = [];
  /** How long the line in `rest` is so far. */
  private waiting = 0;
  /** The start of a brace comment whose closing brace has not arrived, up to LONGEST_NOTE, in pieces. */
  private note: string[] | null = null;
  /** How much of that comment is held. */
  private noted = 0;
  private game = blank();
  /** Whether the game in hand has a tag. */
  private tagged = false;
  /** How many side variations deep the text is. */
  private depth = 0;
  /** The games that are complete and not yet given back. */
  private done: PgnGame[] = [];

  push(chunk: string): PgnGame[] {
    // Only the new text is searched for a line end, however much of a line is waiting.
    const cut = Math.max(chunk.lastIndexOf('\n'), chunk.lastIndexOf('\r')) + 1;
    if (cut) {
      this.rest.push(chunk.slice(0, cut));
      this.read(this.rest.join(''));
      this.rest = [chunk.slice(cut)];
      this.waiting = chunk.length - cut;
    } else {
      this.rest.push(chunk);
      this.waiting += chunk.length;
      if (this.waiting > LONGEST_LINE) {
        // Cut before the last space, so that no move or result is cut in two and the rest of the
        // line, which then begins with that space, is not taken for the start of a line.
        const text = this.rest.join('');
        const at = Math.max(text.lastIndexOf(' '), text.lastIndexOf('\t'));
        const upTo = at > 0 ? at : text.length;
        this.read(text.slice(0, upTo));
        this.rest = [text.slice(upTo)];
        this.waiting = text.length - upTo;
      }
    }
    return this.done.splice(0);
  }

  end(): PgnGame[] {
    this.read(this.rest.join(''));
    this.rest = [];
    this.waiting = 0;
    if (this.note) this.junk('{');
    this.note = null;
    this.finish();
    return this.done.splice(0);
  }

  /** Whole lines of text, or what is left at the end of a file. */
  private read(text: string): void {
    let from = 0;
    if (this.note) {
      // Inside a comment nothing means anything but its closing brace.
      const close = text.indexOf('}');
      this.hold(close < 0 ? text : text.slice(0, close));
      if (close < 0) return;
      this.comment(this.note.join(''));
      this.note = null;
      from = close + 1;
    }
    TOKEN.lastIndex = from;
    let m: RegExpExecArray | null;
    while ((m = TOKEN.exec(text))) {
      if (m[5] !== undefined) this.word(m[5]);
      else if (m[1] !== undefined) {
        if (m[2]) this.comment(m[1]);
        else {
          this.note = [];
          this.noted = 0;
          this.hold(m[1]);
        }
      } else if (m[4] !== undefined) this.tag(m[3], m[4]);
      else if (m[3] !== undefined) this.mark('[');
      else if (m[6] !== undefined) this.mark(m[6]);
    }
  }

  /** Keep the start of a comment that goes on past the text in hand, as far as LONGEST_NOTE. */
  private hold(text: string): void {
    const room = LONGEST_NOTE - this.noted;
    if (room <= 0 || !text) return;
    const part = flat(text.length > room ? text.slice(0, room) : text);
    this.note!.push(part);
    this.noted += part.length;
  }

  private tag(name: string, value: string): void {
    const g = this.game;
    // A tag belongs to the next game when it comes after a move, inside a variation that never
    // closed, or after text that was no game's. After unreadable text among a game's own tags it
    // still belongs to that game: half of its tags would otherwise pass for a game with no fault.
    if (this.depth || g.san.length || (g.bad !== undefined && !this.tagged)) this.finish();
    this.game.tags[name] = flat(value.replace(/\\([\\"])/g, '$1'));
    this.tagged = true;
  }

  private comment(text: string): void {
    const g = this.game;
    // A clock is the clock of the main-line move before it. Before the first move there is none.
    if (this.depth || g.bad !== undefined || !g.san.length) return;
    const c = CLK.exec(text.length > LONGEST_NOTE ? text.slice(0, LONGEST_NOTE) : text);
    if (c) g.clk[g.san.length - 1] = (+c[1] * 60 + +c[2]) * 6000 + Math.round(+c[3] * 100);
  }

  private word(w: string): void {
    if (this.depth) return;
    const m = SAN.exec(w);
    if (m) {
      const g = this.game;
      // After something unreadable, the moves that follow cannot be trusted to be the next ones.
      if (g.bad !== undefined) return;
      if (g.san.length < MAX_PLIES) g.san.push(m[1]);
      else this.junk(w);
    } else if (isResult(w)) this.finish(w);
    else if (!ASIDE.test(w)) this.junk(w);
  }

  private mark(c: string): void {
    if (c === '(') this.depth++;
    else if (this.depth) {
      if (c === ')') this.depth--;
    } else if (c === '*') this.finish(c);
    else this.junk(c);
  }

  /** Something that is not a move. The first in a game is the one that is kept. */
  private junk(what: string): void {
    if (this.game.bad === undefined) this.game.bad = flat(what.slice(0, 40));
  }

  /** The end of a game: at its result, at the next game's first tag, or at the end of the file. */
  private finish(result?: string): void {
    const g = this.game;
    if (this.depth) this.junk('(');
    if (this.tagged || g.san.length || g.bad !== undefined) {
      g.result = result || (isResult(g.tags.Result) ? g.tags.Result : '*');
      this.done.push(g);
    }
    this.game = blank();
    this.tagged = false;
    this.depth = 0;
  }
}

/** For small inputs and tests: every game in a text. */
export function readPgn(text: string): PgnGame[] {
  const reader = new PgnReader();
  return reader.push(text).concat(reader.end());
}
