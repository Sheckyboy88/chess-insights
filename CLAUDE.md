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

"Chess Insights" is a working title. The owner will choose the name (decision A in the playbook). Hold the name in one place in the code, so that one edit changes it everywhere.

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
- Never remove the statement, where visitors can see it, that the site is not affiliated with chess.com or Lichess. (Today it names only chess.com. See the roadmap.)
- Never edit or reformat `docs/PLAYBOOK.md`, except to correct a copying error against the owner's original message. It is the owner's text, word for word.
- Ask the owner before any action you cannot undo.

## Run, test, deploy

**Install.** Node 22, at 22.22.2 or later (`.nvmrc` names the line, and `package.json` the version, which jsdom needs for the page tests), then `npm ci`. The site itself has no dependencies. Everything in `package.json` is for building and testing.

**Run.**

- `npm run dev` serves the site at http://localhost:8000/ with a stand-in for chess.com's API beside it at `/mock-api`. In this mode the page talks to the stand-in and refuses to fetch from any other origin, so a cloud session cannot send chess.com a request by accident.
- The stand-in knows nine accounts and answers "not found" for any other name. Open one with `?u=<name>`:
  - `synthetic-player-300-games`, `synthetic-player-3000-games` and `synthetic-player-20000-games` are the fixtures.
  - `synthetic-no-games-yet`, `synthetic-two-months-fail`, `synthetic-archives-refused`, `synthetic-rate-limited-once` and `synthetic-connection-drops` fail in the ways chess.com can.
  - `synthetic-awkward-archive-1` is a small archive written by hand, full of games that are hard to read.
- `?sample` opens the sample report, in development and on the live site. It is the 3,000-game fixture, written in the visitor's browser.
- `LIVE_API=1 npm run dev` points development at chess.com itself. Use it only in an ordinary browser on a personal machine, never on a cloud machine and never in CI. Only the value `1` does this. Any other value, an empty one included, leaves development on the stand-in.
- `npm run build` writes the site to `dist/`, and `npm run preview` serves that build on port 8000. A build talks to chess.com, so on a cloud machine only its sample report loads.
- Stop `npm run dev` before `npm run e2e` or `npm run check` in the same checkout. The end-to-end tests start a development server of their own, and Vite 8 allows one per project ("Found another Vite dev process for this project").

What is in the fixtures, and what is planted in them, is in [src/fixtures/README.md](src/fixtures/README.md).

**Test.** What each kind of test is for, and how to write one, is in [tests/README.md](tests/README.md).

| Command | What it runs |
|---|---|
| `npm run lint` | ESLint and Prettier. |
| `npm run typecheck` | TypeScript, as three projects: the tools and tests, the page, the workers. |
| `npm test` | Vitest: the unit tests and the characterisation tests. About a minute. |
| `npm run test:build` | Tests of what `npm run build` wrote into `dist/`. Build first. |
| `npm run e2e` | Builds, then runs Playwright: the build in Chromium, beside the page as it was before step 2, and development mode. Then it writes the pictures, as `npm run screenshots` does. About four minutes. |
| `npm run check` | All of the above, in the order CI runs them. |
| `npm run screenshots` | Builds, then writes the before and after pictures for a pull request into `tests/screenshots/`, one at a time: 51 pictures in about four minutes. |
| `npm run audit:mutations` | Makes small deliberate mistakes in the analysis, one at a time, and lists any that no test notices. Over an hour on four cores. Not part of CI. The last result is in `tests/README.md`. |
| `npm run goldens` | Rewrites the golden files from the old code. Run it only when a fixture changes. |
| `npm run fixtures:pool` | Rebuilds the pool of legal games the fixtures are cut from. |

- No test talks to chess.com or to anything else outside the machine it runs on. The end-to-end tests answer for `api.chess.com` from the fixtures, and their browsers are started with a proxy address where nothing listens, so a request that slipped past would fail and not leave.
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

