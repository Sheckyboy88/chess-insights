# Tests

Step 2 built these as a safety net: the site was rewritten from one file into a project, and the tests are what say that a visitor cannot tell. Later steps change the site on purpose. Step 3 was the first: it rebuilt how games get in, so the comparison with the old page now holds what a visitor sees once loading is over, and the new loading has tests of its own. This file says what each kind of test is for, how to write one, and how to retire one honestly when behaviour is meant to change.

Nothing here talks to chess.com, to Lichess or to any other machine. See "What keeps the tests off the network" below.

## The kinds of test

| Where | Runs in | What it answers | Command |
|---|---|---|---|
| `tests/unit/` | Node (Vitest) | Does each part do what it says? The analysis and the rules of chess it reads games with, the client that asks the two sites, the breaker, the store, the three sources (chess.com, Lichess, PGN files), the worker's host and its words, the page's end of a worker, the app, the markup, the chart, the engine wrapper, the fixtures and the stand-ins, the build tools and one helper of the end-to-end tests. Each on values written by hand, or on the stand-ins with a clock the test owns. | `npm test` |
| `tests/characterisation/` | Node (Vitest, with jsdom for the pages) | Does the new code say what the old page said? The old page is run as it is, beside the new code, on the same input, and the two are compared whenever neither is loading games or checking losses. | `npm test` |
| `tests/build/` | Node (Vitest) | Is `dist/` what we mean to publish? The files, what each script can reach, the browsers the scripts will run in, the weight of a first visit. | `npm run build`, then `npm run test:build` |
| `tests/e2e/` | Chromium (Playwright). The smoke tests also in Firefox and WebKit on CI. | Does it work in a real browser? The build beside the old page, to the pixel. Stockfish itself on five losses of each fixture. The sample report. What the page says when a part of it does not arrive. Development mode. Two releases sharing one browser's storage. A picture the browser refused, taken again. | `npm run e2e` |
| `tests/live/` | Chromium, on GitHub's runner | Is the live site the build that was tested? Run by the `verify-live` job after every deploy, and by nothing else. | See `playwright.live.config.ts` |

`npm run check` runs everything but the live check, in the order CI does.

Run one file with `npx vitest run tests/unit/core/stats.test.ts`, or one end-to-end file with `npm run build && npx playwright test tests/e2e/sample.spec.ts --project=chromium`. The end-to-end tests read `dist/`, so build first.

## The page as it was

`tests/legacy/index.html` is the site as it was at commit `086c8f4`, before step 2, byte for byte. A test pins its SHA-256 (`tests/support/legacy.ts`), and the workflow checks the same number before it will publish the file.

- Never edit it, format it or lint it. It is the thing the new code is measured against. If it changes, every comparison means something else.
- The characterisation tests run its two scripts as they are: the analysis script on its own (`legacyCore()`), and the whole page in jsdom (`tests/support/twin.ts`).
- The end-to-end tests serve it at `/before/` beside the build (`tools/static-server.ts`).
- The workflow can publish it as the live site, if step 2 itself ever has to be undone. See "Deploy" in `CLAUDE.md`.

## Golden files

`tests/characterisation/golden/*.txt` hold what the **old** analysis says about each fixture: the games it keeps, three selections written out in full, and a fingerprint and a headline for every other selection the filter bar offers.

- They are written from the old code only, by `npm run goldens`. The test that reads them first checks that the old code still says this, and then that the new code says the same, word for word.
- They are the only snapshots the tests keep. `npm run goldens` is Vitest told to write its snapshots again, so a snapshot of the new code anywhere under `tests/` would be written again from the new code by the same command. `static.test.ts` fails if one is added.
- So a change to the new code can never be "accepted" into a golden file. If a golden test fails, the new code has moved a number.
- They change only when a fixture changes. Then run `npm run goldens`, read the diff, and say in the pull request what moved and why.

## How the old page and the new are compared

**The analysis** (`core.test.ts`, `functions.test.ts`, `fuzz.test.ts`). The old script and `src/core` are given the same games and compared in full, down to the order of an object's keys: every game of every fixture, every setting of the filter bar, 160 odd selections of each career, every function the old script handed to the page on values at its edges, and thousands of archive games spoiled at random from a seed. Where the old code threw, the new code must throw the same error.

