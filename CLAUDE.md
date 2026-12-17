# Standing brief

Read by every session that works on this repository. The reasoning is in [docs/PRODUCT.md](docs/PRODUCT.md), the plan is in [docs/PLAYBOOK.md](docs/PLAYBOOK.md), and the state of the plan is in [docs/ROADMAP.md](docs/ROADMAP.md).

## Start every session

1. Read this file, then `docs/PLAYBOOK.md`, then `docs/ROADMAP.md`.
2. List the open pull requests. The roadmap on `main` shows only merged work, so the open pull requests are where work in flight shows.
3. Find your step on the roadmap. Do that step and nothing else.
4. Read `docs/PRODUCT.md` before you write anything a visitor will read or see.

## The product

The career retrospective for online chess players. We analyse a player's whole history, every game of every year, and never one game at a time.

Promise: **Your whole chess career, and only what it can prove.**

Audience: active chess.com and Lichess players, roughly 600 to 2200 rated, who feel stuck and want to know why. Later: coaches, and players preparing for a specific opponent.

We win on three things. Build toward them.

- **Proof.** Every claim is graded.
- **Career.** Eras, rivals, records, one picture.
- **Comparison.** Every number sits beside what is normal for players like you.

"Chess Insights" is a working title. The owner answered decision A, the name, on 17 December 2026, and the step that renames the site carries it out. Until then the working title stays. Hold the name in one place in the code, so that one edit changes it everywhere.

## Rules that never bend

1. **Statistical honesty.** Present nothing as a finding unless it passes the evidence rules in `docs/EVIDENCE.md`. Step 4 writes that file. Until it exists, add no new findings. The findings the site shows today stay as they are until step 4 rewrites them.
2. **Good API citizenship.** Send requests to chess.com only when the user starts them, one at a time, cached and conditional. No server-side scraping.
3. **Privacy.** Keep game data in the browser unless the user explicitly chooses to share a summary. Make what the site says about privacy match what the code does.
4. **Speed.** Show a meaningful result within 3 seconds of a username being submitted, even for a 20,000-game account.
5. **Access.** Meet WCAG 2.2 AA. Keep everything usable by keyboard and by screen reader. Design for phones first.
6. **Independence.** We are not affiliated with chess.com or Lichess. Say so plainly where visitors can see it, and never reuse their feature names or their look.
7. **Proof of work.** Show passing tests and screenshots at 1440px, 390px and in dark mode in every pull request.

## Voice

Plain, specific, a little dry. Numbers before adjectives. Never flatter and never scold. Examples are in `docs/PRODUCT.md`.

## How to work

The full working method is Part 1 of the playbook. In short:

- One step, one branch, one pull request. Give each step a fresh context where you can, and run independent steps in parallel.
- When a step asks for a plan, write the plan into the pull request, have the independent reviewer challenge it, explain it to the owner in plain words in your update, and carry on.
- Prove the step. Run its tests, attach screenshots at 1440px, 390px and in dark mode for anything a visitor can see, and say plainly what you could not verify.
- Before a merge, have a reviewer that did not write the code check the pull request. Fix what it finds.
- Merge once CI is green, the step's "done when" checks pass and the reviewer finds nothing blocking. Squash the merge, so `main` carries one commit per step. If you cannot merge, tell the owner which pull request to merge and carry on from that branch.
- After every merge, load the live site and confirm it works. If it is broken, revert first and fix second.
- After each step, post a short update to the owner: what changed for a visitor, the pull request, what you verified and how, what you could not verify, and anything you need from them. Keep working while you wait for answers.
- Keep the roadmap true. In your pull request, set your step to "in review" when you open it and to "merged" in the last commit before you merge. Tick any defect you closed. Merge `main` into your branch before that last commit, because steps that run in parallel all edit the roadmap and the decisions log.
- Add a line to the decisions log below for anything a later session would otherwise have to work out again.
- From step 2 onward, keep a sample report one click from the home page, built from the fixtures, so the owner can try every release on a phone.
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
- Never edit or reformat `docs/PLAYBOOK.md`, except to correct a copying error against the owner's original message. It is the owner's text, word for word.
- Ask the owner before any action you cannot undo.

## Run, test, deploy

**Install.** Node 22, at 22.22.2 or later (`.nvmrc` names the line, and `package.json` the version, which jsdom needs for the page tests), then `npm ci`. The site itself has no dependencies. Everything in `package.json` is for building and testing.

**Run.**

- `npm run dev` serves the site at http://localhost:8000/ with a stand-in for each site beside it: chess.com's API at `/mock-api` and Lichess at `/mock-lichess`. In this mode the page talks to the stand-ins and refuses to fetch from any other origin, so a cloud session cannot send chess.com or Lichess a request by accident.
- The stand-in for chess.com knows nine accounts and answers "not found" for any other name. Open one with `?u=<name>`:
  - `synthetic-player-300-games`, `synthetic-player-3000-games` and `synthetic-player-20000-games` are the fixtures.
  - `synthetic-no-games-yet`, `synthetic-two-months-fail`, `synthetic-archives-refused`, `synthetic-rate-limited-once` and `synthetic-connection-drops` fail in the ways chess.com can.
  - `synthetic-awkward-archive-1` is a small archive written by hand, full of games that are hard to read.
- The stand-in for Lichess knows seven accounts (`lichessPlayers` in `src/fixtures/dev-server.ts`) and answers "not found" for any other name. Open one with `?l=<name>`:
  - `synthetic-lichess-800-games` is a career of its own, and `synthetic-lichess-3000-games` is the 3,000-game fixture's career.
  - `synthetic-lichess-limited-once`, `synthetic-lichess-rate-limited`, `synthetic-lichess-stream-cut`, `synthetic-lichess-two-playing` and `synthetic-lichess-closed` behave in the ways Lichess can.
  - It sends games at Lichess's pace, 25 a second, so the 3,000-game career takes about two minutes. "Sign in with Lichess" works against it: it skips the consent page and sends the visitor straight back with a code.
