# Tests

Step 2 built these as a safety net: the site was rewritten from one file into a project, and the tests are what say that a visitor cannot tell. Later steps change the site on purpose. This file says what each kind of test is for, how to write one, and how to retire one honestly when behaviour is meant to change.

Nothing here talks to chess.com or to any other machine. See "What keeps the tests off the network" below.

## The kinds of test

| Where | Runs in | What it answers | Command |
|---|---|---|---|
| `tests/unit/` | Node (Vitest) | Does each part do what it says? The analysis, the request layer, the cache, the loader, the worker's host, the engine wrapper, the markup, the chart, the fixtures, the build tools and one helper of the end-to-end tests, each on values written by hand. | `npm test` |
| `tests/characterisation/` | Node (Vitest, with jsdom for the pages) | Does the new code say what the old page said? The old page is run as it is, beside the new code, on the same input, and everything is compared. | `npm test` |
| `tests/build/` | Node (Vitest) | Is `dist/` what we mean to publish? The files, what each script can reach, the browsers the scripts will run in, the weight of a first visit. | `npm run build`, then `npm run test:build` |
| `tests/e2e/` | Chromium (Playwright). The smoke tests also in Firefox and WebKit on CI. | Does it work in a real browser? The build beside the old page, to the pixel, but for what step 3 changed on purpose. Stockfish itself on five losses of each fixture. The sample report. Lichess, signing in with Lichess, and a PGN file. How games get in: one request at a time across tabs, stopped and resumed, a page reloaded half way, a site that says to slow down, refuses, or stops answering, a second visit. How soon the first report of 20,000 games comes, and how long the page is ever busy. What the page says when a part of it does not arrive. Development mode. Two releases sharing one browser. A picture the browser refused, taken again. | `npm run e2e` |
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

**The page** (`page-*.test.ts`). `Twin.open()` opens both pages in one process, each with a browser of its own made for the test: a network that answers from the mock API after a set delay, storage, a clipboard, an engine that speaks UCI, and a clock the test owns. A test does the same thing to both and moves both clocks on together. At every moment at which either page does anything, the two are compared: the page, every write to it and its order, every request and when it was made, the console, uncaught errors, the clipboard, and at the end what each left in storage.

```ts
const t = await Twin.open({ url: `${SITE}?u=synthetic-player-3000-games` });
await t.finish(); // until neither page is waiting for anything
await t.act('choosing 10 minutes', (side) => ui.choose(side, '#f-tc', '600'));
expect(t.text('#c-clock .desc')).toContain('10|0'); // that the scenario got where it meant to
await t.close(); // compares what each left in storage, too
```

The last group of tests in `page-load.test.ts` breaks one page on purpose in eight ways and checks that the comparison fails each time.

**In a real browser** (`tests/e2e/parity.spec.ts`). The `pair` fixture opens the old page and the build side by side. `p.both(...)` does the same to each, and `p.same('...')` compares what the two hold, which element has the keyboard focus, how tall the page is, and what they look like, pixel for pixel. Fewer moments than the twin, but with a real browser's layout, fonts and network.

Step 3 changed parts of the page on purpose, and `p.same` leaves out what the twin leaves out, by the same lists: `NEW_PARTS`, `CHANGED_WORDS` and `CHANGED_TITLE` in `tests/e2e/support/compare.ts` are copies of those in `tests/support/twin.ts`, and the first test of `parity.spec.ts` reads `twin.ts` and holds the copies to it.

