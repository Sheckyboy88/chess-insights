# Tests

Step 2 built these as a safety net: the site was rewritten from one file into a project, and the tests are what say that a visitor cannot tell. Later steps change the site on purpose. This file says what each kind of test is for, how to write one, and how to retire one honestly when behaviour is meant to change.

Nothing here talks to chess.com or to any other machine. See "What keeps the tests off the network" below.

## The kinds of test

| Where | Runs in | What it answers | Command |
|---|---|---|---|
| `tests/unit/` | Node (Vitest) | Does each part do what it says? The analysis, the request layer, the cache, the loader, the worker's host, the engine wrapper, the markup, the chart, the fixtures and the build tools, each on values written by hand. | `npm test` |
| `tests/characterisation/` | Node (Vitest, with jsdom for the pages) | Does the new code say what the old page said? The old page is run as it is, beside the new code, on the same input, and everything is compared. | `npm test` |
| `tests/build/` | Node (Vitest) | Is `dist/` what we mean to publish? The files, what each script can reach, the browsers the scripts will run in, the weight of a first visit. | `npm run build`, then `npm run test:build` |
| `tests/e2e/` | Chromium (Playwright). The smoke tests also in Firefox and WebKit on CI. | Does it work in a real browser? The build beside the old page, to the pixel. Stockfish itself on five losses of each fixture. The sample report. Development mode. Two releases sharing one browser's storage. | `npm run e2e` |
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

**In a real browser** (`tests/e2e/parity.spec.ts`). The `pair` fixture opens the old page and the build side by side. `p.both(...)` does the same to each, and `p.same('...')` compares what the two hold and what they look like, pixel for pixel. Fewer moments than the twin, but with a real browser's layout, fonts and network.

Two things in a real browser are not the page's doing, and `p.same` allows for both. Each was found the honest way: the comparison failed once on CI, between runs that passed.

- **Which month arrived last.** A real network answers four requests in an order of its own. The loading status names the month that came in last, and that line stays in the page, hidden, once the report is up. The same page can end on a different month on two visits. `p.same` leaves that one name out, and a test makes the two pages end on different months to show that nothing else moves.
- **When the page was last drawn.** A page draws its rating chart again as part of the frame after its width changes, and lays its text out again when its fonts arrive. Read between the change and the frame, a page still holds the chart of the old width. `p.same` lets both pages be drawn before it reads them, and a test shows the moment in which they would differ.

Do not let a test retry. A test that passes on its second try has something to say.

## Deliberate differences

Step 2 changed the structure and, on purpose, these things. Nothing else may differ. Each has a test that says so.