As built by step 2, with the career section added on 17 December 2026. Rewrite this section when the layout changes.

A static site: Vite 8 and TypeScript 6 (strict), built to `dist/`, with no server and no runtime dependencies. The analysis, the loading and the interface are separate, and each takes its surroundings (network, clock, storage, document) as arguments, so each runs in a test without a browser.

| Where | What it holds |
|---|---|
| `index.html` | The page: Vite's entry. It has three blanks (`%SITE_NAME%`, `%HERO_BOARD%`, `%BOOT_SCRIPT%`) that `tools/page.ts` fills in at build time. |
| `src/config/site.ts` | The name, in one place. A test fails if it is written anywhere else under `src/` or in `index.html`. |
| `src/config/payments.ts` | How a visitor pays for the full career, in one place. Payments are off (`provider: 'none'`) until decision E. |
| `src/core/` | The analysis. Pure functions: no DOM, no network, no clock, no randomness (the linter refuses them here). `parse.ts` and `pgn.ts` turn one archive game into a compact record, `openings.ts` names openings, `sessions.ts` numbers sittings, `stats.ts` aggregates, `findings.ts` writes the sentences, `filters.ts` applies the filter bar, `engine-math.ts` supports the engine check, `records.ts` works out the career's records and counts in the visitor's time zone. |
| `src/data/` | Getting games. `api.ts` asks for JSON with retries, `cache.ts` is the IndexedDB cache, `months.ts` decides which months to fetch and which may be cached, `loader.ts` loads a player, `protocol.ts` is the messages between the page and the worker. |
| `src/worker/` | `host.ts` answers the page's messages. `loader.worker.ts` runs it against chess.com (or the mock in development). `sample.worker.ts` runs it against a career written on the spot, for the sample report. `connect.ts` is the page's end of a worker: it starts one, tells the page when it has failed, and starts another the next time something is asked of it (a message that only stops the worker starts none). |
| `src/ui/` | The interface. `app.ts` holds the state and the event handlers. The other files are pure builders of HTML (`report-html.ts`, `engine-html.ts`, `filters-html.ts`, `who-html.ts`, `status-html.ts`, `sample-html.ts`) and geometry (`rating-chart.ts`). `first-paint.ts` is what the page does at once when a lookup starts, and what holds the page (the form, the recent names and "Cancel") until the app is there to take it. |
| `src/ui/career/` | The career section, a script of its own that the page fetches when a lookup starts. `career.ts` is the view: it fills the section, draws the picture on a canvas and listens. `picture.ts` lays out and draws the picture (every game a square, a month a row), `charts.ts` and `html.ts` are pure builders of markup, `words.ts` writes dates and games, `pass.ts` says whether the paid part is off, locked or open. `career.css` comes inside the script. |
| `src/engine/engine.ts` | Stockfish in a Web Worker, spoken to in UCI. |
| `src/boot.ts` | One call that the build writes into the page itself (`boot` in `first-paint.ts`). It holds the page, so that what a visitor asks of it before the script arrives is kept, and it opens a shared link in its loading state at once. |
| `src/main.ts` | Start-up: connects the page to its workers and the engine, and starts the app. |
| `src/fixtures/` | The generator of synthetic careers, the three standard fixtures, the mock API and the sample report's data. See its README. |
| `src/styles.css`, `src/fonts.css`, `src/fonts/` | The stylesheet as the old page had it, and Inter and Space Grotesk served by the site itself. |
| `public/` | Copied into the build as it is: the Stockfish 18 lite build with its GPLv3 licence, and the font licences. |
| `tests/` | See `tests/README.md`. `tests/legacy/index.html` is the page as it was before step 2, frozen byte for byte. |
| `tools/` | `page.ts` (fills the page's blanks), `dev-api.ts` (which API a build or a development server talks to), `static-server.ts` (serves the build and the frozen page to the end-to-end tests), `build-pool.ts` (plays out the pool of legal games), `mutation-audit.ts`. |

How a report is made:

1. The visitor submits a username, or opens `?u=<username>`. `app.ts` shows the loading state and sends `load` to the loader worker, with the visitor's clock.
2. In the worker, `loader.ts` fetches the profile, then the list of monthly archives, then every month that is not in the cache, newest first, four requests in flight. Each month is parsed into compact records as it arrives and, if the month is over, written to the cache. Progress goes back to the page. This is the request pattern the page had before step 2, kept as it was. Step 3 replaces it.
3. The worker sends the records. The page numbers them into sittings, applies the filters, and calls `stats` and `findings`. `report-html.ts` turns the numbers into the headline, the tiles, up to six more findings and the eight cards (rating, colour, endings, clock, openings, length, sessions, engine). The career section, whose script was fetched when the lookup started, is drawn between the filters and the cards: `records.ts` on the games the filters keep, then the picture, the three free records and, when the paid part is open, the rest. It is drawn again whenever the filters change.
4. The engine check asks the worker for the full moves of the last 5, 10 or 20 losses (the compact record keeps only the first 8 plies, so the months are downloaded again), and `engine.ts` evaluates each position at `go depth 12 movetime 400`.

The sample report (`?sample`) goes through the same code. Its worker stands in for `fetch` with the 3,000-game fixture, moved forward in whole weeks so that it ends within a week of the visit. It sends no request, caches nothing, and is never added to the recent list.

The page arrives as six files (the page, its stylesheet, its script, two workers and the career section's script), and a visitor can have some without the others. When one does not arrive:

- A worker that does not arrive, or cannot start, ends the lookup that was waiting for it. The page says "Couldn't load games. Part of this page didn't download. Try again, or reload the page." with "Try again", and the next message to that worker starts a new one (`connect.ts`). A worker that is only slow to arrive is waited for, and "Cancel" is answered only when it comes, after the lookup's first request has gone out. The roadmap lists that for step 3.
- Until the script starts, the lines in the page hold what a visitor can press: the form, the recent names and "Cancel". A name asked for then is shown as being looked up, and is looked up when the script takes the page. "Cancel" says "Stopped", and the script then looks nothing up, whatever the address asks for. If the page finishes loading and the script has not started, the page says "This page didn't finish loading" and offers a link that loads it again, at the name that was asked for if one was (`first-paint.ts`).
- A stylesheet that does not arrive leaves the page plain and working. Nothing says so, and no test holds it (seen in Chromium on 14 December 2026).
- A career script that does not arrive leaves the report as it is, and the section says "Part of this page didn't download: the career section. Reload the page to try again." The next drawing asks for it again. Whether the browser then fetches it again or remembers the failure until a reload is the browser's choice.
- An answer about a lookup that has since been replaced is dropped if it comes from the other worker. From the same worker it is acted on as it comes. The old page did that too as a replaced lookup wound down ("Stopped", or its report when every month was cached), and an answer that was already on its way now does the same a moment later. The roadmap lists both as a defect to fix in step 3.

What the browser stores, unchanged from before step 2, so that a returning visitor's cache still works:

- IndexedDB database `chess-insights` at version 1, store `months`, key `username|YYYY/MM`, value `{ s: 3, g: records, v: variant count }`. A value with another format number is ignored. The current month is never cached, and neither is the previous month during the first two days of a month (UTC).
- The last eight usernames in `localStorage` under `ci-users`. When a username drops off that list, its cached months are deleted.
- `?u=<username>` or `?sample` in the address. The filters are not in the address.

Where the page sends requests: `api.chess.com` (profile, archive list, monthly archives) and the avatar address from the player's chess.com profile. Nothing else. The career section links a game to its page on chess.com, which opens in a new tab only when the visitor asks. The fonts and the engine come from the site itself. A test of the build counts the calls to `fetch` in each script, and the end-to-end tests refuse and record every request for another machine.

Build settings that are there on purpose (`vite.config.ts`):

- Relative addresses, so the site works under `/chess-insights/` and anywhere else.
- A JavaScript target of ES2018, and `tsconfig.app.json` names the ES2018 library, so the compiler refuses a newer built-in. The site runs where the old page ran (Chrome 66, Firefox 69, Safari 13.1).
- The stylesheet is shipped as written. Vite's CSS minifier rewrites `(max-width:820px)` into a syntax that Safari before 16.4 ignores.
- The scripts are made smaller but their names are kept. Where the old page showed the browser's own error text, that text names a variable, and the same text is still shown.
- The workers are classic scripts in the build, because module workers need Safari 15 and Firefox 114. In development they are module workers, because the development server serves a worker as separate modules.
- `version.json` carries the commit a build was made from. The live check waits for it.
- The career section is a separate script, fetched with `import()` when a lookup starts, so a first visit to the home page does not pay for it. Its stylesheet is imported as text (`career.css?inline`) and put into the page when the section is first drawn, so the section is one file. Vite wraps every `import()` in a helper that can fetch a stylesheet or shared script first. Given nothing to fetch, it only imports, so the build replaces it with one line that does only that (`importWithoutHelper` in `vite.config.ts`), which saves about 1 KB compressed on every first visit. `tests/build/dist.test.ts` holds all three.

The browser support, the request pattern, the sentences and the thresholds are all the old page's, on purpose: step 2 changed the structure and nothing else. The places where the new page does differ from the old are listed in `tests/README.md`.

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
- 2026-12-16. The owner asked for a way for players to see some stats free and pay to see the rest, for more records (longest winning and losing streaks "and others in that line of thought"), and for spectacular visuals. So part of step 5 (records, rhythm, the career picture) is built ahead of the run-book's order, as the career section. (Owner.)
- 2026-12-17. Payments stay off until decision E. While they are off, every report shows the career picture and three records (longest winning streak, longest losing streak, peak rating) and nothing about paying. `pass=preview` in the address shows the locked part and lets the owner unlock it with a preview key, in that tab only: nothing is charged, stored or sent, and the preview stops working once a payment service is set. (Career section default. The owner can overrule which records are free.)
- 2026-12-17. Records and counts are facts about the games, so they are shown before `docs/EVIDENCE.md` exists. "When you play" shows how many games began in each hour and nothing about results by hour, which would be a finding. Records follow the filters, a rating change is measured from the game before in the same time class among all the games, and days and hours are the visitor's own. (Career section, reading `docs/PRODUCT.md` "Counts and records are facts".)
- 2026-12-17. The career section draws wins, draws and losses in a green, a grey and a red of its own, each at least 3:1 against its background, with a win and a loss kept apart in simulations of protanopia and deuteranopia, in light and dark. The report's cards keep the old colours, which are closer together and whose grey is under 3:1 on `--zone`, until step 9b sets one palette for the site. (Career section default, after its review.)
- 2026-12-17. The career section's script is fetched when a lookup starts, not with the page, and carries its own stylesheet. A first visit costs 30.5 KB compressed of the 32 KB allowed (30.0 KB before), so the next change to the page's own script has about 1.4 KB before it must make room or ask. Vite's helper around `import()` would have cost another 1 KB for nothing, so the build gives it one line. (Career section.)
- 2026-12-17. A sitting in the career section is the one `sessions.ts` numbers over all the player's games, as the "Sessions and streaks" card has it, and the longest sitting counts the games of it that the filters keep. Counting sittings again on the kept games alone split a sitting wherever a game was filtered out, and the record and the card disagreed. (Career section, after its review.)
- 2026-12-17. The career section leaves out a game with no end time, which has no date (the archive's reader writes 0 for it), and its header says how many it left out. Counted, one such game dated the career from January 1970. The rest of the report keeps such games as the old page did. (Career section, after its review.)