- What only the new page has (the choice of site, the line that reads a PGN file, the line above the report, the live region, the form that adds an account and its button) is taken out of what is read, and kept out of the layout of the new page, so that the two are laid out alike and a click lands in the same place on both.
- The words step 3 changed are read as the old words, and each must be in the new page exactly once. For the height and the pictures, the old words are put into the new page itself for as long as it takes to measure it and take them: a longer sentence can wrap where the old one did not.
- The recent list is read back as the names it opens: from `ci-careers` on the new page, and from `ci-users` on the old.
- What a hidden status area holds is not compared, only that it is hidden: the old page leaves its last line of progress there, and the new page its "Looking up". Which option of the filter row is marked as chosen in the markup is not compared either, only what each control holds: the new page draws the row again with every report.
- A picture hides the caret by writing a colour into the style of every box and taking it out again, which leaves an empty `style` on a box that was there. A page that has drawn its box again since has none, so an empty `style` on a box is dropped.
- Where a scenario ends differently on purpose, the test tells `p.same` what to leave out, with the reason, and checks what each page ends with: `status`, `report`, `engine`, `recent`, `box` (what the username box holds) or `focus`. Each is left out of what is read and hidden on both pages in the pictures, and each reason is the one the twin gives for the same scenario.
- The new page draws a report after its first month and again as months arrive. `reportDone(page)` waits until every game is in: the report is up, and the line above it has gone. It reads that line's `hidden`, because `pair` keeps the line out of the layout.

Two things in a real browser are not the page's doing. Each was found the honest way: the comparison failed once on CI, between runs that passed.

- **Which month arrived last.** The old page asked for four months at once, and a real network answers them in an order of its own. Its loading status named the month that came in last, and that line stayed in the page, hidden, once the report was up. Before step 3, `p.same` left that one name out. The new page asks for one month at a time and leaves another line there, so a hidden status area is now not compared at all, as above, and the test that made the two pages end on different months was retired with step 3.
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

Step 2 changed the structure and, on purpose, these things. Nothing else may differ. Each has a test that says so.