- Up to four accounts make one report, in any mix: `?u=synthetic-player-300-games&l=synthetic-lichess-800-games`. A PGN file is read from the form ("Or read a PGN file"). Its report's address names it with `?p=`, which opens only in the browser that read the file.
- `?sample` opens the sample report, in development and on the live site. It is the 3,000-game fixture, written in the visitor's browser.
- `LIVE_API=1 npm run dev` points development at chess.com and Lichess themselves. Use it only in an ordinary browser on a personal machine, never on a cloud machine and never in CI. Only the value `1` does this. Any other value, an empty one included, leaves development on the stand-ins.
- `npm run build` writes the site to `dist/`, and `npm run preview` serves that build on port 8000. A build talks to chess.com and Lichess themselves, so on a cloud machine only its sample report and PGN files load.
- Stop `npm run dev` before `npm run e2e` or `npm run check` in the same checkout. The end-to-end tests start a development server of their own, and Vite 8 allows one per project ("Found another Vite dev process for this project").

What is in the fixtures, what is planted in them, and what each account of the two stand-ins does, is in [src/fixtures/README.md](src/fixtures/README.md).

**Test.** What each kind of test is for, and how to write one, is in [tests/README.md](tests/README.md).

| Command | What it runs |
|---|---|
| `npm run lint` | ESLint and Prettier. |
| `npm run typecheck` | TypeScript, as three projects: the tools and tests, the page, the workers. |
| `npm test` | Vitest: the unit tests and the characterisation tests. About a minute. |
| `npm run test:build` | Tests of what `npm run build` wrote into `dist/`. Build first. |
| `npm run e2e` | Builds, then runs Playwright: the build in Chromium, beside the page as it was before step 2, and development mode. Then it writes the pictures, as `npm run screenshots` does. About ten minutes: four for the tests, then the pictures. |
| `npm run check` | All of the above, in the order CI runs them. |
| `npm run screenshots` | Builds, then writes the before and after pictures for a pull request into `tests/screenshots/`, one at a time: 69 pictures in about six minutes. |
| `npm run audit:mutations` | Makes small deliberate mistakes in the analysis, one at a time, and lists any that no test notices. Over an hour on four cores. Not part of CI. The last result is in `tests/README.md`. |
| `npm run goldens` | Rewrites the golden files from the old code. Run it only when a fixture changes. |
| `npm run fixtures:pool` | Rebuilds the pool of legal games the fixtures are cut from. |

- No test talks to chess.com, to Lichess or to anything else outside the machine it runs on. The end-to-end tests answer for `api.chess.com` from the fixtures, and their browsers are started with a proxy address where nothing listens, so a request that slipped past would fail and not leave.
- `@playwright/test` is pinned to 1.63.0. A cloud session has browsers only in the place this version looks in, so do not run `playwright install` there. CI installs Firefox and WebKit too and runs the smoke tests in them.
- What a cloud session has in that place is not CI's Chromium. On 14 December 2026 it was a script that starts Chromium 158 with switches of the session's own, where CI downloads Chromium 153. The build CI downloads was on the same machine, at `/opt/pw-browsers/headless_shell_as_downloaded/chrome-headless-shell` (ask it with `--version`). `E2E_CHROMIUM=<that path> npm run e2e` runs the Chromium tests in it, started as Playwright starts its own. That is CI's build, though not CI's machine. Do it before you merge a change to how a page is loaded, drawn or pictured, and when a test fails on CI and passes for you. A run that includes the first smoke test writes down its browser, in that test's "browser:" line.
- Run the browser tests one run at a time, and leave a few seconds between two runs. They share two ports, and the second run's development server refuses to start while the first one's is still closing.
- A picture the browser could not take is taken again, once (`capture` in `tests/e2e/support/site.ts`), and a test may have two of its pictures taken again. On GitHub each is a warning on the run's own page, with the page's address and the state of the browser's GPU process. A green run can carry one, so look for it after every merge: the deploy section below has the commands. When you see one, read it, and write what it shows into the roadmap's open question about it. In `tests/e2e/` the linter refuses `.screenshot(` written outside `capture(...)`. `tests/README.md` has the account, under "A picture the browser could not take".
- The golden files in `tests/characterisation/golden/` are written from the old code only. Never write one from the new code.

**Screenshots in a pull request.** GitHub's API cannot attach an image, and the pictures are not kept in the repository (about 28 MB for a set). Run `npm run screenshots`, commit the pictures to the pull request's branch with `git add -f tests/screenshots`, link them in the pull request by that commit's hash (`https://raw.githubusercontent.com/Sheckyboy88/chess-insights/<hash>/tests/screenshots/<name>.png`), then delete them in the next commit. The squash merge leaves them out of `main`, and the links keep working because the pull request keeps its commits. CI also uploads its own set as an artifact on every run.

**Deploy.** GitHub Pages publishes what the workflow in `.github/workflows/ci.yml` builds. A merge to `main` is a deploy.

