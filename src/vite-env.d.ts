/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Where the API lives, when it is not chess.com: the development server's mock API. Empty in a release build. */
  readonly VITE_API_BASE: string;
  /** Where Lichess is asked: empty for lichess.org itself, the stand-in's path in development. */
  readonly VITE_LICHESS_BASE: string;
}