1. **The sample report.** The line under the form that offers it, `?sample`, and the note above a sample report exist only in the new page. The line shows on the home page alone: once a lookup starts it is hidden with the rest of the small print there, as the old page hid its own, so a report and a load on its way look as they did. The comparisons leave exactly those two elements out (`tests/support/twin.ts`, `tests/e2e/support/compare.ts`). The sample has tests of its own: `tests/unit/ui/sample-report.test.ts`, `tests/e2e/sample.spec.ts`.
2. **The engine has one source.** The old page fell back to a copy on unpkg.com when its own copy failed. The new page serves its own copy only, and gives it the 135 seconds the two attempts had between them. Where the fallback would have worked, the new page says the engine could not start and offers "Try again". (`page-engine.test.ts`, the last group.)
3. **The fonts come from the site.** The same font files Google served, now in the build. The page asks Google for nothing any more. (`static.test.ts`. In the end-to-end tests, a stand-in answers the old page's requests for Google Fonts with those same files, so the pictures can be compared.)
4. **One value is escaped that was not.** The kind of game (`time_class`) is written into the rating card escaped. The old page wrote it as it came from the archive. No fixture has a kind of game with markup in it, so no comparison sees this. (`tests/unit/ui/report-html.test.ts`.)
5. **The page cannot be opened from a file on disk.** Its script and workers are separate files, and a browser will not start them from `file:`. The old page did work that way, through the unpkg fallback. No test covers this.
6. **The top of the page is drawn twice as it opens**: once by a few lines in the page itself, so a shared link shows its loading state at once, and again by the app. The two draw the same thing. The one trace is a browser whose `ci-users` entry is the text `null`: the old page logged one uncaught error, the new page logs two. What is on the screen is the same. (`tests/e2e/parity.spec.ts`, "when the list of recent names is null".)
7. **The time in the console line** (`[CI] 300 games in 1.2s`) is the worker's own time for the load plus the page's time to draw it. The old page measured from the click. On the test clock the two agree. In a browser they can differ by a tenth of a second.

Also different, and not a matter of behaviour: a first visit downloads the page, a stylesheet, a script and a worker (about 29 KB compressed) where the old page was one file (about 26 KB). `tests/build/dist.test.ts` holds that under 32 KB. The sample report costs one more file of about 213 KB, fetched only when it is asked for.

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

- **No network, no real clock, no randomness.** Unit tests give the code a network, a clock and a cache as arguments. Anything random is drawn from a seed (`src/fixtures/prng.ts`). A test never sleeps: the clock belongs to the test.
- **Say what is true in the test's name**, as a sentence about the site: "asks again for a month that could not be loaded".
- **Values by hand.** `tests/support/records.ts` (`record()` for a game record), `tests/support/numbers.ts` (`plain()` for statistics that give no finding, `scoring(n, score)`), `tests/support/hand-account.ts` (an account of a few months, with a cache that writes down what was asked of it), `tests/support/net.ts` (`scripted()` for a network that answers from a function, `reply(status, data)`).
- **Fixtures.** `tests/support/archives.ts` reads a fixture as a browser would receive it. The mock API's accounts are listed in `CLAUDE.md`.
- **End-to-end.** Take `test` and `expect` from `tests/e2e/support/site.ts`. Its `visitor()` gives a page whose browser can reach this machine and nothing else, with chess.com answered from the fixtures. Use `openReport(page, NEW, USERS[300])` and `runEngine(page, 5)`. A test fails if its page asked for anything that was refused, or logged an error it did not expect.
- **Pictures.** `expectSamePicture` compares two pages to the pixel. It is for old against new. Do not keep reference pictures in the repository.

## What keeps the tests off the network

chess.com refuses game archives to cloud machines, and the project's rule is not to look for a way round that. So no test may send it a request, even by accident. Three things hold that:

1. In the unit and characterisation tests the code has no network but the one the test gives it. `src/core` cannot name `fetch` at all: the linter refuses it there.
2. In the end-to-end tests every request is routed. Requests for chess.com are answered from the fixtures, and anything else that is not this machine is refused and written down. The test then fails.
3. The browsers are started with a proxy address where nothing listens (`playwright.config.ts`). A request that slipped past the routes would fail on this machine. `smoke.spec.ts` proves the proxy is in force in each browser.

Development mode has the same property by other means: the page built by `npm run dev` holds the mock API's address and refuses to fetch from any other origin (`tests/e2e/dev.spec.ts`).

## The mutation audit

`npm run audit:mutations` asks the question the tests cannot ask of themselves: if the analysis were wrong, would a test notice? It makes one small mistake in `src/core` at a time (`<` into `<=`, `&&` into `||`, a number nudged, a `!` dropped), runs the characterisation tests and then the unit tests against it, and lists every mistake that neither noticed. Nothing on disk is changed: the mistake is swapped in as the file is loaded (`vitest.mutation.config.ts`).

The first full run was still going when this was written. Its result goes here before step 2 merges.

Run it again after a large change to the analysis or to its tests. A survivor is either a missing test or a mistake that changes nothing (an "equivalent" one, such as a starting value that is always overwritten). Add the test, or write down why none is possible.

## What the tests cannot tell you

- **Whether a real archive looks like the fixtures.** The fixtures follow the shape the old page read and chess.com's published description. No test has seen a real archive, because no cloud machine can fetch one. `src/fixtures/README.md` lists what has not been checked. The owner's own report in his own browser is the check.
- **Old browsers.** The build is held to ES2018 and to browser functions that Chrome 64, Firefox 69 and Safari 13.1 have, by the compiler and by `tests/build/dist.test.ts`. No test runs in those browsers. CI runs today's Chromium, Firefox and WebKit.
- **Real phones.** The 390-pixel tests are Chromium at that width, not a phone.
- **Stockfish's verdicts on every machine.** The engine is given a time limit, so a slow machine can see less. The comparisons that need the same answer twice use a stand-in engine, and the tests of Stockfish itself check that it runs and that old and new give the same verdicts in one run.
- **Screen readers.** Roles, names and live regions are compared between old and new, so nothing got worse. Nothing checks that either is good. That is step 9b's work.
- **The live site under load, or chess.com's rate limits.** The mock API can answer 429 once and drop a connection. It does not behave like a busy server.
