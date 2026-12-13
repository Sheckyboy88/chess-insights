/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Where the API lives, when it is not chess.com: the development server's mock API. Empty in a release build. */
  readonly VITE_API_BASE: string;
}
