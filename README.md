# Chess Insights

Free analysis of any chess.com player's full game history, right in the browser.

Enter a chess.com username and the page pulls every public game from chess.com's Published-Data API, then shows:

- Score with White and with Black
- Best and worst openings for each color, with the moves usually played
- Clock trouble: time left for you and your opponent at moves 10, 20 and 30, in wins and in losses
- Tilt: score by game number within a session and right after losing streaks
- Score by game length, and how wins and losses end
- Rating history by month
- An optional engine check: Stockfish replays recent losses, flags blunders and shows how much time was left

Filters cover game type (bullet, blitz, rapid, daily), exact time control, period and rated games.

## How it works

Everything runs client-side in one static page, `index.html`. There is no server, no account and no build step. The browser fetches games from `api.chess.com` directly and caches finished months in IndexedDB, so repeat visits load quickly. Reports can be shared with a link like `?u=username`.

The engine is Stockfish 18 lite (WebAssembly) in `engine/`. If those files can't load, for example when the page is opened straight from disk, it falls back to the same build on unpkg.

## Run it locally

Open `index.html` in a browser, or serve the folder (`python3 -m http.server`) and visit http://localhost:8000.

## Publish with GitHub Pages

Settings → Pages → Build and deployment → Deploy from a branch → `main`, folder `/ (root)`.

## Credits

Game data comes from the [chess.com Published-Data API](https://www.chess.com/news/view/published-data-api). This project is not affiliated with or endorsed by Chess.com. Engine: [Stockfish](https://stockfishchess.org/) (GPLv3) via [stockfish.js](https://github.com/nmrugg/stockfish.js); see `engine/README.md`.
