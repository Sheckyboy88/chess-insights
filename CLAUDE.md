# Standing brief

Read by every session that works on this repository. It is short on purpose. The reasoning is in [docs/PRODUCT.md](docs/PRODUCT.md), the plan is in [docs/PLAYBOOK.md](docs/PLAYBOOK.md), and the state of the plan is in [docs/ROADMAP.md](docs/ROADMAP.md).

## Start every session

1. Read this file, then `docs/PLAYBOOK.md`, then `docs/ROADMAP.md`.
2. Find your step on the roadmap. Do that step and nothing else.
3. Read `docs/PRODUCT.md` before you write anything a visitor will read or see.

## The product

The career retrospective for online chess players. We analyse a player's whole history, every game of every year, and never one game at a time.

Promise: **Your whole chess career, and only what it can prove.**

Audience: active chess.com and Lichess players, roughly 600 to 2200 rated, who feel stuck and want to know why. Later: coaches, and players preparing for a specific opponent.

We win on three things. Build toward them.

- **Proof.** Every claim is graded.
- **Career.** Eras, rivals, records, one picture.
- **Comparison.** Every number sits beside what is normal for players like you.

"Chess Insights" is a working title. The owner will choose the name (decision A in the playbook). Hold the name in one place in the code, so that one edit changes it everywhere.

## Rules that never bend

1. **Statistical honesty.** Present nothing as a finding unless it passes the evidence rules in `docs/EVIDENCE.md`. Step 4 writes that file. Until it exists, add no new findings.
2. **Good API citizenship.** Send requests to chess.com only when the user starts them, one at a time, cached and conditional. No server-side scraping.
3. **Privacy.** Keep game data in the browser unless the user explicitly chooses to share a summary. Make what the site says about privacy match what the code does.
4. **Speed.** Show a meaningful result within 3 seconds of a username being submitted, even for a 20,000-game account.
5. **Access.** Meet WCAG 2.2 AA. Keep everything usable by keyboard and by screen reader. Design for phones first.
6. **Independence.** We are not affiliated with chess.com or Lichess. Say so plainly where visitors can see it, and never reuse their feature names or their look.
7. **Proof of work.** Show passing tests and screenshots at 1440px, 390px and in dark mode in every pull request.

## Voice

Plain, specific, a little dry. Numbers before adjectives. Never flatter and never scold. Examples are in `docs/PRODUCT.md`.

## How to work

- One step, one branch, one pull request.
- When a step asks for a plan, write the plan into the pull request before you build.
- Prove the step. Run its tests, attach screenshots at 1440px, 390px and in dark mode for anything a visitor can see, and say plainly what you could not verify.
- Before a merge, have a reviewer that did not write the code check the pull request. Fix what it finds.
- Merge once CI is green, the step's "done when" checks pass and the reviewer finds nothing blocking. (There is no CI until step 2 adds it.)
- After every merge, load the live site and confirm it works. If it is broken, revert first and fix second.
- Keep the roadmap true. In your pull request, set your step to "in review" when you open it and to "merged" in the last commit before you merge. Tick any defect you closed.
- Add a line to the decisions log below for anything a later session would otherwise have to work out again.
- Stop for the owner only at the decision points in the playbook. Keep going on everything that does not depend on the answer.

## Never

- Never commit secrets. This repository is public.
- Never commit the private part of the run-book (steps 8, 12 and 13) or what those steps produce, except pages that ship on the site.
- Never disguise the client or look for a way around chess.com's refusal to serve game archives to cloud machines. Develop against fixtures and a mock API.
- Never send a visitor's game data to a server before the owner approves decision D.
- Never skip, weaken or delete a test to get a green build.
- Never force-push to `main`.
- Never spend money or make a commitment in the owner's name: no domains, paid plans, new accounts, emails, public posts, or messages to chess.com or Lichess.
- Never remove the statement, where visitors can see it, that the site is not affiliated with chess.com or Lichess.
- Never edit or reformat `docs/PLAYBOOK.md`. It is the owner's text, word for word.
- Ask the owner before any action you cannot undo.

## Run, test, deploy

**Run.** There is no build step and nothing to install. Serve the folder and open it:

```
python3 -m http.server 8000
```

- `http://localhost:8000/` is the home page.
- `http://localhost:8000/?u=<username>` opens the report for a chess.com username.

Expect a real username to load only in an ordinary browser on a personal machine. chess.com refuses the monthly archives to cloud machines, so do not test against the live API from one. Until step 2 delivers fixtures and a mock API, route requests for `api.chess.com` to synthetic data inside the test browser (`page.route` in Playwright).

**Test.** There are no tests, no linter and no CI yet. Step 2 adds them. Until then, check by hand: load the page, read the browser console, and take screenshots with Playwright at 1440 by 900 and 390 by 844, in light and in dark mode.

