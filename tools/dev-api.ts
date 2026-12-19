// Which API a page is built to ask for games: chess.com's, or the stand-in that the
// development server provides.

/** Where the development server answers in place of api.chess.com. */
export const MOCK_API = '/mock-api/pub';

/**
 * The address written into a page as the API it talks to. Empty means chess.com's own.
 *
 * A build always talks to chess.com. Development talks to the stand-in unless `LIVE_API` is
 * exactly "1". Anything else leaves the stand-in in place, "0", "false" and "true" among
 * them: a cloud machine must never send chess.com a request because a variable was set
 * carelessly.
 */
export const apiBase = (command: 'serve' | 'build', liveApi: string | undefined): string =>
  command === 'serve' && liveApi !== '1' ? MOCK_API : '';

/** Where the development server answers in place of lichess.org. */
export const MOCK_LICHESS = '/mock-lichess';

/** The address written into a page as Lichess's. Empty means lichess.org, under the same rule as `apiBase`. */
export const lichessBase = (command: 'serve' | 'build', liveApi: string | undefined): string =>
  command === 'serve' && liveApi !== '1' ? MOCK_LICHESS : '';

/** Where the development server answers in place of Polar's API (src/fixtures/mock-polar.ts). */
export const MOCK_POLAR = '/mock-polar';
