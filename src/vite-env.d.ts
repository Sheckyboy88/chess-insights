/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Where the API lives, when it is not chess.com: the development server's mock API. Empty in a release build. */
  readonly VITE_API_BASE: string;
  /** Where Lichess is asked: empty for lichess.org itself, the stand-in's path in development. */
  readonly VITE_LICHESS_BASE: string;
  /**
   * Whether this build can sell the pass: true in development and in the unit tests, and in a
   * release build only once src/config/payments.ts names a payment service. False cuts the code
   * that sells out of the scripts.
   */
  readonly VITE_SELLS: boolean;
}
