// The opening book behind the fixtures: named lines with the slug chess.com gives them in a
// game's opening URL. The slugs are chosen to walk through every branch of the site's
// opening-name code, the known defects included (see "Opening names" in docs/ROADMAP.md).

export interface BookLine {
  /** The last part of chess.com's opening URL. */
  slug: string;
  /** ECO code, as in the PGN's ECO tag. */
  eco: string;
  /** The line in SAN. */
  moves: string;
  /** How often the line is met, relative to the others. */
  pop: number;
}

const line = (slug: string, eco: string, pop: number, moves: string): BookLine => ({ slug, eco, pop, moves });

export const BOOK: readonly BookLine[] = [
  // 1.e4 e5
  line('Italian-Game-Two-Knights-Modern-Bishops-Opening', 'C55', 9, 'e4 e5 Nf3 Nc6 Bc4 Nf6 d3 Bc5'),
  line('Giuoco-Piano-Game-Giuoco-Pianissimo-Variation', 'C50', 8, 'e4 e5 Nf3 Nc6 Bc4 Bc5 d3 Nf6'),
  line('Italian-Game-Two-Knights-Defense-Knight-Attack', 'C57', 4, 'e4 e5 Nf3 Nc6 Bc4 Nf6 Ng5 d5 exd5 Na5'),
  line('Ruy-Lopez-Opening-Morphy-Defense-Closed', 'C84', 6, 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6 O-O Be7'),
  line('Ruy-Lopez-Opening-Berlin-Defense', 'C65', 3, 'e4 e5 Nf3 Nc6 Bb5 Nf6 O-O Nxe4'),
  line('Ruy-Lopez-Opening-Exchange-Variation', 'C68', 3, 'e4 e5 Nf3 Nc6 Bb5 a6 Bxc6 dxc6'),
  line('Scotch-Game-Schmidt-Variation', 'C45', 5, 'e4 e5 Nf3 Nc6 d4 exd4 Nxd4 Nf6'),
  line('Four-Knights-Game-Spanish-Variation', 'C48', 4, 'e4 e5 Nf3 Nc6 Nc3 Nf6 Bb5 Bb4'),
  line('Petrovs-Defense-Classical-Attack', 'C42', 3, 'e4 e5 Nf3 Nf6 Nxe5 d6 Nf3 Nxe4 d4 d5'),
  line('Philidor-Defense-Exchange-Variation', 'C41', 5, 'e4 e5 Nf3 d6 d4 exd4 Nxd4 Nf6'),
  line('Vienna-Game-Vienna-Gambit', 'C29', 3, 'e4 e5 Nc3 Nf6 f4 d5'),
  line('Kings-Gambit-Accepted-Kings-Knights-Gambit', 'C34', 2, 'e4 e5 f4 exf4 Nf3 g5'),
  line('Kings-Gambit-Declined-Classical-Variation', 'C30', 1.5, 'e4 e5 f4 Bc5 Nf3 d6'),
  line('Bishops-Opening-Berlin-Defense', 'C24', 3, 'e4 e5 Bc4 Nf6 d3 c6'),
  line('Center-Game-Accepted-Paulsen-Attack', 'C22', 2, 'e4 e5 d4 exd4 Qxd4 Nc6 Qe3'),
  line('Kings-Pawn-Opening-Kings-Knight-McConnell-Defense', 'C40', 2.5, 'e4 e5 Nf3 Qf6 Nc3 c6'),
  line('Kings-Pawn-Opening-Wayward-Queen-Attack', 'C20', 3, 'e4 e5 Qh5 Nc6 Bc4 g6 Qf3 Nf6'),
  line('Kings-Pawn-Opening-Leonardis-Variation', 'C20', 2, 'e4 e5 d3 Nf6 Nf3 Nc6'),
  // 1.e4, other replies
  line('Sicilian-Defense-Open-Najdorf-Variation', 'B90', 4, 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 a6'),
  line('Sicilian-Defense-Open-Dragon-Variation', 'B70', 3, 'e4 c5 Nf3 d6 d4 cxd4 Nxd4 Nf6 Nc3 g6'),
  line('Sicilian-Defense-Old-Sicilian-Open-3...cxd4-4.Nxd4', 'B32', 4, 'e4 c5 Nf3 Nc6 d4 cxd4 Nxd4 e5'),
  line('Sicilian-Defense-Alapin-Variation', 'B22', 4, 'e4 c5 c3 Nf6 e5 Nd5 d4 cxd4'),
  line('Sicilian-Defense-Closed', 'B25', 3, 'e4 c5 Nc3 Nc6 g3 g6 Bg2 Bg7'),
  line('Sicilian-Defense-Bowdler-Attack', 'B20', 5, 'e4 c5 Bc4 e6 Nc3 Nc6'),
  line('Sicilian-Defense-Smith-Morra-Gambit-Accepted', 'B21', 2, 'e4 c5 d4 cxd4 c3 dxc3 Nxc3 Nc6'),
  line('French-Defense-Advance-Variation', 'C02', 4, 'e4 e6 d4 d5 e5 c5 c3 Nc6 Nf3'),
  line('French-Defense-Exchange-Variation', 'C01', 4, 'e4 e6 d4 d5 exd5 exd5 Nf3 Nf6'),
  line('French-Defense-Winawer-Variation', 'C16', 2, 'e4 e6 d4 d5 Nc3 Bb4 e5 c5'),
  line('French-Defense-Knight-Variation', 'C00', 3, 'e4 e6 Nf3 d5 exd5 exd5 d4'),
  line('Caro-Kann-Defense-Advance-Variation', 'B12', 4, 'e4 c6 d4 d5 e5 Bf5 Nf3 e6'),
  line('Caro-Kann-Defense-Exchange-Variation', 'B13', 3, 'e4 c6 d4 d5 exd5 cxd5 Bd3 Nc6'),
  line('Caro-Kann-Defense-Classical-Variation', 'B18', 2, 'e4 c6 d4 d5 Nc3 dxe4 Nxe4 Bf5 Ng3 Bg6'),
  line('Scandinavian-Defense-Mieses-Kotrc-Variation', 'B01', 5, 'e4 d5 exd5 Qxd5 Nc3 Qa5 d4 Nf6'),
  line('Scandinavian-Defense-Modern-Variation', 'B01', 2, 'e4 d5 exd5 Nf6 d4 Nxd5'),
  line('Pirc-Defense-Classical-Variation', 'B08', 2.5, 'e4 d6 d4 Nf6 Nc3 g6 Nf3 Bg7'),
  line('Modern-Defense-Standard-Line', 'B06', 2.5, 'e4 g6 d4 Bg7 Nc3 d6'),
  line('Alekhines-Defense-Modern-Variation', 'B04', 1.5, 'e4 Nf6 e5 Nd5 d4 d6 Nf3'),
  line('Owens-Defense', 'B00', 1.5, 'e4 b6 d4 Bb7 Bd3 e6'),
  line('Nimzowitsch-Defense-Scandinavian-Variation', 'B00', 1.5, 'e4 Nc6 d4 d5'),
  // 1.d4
  line('Queens-Gambit-Declined-Modern-Variation', 'D50', 5, 'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7'),
  line('Queens-Gambit-Accepted-Old-Variation', 'D20', 3, 'd4 d5 c4 dxc4 e3 Nf6 Bxc4 e6'),
  line('Slav-Defense-Modern-Line', 'D11', 3, 'd4 d5 c4 c6 Nf3 Nf6 e3 Bf5'),
  line('Semi-Slav-Defense', 'D43', 2, 'd4 d5 c4 e6 Nc3 c6 Nf3 Nf6'),
  line('Queens-Pawn-Opening-Accelerated-London-System', 'D00', 6, 'd4 d5 Bf4 Nf6 e3 c5 c3 Nc6'),
  line('London-System', 'D02', 4, 'd4 d5 Nf3 Nf6 Bf4 e6 e3 Bd6'),
  line('Queens-Pawn-Opening-Zukertort-Variation-2...Bf5', 'D02', 3, 'd4 d5 Nf3 Bf5 c4 e6'),
  line('Queens-Pawn-Opening-Veresov-Attack', 'D01', 2, 'd4 d5 Nc3 Nf6 Bg5 Nbd7'),
  line('Queens-Pawn-Opening-Chigorin-Variation', 'D00', 2, 'd4 d5 Nc3 e6 e4 dxe4'),
  line('Colle-System-3...e6-4.Bd3-c5-5.c3', 'D05', 2.5, 'd4 d5 Nf3 Nf6 e3 e6 Bd3 c5 c3'),
  line('Indian-Game-Knights-Variation', 'A46', 3.5, 'd4 Nf6 Nf3 e6 e3 b6'),
  line('Kings-Indian-Defense-Normal-Variation', 'E91', 3.5, 'd4 Nf6 c4 g6 Nc3 Bg7 e4 d6 Nf3 O-O'),
  line('Nimzo-Indian-Defense-Normal-Line', 'E40', 2, 'd4 Nf6 c4 e6 Nc3 Bb4 e3 O-O'),
  line('Queens-Indian-Defense-Fianchetto-Traditional-Line', 'E15', 1.5, 'd4 Nf6 c4 e6 Nf3 b6 g3 Bb7'),
  line('Bogo-Indian-Defense', 'E11', 1, 'd4 Nf6 c4 e6 Nf3 Bb4+ Bd2 Bxd2+'),
  line('Grunfeld-Defense-Exchange-Variation', 'D85', 1.5, 'd4 Nf6 c4 g6 Nc3 d5 cxd5 Nxd5 e4 Nxc3 bxc3'),
  line('Benoni-Defense-Modern-Variation', 'A60', 1.5, 'd4 Nf6 c4 c5 d5 e6 Nc3 exd5 cxd5 d6'),
  line('Dutch-Defense-Fianchetto-Attack', 'A81', 2, 'd4 f5 g3 Nf6 Bg2 e6'),
  line('Catalan-Opening-Closed', 'E06', 1.5, 'd4 Nf6 c4 e6 g3 d5 Bg2 Be7'),
  line('Trompowsky-Attack', 'A45', 2, 'd4 Nf6 Bg5 Ne4 Bf4 d5'),
  line('Indian-Game-Torre-Attack', 'A46', 1.5, 'd4 Nf6 Nf3 e6 Bg5 h6'),
  line('Englund-Gambit', 'A40', 2.5, 'd4 e5 dxe5 Nc6 Nf3 Qe7'),
  line('Old-Benoni-Defense', 'A43', 1.5, 'd4 c5 d5 e5'),
  // Flank openings
  line('English-Opening-Kings-English-Variation', 'A28', 3, 'c4 e5 Nc3 Nf6 Nf3 Nc6'),
  line('English-Opening-Symmetrical-Variation', 'A36', 2, 'c4 c5 Nc3 Nc6 g3 g6'),
  line('English-Opening-Anglo-Indian-Defense', 'A15', 2, 'c4 Nf6 Nc3 e6 e4 d5'),
  line('Reti-Opening', 'A09', 3, 'Nf3 d5 c4 e6 g3 Nf6'),
  line('Kings-Indian-Attack', 'A07', 2.5, 'Nf3 d5 g3 Nf6 Bg2 e6 O-O Be7 d3'),
  line('Birds-Opening-Dutch-Variation', 'A03', 2, 'f4 d5 Nf3 Nf6 e3 g6'),
  line('Nimzowitsch-Larsen-Attack-Modern-Variation', 'A01', 2, 'b3 e5 Bb2 Nc6 e3 Nf6'),
  line('Van-Geet-Opening', 'A00', 1.5, 'Nc3 d5 e4 d4 Nce2 e5'),
  line('Polish-Opening', 'A00', 1, 'b4 e5 Bb2 Bxb4 Bxe5 Nf6'),
  line('Hungarian-Opening', 'A00', 1.5, 'g3 d5 Bg2 Nf6 Nf3 c6'),
  line('Van-t-Kruijs-Opening', 'A00', 1.5, 'e3 e5 d4 exd4 exd4 d5'),
  line('Mieses-Opening', 'A00', 1, 'd3 d5 Nf3 Nf6 g3 c5'),
  line('Saragossa-Opening', 'A00', 1, 'c3 e5 d4 exd4 cxd4 d5'),
];

/** White's first move in a line. */
export const firstMove = (l: BookLine): string => l.moves.slice(0, l.moves.indexOf(' '));
/** Black's reply to it. */
export const firstReply = (l: BookLine): string => l.moves.split(' ')[1];

/**
 * The pool must hold, for every line, a game of at least this many plies. The generator cuts
 * its longest games (more than 60 moves, so 121 plies or more) from a line's longest pool
 * game, and a cut always stops before that game's last move. 131 leaves ten lengths to choose from.
 */
export const LONGEST_AT_LEAST = 131;