**Deploy.** GitHub Pages serves the `main` branch from the repository root, so a merge to `main` is a deploy. It takes about a minute. Watch the "pages build and deployment" run in the Actions tab, then load https://sheckyboy88.github.io/chess-insights/ and confirm it works. Pages serves every file in the repository, these documents included, so treat everything you commit as published.

## Architecture today

As found on 13 December 2026 at commit `086c8f4`. Step 2 replaces this layout; rewrite this section when it does.

The whole site is `index.html` (1,051 lines, about 26 KB compressed) plus the engine files.

| Part of `index.html` | Lines | What it holds |
|---|---|---|
| `<style>` | 15 to 169 | All CSS. Colours are custom properties, with a dark set under `prefers-color-scheme: dark`. |
| Markup | 172 to 226 | Hero with the username form, the "What you'll find out" list, the status area, the empty report shell, and the footer that explains how each number is worked out. |
| `<script id="core">` | 228 to 541 | `window.CI`: pure functions with no DOM and no network. |
| `<script id="app">` | 543 to 1049 | Network, cache, rendering, engine and event handlers. |

`window.CI` (the core):

- `moves` and `parseGame` turn one game from a chess.com monthly archive into a compact record.
- `family` and `commonLine` name an opening from chess.com's opening URL and find the moves most of its games share.
- `sessions` numbers live games into sittings. A gap of more than 30 minutes starts a new one.
- `stats` aggregates the filtered games: overall, by colour, opening, game length, session position, streak, ending, clock and rating.
- `findings` turns those numbers into sentences using fixed thresholds. The first one becomes the headline.
- `tcnDecode`, `fixCastle`, `checkMoves`, `wc` and `blunders` support the engine check.

The app script:

- `getJSON` fetches with retries and backoff.
- `DB` is the cache: IndexedDB database `chess-insights`, store `months`, key `username|YYYY/MM`, schema number 3.
- `load` fetches the profile, then the list of monthly archives, then every month that is not cached, newest first, with four requests in flight. It renders nothing until the last month arrives.
- `renderWho`, `renderFilters` and `renderBody` draw the report: a headline, tiles, up to six more findings, and eight cards (rating, colour, endings, clock, openings, length, sessions, engine).
- `Engine` runs Stockfish 18 lite (single-threaded WebAssembly) in a Web Worker. `runEngine` checks the last 5, 10 or 20 losses at `go depth 12 movetime 400`.

The compact record keeps the game URL, start and end time, colour, result, how the game ended, time class and time control, the rated flag, both ratings, the opening URL slug, the first 8 plies, the ply count, and eight clock readings (each player's clock after moves 10, 20 and 30 and at the end). Everything else is dropped, which is why the engine check downloads the month again.

What the browser stores: the IndexedDB cache of finished months, the last eight usernames in `localStorage` under `ci-users`, and `?u=<username>` in the URL. The current month is never cached. Filters are not in the URL.

Where the page sends requests: `api.chess.com` (profile, archive list, monthly archives), `fonts.googleapis.com` and `fonts.gstatic.com` (fonts, on every load), the avatar URL from the player's chess.com profile, and `unpkg.com` only if the engine files beside the page fail to load.

Other files: `engine/` holds the Stockfish build, its GPLv3 licence text and a readme that names the source. `.nojekyll` tells GitHub Pages to serve the files as they are.

The review's findings about this code are in the playbook under "Evidence from the review". The smaller defects are tracked in the roadmap.

## Decisions log

Oldest first. One line each: date, decision, reason, who decided.

- 2026-12-13. The product is the career retrospective for online chess players: whole histories, never one game at a time. Single-game review already belongs to chess.com and Lichess, and several free dashboards already claim "whole history". (Owner.)
- 2026-12-13. The seven rules above never bend. (Owner.)
- 2026-12-13. The working title stays "Chess Insights" until the owner chooses a name, and the name is held in one place in the code. (Owner, decision A.)
- 2026-12-13. Development and CI run on fixtures and a mock API. chess.com refuses game archives to cloud machines and we do not work around that. (Owner.)
- 2026-12-13. Visitors' game data stays in their browser until the owner approves a storage and consent design. (Owner, decision D.)
- 2026-12-13. `docs/PLAYBOOK.md` holds Parts 1 and 2 of the run-book word for word and is never edited. The third part is private and stays out of this public repository. (Owner.)
- 2026-12-13. Documents follow the owner's British spelling. Site copy keeps the American spelling it has today (analyze, color, and "Defense" as chess.com spells opening names) until the owner says otherwise. This is a default to keep copy consistent, and the owner can overrule it. (Step 1.)
- 2026-12-13. Step 1 added documents only. `index.html` is unchanged from `086c8f4`. (Step 1.)