1. **The sample report.** The line under the form that offers it, `?sample`, and the note above a sample report exist only in the new page. The line shows on the home page alone: once a lookup starts it is hidden with the rest of the small print there, as the old page hid its own, so a report and a load on its way look as they did. The comparisons leave exactly those two elements out (`tests/support/twin.ts`, `tests/e2e/support/compare.ts`). The sample has tests of its own: `tests/unit/ui/sample-report.test.ts`, `tests/e2e/sample.spec.ts`.
2. **The engine has one source.** The old page fell back to a copy on unpkg.com when its own copy failed. The new page serves its own copy only, and gives it the 135 seconds the two attempts had between them. Where the fallback would have worked, the new page says the engine could not start and offers "Try again". (`page-engine.test.ts`, the last group.)
3. **The fonts come from the site.** The same font files Google served, now in the build. The page asks Google for nothing any more. (`static.test.ts`. In the end-to-end tests, a stand-in answers the old page's requests for Google Fonts with those same files, so the pictures can be compared.)
4. **One value is escaped that was not.** The kind of game (`time_class`) is written into the label of the rating tile ("blitz rating now") escaped. The old page wrote it as it came from the archive. No fixture has a kind of game with markup in it, so no other comparison sees this. (`tests/unit/ui/report-html.test.ts`, "escapes the kind of game in the rating tile". `page-report.test.ts`, "changed on purpose", gives both pages an archive whose kind of game is markup, and shows the old page drawing an element and the new page drawing text, with nothing else different.)
5. **The page cannot be opened from a file on disk.** Its script and workers are separate files, and a browser will not start them from `file:`. The old page did work that way, through the unpkg fallback. No test covers this.
6. **The top of the page is drawn twice as it opens**: once by a few lines in the page itself, so a shared link shows its loading state at once, and again by the app. The two draw the same thing. The app leaves the username box alone when it already holds something, so what a visitor typed between the two is kept (`tests/unit/ui/app-workers.test.ts`, "keeps what was typed in the box of a link"). The one trace is a browser whose `ci-users` entry cannot be drawn as a list: the text `null`, or anything that has a length and is not a list, such as a word in quotes. Drawing it fails. The old page logged that one uncaught error, and the new page logs it twice. What is on the screen is the same. (`tests/e2e/parity.spec.ts`, "when the list of recent names is null" and "when the list of recent names is not a list".)
7. **The time in the console line** (`[CI] 300 games in 1.2s`). The old page timed one stretch: from the moment the months began to load, which is after the profile, the list of months and the cache had answered, to the end of drawing the report. The new page adds two times together: the worker's, from the same moment until the games were ready, and the page's, from the answer's arrival until the report was drawn. The time the games take to travel from the worker to the page is in neither. On the test clock the two lines agree. In a browser the new one can be lower by that trip.
8. **A part of the page that does not arrive.** The old page was one file, which arrived whole or not at all. The new page is a page, a stylesheet, a script and two workers, and a visitor can have some without the others: a connection drops, or a release replaces a file while the page is open. (Without the stylesheet the page is plain and works. Nothing says so. The roadmap lists it.)
   - A worker that does not arrive, or arrives and cannot start, ends the lookup that was waiting for it. The page says "Couldn't load games. Part of this page didn't download. Try again, or reload the page." and offers "Try again". When the worker threw, the sentence ends in the browser's own words. The next thing asked of the worker starts it afresh, unless that is only to stop. (`src/worker/connect.ts`. `tests/unit/worker/connect.test.ts`, `tests/unit/ui/app-workers.test.ts`, `tests/unit/ui/page-parts.test.ts`, `tests/e2e/parts.spec.ts`, and in every browser `tests/e2e/smoke.spec.ts`.)
   - Until the script has started, a few lines in the page itself hold what a visitor can press: the form, the names in the recent list and "Cancel". A name asked for then is shown as being looked up, and is looked up when the script starts. "Cancel" says "Stopped. Enter a username to start again.", and the script then looks nothing up, whatever the address asks for. If the page finishes loading and the script has not started, the page says "This page didn't finish loading. Part of it didn't download. Reload the page to try again." The link there is the page's own address, or the address of the name that was asked for, so that it is not typed twice. (`src/ui/first-paint.ts`. `tests/unit/ui/first-paint.test.ts`, "the page, until the app is there to take it". `tests/unit/ui/app-workers.test.ts`, "a page that was used before the app arrived". The same page and end-to-end tests.)
   - One moment is not covered: between the form being drawn and the end of the page being read, which is about 10 KB of markup. A name submitted then is sent off by the browser as a plain form, as on the old page. Holding the form from its first moment would take an attribute on the form in the page's markup, and the two pages' markup is compared. The roadmap lists it.
9. **An answer about a lookup that has been replaced is dropped when it comes from the other worker.** The sample report has a worker of its own. Without this, a visitor who left the sample for a real name while it was being written, or the other way round, would see "Stopped." over the second lookup or the first report drawn over it. Answers from the same worker are acted on as they come. The old page did the same as a replaced lookup wound down, and an answer that was already on its way now does it a moment later than the old page would have. That is a defect kept on purpose, and the roadmap lists it. (`tests/unit/ui/app-workers.test.ts`, `tests/unit/ui/page-parts.test.ts`.)

Also different, and not a matter of behaviour: a first visit downloads the page, a stylesheet, a script and a worker (about 30 KB compressed) where the old page was one file (about 26 KB). `tests/build/dist.test.ts` holds that under 32 KB. The sample report costs one more file of about 213 KB, fetched only when it is asked for.

## Defects kept on purpose

The old page had defects that step 2 found and did not fix, because its brief was "no visible behaviour changes". Each is pinned by a test, so that the step that fixes it has to say so. They are listed in `docs/ROADMAP.md` under "Also found by step 2". Tests that pin one say "as it always has" in their name, or carry the comment "A defect kept on purpose".

## When a step changes behaviour on purpose

From step 3 on, the new page is meant to differ from the old. Then the comparison with the old page is no longer the truth for that behaviour, and the test that makes it has to go or narrow. This is the step doing its work. It is not "weakening a test to get a green build", which stays forbidden. The difference is in how it is done:

1. Write the new behaviour's own tests first: unit tests of the new rule, and an end-to-end test of what the visitor sees.
2. Retire only the comparisons that the change makes untrue. Narrow before you delete: if step 3 changes the order of requests, keep comparing the report the two pages end with.
3. Do it in the same pull request as the change, and list there every test retired or narrowed, with the reason.
4. Leave the golden files alone unless the fixtures changed. When the analysis is meant to give new numbers (step 4), the golden test for the old numbers is retired, and the new numbers get tests against the truth planted in the fixtures. See `src/fixtures/README.md`.
5. A defect from the list above that the step fixes: change its test to assert the fixed behaviour, and tick it in the roadmap.

If a test fails and the change that broke it was not meant to change that, the test is right.

## Writing a test

- **No network, no real clock, no randomness.** Unit tests give the code a network, a clock and a cache as arguments. Anything random is drawn from a seed (`src/fixtures/prng.ts`). A test never sleeps: the clock belongs to the test. (The exceptions are in browser tests. `capture` waits a quarter of a second of real time before it takes a picture again. `loading.spec.ts` waits a second and a half to show that nothing is asked while a load is stopped, because only time can show that nothing happens. And a page's timers run in real time, so a test of Lichess's one-minute wait waits a minute.)
- **Say what is true in the test's name**, as a sentence about the site: "asks again for a month that could not be loaded".
- **Values by hand.** `tests/support/records.ts` (`record()` for a game record), `tests/support/numbers.ts` (`plain()` for statistics that give no finding, `scoring(n, score)`), `tests/support/hand-account.ts` (an account of a few months, with a cache that writes down what was asked of it), `tests/support/net.ts` (`scripted()` for a network that answers from a function, `reply(status, data)`).
- **Fixtures.** `tests/support/archives.ts` reads a fixture as a browser would receive it. The mock API's accounts are listed in `CLAUDE.md`. A figure about a fixture that is written into `src/fixtures/README.md` gets a line in `tests/unit/fixtures/document.test.ts`, which works it out again.
- **Workers by hand.** `tests/unit/ui/app-workers.test.ts` starts the app with connections the test drives itself, one message at a time. Use it for the order in which answers arrive, which a real worker decides for itself.
- **End-to-end.** Take `test` and `expect` from `tests/e2e/support/site.ts`. Its `visitor()` gives a page whose browser can reach this machine and nothing else, with chess.com and Lichess answered from the fixtures (`USERS`, `LICHESS_USERS`). Use `openReport(page, NEW, USERS[300])`, which waits until every game is in, `reportDone(page)` after a lookup started any other way, `stripText(page)` for the line above the report, and `runEngine(page, 5)`. A test fails if its page asked for anything that was refused, or threw an error nothing caught. A test that expects its page to throw sets `net.throws`, and then checks `net.uncaught` itself. Console lines are kept for a test to read (`net.console`) and are not checked for it. Playwright is not told when a worker fails to start, so a test of that reads what the page says (`parts.spec.ts`). `lose(context, PARTS.loader, 1)` keeps one of the site's own files from arriving. In `parts.spec.ts`, `late(context)` keeps the page's script on its way until the test lets it arrive or fail, and `openEarly` opens a page in that state, for what a visitor does before the script is there.
- **The network, from the test's side.** `net.sent` lists every request for chess.com and Lichess in the order the browser sent it, with when and with what headers, and `net.api.log` the chess.com paths the stand-in answered. `net.most` is the most requests one site had waiting at once, across every tab of a visitor: 1 for a page that keeps to one at a time. `net.latency` holds every answer a few milliseconds, so that two requests sent together would be seen together. `net.before` holds an answer until a promise is kept, to stop a load part-way; `net.fail` answers with a status or a dropped connection, and `net.instead` with anything at all. `net.lichess.requests` holds what the Lichess stand-in was sent, bodies included.
- **What the browser keeps.** `storedMonths(page)`, `storeEntries(page, DB.now, 'months')` and `storedFor(page, 'chess.com:<name>', 12)` read the new page's database, and `DB.before` the old page's; none of them makes a database that is not there. `putStored` writes into the new page's, as any script on the site's origin could.
- **The workers' clock.** Playwright fixes the clock of a page and not of the workers the page starts. The worker that loads games reads its own clock to tell the month in progress from a finished month, to date what it keeps, and to time its pauses and the turns it shares with other tabs. So `surround` puts a few lines in front of the built workers' scripts that set their clock to the visitor's (`workerClock`). Timers are not moved: a test of a one-minute wait waits a minute.
- **Speed.** `speed.spec.ts` measures in the page itself, from the submit: when the report is first drawn and last drawn, and every long task and long animation frame of the page's main thread. It writes the numbers into the test's report (`note`). A timing depends on the machine and on what else runs on it, so the test writes down the load average beside it.
- **Pictures.** `expectSamePicture` compares two pages to the pixel. It is for old against new. Do not keep reference pictures in the repository. Take a picture inside `capture(page, () => ...)`, with whatever is done to the page first, so that it is taken again if the browser had none to give. In `tests/e2e/` the linter refuses `.screenshot(` written anywhere else, and Playwright's own comparisons (`toHaveScreenshot`, `toMatchSnapshot`). It reads where the call is written and no further, so it is a reminder and not a guarantee.

## What keeps the tests off the network

chess.com refuses game archives to cloud machines, and the project's rule is not to look for a way round that. So no test may send it a request, even by accident. Three things hold that:

1. In the unit and characterisation tests the code has no network but the one the test gives it. `src/core` cannot name `fetch` at all: the linter refuses it there.
2. In the end-to-end tests every request is routed. Requests for chess.com and for Lichess, its API and its sign-in, are answered from the fixtures by the stand-ins development mode uses (`src/fixtures/mock-api.ts`, `src/fixtures/mock-lichess.ts`), and anything else that is not this machine is refused and written down. The test then fails.
3. The browsers are started with a proxy address where nothing listens (`playwright.config.ts`). A request that slipped past the routes would fail on this machine. `smoke.spec.ts` proves the proxy is in force in each browser.

Development mode has the same property by other means: the page built by `npm run dev` holds the addresses of the two stand-ins on this machine and refuses to fetch from any other origin (`tests/e2e/dev.spec.ts`).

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
| `stats.ts:34`, `:35` (eleven) | a number in `[0, 1, 2, 3, 4].map(agg)` | Only how many numbers there are matters. `agg` takes no notice of the number it is given. |

The first run, before the reviews, left 46. Nineteen of those were real gaps, and each now has a unit test in `tests/unit/core/`. The run above is the full run after those tests were written. What its verdicts rest on (the analysis, its tests, the fixtures, the golden files) has not changed since that commit.

The first and third rows hold only for what the site can be given: a count below zero, or a score that is not a whole number, would tell them apart. The other rows hold for any input.

Run it again after a large change to the analysis or to its tests. A survivor is either a missing test or a mistake that changes nothing (an "equivalent" one, such as a starting value that is always overwritten). Add the test, or write down why none is possible. `npm run audit:mutations -- --survivors <an earlier run's --out file>` tries only what an earlier run left alive, which takes a few minutes. Step 2 audited `src/core` only: `npm run audit:mutations -- src/data` and `-- src/ui` have not been run.

## What the tests cannot tell you

- **Whether a real archive looks like the fixtures.** The fixtures follow the shape the old page read and chess.com's published description. No test has seen a real archive, because no cloud machine can fetch one. `src/fixtures/README.md` lists what has not been checked. The owner's own report in his own browser is the check.
- **Old browsers.** The build is held to ES2018 and to browser functions that Chrome 66, Firefox 69 and Safari 13.1 have, by the compiler and by `tests/build/dist.test.ts`. No test runs in those browsers. CI runs today's Chromium, Firefox and WebKit.
- **Real phones.** The 390-pixel tests are Chromium at that width, not a phone.
- **Stockfish's verdicts on every machine.** The engine is given a time limit, so a slow machine can see less. The comparisons that need the same answer twice use a stand-in engine, and the tests of Stockfish itself check that it runs and that old and new give the same verdicts in one run.
- **Screen readers.** Roles, names and live regions are compared between old and new, so nothing got worse. Nothing checks that either is good. That is step 9b's work.
- **The live site under load, or chess.com's rate limits.** The mock API can answer 429 once and drop a connection. It does not behave like a busy server.