**The page** (`page-*.test.ts`). `Twin.open()` opens both pages in one process (`tests/support/twin.ts`), each with a browser of its own made for the test: a network that answers from the stand-in for chess.com after a set delay, storage, a clipboard, an engine that speaks UCI, and a clock the test owns. The new page runs with its workers' own code (`src/worker/host.ts`) on the other side of each connection, and asks through the site's own client. A test does the same thing to both and moves both clocks on together.

Step 3 changed how games load, on purpose, so the two pages are compared only when neither is in the middle of a lookup or an engine check (`busy`): at the end of every `finish`, after every `act`, and at each moment of a `wait` when both are idle. Then they are compared in everything a visitor could tell: the address (the new page writes the report's accounts first, and the comparison reads them first on both), the title, the page around the report and the username box, the status area while it is shown, the report and every form control in it, the engine check's box, the names the recent list shows and keeps, the console with the time in its report line left out, uncaught errors, the clipboard, and what the engine was told.

Left out, because step 3 changed them on purpose, each with its reason in `twin.ts`: the moments while either page is busy, the requests and the order of the writes to the page, the databases (the new page keeps its own), what a hidden status area holds, the recent list's markup and what else is in localStorage, which option the filter row's markup marks as chosen, what only the new page has (`NEW_PARTS`: the choice of site, the line that reads a PGN file, the line above the report, what is said to a screen reader, the form that adds an account and its button, and the sample report's two lines), and the words it changed (`CHANGED_TITLE` and `CHANGED_WORDS`: each passage must be in the new page exactly once, and is read as the old words). A test whose scenario ends differently on purpose leaves out more, naming each part with the reason (`LeaveOut`).

```ts
const t = await Twin.open({ url: `${SITE}?u=synthetic-player-3000-games` });
await t.finish(); // until neither page is waiting for anything, then compare
await t.act('choosing 10 minutes', (side) => ui.choose(side, '#f-tc', '600'));
expect(t.text('#c-clock .desc')).toContain('10|0'); // that the scenario got where it meant to
await t.close(); // compares once more, and fails on an error nothing caught
```

The last group of tests in `page-load.test.ts` breaks one page on purpose in fifteen ways and checks that the comparison fails each time. Two more show that a comparison told to leave parts out still compares the rest, and that `act` refuses to compare two pages while either is in the middle of a lookup.

**The page as it is, alone** (`tests/support/page-site.ts`). The same browser, the same workers' code and the same stand-in, for one page and no comparison: what is new, such as the sample report and a part of the page that does not arrive (`tests/unit/ui/sample-report.test.ts`, `tests/unit/ui/page-parts.test.ts`).

**In a real browser** (`tests/e2e/parity.spec.ts`). The `pair` fixture opens the old page and the build side by side. `p.both(...)` does the same to each, and `p.same('...')` compares what the two hold, which element has the keyboard focus, and what they look like, pixel for pixel. Fewer moments than the twin, but with a real browser's layout, fonts and network.

Two things in a real browser are not the page's doing, and `p.same` allows for both. Each was found the honest way: the comparison failed once on CI, between runs that passed.

- **Which month arrived last.** A real network answers four requests in an order of its own. The loading status names the month that came in last, and that line stays in the page, hidden, once the report is up. The same page can end on a different month on two visits. `p.same` leaves that one name out, and a test makes the two pages end on different months to show that nothing else moves.
- **When the page was last drawn.** A page draws its rating chart again as part of the frame after its width changes, and lays its text out again when its fonts arrive. Read between the change and the frame, a page still holds the chart of the old width. `p.same` lets both pages be drawn before it reads them, and a test shows the moment in which they would differ.

Do not let a test retry. A test that passes on its second try has something to say. There is one exception, and it says what it has to say.

**A picture the browser could not take.** Chromium answers a screenshot command with "Unable to capture screenshot" when its copy of what was drawn comes back empty. It happened in the first run of `main` after step 2, in "the home page, dark". The two pages had been read and found the same. The first picture of them stopped on those words, on files that had passed the same test 17 minutes before, and the deploy waited for a second run.

What brought it about that once is not known. Two things are known to bring those words, and in both the browser's GPU process dies while the picture is taken:

- A page too tall for Chromium to draw, every time. At 1440 px wide that is a page taller than 364,352 px. As far as one machine can show, the limit is the build's and not the machine's. It is where a picture whose sides are rounded up to 64 px, at four bytes a pixel, reaches 2 GiB less 2 MiB. A picture of exactly that many bytes (1024 px by 523,776 px) is refused, and one 64 px shorter is given. The same sum gave the limit at 800 px wide before it was measured there: a page of 644,608 px is given, and one of 644,609 px is refused. And the GPU process stops itself in under a fifth of a second, on a machine with 15 GiB of memory free. No page of the site comes near that height.
- The GPU process killed four times while one picture is taken: 31 times of 40 in the build of Chromium that CI runs. How often depends on when the kills land. A reviewer's own loop brought 7 refusals in 40 on the same page, and 18 in 20 on a long report.

Keeping the machine busy did not bring them. The same build gave 4,880 pictures of the home page, taken two at a time, and refused none: 4,400 by a script beside processes kept busy on purpose (2 of them for 4,000 pictures, 12 for 400), and 480 by the tests themselves on four workers.

So a picture the browser could not take is taken again, once, a quarter of a second later (`capture` in `tests/e2e/support/site.ts`, and the rule in `tests/e2e/support/retake.ts`). After each of those 31 refusals, the picture taken again was the one from before the refusal, byte for byte.

- **It is on the record.** The run's output and the test's report get one line: the browser's words, the page's address, the GPU process the browser has now and the one it had before its first picture, how many GPU processes the browser has lost by its own count and how each ended, the machine's load and its free memory. On GitHub the same line is a warning on the run's own page, and `CLAUDE.md` has the two commands that read it from a session. When you see one, read it. A GPU process with another number and next to no processor time was started a moment ago, so the one before it died, and "none" says the browser was between two. "crashed" is a process ended by a signal that a fault raises, as when it stops itself for a page too tall. Its exit code is that signal's number on a machine that keeps no core dump ("exit code 5" for a page too tall), and 100 on one that does. "killed from outside" is a process ended by a kill signal, which is what a machine short of memory sends, and it comes with no exit code. The words say how a process ended and not who ended it: either signal can be sent by hand. The same number, and "lost so far: none", say the process lived, and that the cause is something not yet known. A browser in trouble may not answer. A picture is not kept waiting for it: the count is given a second and the whole reading two, and the record then says "not learned" in its place, with the reason. The line is the evidence about the cause that was missing the first time, and `docs/ROADMAP.md` keeps the question open for it.
- **It has a limit.** A test may have two of its pictures taken again. That is one comparison's worth: `p.same` takes its two pictures at the same moment in one browser. A third refusal fails the test.
- **A picture refused twice fails its test.** For a page too tall, the failure can be the browser's last words in place of its refusal ("Target page, context or browser has been closed"): each refusal costs the browser its GPU process, as a rule two or three times over, and a browser that has lost it six times gives up. The refusal is then in the note above the failure.
- **Nothing else is tried again.** Only those words at the end of the error's first line count. A timeout, a closed page and a crash fail as they did.
- **What is compared, and how exactly, is unchanged.** The test runs once.

`tests/unit/e2e/retake.test.ts` holds the rule, with a stand-in that answers as Chromium did on CI. It also holds how the browser's count is put into words, with counts as Chromium gave them on a cloud machine, and how long the browser is waited for, with a clock that the test moves by hand. `tests/e2e/pictures.spec.ts` holds the rule in a real browser: a page too tall for Chromium the first time and an ordinary page the second, in a browser of its own, and in another a GPU process killed from outside. Four of its five tests bring a refusal about on purpose, so their own entries in the test report carry five such notes on every run. They keep what they print to themselves: a warning titled "A picture was taken again" on a run's page is always a picture that was really taken again.

**Which Chromium.** The tests run in the Chromium that Playwright finds for its own version, and a machine may keep another build in that place. A cloud session does: on 14 December 2026 it ran Chromium 158, where CI downloads Chromium 153 for the same Playwright. So a test can fail on CI and nowhere else. `E2E_CHROMIUM=/path/to/chrome-headless-shell npm run e2e` runs the Chromium tests in the browser it names, started as Playwright starts its own, and the first test of `smoke.spec.ts` writes down which browser a run was in ("browser: chromium 153.0.8010.12"). `CLAUDE.md` says where a cloud session keeps the build CI uses. It is CI's build on another machine, not CI's machine.

## Deliberate differences

What the new page does differently from the old on purpose, by the step that made the difference. Nothing else may differ. Each has a test that says so.

### From step 2

Step 2 changed the structure and, on purpose, these things.

1. **The sample report.** The line under the form that offers it, `?sample`, and the note above a sample report exist only in the new page. The line shows on the home page alone: once a lookup starts it is hidden with the rest of the small print there, as the old page hid its own, so a report and a load on its way look as they did. The comparisons leave those two elements out (`tests/support/twin.ts`, `tests/e2e/support/compare.ts`). The sample has tests of its own: `tests/unit/ui/sample-report.test.ts`, `tests/e2e/sample.spec.ts`.
2. **The engine has one source.** The old page fell back to a copy on unpkg.com when its own copy failed. The new page serves its own copy only, and gives it the 135 seconds the two attempts had between them. Where the fallback would have worked, the new page says the engine could not start and offers "Try again". (`page-engine.test.ts`, the two tests named "changed on purpose".)
3. **The fonts come from the site.** The same font files Google served, now in the build. The page asks Google for nothing any more. (`static.test.ts`. In the end-to-end tests, a stand-in answers the old page's requests for Google Fonts with those same files, so the pictures can be compared.)
4. **One value is escaped that was not.** The kind of game (`time_class`) is written into the label of the rating tile ("blitz rating now") escaped. The old page wrote it as it came from the archive. No fixture has a kind of game with markup in it, so no other comparison sees this. (`tests/unit/ui/report-html.test.ts`, "escapes the kind of game in the rating tile, which the old page wrote as it came from the archive". `page-report.test.ts`, "writes the kind of game into the rating tile as text, where the old page wrote it as markup", gives both pages an archive whose kind of game is markup, and shows the old page drawing an element and the new page drawing text, with nothing else different.)
5. **The page cannot be opened from a file on disk.** Its script and workers are separate files, and a browser will not start them from `file:`. The old page did work that way, through the unpkg fallback. No test covers this.
6. **The top of the page is drawn twice as it opens**: once by a few lines in the page itself, so a shared link shows its loading state at once, and again by the app. The two draw the same thing. The app leaves the username box alone when it already holds something, so what a visitor typed between the two is kept (`tests/unit/ui/app-workers.test.ts`, "keeps what was typed in the box of a link before the app arrived, and still opens the link").
7. **A part of the page that does not arrive.** The old page was one file, which arrived whole or not at all. The new page is a page, a stylesheet, a script and two workers, and a visitor can have some without the others: a connection drops, or a release replaces a file while the page is open. (Without the stylesheet the page is plain and works. Nothing says so. The roadmap lists it.)
   - A worker that does not arrive, or arrives and cannot start, ends the lookup that was waiting for it. The page says "Couldn't load games. Part of this page didn't download. Try again, or reload the page." and offers "Try again". When the worker threw, the sentence ends in the browser's own words. The next thing asked of the worker starts it afresh, unless that is only to stop. A worker that is only slow is waited for: what the page asks of it is held until it says it is ready, and a "Cancel" pressed meanwhile takes the lookup back, so that neither is sent (since step 3). (`src/worker/connect.ts`. `tests/unit/worker/connect.test.ts`, `tests/unit/ui/app-workers.test.ts`, `tests/unit/ui/page-parts.test.ts`, `tests/e2e/parts.spec.ts`, and in every browser `tests/e2e/smoke.spec.ts`.)
   - Until the script has started, a few lines in the page itself hold what a visitor can press: the form, the reports in the recent list and "Cancel". A report asked for then is shown as being looked up, and is looked up when the script starts. "Cancel" says "Stopped. Enter a username to start again.", and the script then looks nothing up, whatever the address asks for. If the page finishes loading and the script has not started, the page says "This page didn't finish loading. Part of it didn't download. Reload the page to try again." The link there is the page's own address, or the address of the report that was asked for, so that it is not typed twice. (`src/ui/first-paint.ts`. `tests/unit/ui/first-paint.test.ts`, "the page, until the app is there to take it". `tests/unit/ui/app-workers.test.ts`, "a page that was used before the app arrived". The same page and end-to-end tests.)
   - One moment is not covered: between the form being drawn and the end of the lines that hold it, which is about 13 KB of markup and script. A name submitted then is sent off by the browser as a plain form, as on the old page. Holding the form from its first moment would take an attribute on the form in the page's markup, and the two pages' markup is compared. The roadmap lists it.

### From step 3

Step 3 rebuilt how games get in. The comparison with the old page leaves out what this changed, as "How the old page and the new are compared" says above, and each change has tests of its own.

1. **How games load.** One request at a time to each site, in this tab and across tabs, where the old page asked for four months at once. A refusal, or a 429 that outlasts every wait, ends the download and pauses that site for every tab (`src/data/breaker.ts`), where the old page went on to the other months. What is loaded is kept in a database of the new page's own, `chess-insights-2`, with every move of every game, and the old page's database is left alone. (`tests/unit/data/`. `page-trouble.test.ts`, "end the download at the first that is refused on the new page, which draws the months that loaded, where the old page went on without them".)
2. **A report while games arrive.** The worker writes the report, a first time after the first month and then at most every two seconds, without findings until every game is in ("Findings come once every game is in."). The line above the report says how far loading has got, with "Cancel", "Resume" and "Try now". A screen reader hears the first report and the last. The old page showed "Looking up" and then the whole report. A load that is stopped, or ends in trouble, leaves a final report of what has loaded: with its findings, a note of the months that are missing, a place in the recent list and the console line, where the old page drew nothing after "Cancel". (`tests/unit/worker/host.test.ts`, `tests/unit/worker/words.test.ts`, `tests/unit/ui/app-workers.test.ts`, "the line above the report". `tests/unit/worker/host.test.ts`, "stopping" › "stops asking at once, and draws the report for what has loaded, saying what is missing", and `tests/unit/ui/app-workers.test.ts`, "is remembered, and logged, only once it is final".)
3. **Lichess, PGN files and careers.** The form offers Lichess beside chess.com, and reads a PGN file. A report can hold up to four accounts, added and taken out on the report, and a Lichess download can be made faster by signing in. The title, the hero, the privacy sentence, the footer and the statement that the site is not affiliated name Lichess, and openings are named by the site a game came from. (`tests/unit/data/lichess.test.ts`, `pgn-upload.test.ts`, `accounts.test.ts`, `tests/unit/ui/sign-in.test.ts`, `tests/unit/ui/app-workers.test.ts`, `static.test.ts`, and `CHANGED_WORDS` in `tests/support/twin.ts`.)
4. **The address and the recent list.** An address names a report's accounts first, as `u` for chess.com, `l` for Lichess and `p` for a PGN file, where the old page added its `u` at the end. The recent list keeps reports, under `ci-careers`. The old page's list, `ci-users`, is read once to begin it, as an empty list when it is not a list, and is left as it is. The old page failed every load when that entry was not a list. Pressing a report in the list leaves the username box as it is, because a report can be of several accounts, where the old page put the name pressed into the box (`tests/unit/ui/first-paint.test.ts`, "keeps a report pressed in the recent list, as it keeps a name that is submitted"). (`tests/unit/ui/app-workers.test.ts`, "the address" and "the recent list". `page-cache.test.ts`, "when what is stored under its name is not a list of names".)
5. **The engine check reads the moves the browser holds.** The old page downloaded the months of the losses again. (`page-engine.test.ts`, "the months the old page asked for again for the engine check, which the new page does not need".)
6. **The time in the console line** (`[CI] 300 games in 1.2s`). The new page times the whole lookup, from the moment it is asked for to the first full report on the page, once a lookup. The old page timed the stretch from the moment the months began to load, after the profile, the list of months and the cache had answered, to the end of drawing the report. The comparison leaves the time out. (`tests/unit/ui/app-workers.test.ts`, "is logged once for a lookup, as the old page did, and not again each time a filter draws it again".)
7. **An answer about a lookup that has been replaced is dropped**, whichever worker it comes from. The old page acted on it as the replaced lookup wound down. (`tests/unit/ui/app-workers.test.ts`, "an answer about a lookup that another has replaced, from the worker that has both", and the same from the other worker.)
8. **Defects of the old page that step 3 fixed.** Each is ticked in `docs/ROADMAP.md`, with the test that now holds the fix. Those tests say "where the old page ..." in their name.

Also different, and not a matter of behaviour: the weight of a first visit. The page, its stylesheet and its script come to about 23 KB compressed, where the old page was one file of about 26 KB. With the worker that loads games, which the page starts as it opens and which since step 3 holds the analysis, the rules of chess, the store, Lichess and PGN files, a first visit is about 56 KB. `tests/build/dist.test.ts` holds the two under 26 KB and 64 KB. The sample report costs one more file of about 240 KB, fetched only when it is asked for and held under 250 KB.

## Defects kept on purpose

The old page had defects that step 2 found and did not fix, because its brief was "no visible behaviour changes". Each is pinned by a test, so that the step that fixes it has to say so. They are listed in `docs/ROADMAP.md` under "Also found by step 2". Tests that pin one say "as it always has" (or "as the page always has") in their name, or carry the comment "A defect kept on purpose". Step 3 fixed the loading defects among them and a few others. Each is ticked in the roadmap, and each test that held one now holds the fix.

Step 3 found more, and kept them: they are listed under "Also found by step 3", each with the test that pins it where there is one.

## When a step changes behaviour on purpose

From step 3 on, the new page is meant to differ from the old. Then the comparison with the old page is no longer the truth for that behaviour, and the test that makes it has to go or narrow. This is the step doing its work. It is not "weakening a test to get a green build", which stays forbidden. The difference is in how it is done:

1. Write the new behaviour's own tests first: unit tests of the new rule, and an end-to-end test of what the visitor sees.
2. Retire only the comparisons that the change makes untrue. Narrow before you delete: step 3 changed the order of requests, and the comparison still holds the report the two pages end with.
3. Do it in the same pull request as the change, and list there every test retired or narrowed, with the reason.
4. Leave the golden files alone unless the fixtures changed. When the analysis is meant to give new numbers (step 4), the golden test for the old numbers is retired, and the new numbers get tests against the truth planted in the fixtures. See `src/fixtures/README.md`.
5. A defect from the list above that the step fixes: change its test to assert the fixed behaviour, and tick it in the roadmap.

If a test fails and the change that broke it was not meant to change that, the test is right.

## Writing a test

- **No network, no real clock, no randomness.** Unit tests give the code a network, a clock and a store as arguments. Anything random is drawn from a seed (`src/fixtures/prng.ts`). A test never sleeps: the clock belongs to the test. (One exception, in a browser test: `capture` waits a quarter of a second of real time before it takes a picture again.)
- **Say what is true in the test's name**, as a sentence about the site: "asks again for a month that could not be loaded".
- **Values by hand.** `tests/support/records.ts` (`record()` for a game record), `tests/support/numbers.ts` (`plain()` for statistics that give no finding, `scoring(n, score)`).
- **The two sites.** `tests/support/stand-ins.ts` puts the stand-ins for chess.com and Lichess behind a fetch, with answers that take a while on the test's clock and the site's own client in front, and writes down every request: when it went, when its answer was all in, and how it asked. Lichess's export arrives as a stream, in pieces, and can be cut off as a browser's would be. `told()` is a report that writes down what a source tells it, and `ended()` runs the clock until nothing is waiting. Use it for the client and the sources (`tests/unit/data/`).
- **The worker.** `tests/support/worker-host.ts` gives the worker's host (`src/worker/host.ts`) the same stand-ins, a store in memory and a clock the test owns: `world()`, then `host()` for a worker, or `sampleHost()` for the sample's. Each message the host sends is kept with the moment it was sent (`tests/unit/worker/host.test.ts`).
- **Fixtures.** `tests/support/archives.ts` reads a fixture as a browser would receive it. The stand-ins' accounts are listed in `src/fixtures/README.md`. A figure about a fixture that is written into a document gets a line in `tests/unit/fixtures/document.test.ts`, which works it out again.
- **Workers by hand.** `tests/unit/ui/app-workers.test.ts` starts the app with connections the test drives itself, one message at a time. Use it for the order in which answers arrive, which a real worker decides for itself.
- **The whole page.** `tests/support/page-site.ts` runs the page as a visitor's browser does, with its workers' own code, alone (`openPage`, `loadedPage`). `tests/support/twin.ts` runs it beside the old page and compares the two.
- **End-to-end.** Take `test` and `expect` from `tests/e2e/support/site.ts`. Its `visitor()` gives a page whose browser can reach this machine and nothing else, with chess.com answered from the fixtures. Use `openReport(page, NEW, USERS[300])` and `runEngine(page, 5)`. A test fails if its page asked for anything that was refused, or threw an error nothing caught. A test that expects its page to throw sets `net.throws`, and then checks `net.uncaught` itself. Console lines are kept for a test to read (`net.console`) and are not checked for it. Playwright is not told when a worker fails to start, so a test of that reads what the page says (`parts.spec.ts`). `lose(context, PARTS.loader, 1)` keeps one of the site's own files from arriving. In `parts.spec.ts`, `late(context)` keeps the page's script on its way until the test lets it arrive or fail, and `openEarly` opens a page in that state, for what a visitor does before the script is there.
- **Pictures.** `expectSamePicture` compares two pages to the pixel. It is for old against new. Do not keep reference pictures in the repository. Take a picture inside `capture(page, () => ...)`, with whatever is done to the page first, so that it is taken again if the browser had none to give. In `tests/e2e/` the linter refuses `.screenshot(` written anywhere else, and Playwright's own comparisons (`toHaveScreenshot`, `toMatchSnapshot`). It reads where the call is written and no further, so it is a reminder and not a guarantee.

## What keeps the tests off the network

chess.com refuses game archives to cloud machines, and the project's rule is not to look for a way round that. Lichess is not asked from these machines either. So no test may send either site a request, even by accident. Three things hold that:

1. In the unit and characterisation tests the code has no network but the one the test gives it: the stand-ins answer for both sites, and any other address fails as a dropped connection would. `src/core` cannot name `fetch` at all: the linter refuses it there.
2. In the end-to-end tests every request is routed. Requests for chess.com are answered from the fixtures, and anything else that is not this machine is refused and written down. The test then fails.
3. The browsers are started with a proxy address where nothing listens (`playwright.config.ts`). A request that slipped past the routes would fail on this machine. `smoke.spec.ts` proves the proxy is in force in each browser.

Development mode has the same property by other means: the page built by `npm run dev` holds the mock API's address and refuses to fetch from any other origin (`tests/e2e/dev.spec.ts`).

## The mutation audit

`npm run audit:mutations` asks the question the tests cannot ask of themselves: if the analysis were wrong, would a test notice? It makes one small mistake in `src/core` at a time (`<` into `<=`, `&&` into `||`, a number nudged, a `!` dropped), runs the characterisation tests and then the unit tests against it, and lists every mistake that neither noticed. Nothing on disk is changed: the mistake is swapped in as the file is loaded (`vitest.mutation.config.ts`).

**The result for step 2** (commit `f4d027f`, 14 December 2026, 70 minutes at two at a time). 784 mistakes. The characterisation tests noticed 728, the unit tests 685, one or the other 757. Six of those were noticed because they made a loop that never ends, and the tests ran out of time. 27 were noticed by nothing, and each of the 27 changes nothing that can be seen:

| Where | The mistake | Why no test can notice |
|---|---|---|
| `agg.ts:26` | `let v = -1` to `-2` | The starting value sits below every count. A count is never negative. |
| `engine-math.ts:74`, `:75` | `* sg` to `/ sg` | `sg` is 1 or -1, and multiplying by either is dividing by it. |
| `engine-math.ts:81` | `drop >= 0.3` to `>` | Stockfish's scores are whole centipawns, and no two of them give a drop of exactly 0.3. The nearest pair misses by two parts in ten million. |
| `findings.ts:24` | `d > 0` to `d >= 0` | The sentence is written only when the gap is 3 points or more, so `d` is never 0 there. |
| `openings.ts:29` | `i < parts.length` to `<=` | One step past the end there is no word, and the loop stops on that. |
| `openings.ts:84` | `tn > 0` to `tn >= 0` | With no games the answer is the empty line either way. |
| `parse.ts:44` | `mv.n - 1` to `mv.n + 1` | The two extra steps are past the last move, where there is no clock to read. |
| `parse.ts:44` (four) | `myF < 0`, `opF < 0` to `<= 0` or `< 1` | These only decide when the search for the last clocks stops. What is kept is decided two lines below, and that line is unchanged. |
| `pgn.ts:25` (two) | `i < 0` to `i <= 0` or `i < 1` | They differ only for a game that begins with an empty line, and then the same moves are read from the whole text. |
| `sessions.ts:29`, `:30` | `let sn = 0`, `let run = 0` to `1` | Both are set to 0 again at the first game of every sitting, before they are read. |
| `stats.ts:54`, `:55` (eleven) | a number in `[0, 1, 2, 3, 4].map(agg)` | Only how many numbers there are matters. `agg` takes no notice of the number it is given. |

The first run, before the reviews, left 46. Nineteen of those were real gaps, and each now has a unit test in `tests/unit/core/`. The run above is the full run after those tests were written.

**Since then.** No audit has been run since that one. Step 3 changed four files of the analysis (`findings.ts`, `stats.ts`, `types.ts` and `username.ts`), added four (`chess.ts`, `pgn-file.ts`, `record.ts`, and `lichess-types.ts`, which holds only types) and added tests. None of the lines in the table changed. Step 3's rating by site moved the two in `stats.ts` down by 20 lines, which the table now gives, and every reason in it still holds. The new files of `src/core`, the client and the store were checked when they were written by making mistakes in them by hand and seeing tests fail, as the commits that added them say (`8a40ab4` and `fcc357f`), and those checks are not kept in the repository.

The first and third rows hold only for what the site can be given: a count below zero, or a score that is not a whole number, would tell them apart. The other rows hold for any input.

Run it again after a large change to the analysis or to its tests. A survivor is either a missing test or a mistake that changes nothing (an "equivalent" one, such as a starting value that is always overwritten). Add the test, or write down why none is possible. `npm run audit:mutations -- --survivors <an earlier run's --out file>` tries only what an earlier run left alive, which takes a few minutes. Only `src/core` has been audited. `npm run audit:mutations -- src/data` and `-- src/ui` have never been run, and `src/worker`, which step 3 made the largest part of loading, has no tests listed for it in `tools/mutation-audit.ts` yet, so the tool refuses it. The roadmap lists the audit of all three.

## What the tests cannot tell you

- **Whether real games look like the fixtures.** The fixtures follow the shape the old page read and chess.com's published description, and Lichess's published specification. No test has seen a real archive or a real export, because no cloud machine can fetch one from chess.com and none is sent to Lichess. `src/fixtures/README.md` lists what has not been checked, and `docs/DATA.md` what could not be verified about the two sites. The owner's own report in his own browser is the check.
- **Old browsers.** The build is held to ES2018 and to browser functions that Chrome 66, Firefox 69 and Safari 13.1 have, by the compiler and by `tests/build/dist.test.ts`. No test runs in those browsers. CI runs today's Chromium, Firefox and WebKit.
- **Real phones.** The 390-pixel tests are Chromium at that width, not a phone.
- **Stockfish's verdicts on every machine.** The engine is given a time limit, so a slow machine can see less. The comparisons that need the same answer twice use a stand-in engine, and the tests of Stockfish itself check that it runs and that old and new give the same verdicts in one run.
- **Screen readers.** Roles, names and live regions are compared between old and new, so nothing got worse. What step 3 added (the line above the report, and what is said to a screen reader as games arrive) has unit tests of what is said and when, and no screen reader has heard it. Nothing checks that any of it is good. That is step 9b's work.
- **The two sites under load, or their real limits.** The stand-ins answer 429, refuse, drop a connection and cut a stream as the sites' documentation says they can. They do not behave like a busy server, and nobody has seen how either site answers this client.