1. The `check` job runs lint, types, tests, the build and the end-to-end tests.
2. On `main`, the `deploy` job publishes `dist/`. It first asks GitHub whether Pages is set to publish from GitHub Actions, and refuses to deploy if it is not.
3. The `verify-live` job then loads the live site from GitHub's runner. It waits for the new commit's stamp (`version.json`), compares every file with the build byte for byte, waits until the address visitors use serves the new page and not a copy kept from before, opens the home page and checks that the worker that loads games has started, opens the sample report, and runs the engine on the sample. Its checks run in that order and stop at the first that fails. It refuses to pass unless the workflow has told it which commit and which files to expect. A cloud session cannot reach `github.io`, so this job is the check of the live site. Read its result with `gh api repos/Sheckyboy88/chess-insights/actions/runs?branch=main`.

After every merge, read the run's warnings too. A run that had to take a picture again is still green, so its conclusion does not show it:

- `gh api "repos/Sheckyboy88/chess-insights/actions/runs/<run>/jobs?filter=all"` lists the run's jobs with their ids. The `check` job is listed by its name, "Lint, types, tests, build, end-to-end". Without `?filter=all` only the last attempt is listed, and a first attempt that failed has warnings of its own.
- `gh api repos/Sheckyboy88/chess-insights/check-runs/<job id>/annotations` lists that job's warnings. "A picture was taken again" is the one to act on: see the test notes above.

If the `check` job fails on `main`, nothing is published and the live site stays as it was. Find out why before anything else. A failed job may be run again once (`gh api -X POST repos/Sheckyboy88/chess-insights/actions/runs/<run>/rerun-failed-jobs`), and the deploy and the live check that were skipped run after it. A second run that passes has published the site and has explained nothing: the cause still has to be looked for, and what is learned written down. The first run of `main` after step 2 failed this way, and the roadmap keeps its cause as an open question.

If a deploy breaks the site, revert the pull request on `main`: the push publishes the code as it was before. The one exception is step 2 itself. Reverting step 2 would remove the workflow, and nothing would publish. The way back to the page as it was before step 2 is the workflow's manual run: Actions → CI → Run workflow → branch `main` → publish `page-before-step-2`. It publishes `tests/legacy/index.html` and the engine. It starts at once, and cancels a run of `main` that is still going. The old page then stays only until the next push to `main`, which publishes `main` again, so merge nothing but the fix until the fix is in.

Running an earlier run of `main` again ("Re-run all jobs" on a commit that is no longer the newest) publishes that earlier commit. Do it only to go back on purpose.

Never set the Pages source back to "Deploy from a branch". The repository root is source code now, and Pages would serve it as the site. Pages serves only `dist/`, so documents in the repository are no longer on the live site.

## Architecture today

As built by step 3. Rewrite this section when the layout changes.

A static site: Vite 8 and TypeScript 6 (strict), built to `dist/`, with no server and no runtime dependencies. The analysis, the loading and the interface are separate, and each takes its surroundings (network, clock, storage, document) as arguments, so each runs in a test without a browser. Where games come from, what chess.com and Lichess ask of a client, how the site keeps to it, and what the browser keeps, are in [docs/DATA.md](docs/DATA.md).

