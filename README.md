# One Long Game

Analysis of a chess.com or Lichess player's whole game history, in the browser. Live at https://chess-insights.sheckyboy88.workers.dev/, and at https://sheckyboy88.github.io/chess-insights/ until GitHub Pages is switched off.

One Long Game is the name the owner chose. "Chess Insights", the working title before it, still names this repository. The site is being rebuilt as a career retrospective for online chess players. The plan is in [docs/PLAYBOOK.md](docs/PLAYBOOK.md), its state in [docs/ROADMAP.md](docs/ROADMAP.md), and the rules every change follows in [CLAUDE.md](CLAUDE.md).

## What it does today

Enter a chess.com username and the page fetches every public game from chess.com's Published-Data API, then shows:

- Score with White and with Black
- Best and worst openings for each color, with the moves usually played
- Clock trouble: time left for you and your opponent at moves 10, 20 and 30, in wins and in losses
- Tilt: score by game number within a session and right after losing streaks
- Score by game length, and how wins and losses end
- Rating history by month
- An optional engine check: Stockfish replays recent losses, flags blunders and shows how much time was left

Filters cover game type (bullet, blitz, rapid, daily), exact time control, period and rated games. A report can be shared with a link like `?u=username`. A sample report, built from 3,000 synthetic games, is one click from the home page.

## How it works

A static site with no server and no account. The browser fetches games from `api.chess.com` directly, a Web Worker parses them, and finished months are cached in IndexedDB so that repeat visits load quickly. Game data never leaves the browser. The page sends requests to chess.com's public API and to the address of the player's chess.com picture, and to nothing else: the fonts and the engine are served by the site itself.

The engine is Stockfish 18 lite (WebAssembly), in `public/engine/`.

## Develop

Node 22, at 22.22.2 or later, then:

```
npm ci
npm run dev
```

`npm run dev` serves the site at http://localhost:8000/ with a stand-in for chess.com's API, which answers from synthetic game histories ("fixtures") of 300, 3,000 and 20,000 games. Try http://localhost:8000/?u=synthetic-player-3000-games. Nothing is fetched from chess.com in this mode. The fixtures are described in [src/fixtures/README.md](src/fixtures/README.md).

```
npm run check
```

runs everything CI runs on a pull request: lint, type checks, unit and characterisation tests, the build, tests of the build, the build served as Cloudflare serves it (`npm run test:cloudflare`), and end-to-end tests in a real browser. The tests are described in [tests/README.md](tests/README.md). The layout of the code is in [CLAUDE.md](CLAUDE.md) under "Architecture today".

## Deploy

A merge to `main` is a deploy, to two hosts while the site moves from GitHub Pages to Cloudflare.

- Cloudflare builds `main` and publishes it by itself, as static files, with the settings in `wrangler.jsonc`. Its builds are set up in Cloudflare's dashboard (Workers & Pages → chess-insights), and every other branch gets a Preview there, which publishes nothing to the site.
- The workflow in `.github/workflows/ci.yml` tests the commit, publishes `dist/` to GitHub Pages, then loads the site on both hosts and checks each against the build it tested. In the repository's settings, Pages must publish from GitHub Actions (Settings → Pages → Build and deployment → Source → GitHub Actions).

"Deploy" in [CLAUDE.md](CLAUDE.md) has the details, and how to go back.

## Credits and licences

Game data comes from the [chess.com Published-Data API](https://www.chess.com/news/view/published-data-api). This project is not affiliated with or endorsed by Chess.com.

Engine: [Stockfish](https://stockfishchess.org/) (GPLv3) via [stockfish.js](https://github.com/nmrugg/stockfish.js). See `public/engine/README.md` and `public/engine/Copying.txt`.

Fonts: [Inter](https://github.com/rsms/inter) and [Space Grotesk](https://github.com/floriankarsten/space-grotesk), both under the SIL Open Font License. The licence texts are in `public/licenses/`.
