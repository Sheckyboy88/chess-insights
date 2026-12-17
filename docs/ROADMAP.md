# Roadmap

The status board for the run-book in [PLAYBOOK.md](PLAYBOOK.md). Read it at the start of every session, after [CLAUDE.md](../CLAUDE.md) and the playbook.

Last updated on 17 December 2026 by the career section, built at the owner's request.

## How to keep this file true

- The states are: not started, in progress, in review, merged.
- Update your own row in your step's pull request. Set it to "in review" when you open the pull request and to "merged" in the last commit before you merge.
- This file changes on `main` only when a pull request merges. So `main` shows merged work, and work in flight shows on its branch and in the open pull requests.
- The private steps (8, 12 and 13) are listed by number and state only. Their briefs and what they produce are not in this repository. The next pull request to merge brings their state up to date.
- Steps that run in parallel all edit this file. Merge `main` into your branch before your last commit, and leave the other steps' rows as `main` has them. The private steps' rows are the exception, as the line above says.
- Put a question for the owner in the "Open questions" column and in your update to the owner. Keep working unless the question is one of the decision points below.

## Steps

In the order the playbook runs them.

### Now, side by side

| Step | What | State | Pull request | Open questions |
|---|---|---|---|---|
| 1 | Write the brief into the repository | merged | [#1](https://github.com/Sheckyboy88/chess-insights/pull/1) | None |
| 8 | Private | in progress | | |

### Then one after another, each merged before the next begins

| Step | What | State | Pull request | Open questions |
|---|---|---|---|---|
| 2 | Build the safety net and a real project structure | merged | [#2](https://github.com/Sheckyboy88/chess-insights/pull/2), and [#3](https://github.com/Sheckyboy88/chess-insights/pull/3) after it | For the owner: open your own report on the live site and say what it showed and how long it took. No cloud machine can load a real archive, so nothing else checks the site against one. |
| 3 | Rebuild how games get in | not started | | |
| 4 | Build the evidence engine | not started | | |
| 4b | Red-team the evidence engine | not started | | |

### Then in parallel

| Step | What | State | Pull request | Open questions |
|---|---|---|---|---|
| 5 | Add the career layer | not started | | Part of it was built early, at the owner's request: see "Outside the order" below, and "Notes for step 5". |
| 6 | Take the engine to history scale | not started | | |
| 7 | Add comparisons with players like you | not started | | |
| 9a | Render three art directions | not started | | Leads to decision B |

### Then

| Step | What | State | Pull request | Open questions |
|---|---|---|---|---|
| 9b | Build the design system and turn the report into a story | not started | | Waits for decision B |
| 10 | Give people something to post | not started | | Its part 3 (instant share pages) waits for decision D and for the host from step 11 |
| 11 | Move to a real home | not started | | Waits for decision C |
| 12 | Private | not started | | |
| 13 | Private | not started | | |

### Outside the order, at the owner's request

| What | State | Pull request | Open questions |
|---|---|---|---|
| The career section: the career picture, records (the longest streaks and twelve more), every streak, a calendar of days played, year by year, when you play, and a preview of the part a visitor would pay for. The owner asked on 16 December 2026 for free stats with the rest paid for, more records, and spectacular visuals. | in review | [#5](https://github.com/Sheckyboy88/chess-insights/pull/5) | Decision E: payments are off, and the paid part can only be previewed. |

### Step 14, at three checkpoints

| Run | When | State | Report sent to the owner |
|---|---|---|---|
| First | After step 4b | not started | |
| Second | After step 9b | not started | |
| Third | Before launch | not started | |

At each checkpoint, also ask the owner to open a real report in a real browser and say what it showed and how long it took. Cloud machines cannot load real chess.com archives.

## Decision points

The places where the playbook stops work until the owner answers. The full wording is in Part 1 of the playbook. Keep going on everything that does not depend on the answer. Separately, ask the owner before any action that cannot be undone.

| | Decision | What waits for it | State |
|---|---|---|---|
| A | Name | Nothing yet. The working title "Chess Insights" stays, held in one place in the code, until the owner chooses. | Not reached |
| B | Art direction | Step 9b. It does not start until the owner picks one. | Not reached |
| C | Hosting | The move in step 11. Prepare everything else meanwhile. | Not reached |
| D | Stored summaries | Step 10, part 3 (instant share pages). Build the other parts of step 10 meanwhile. | Not reached |
| E | Charging | Collecting any email address in step 12's demand test, and any billing. Also the career section's paid part, which is off until then. | Asked on 17 December 2026 |
| F | Launch | Publishing. Step 13 only produces drafts. | Not reached |

Record each answer here with its date, and add it to the decisions log in `CLAUDE.md`. For A, E and F, record only that the owner answered, the date, and whatever already ships on the site.

## Smaller defects from the review

These are item 5 of "Evidence from the review" in the playbook. Close each one in the step where it fits, tick it here in that step's pull request, and add the pull request number. "Fits" is step 1's suggestion. Move a defect if another step turns out to be the better place.

- [ ] **Opening names.** `family()` cuts opening names at the first of Opening, Defense, Game, Gambit, Attack, System or Countergambit. Fits: step 5, which builds the repertoire from moves and not from chess.com's names.
  - [ ] Every "King's Pawn Opening" and "Queen's Pawn Opening" line lands in one row.
  - [ ] "Italian Game" and "Giuoco Piano Game" appear as two openings.
  - [ ] "Nimzowitsch Larsen Attack" loses its hyphen.
- [ ] **Whose opening.** "As White: Sicilian Defense" reads as the player's choice when it was the opponent's. Fits: step 5.
- [ ] **Filters in the URL.** The filters (`cls`, `tc`, `per`, `rated`) are not in the URL. Fits: step 9b, item 5.
- [ ] **Card heights.** Paired cards stretch to equal height and leave blank space. Fits: step 9b.
- [ ] **Score wording.** "Score (wins + half of draws)" needs plain words. Fits: step 4, which rewrites the headline and the findings, or step 9b.
- [ ] **Loading announcements.** The loading status is announced to screen readers again on every repaint. Fits: step 3, which rebuilds loading.
- [ ] **Focus lost with the status.** The status area is drawn afresh each time, so a button in it that has the keyboard focus loses it: after "Cancel" the focus is on nothing, and the next Tab goes on from where the button was, to the foot of the page and not to the username box. The same happens to "Cancel" on each line of progress. It was so before step 2. Rule 5 asks for better. Fits: step 3 or step 9b. (No test. Seen by step 2's last review in Chromium.)
- [x] **Unescaped value.** The tile label built from `R.cls` (about line 755 of `index.html` at `086c8f4`) was the one remote value written to the page without escaping. Closed in step 2 ([#2](https://github.com/Sheckyboy88/chess-insights/pull/2)): `src/ui/report-html.ts` escapes it. Two tests hold it there: `tests/unit/ui/report-html.test.ts`, "escapes the kind of game in the rating tile", and `page-report.test.ts`, "changed on purpose", which shows the old page drawing an element from that value and the new page drawing text.
- [x] **Privacy claim.** The home page says nothing is sent to any server except chess.com, while the page loaded Google Fonts and could fall back to unpkg for the engine. Closed in step 2 ([#2](https://github.com/Sheckyboy88/chess-insights/pull/2)): the build serves the same two fonts itself, and the engine has no fallback. The price was decided on purpose: the page no longer opens from a file on disk. One loose end is listed under "Also found by step 2" (the avatar).
- [ ] **Missing site basics.** Fits: step 11.
  - [ ] Preview image
  - [ ] Canonical URL
  - [ ] Sitemap
  - [ ] Robots file
  - [ ] Favicon. The page has a small inline SVG icon today (line 11). There is no icon file and no touch icon.
  - [ ] Manifest
  - [ ] 404 page
  - [ ] Privacy policy
  - [ ] Terms
- [ ] **Caching.** GitHub Pages sends `cache-control: max-age=600` for everything, including the 7 MB engine. Fits: step 11, on the new host.

### Also found by step 1

Step 1 and its reviewers found these in the evidence and in the code. No step's brief mentions the first four. Step 11's brief covers the fifth, but Lichess becomes a source in step 3. They are listed here to keep them from being lost.

- [ ] The engine card says ten losses take "about a minute". The reviewer measured 12 seconds. Fits: step 6.
- [ ] A move that turned a forced mate into +3.2 was labelled a blunder. Fits: step 6.
- [ ] The engine check shows no board and no better move. Step 6 keeps single-game detail to a link out, which answers the board. Decide there whether a better move belongs on this site. Fits: step 6.
- [ ] 21% of text on the phone report is under 13px. Fits: step 9b.
- [ ] The not-affiliated statement names chess.com only. The copy in the hero is hidden as soon as a username is submitted, so a report carries the statement in the footer alone. Fits: step 3, when Lichess becomes a source, and step 11 at the latest.

### Also found by step 2

Step 2 moved the code without changing what it does, so it kept every defect it found. Each one below is pinned by a test, named here, so that the step that fixes it has to change that test and say so. A few have no test: the line then says so, and says how the defect was seen. How to do that honestly is in [tests/README.md](../tests/README.md).

Loading. Fits: step 3, which rebuilds it.

- [ ] A second username typed while the first is loading shows "Stopped. Enter a username to start again." over the second lookup's own line, until its first answer arrives. (`page-trouble.test.ts`, "says "Stopped" over the second name".)
- [ ] A lookup that is replaced by another still draws its report if every month of it was in the browser's cache, and its name takes first place in the list of recent names. The second lookup then loads over it. (`page-trouble.test.ts`, "draws a replaced name after all".) Both this and the line above come from one habit: an answer about a lookup that has been replaced is still acted on. The new page keeps that habit for answers from the same worker, and drops answers that come from the other worker (the sample's), which the old page could not have had. The habit reaches a little further than it did: an answer takes a moment to cross from the worker, so a line of progress, an error or a report that was already on its way when the second lookup began is drawn after the second lookup's first line, where the old page had drawn it before. What the page shows in the end is the same. (`tests/unit/ui/app-workers.test.ts`, "is acted on as it comes".)
- [ ] After a username fails, "Try again" loads the last username that worked, not the one that failed. When none has worked yet, it loads whatever the username box holds at that moment, which is the name that failed unless the visitor has typed in the box since. (`page-trouble.test.ts`, "keeps the old report and its filters hidden".)
- [ ] One game that cannot be read loses its whole month. The report opens without that month, says only that the month could not be loaded, and asks for it again on every visit. (`page-trouble.test.ts`, "loses a whole month to one game in it that cannot be read".)
- [ ] A stored month with no list of games in it fails the whole load with the browser's own error text. (`page-cache.test.ts`, "fails the whole load on a stored month".)
- [ ] When the browser's `ci-users` entry is not a list of names, every load fails with the browser's own error text, and when it is the text `null` the page stops as it opens. Anything else on the same origin could write that entry. (`page-cache.test.ts`, "when what is stored under its name is not a list of names".)
- [ ] The page hands each month to the cache and does not wait for the write, so a visitor who leaves the moment the report appears can lose the last month written. (`tests/unit/data/loader.test.ts`, "is handed each month and not waited for".)
- [ ] "1 months came from this browser's cache." (`tests/unit/ui/small-parts.test.ts`.)

The engine check. Fits: step 6.

- [ ] A check that is still running when the filters change paints its result into the card of the new selection: losses of every game type under a heading of rapid games. (`page-engine.test.ts`, "paints the result into the card of the new selection".)
- [ ] A check that is still running when another player's report arrives paints the first player's losses into the second player's report. (`page-engine.test.ts`, "paints one player's losses".)
- [ ] Changing the selection brings the button back while a check runs, and a second check then shares the engine with the first. (`page-engine.test.ts`, "does the same when a second check is started".)
- [ ] A loss whose opponent is missing from the archive stops the whole check with the browser's own error text. (`page-engine.test.ts`, "stops on a loss with no opponent".)
- [ ] "Try again" after a check has stopped checks ten losses, whatever number was chosen before. (`page-engine.test.ts`, "check ten losses after "Try again"".)
- [ ] An evaluation that rounds to nothing keeps its sign: four hundredths of a pawn is shown as "+0.0". (`tests/unit/ui/engine-html.test.ts`.)

Elsewhere.

- [ ] The privacy sentence names "chess.com's public API". The page also asks for the player's avatar at the address their chess.com profile gives, which is chess.com's image host. It sends no referrer. Either the sentence should say so or the page should stop drawing the remote picture. Fits: step 9b, which rewrites the copy, or step 3. (`page-load.test.ts`, "shows an avatar only from an https address".)
- [ ] A browser that cannot start the engine from the site's own copy now gets "The engine could not start in this browser" where the old page would have tried a second copy on unpkg.com. Nobody has measured how often the first copy fails. Fits: step 6, which rebuilds the engine at scale. (`page-engine.test.ts`, the two tests named "changed on purpose".)
- [ ] Choosing a game type draws the whole row of filters again, so the keyboard focus falls back to the top of the page and a keyboard user has to find the row again. The two boxes and the tick keep the focus. Rule 5 asks for better. Fits: step 9b. (`tests/e2e/parity.spec.ts`, "choosing a game type from the keyboard".)
- [ ] The page names Stockfish's licence and links to its source repository. The licence text the site serves (`engine/Copying.txt`) and the note beside it that names the exact source (`engine/README.md`) are linked from nowhere on the page. It was so before step 2. Fits: step 11, with the other site basics.

The page's own files. New in step 2, because the page is now a page, a stylesheet, a script and two workers.

- [ ] A name submitted in the moment between the form being drawn and the end of the page being read is sent off by the browser as a plain form, and the page opens again empty. The old page had the same moment. From the end of the page onward the form, the recent names and "Cancel" are held until the script takes them. Fits: step 9b, which rebuilds the page. (No test: `tests/README.md` says why under "Deliberate differences".)
- [ ] A worker whose file is slow to arrive, and neither arrives nor fails, is waited for without a word: the page shows "Looking up" and "Cancel", and "Cancel" is answered with "Stopped" only when the worker comes. The worker then reads the lookup before the "Cancel" behind it, so the lookup's first request, for the profile, is sent to chess.com although the visitor had stopped it. Rule 2 asks for better. The old page had no worker, and its "Cancel" answered at once. Fits: step 3, which rebuilds loading. (No test. Seen by the last two reviews in Chromium with the file held back.)
- [ ] "Reload the page", in the sentence a page shows when its script did not arrive, is a link to the page's own address. A browser may answer that from its cache for the ten minutes GitHub Pages allows, so after a release that replaced the script the link can show the same sentence again. The browser's own reload asks the server. When the link carries a name it is a new address and is always asked for. Fits: step 11, with hosting. (No test. Seen by the last review in Chromium against a server that sent `max-age=600`.)
- [ ] A worker that stops after it has delivered a report is started again by the engine check, and the new worker does not know when the visit began. The sample's worker then writes its career around 1970, finds none of the games asked for, and the engine card says it could not read their moves. Fits: step 3, by sending the visit's time with every request. (No test. Seen by asking a worker that never had the lookup for one game's moves: it answers with none. See `src/worker/host.ts`.)
- [ ] A stylesheet that does not arrive leaves the page plain and working, and nothing says so. Fits: step 9b. (No test. Seen in Chromium.)
- [ ] The engine starts only if its `.wasm` file is served as `application/wasm`. Served as `application/octet-stream`, it had not answered after 40 seconds in Chromium, and the card gives up at 135. GitHub Pages serves the file correctly, and the check of the live site runs the engine on every deploy. A new host must serve it the same way. Fits: step 11. (`tests/live/live.spec.ts`, "the sample report opens and Stockfish checks five of its losses".)

The tests and CI. Found on 14 December 2026, when the first run of `main` after step 2 failed.

- [ ] **Why Chromium had no picture to give.** One comparison of the home page stopped on "Unable to capture screenshot", on files that had passed 17 minutes before, and a second run of the same commit passed. What brought it about is not known. Known: two things bring those words, and in both the browser's GPU process dies while the picture is taken. A page too tall for Chromium to draw does it every time. Killing that process four times during one picture does it often, and how often depends on when the kills land: 31 times of 40 with one script, 7 of 40 with another. Keeping the machine busy does not. Not known: whether the GPU process died on CI that day, and of what. CI keeps nothing the browser says about itself. Since [#3](https://github.com/Sheckyboy88/chess-insights/pull/3) a refused picture is taken again once, and the run's page on GitHub carries a warning with the page's address, the browser's GPU process then and before its first picture, how many GPU processes the browser has lost by its own count and how each ended, and the machine's load and free memory. "crashed" is a process ended by a signal that a fault raises, as when it stops itself for a page too tall ("exit code 5", or 100 on a machine that keeps a core dump). "killed from outside" is one ended by a kill signal, which is what a machine short of memory sends. Whoever sees the first real warning: write here what it shows. If that is not enough, the browser's own output says more, and Playwright passes it on when it is run with `DEBUG=pw:browser` (about 500 lines for a whole run). One lead, not followed: with Playwright's older way of taking pictures (`PLAYWRIGHT_LEGACY_SCREENSHOT=1`), killing the GPU process brought no refusal in 12 tries of 12. A page too tall is refused under it all the same. Nothing shows that this is what happened on CI, and that setting changes how every picture is taken. Fits: whoever sees the warning. (`tests/e2e/pictures.spec.ts`, `tests/unit/e2e/retake.test.ts`, and "A picture the browser could not take" in `tests/README.md`.)
- [ ] **A run can spend most of its time fetching system packages.** Every run installs the browsers' system packages from Ubuntu's mirror. On 14 December one run spent 15 of its 22 minutes there, and a deploy waits for that. Fits: step 11, with hosting. (No test. Seen in the steps of [run 21](https://github.com/Sheckyboy88/chess-insights/actions/runs/49342676020).)
- [ ] **The comparison of Stockfish's own verdicts can skip itself.** "Stockfish itself gives the same verdicts on the same five losses" puts the two pages' results side by side only if no search took 330 ms or more of its 400, because a search that runs out of time does not give the same answer twice. On a slower machine it skips, and the run is green with "1 skipped" in its summary. Every run on CI has run it so far. On a cloud machine it skipped itself in four full runs on the afternoon of 14 December, when the machine was slow, and ran in the others. Fits: step 6, which rebuilds the engine check. (`tests/e2e/parity.spec.ts`.)

### Also found by the career section

The career section's reviewers found these in what the page already did. Neither is new, and neither was changed.

- [ ] **The focus ring is faint.** The site's focus colour, `--focus: #ffb703`, is 1.6 to 1 against `--zone` and 1.7 to 1 against white, where WCAG 2.2 AA asks 3 to 1 of what shows a control's state (1.4.11). The career section uses the same ring, so that the site has one. Fits: step 9b. (No test. Measured by the career section's second reviewer.)
- [ ] **The rating chart's note cannot be put away with Escape.** Pointing at the chart shows a note that only moving the pointer away hides. WCAG 2.2 AA asks that it can be dismissed without moving the pointer (1.4.13). The career section's picture does that. Fits: step 9b. (No test. Seen in Chromium.)

## Notes for step 3

Left by step 2. Delete each note once it is dealt with.

- **The request pattern is pinned.** The page tests compare every request and its timing with the old page: profile, list of archives, then every month newest first with four in flight, attempts 0.7 seconds apart and doubling. Step 3 replaces that on purpose. Retire or narrow those comparisons in the same pull request and list them there, as "When a step changes behaviour on purpose" in `tests/README.md` describes.
- **The cache format is shared with the old page.** Database `chess-insights` version 1, store `months`, value `{ s: 3, g, v }`. `tests/e2e/releases.spec.ts` checks that each release reads what the other wrote. A new format needs a new format number, so that an older page ignores it, and a decision about returning visitors' cached months.
- **Nothing has been checked against a real archive.** The fixtures follow the fields the old page read. `src/fixtures/README.md` lists what is assumed: among other things whether daily games carry clock comments, and how chess.com writes a game with no opening. Ask the owner to save one month of his own archive from his browser, and compare.
- **Three seconds.** Rule 4 is not met and step 2 did not try. On the 20,000-game fixture the report arrives only when every month has been downloaded and read. The fixture and its mock account are there to measure against: `?u=synthetic-player-20000-games` in `npm run dev`.
- **The mock API can fail in the ways chess.com can.** One 429 and then an answer, a dropped connection, two months that never arrive, every month refused. Use these accounts, and add to them, before trusting a new loader.
- **The mock's refusal is the kind a page can read.** `synthetic-archives-refused` answers every month with 403, chess.com's text and a CORS header, so the page sees the status and could read the text. The playbook's evidence says a refusal can also arrive without CORS headers. A page sees that one as a dropped connection, with no status and no text, which is what `synthetic-connection-drops` gives once per month. Before step 3 writes its message for a refusal, it needs an account that is refused that way every time, and a decision about what the page says when it cannot tell a refusal from a bad connection.
- **Audit the loading code's tests before changing it.** `npm run audit:mutations -- src/data` makes small deliberate mistakes in the loading code and lists the ones no test notices. Step 2 ran the audit over the analysis (`src/core`) only. See "The mutation audit" in `tests/README.md`.
- **How a part that does not arrive is handled.** `src/worker/connect.ts` starts a worker again after it has failed, and `src/ui/first-paint.ts` holds the form, the recent names and "Cancel" until the script takes them. Both are small and both are step 2's answer to a page that now comes in five files (the page, its stylesheet, its script and two workers). Step 3 moves more work into the worker: keep the tests in `tests/e2e/parts.spec.ts` passing, or replace them with ones for what it builds. What is left as it is about those files is listed above under "The page's own files".

## Notes for step 3, from the career section

- **The first visit has about 1.4 KB left.** The page, its stylesheet, its script and the loading worker came to 30,522 bytes compressed of the 32,000 that `tests/build/dist.test.ts` allows, after the career section added its wiring to `src/ui/app.ts` (30,048 before it). Vite's helper around `import()` would have added another 983 bytes, so the build gives it one line (`importWithoutHelper` in `vite.config.ts`); a second `import()` keeps that line as long as it too is given nothing to fetch first. A change to the page's own script that needs more has to move something out of it or ask the owner to raise the limit.
- **The career section is drawn from `renderBody()`**, with the games the filters keep and all the player's games, and its script is fetched in `start()`. A new loader that hands the page its games another way should keep both calls.
- **A tab opened before a release** asks, at its next lookup, for the career script that release had, and a deploy has removed it. The section then says "Part of this page didn't download" and asks for a reload. The loader worker can meet the same, which is why `src/main.ts` starts it as the page opens. Keeping the files of the release before for a while would end both. Fits: step 3, or step 11 with the new host.

## Notes for step 4

Left by step 2.

- **A career with nothing planted in it still gets findings.** `src/fixtures/README.md` has a table of what today's analysis says about each fixture and about a career where no effect was planted. Today's thresholds report differences that are chance. The fixtures keep the truth beside every game (`truth` in the generator), so a new evidence rule can be scored against it: how often it finds what was planted, and how often it finds something in nothing.
- **The golden files pin today's numbers.** When step 4 changes a number on purpose, retire the golden comparison for it as `tests/README.md` describes. Do not rewrite a golden file from the new code.
- **Score a rule against the chance each result was drawn from, not against the planted sizes.** A group of games shows the planted effect, plus whatever else falls on the same games, plus the rating's own mark, plus chance. In the 3,000-game fixture the sixth game of a sitting or later scores 10.1 points below the first, where 3 were planted: 4.6 planted in all, 0.1 from the rating, 5.4 chance. `truth.p` beside each game is the chance its result was drawn from, and `truth.elo` is the part that is not planted. `src/fixtures/README.md` has the figures, and `tests/unit/fixtures/document.test.ts` works them out.
- **The clock's planted pace shows as much less.** The player spends thinking time 1.2 times as fast, and over a career has used about 1.07 times the opponents' time, because a clock stops at zero. And the site records the last clock of a side that lost on time as zero, whatever the archive shows. A rule about clocks has both to deal with. The clock comparisons in `tests/unit/fixtures/career.test.ts` rest on the three fixtures and one career with nothing planted. Run them over other seeds (`seededFixture`, `nullFixture`) before trusting a rule about clocks.

## Notes for step 5

Left by the career section, which built part of this step early at the owner's request.

- **Built:** records (longest winning and losing streaks, the longest run without a loss, most days in a row, the biggest upset, the quickest checkmate, the longest game, the busiest day, the longest sitting, the best and worst days for rating, the biggest climb, the longest break, hours at the board, the peak rating), every streak by length, year by year, a calendar of every day played, live games by weekday and hour in the visitor's time zone, and the signature picture: every game a square in the order played, a month a row, coloured by result, and any game opened from it on chess.com. `src/core/records.ts` and `src/ui/career/`.
- **Not built:** eras, rivals and the repertoire, the "total hours" record over daily games, and a picture that can be shared.
- **Free and paid.** `FREE` and `PAID` in `src/ui/career/html.ts` say which records anyone sees and which the pass adds. Payments are off, so today every report shows the free part only. See the decisions log.
- **Colours.** The section's green, grey and red are each at least 3 to 1 against the picture's background and the page's, and a win and a loss stay apart in simulations of protanopia and deuteranopia, in light and in dark. Measured as the CIEDE2000 difference between a win and a loss under Machado's simulation (2009) at full severity: protanopia 15.0 in light and 30.7 in dark, deuteranopia 31.3 and 17.2. The report's older pair: protanopia 13.6 and 14.1, deuteranopia 12.5 and 10.8. So under protanopia in light the section's pair is only a little further apart than the report's. The report's grey is also under 3 to 1 against `--zone`. Step 9b sets one palette for both.