| Where | What it holds |
|---|---|
| `index.html` | The page: Vite's entry. It has three blanks (`%SITE_NAME%`, `%HERO_BOARD%`, `%BOOT_SCRIPT%`) that `tools/page.ts` fills in at build time. |
| `src/config/site.ts` | The name, in one place. A test fails if it is written anywhere else under `src/` or in `index.html`. |
| `src/core/` | Reading games, and the analysis. Pure functions: no DOM, no network, no clock, no randomness (the linter refuses them here). `record.ts` turns a game from any of the three sources into the compact record the report reads and the detail kept beside it, with `parse.ts` and `pgn.ts` for chess.com's archive, `pgn-file.ts` for an uploaded file, read in pieces, and `chess.ts` for the rules of chess, SAN, UCI and chess.com's move code. `username.ts` reads what a visitor typed, `collect.ts` puts months together with no game twice, `openings.ts` names openings, `sessions.ts` numbers sittings, `stats.ts` and `agg.ts` aggregate, `findings.ts` writes the sentences, `filters.ts` applies the filter bar, `engine-math.ts` supports the engine check, `format.ts` writes numbers, clocks and dates, and `timecontrol.ts` reads chess.com's time controls. `types.ts` and `lichess-types.ts` hold shapes only. |
| `src/data/` | Getting and keeping games. `client.ts` sends every request: one at a time to each site, in every tab of the browser, the tabs taking turns, with the waits and the kinds of failure `docs/DATA.md` sets out. The turn is the gate: a tab is given no turn at a site that any tab has paused or that is quiet after a 429. `breaker.ts` pauses a site that refused, went on saying to slow down or asked for a long wait, or stopped answering. `store.ts` is the IndexedDB database with its migrations, and a stand-in in memory when the browser keeps nothing. `chesscom.ts`, `lichess.ts` and `pgn-upload.ts` are the three sources, and `source.ts` is what they share. `months.ts` decides which months to ask for and which are finished. `accounts.ts` is a career: up to four accounts, and how an address names them. `protocol.ts` is the messages between the page and the worker. |
| `src/worker/` | `host.ts` is the worker's side of the protocol: it holds the career, brings each account up to date, works out the numbers and writes the report's HTML. `words.ts` writes the line above the report. `loader.worker.ts` runs the host against chess.com, Lichess and IndexedDB, or against the stand-ins in development. `sites.ts` says where it asks each site, and in development refuses every origin but the worker's own. `sample.worker.ts` runs it against a career written on the spot, for the sample report. `connect.ts` is the page's end of a worker: it starts one, holds messages until it is ready, takes back a lookup that is stopped while it waits, tells the page when the worker has failed, and starts another the next time something is asked of it (a message that only stops the worker starts none). |
| `src/ui/` | The interface. `app.ts` holds the state and the event handlers: it puts the worker's HTML in place, keeps the line above the report, draws the rating chart, runs the engine, and looks after the address, the recent list (`recent.ts`) and the Lichess sign-in (`sign-in.ts`). The other files are pure builders of HTML (`report-html.ts`, `engine-html.ts`, `filters-html.ts`, `who-html.ts`, `status-html.ts`, `sample-html.ts`, `hero-board.ts`) and geometry (`rating-chart.ts`). The worker runs the report's three (`report-html.ts`, `filters-html.ts`, `who-html.ts`), the build runs `hero-board.ts`, and the page runs the rest. `first-paint.ts` is what the page does at once when a lookup starts, and what holds the page (the form, the recent reports and "Cancel") until the app is there to take it. |
| `src/engine/engine.ts` | Stockfish in a Web Worker, spoken to in UCI. |
| `src/boot.ts` | One call that the build writes into the page itself (`boot` in `first-paint.ts`). It holds the page, so that what a visitor asks of it before the script arrives is kept, and it opens a shared link in its loading state at once. |
| `src/main.ts` | Start-up: connects the page to its workers and the engine, and starts the app. |
| `src/fixtures/` | The generator of synthetic careers, the three standard fixtures, the stand-ins for chess.com (`mock-api.ts`) and Lichess (`mock-lichess.ts`), the accounts the development server gives them (`dev-server.ts`), and the sample report's data. See its README. |
| `src/styles.css`, `src/fonts.css`, `src/fonts/` | The stylesheet as the old page had it, with step 3's rules at the end, and Inter and Space Grotesk served by the site itself. |
| `public/` | Copied into the build as it is: the Stockfish 18 lite build with its GPLv3 licence, and the font licences. |
| `tests/` | See `tests/README.md`. `tests/legacy/index.html` is the page as it was before step 2, frozen byte for byte. |
| `tools/` | `page.ts` (fills the page's blanks), `dev-api.ts` (whether a build or a development server asks the two sites or their stand-ins), `static-server.ts` (serves the build and the frozen page to the end-to-end tests), `build-pool.ts` (plays out the pool of legal games), `mutation-audit.ts`. |

How a report is made:

1. The visitor submits a username on chess.com or Lichess, reads a PGN file, presses a recent report, or opens a link to one. An address names up to four accounts: `?u=` a chess.com username, `?l=` a Lichess username and `?p=` a file this browser has read. `app.ts` writes the career into the address, shows the loading state and sends `open` to the loader worker, with the visitor's clock and the filters. A file is sent to the worker first (`file`), read there twice in pieces of a megabyte, and kept by month like an account, each month once its last game has been read, under 16 hexadecimal digits that name it. Then it is opened.
2. In the worker, `host.ts` first reads what the store holds of each account and, when that has games, draws the report at once, so a returning visitor sees it before any site is asked anything.
3. Then each account is brought up to date, newest month first, all of them in parallel. `chesscom.ts` asks for the profile, the list of months and each month the store does not hold as finished. `lichess.ts` asks for the profile and then the games of the missing months, as one stream on most visits. Every request goes through `client.ts`, which sends one request at a time to each site, across all the browser's tabs, so two accounts on one site take turns and two sites are asked side by side. Tabs wait in line for a site, and a long Lichess stream gives its turn up between two months to a tab that waits. An account brought up to date in the last five minutes, in the same tab, is not asked again unless the visitor presses "Try now".
4. Each month is kept in the store, with the details of its games, before the report hears of it. The report is drawn after the first month and again at most every 2 seconds while more arrive, with its numbers but without findings: the headline says "Findings come once every game is in." The line above the report (`words.ts`) says how far each account has got, what it is waiting for, and what went wrong. The worker writes the HTML, and the page puts it in place and draws the rating chart at the width it has.
5. When loading ends, whether every game is in or not, the report is drawn in full: the headline, the tiles, up to six more findings and the eight cards (rating, colour, endings, clock, openings, length, sessions, engine). A report that stopped short says how many months are missing. A career on more than one site draws the rating of the site with the most games in the time class shown, and says so.
6. The engine check asks the worker for the moves of the newest 5, 10 or 20 losses that pass the filters. The worker reads them from the store and replays them (`replayTcn` in `chess.ts`), so no month is downloaded again, and `engine.ts` evaluates each position at `go depth 12 movetime 400`. The worker answers only for its newest lookup. The check writes only into the card it was started in, and stops once that card is drawn again or another lookup takes its report's place, saying so in a card still on the page. Two checks take turns with the engine.

The sample report (`?sample`) goes through the same code. Its worker stands in for `fetch` with the 3,000-game fixture, moved forward in whole weeks so that it ends within a week of the visit, and serves it to the ordinary chess.com source. It sends no request, keeps the games in memory for one lookup only, and is never added to the recent list.

The page arrives as five files (the page, its stylesheet, its script and two workers), and a visitor can have some without the others. When one does not arrive:

- A worker that does not arrive, or stops on an error, ends the lookup that was waiting for it. The page says "Couldn't load games." with the browser's own words, or with "Part of this page didn't download. Try again, or reload the page." when the worker's file did not arrive, and offers "Try again", which asks for the same report again or reads the same file again. The next message to that worker starts a new one (`connect.ts`). A worker that is only slow to arrive is waited for. "Cancel" pressed meanwhile says "Stopped" at once, and the lookup is taken back before the worker hears of it, so no site is asked anything. A worker that fails after its lookup has ended is not mentioned, and the one the next message starts in its place has no report: the roadmap lists what that costs.
- Until the script starts, the lines in the page hold what a visitor can press: the form, the recent reports and "Cancel". A report asked for then is shown as being looked up, and is opened when the script takes the page. "Cancel" says "Stopped", and the script then looks nothing up, whatever the address asks for. If the page finishes loading and the script has not started, the page says "This page didn't finish loading" and offers a link that loads it again, at the report that was asked for if one was (`first-paint.ts`). A PGN file chosen in that time is not held: the roadmap lists it.
- A stylesheet that does not arrive leaves the page plain and working. Nothing says so, and no test holds it (seen in Chromium on 14 December 2026).
- Anything a worker sends about a lookup that a newer one has replaced is dropped, whichever worker sends it (`onMessage` in `app.ts`).

What the browser keeps. Every key and value is in `docs/DATA.md`, under "The database".

- IndexedDB database `chess-insights-2`, made and upgraded by the migrations in `src/data/store.ts`: every month of every account looked up, with the details of its games, each account's profile and list of months, each site's pause, and each site's turn: the lease that lets one tab at a time ask it, the line of tabs waiting for it, and the quiet after a 429. Where the database cannot be used, all of it lives in memory while the page is open.
- In `localStorage`, the last eight reports under `ci-careers`, five of them shown. When an account is in none of the eight, its games are deleted. Under `ci-gone`, the workers of pages that closed in the last 15 seconds. In `sessionStorage`, while a Lichess sign-in needs them, `ci-lichess-pkce` and `ci-lichess-token`.
- In the address, `?u=`, `?l=` and `?p=`, or `?sample`. The filters are not in the address.
- What the page from before step 3 kept, the database `chess-insights` and the list `ci-users`, is never written to or deleted. `ci-users` is read once, to begin `ci-careers`.

Where the page sends requests:

- `api.chess.com`: the profile, the list of monthly archives, and each month.
- `lichess.org`: the profile and the export of a player's games, and, for a visitor who signs in, `/api/token` to exchange the sign-in's code for a token and to give the token back. A visitor who chooses to sign in is sent to `lichess.org/oauth` and back.
- The player's picture, at the address their chess.com profile gives, which is chess.com's image host, with no referrer.
- The site's own server: a `HEAD` request for the worker's own address after a site has given no answer at all, to tell an offline browser from a silent site.

Nothing else. The fonts and the engine come from the site itself. Every request to either site goes through `client.ts`, with no referrer and no cookies. A test of the build counts the calls to `fetch` in each script (one, in the loader worker), and the end-to-end tests refuse and record every request for another machine.

Build settings that are there on purpose (`vite.config.ts`, which also serves the two stand-ins in development):

- Relative addresses, so the site works under `/chess-insights/` and anywhere else.
- A JavaScript target of ES2018, and `tsconfig.app.json` and `tsconfig.worker.json` name the ES2018 library, so the compiler refuses a newer built-in. The site is built to run where the old page ran (Chrome 66, Firefox 69, Safari 13.1), and a test of the build looks in every script for syntax and browser functions newer than those.
- The stylesheet is shipped as written. Vite's CSS minifier rewrites `(max-width:820px)` into a syntax that Safari before 16.4 ignores.
- The scripts are made smaller but their names are kept. The page shows an error's own words in a few places (a lookup or a worker that throws, a file that cannot be read, an engine check that fails), and those words can name a variable. The names also keep a stack trace readable.
- The workers are classic scripts in the build, because module workers need Safari 15 and Firefox 114. In development they are module workers, because the development server serves a worker as separate modules.
- The stand-ins' addresses are written into the scripts only in development (`tools/dev-api.ts`). A build asks chess.com and Lichess themselves.
- `version.json` carries the commit a build was made from. The live check waits for it.

The browser support, and the findings with their thresholds, are still the old page's: step 4 rewrites the findings. Step 3 rebuilt how games are loaded, kept and drawn, added Lichess, PGN files and careers, and moved the analysis into the worker. Where the page now differs from the old one, on purpose, is listed in `tests/README.md` under "Deliberate differences".

## Decisions log

Oldest first. One line each: date, decision, reason, who decided.

- 2026-12-13. The direction is set: the career retrospective for online chess players, the promise, and the seven rules above. Whole histories and never one game at a time, because single-game review already belongs to chess.com and Lichess. Several free dashboards already claim "whole history", so we win on proof, career and comparison. (Owner.)
- 2026-12-13. The working title stays "Chess Insights", held in one place in the code. (Owner. Stands until decision A.)
- 2026-12-13. Development and CI run on fixtures and a mock API. chess.com refuses game archives to cloud machines and we do not work around that. (Owner.)
- 2026-12-13. Visitors' game data stays in their browser. (Owner. Stands until decision D.)
- 2026-12-13. `docs/PLAYBOOK.md` holds Parts 1 and 2 of the run-book word for word, and the third part stays out of this public repository. (Owner.) To keep it word for word, nobody edits or reformats it afterwards, except to correct a copying error. (Step 1.)
- 2026-12-13. Documents follow the owner's British spelling. Site copy keeps the American spelling it has today (analyze, color, and "Defense" as chess.com spells opening names). (Step 1 default. The owner can overrule it.)
- 2026-12-13. Steps are squash-merged, so `main` carries one commit per step and undoing a broken step is one revert. (Step 1 default. The owner can overrule it.)
- 2026-12-13. A pull request that changes nothing a visitor can see says so and shows that the site's files are unchanged, in place of screenshots. Tests still run once they exist. This reads rule 7 together with item 3 of the working method, which asks for screenshots "for anything a visitor can see". (Step 1 default. The owner can overrule it.)
- 2026-12-13. The site is a Vite and TypeScript project built to `dist/`, and GitHub Pages publishes what GitHub Actions builds. The Pages source must never go back to a branch, because the repository root is now source code. (Step 2. The owner switched the source on 13 December 2026.)
- 2026-12-13. The page as it was before step 2 stays in the repository, frozen byte for byte, at `tests/legacy/index.html`, with its SHA-256 pinned in a test. It is what the tests compare the new code with, and what the workflow can publish if step 2 itself has to be undone. (Step 2.)
- 2026-12-13. Step 2 changed the structure and nothing a visitor sees, except what is listed under "Deliberate differences" in `tests/README.md`. Defects of the old page that turned up on the way were kept as they are and listed in the roadmap. (Step 2, as its brief asks.)
- 2026-12-13. Golden files are written from the old code only (`npm run goldens`), so a change to the new code cannot rewrite them to its own numbers. (Step 2.)
- 2026-12-13. When a later step changes behaviour on purpose, it retires or narrows the tests that compare that behaviour with the old page, in the same pull request, and says there which and why. That is the step doing its work. Removing a test to get a green build stays forbidden. (Step 2 default. The owner can overrule it.)
- 2026-12-13. The fonts are served by the site, and the engine no longer falls back to unpkg.com. With both, the page asks nothing of any host but its own and chess.com's, which is what its privacy sentence is about. (One loose end: the avatar comes from the address in the player's chess.com profile, which is chess.com's image host and not its API. The roadmap lists it.) The engine's own copy gets 135 seconds to load, which is what the two attempts had between them. Opening the page from a file on disk is no longer supported. (Step 2, closing the "privacy claim" defect.)
- 2026-12-13. The build keeps the names in its scripts, ships the stylesheet unminified, targets ES2018 and uses classic workers. Each keeps the page behaving, and running, exactly where it did before. The reasons are beside each setting in `vite.config.ts`. (Step 2.)
- 2026-12-13. Tool versions are pinned exactly. TypeScript stays on 6.0 until `typescript-eslint` supports 7. `@playwright/test` stays on 1.63.0, the version a cloud session already has browsers in place for. (Step 2. The Chromium in that place turned out not to be CI's build: see 14 December.)
- 2026-12-13. In a fixture, a player has a hidden strength, opponents are matched to the rating the archive shows, and each result is drawn from a stated probability before the game's ending is chosen. The truth is kept beside every game, so an analysis can be tested against what was really planted. (Step 2.)
- 2026-12-13. The sample report is the 3,000-game fixture under the name "Sample Player", moved in whole weeks so that it ends within a week of the visit, and labelled as synthetic above the report and while it builds. The line that offers it shows on the home page only, so every other page looks as it did. (The owner asked for a sample one click from the home page. Step 2 chose the details.)
- 2026-12-13. Screenshots are not kept in the repository. A pull request shows them from a commit on its own branch that is deleted before the merge. (Step 2 default. The owner can overrule it.)
- 2026-12-14. A part of the page that fails to arrive is said, where the page would otherwise wait for it for ever. A worker that fails ends its lookup with a sentence and "Try again". A few lines in the page hold what a visitor can press (the form, the recent names, "Cancel") until the script takes it, and say so if it never does. The old page was one file and had no such state, so beside the sample report these are the only new things a visitor can meet. A part that is only slow is still waited for. (Step 2, after its reviewers showed a page that waited for ever. The owner can overrule the wording.)
- 2026-12-14. "Cancel" pressed before the script arrives is kept, and the script then looks nothing up. Left alone, the button did nothing and the lookup the visitor had stopped was sent to chess.com all the same, which rule 2 forbids. (Step 2, from its last review.)
- 2026-12-14. An answer about a lookup that has been replaced is acted on as it comes when it is from the same worker, and dropped when it is from the other worker. The first keeps a defect of the old page for step 3, which rebuilds loading: a replaced lookup went on writing to the page as it wound down. The second is new, because the old page was one script and could not be sent such an answer. (Step 2.)
- 2026-12-14. The check of the live site fails unless it is told which commit and which files to expect, runs its checks in order and stops at the first that fails. A check that can pass without checking is worse than none. (Step 2.)
- 2026-12-14. A figure about a fixture that is written in a document is worked out again by a test (`tests/unit/fixtures/document.test.ts`). Several statements in the first version of `src/fixtures/README.md` were wrong and no test noticed. (Step 2.)
- 2026-12-14. The audit of the analysis's tests made 784 deliberate mistakes. The 27 that no test notices are written down in `tests/README.md`, each with the reason no test can. A later audit starts from that list. (Step 2.)
- 2026-12-14. The screenshots run waits for the comparisons to finish, and `npm run screenshots` takes its pictures one at a time. Stockfish is given 400 ms for a position, and gives the same answer twice only when it has a processor to itself. (Step 2.)
- 2026-12-14. Development talks to chess.com only when `LIVE_API` is exactly `1`, and in every other case its worker refuses to fetch from another origin. A setting that a typing mistake could switch on would one day send requests from a cloud machine. (Step 2.)
- 2026-12-14. A picture the browser could not take is taken again, once, a quarter of a second later, and a test may have two of its pictures taken again. Each is put on the record with what may explain it. In the first run of `main` after step 2, Chromium answered one screenshot command with "Unable to capture screenshot", after the two pages had been read and found the same, and the deploy waited for a second run. What is compared, and how exactly, is unchanged, a test still runs once, a picture refused twice still fails, and no other failure is tried again. What brought that one refusal about is not known, and the roadmap keeps the question open. (Step 2's follow-up, after one occurrence. The owner can overrule it.)
- 2026-12-14. When the `check` job fails on `main`, the failed job may be run again once, and the cause is looked for all the same. The live site is waiting for that run, and a second failure would be evidence too. (Step 2's follow-up default. The owner can overrule it.)
- 2026-12-14. A run of the end-to-end tests writes down its browser, and `E2E_CHROMIUM` names the Chromium to run them in. A cloud session's Chromium turned out to be a newer build than the one CI downloads, so a green run in a session had not been a run in CI's browser. (Step 2's follow-up.)
- 2026-12-17. Games are kept in a new IndexedDB database, `chess-insights-2`, whose versions are the numbered migrations in `src/data/store.ts`. Every value carries a format number and is checked when it is read. The database from before step 3, `chess-insights`, is never opened, migrated or deleted: the page from before step 3 can then be put back and still find what it wrote, and the old records hold too little of a game for the engine check anyway. The cost is that a returning visitor's history is downloaded once more, and the old months stay in their browser until they clear the site's data. (Step 3 default. The owner can overrule it.)
- 2026-12-17. Each site is asked one request at a time, across every tab of the browser, and the two sites are asked side by side. The tabs share a lease in IndexedDB: it lasts 15 seconds, is renewed every 5 while a request runs and given back when it ends, and a tab that waits tries for it once a second. A page that closes or reloads writes its worker under `ci-gone` in localStorage, and the other pages free that worker's lease at once. Both sites ask for one request at a time, and a 429 told to one tab is meant for the whole browser. A tab keeps its turn while it looks in the store again, asks and keeps what it was given (`Client.hold`), so two tabs that load one account ask for each finished month once between them. (Step 3 default. The owner can overrule it.)
- 2026-12-17. The circuit breaker pauses a site for every account and every tab: an hour after a refusal (any 403, the block included), 10 minutes after 429s that outlast every wait, 5 minutes after two failed months in a row or any other trouble, and not at all when the browser seems to be offline. The pause is kept in IndexedDB, so a reload keeps to it, and "Try now" is the one way past it. chess.com does not say how long its block lasts. (Step 3 default. The owner can overrule it.)
- 2026-12-17. Every request to chess.com is made with `cache: 'no-cache'`, so that the browser revalidates the copy it holds. No `If-None-Match` is set by hand, because that header would bring a CORS preflight that chess.com may not answer. A finished month is asked for that way too: asked with `'default'`, the browser could hand back a copy taken while the month was still being played, and it would be kept for good. A finished month, once kept, is never asked for again. (Step 3, as its brief asks, until a real browser shows that the header works.)
- 2026-12-17. A month chess.com answers 410 is kept as finished, with no games and marked `gone`, whatever its date, and the report says chess.com no longer has it. chess.com's documentation says such an address will never have data, and asks clients not to ask for it again. A 404 for a month stays a failure. (Step 3.)
- 2026-12-17. After a 429, Lichess is never asked again within its minute, whatever its `Retry-After` says, and no `since` or `until` earlier than 1356998400070, the earliest time its export takes, is sent: for an account opened before 2013 the `since` is left out and the stream is let go at the first game older than the months asked for. (Step 3, from Lichess's documentation.)
- 2026-12-17. When a month gets no answer at all and the site's own server does not answer either, the browser is offline: the download ends at once, nothing is paused and no month is counted as failed. A Lichess token that Lichess answers 401 is dropped, the visitor is told the sign-in has ended, and the games go on loading without it. (Step 3.)
- 2026-12-17. A report is a career of one to four accounts: chess.com usernames, Lichess usernames and PGN files, in any mix. The address names them with `u` for chess.com, as before, `l` for Lichess and `p` for a file, so a link from before step 3 opens what it opened then. A file is named by 16 hexadecimal digits made from its bytes and size, and its games never leave the browser. (Step 3 default. The owner can overrule it.)
- 2026-12-17. The worker that loads games also keeps them, works out the numbers and writes the report's HTML. The page puts that HTML in place, draws the rating chart and runs the engine. A long career is then worked out without holding the page up, which the brief's limit of 100 ms on the page's thread asks for. (Step 3.)
- 2026-12-17. Anything a worker sends about a lookup that a newer one has replaced is dropped, whichever worker sends it. That ends the habit of the old page that the decision of 14 December kept for step 3. (Step 3.)
- 2026-12-17. While games arrive, the report is drawn after the first month and again at most every 2 seconds, with its numbers but none of the sentences that draw conclusions: the headline says "Findings come once every game is in", and each card's title says what it shows. A conclusion drawn from part of a career could turn round when the rest arrives. A report that was stopped, or whose site is in trouble, is final: it gives the findings for what has loaded, and says what is missing. (Step 3 default. The owner can overrule it. The roadmap asks step 4 whether a career with months missing should have findings at all.)
- 2026-12-17. The recent list is of reports, kept under `ci-careers` in localStorage: the last eight, five of them shown. The list of usernames from before step 3, `ci-users`, is read once to begin it and is never written to or deleted, so that the page from before step 3, put back, still finds it. (Step 3 default. The owner can overrule it.)
- 2026-12-17. "Sign in with Lichess" is offered while a Lichess account loads without it, because Lichess sends players their own games faster: 60 a second, where a visitor who has not signed in gets 25. It is OAuth with PKCE and no scope. The secret and the token are kept in the tab's sessionStorage, the token is sent to Lichess only, and it is given back when the download is complete. A tab closed before then leaves the token valid at Lichess until it expires, which Lichess says to expect after a year. (Step 3 default. The owner can overrule it.)
- 2026-12-17. A career on more than one site draws one site's rating: the site with the most games in the time class shown, and the rating card and the rating's finding name it. Each site rates on a scale of its own, so two sites' ratings are never drawn as one line. (Step 3 default. The owner can overrule it.)
- 2026-12-17. The tests that compare the page with the old one compare only once both have settled, and leave out by name what step 3 changed on purpose (`tests/support/twin.ts`). While games arrive the two pages are meant to differ. (Step 3, as the decision of 13 December asks of a step that changes behaviour.)
- 2026-12-17. The rest of what step 3 chose where the two sites' documentation is silent is in `docs/DATA.md`, under "Decisions taken where the documentation is silent", each with its reason: the waits, when a month is finished, how Lichess's months are made, the five minutes in which a tab does not ask again for an account it has just brought up to date, no contact details in a user agent, and the moves kept in chess.com's move code but written from the PGN, so that castling in a daily game is written as the king's move of two squares. (Step 3 default. The owner can overrule any of them.)
- 2026-12-17. `LIVE_API=1` points development at both chess.com and Lichess, and every other value leaves it on both stand-ins. The loader worker names a site by where that site is asked, so a build carries no address of a stand-in. (Step 3, extending the decision of 14 December.)
- 2026-12-17. The weight of a first visit is held in two parts. What draws the page (the page, its stylesheet and its script) stays under the 26 KB compressed that the old page was in one file. With the loader worker, which the page starts at once and which now holds the analysis, the rules of chess, the store, Lichess and PGN files, it stays under 64 KB, where the four came to under 32 KB before step 3. The sample's worker stays under 250 KB. (Step 3 default. The owner can overrule it.)
- 2026-12-17. The owner answered decision A, the name. The step that renames the site carries it out in `src/config/site.ts`, and until then the working title stays. (Owner.)
- 2026-12-17. Tabs take turns at a site: a tab that waits keeps a place in a line kept beside the lease (`line|<host>`), looks again five times a second, and the turn goes to the tab that has waited longest. A Lichess stream gives the turn up between two months when another tab waits, once the turn has been renewed. A renewal that finds another tab holding the lease loses the turn, and the request on its way is made again at the next. A lease or a place that ends later than one this tab would write is not believed. Before this, a second tab waited for the whole of the first's download. (Step 3, from its review.)
- 2026-12-17. The turn is the gate. A source writes its pause while it still holds the turn, and a tab given the turn reads the pause first, so a pause reaches a lookup already running in another tab. After every 429 the site is quiet for every tab (`quiet|<host>`) for as long as the request waits, and after the last for the policy's least, Lichess's minute, which "Try now" keeps too. The Lichess sign-in's token requests go ahead during a pause, which is about the games, and keep the quiet. (Step 3, from its review.)
- 2026-12-17. A `Retry-After` of more than five minutes is not waited out: the download ends ("later") and the site is paused for as long as it asked, at least 10 minutes and an hour at most (`PAUSE_CAP`), the pause after a refusal. A `Retry-After` given as an HTTP date is read by the clock. (Step 3, from its review. The owner can overrule the cap.)
- 2026-12-17. A chess.com month answered without a list of games is a failed month, asked for again next time, where step 3 had kept it as a finished month with no games. A status that is not ok and not a 403, 404, 410, 429 or 5xx is an error: not tried again, and named with its status ("chess.com answered with an error"). (Step 3, from its review.)
- 2026-12-17. The line above the report says how much of a pause is left, not the whole pause, and names only the sites it is asking: "Looking in this browser first…" before any site is asked, and "Waiting for a turn to ask chess.com…" while another tab has the site or it is quiet. (Step 3, from its review.)
- 2026-12-17. A PGN file's second reading keeps each month once its last game has been read, the newest last, counting from the first reading, so a reading holds a month or two of games and not the file: 1.4 MB where it held 44 MB for the 3,000-game fixture, and under 8 MB where it held 314 MB for the 20,000 (Node 22). A file whose months are mixed from end to end holds more, at worst its player's games: 133 MB for 79,000 games in 199 MB. So the limit stays at 200 MB. A reading that is stopped takes away what it kept of a file that is new, and leaves a file kept before as it was. (Step 3, from its review.)
- 2026-12-17. A game of more than 12,000 plies cannot be read, a comment is held to its first 64 KB and its clock is read from there, and text that is no game's is passed over: a file of none has no games, and a line of notes is not someone else's game. No game then makes the reader hold more than about half a megabyte. (Step 3, from its review.)
- 2026-12-17. A rating from a file or from Lichess is held to four digits, and its change to four, and anything else is no rating. The rating chart's scale steps by 1, 2, 2.5 or 5 times a power of ten, so it draws no more than eight lines across whatever it is given, and nothing for ratings that are not numbers. chess.com's fixtures are drawn as before. (Step 3, from its review.)
- 2026-12-17. Games of no kind, as in a file from over the board, are named by none ("rating now", "Your rating"), and the clock card says daily games have no clock only when the time control it reads is a daily one, or when there is none and every game is a daily game. The words change, and no finding does. (Step 3, from its review.)
- 2026-12-17. While games arrive, the peak tile and the chart's label say "peak so far", because the newest months come first. A final report, whole or stopped, says "peak", as its findings do. (Step 3, from its review.)
- 2026-12-17. An engine check belongs to the report it was started on and to the card it was started in. The worker gives the moves of losses only for its newest lookup, and for any other says "The report changed before the check finished." The page writes a check's progress and its result only into that card, and only while the check's lookup is the newest. Once either stops being so the check asks nothing more, and a card still on the page says it stopped, so no card waits for ever. A second check waits for the engine to answer the first one's last position, because the engine answers whoever asked last. Before, a check painted its result into whatever card was on the page, and two checks shared the engine's answers. (Step 3, from its review.)
- 2026-12-17. Where the worker that loads games asks each site, and the fence that keeps development on the stand-ins, are in `src/worker/sites.ts`, where a test calls them as the worker does. The fence is up when either stand-in is in place, where it was keyed to chess.com's alone. (Step 3, from its review.)
