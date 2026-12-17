// Where the end-to-end tests find things. tools/static-server.ts serves both pages from one origin.

export const PORT = 4173;
export const ORIGIN = `http://localhost:${PORT}`;
/** The build, under the path GitHub Pages serves it at. */
export const NEW = `${ORIGIN}/chess-insights/`;
/** The page as it was before step 2, byte for byte (tests/legacy/index.html). */
export const OLD = `${ORIGIN}/before/`;
/** Where the development server is started for the test of development mode (tests/e2e/dev.spec.ts). */
export const DEV_PORT = 4174;
export const DEV = `http://127.0.0.1:${DEV_PORT}/`;
/** The address the site asks for games. In these tests a stand-in answers for it. */
export const API = 'https://api.chess.com/pub';
/** Lichess: its API and its sign-in. In these tests a stand-in answers for it too. */
export const LICHESS = 'https://lichess.org';

/**
 * A proxy address where nothing listens. The browsers are started with it, so a request that
 * slipped past the stand-ins would fail on this machine and never reach chess.com or anyone
 * else. Requests for this machine do not go through it.
 */
export const NOWHERE = 'http://127.0.0.1:9';
