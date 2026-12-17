# Roadmap

The status board for the run-book in [PLAYBOOK.md](PLAYBOOK.md). Read it at the start of every session, after [CLAUDE.md](../CLAUDE.md) and the playbook.

Last updated on 17 December 2026 by step 3.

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
| 3 | Rebuild how games get in | in review | [#4](https://github.com/Sheckyboy88/chess-insights/pull/4) | |
| 4 | Build the evidence engine | not started | | |
| 4b | Red-team the evidence engine | not started | | |

### Then in parallel

| Step | What | State | Pull request | Open questions |
|---|---|---|---|---|
| 5 | Add the career layer | not started | | |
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

### Step 14, at three checkpoints

| Run | When | State | Report sent to the owner |
|---|---|---|---|
| First | After step 4b | not started | |
| Second | After step 9b | not started | |
| Third | Before launch | not started | |

At each checkpoint, also ask the owner to open a real report in a real browser and say what it showed and how long it took, and to save from that browser one month of their own chess.com archive and their own Lichess export, so that the fixtures can be compared with real games. Cloud machines cannot load real chess.com archives, and this project asks Lichess nothing from them either. What only a real browser can check is listed in [DATA.md](DATA.md) under "What could not be verified", and what the fixtures assume about real games is in [src/fixtures/README.md](../src/fixtures/README.md).

## Decision points

The places where the playbook stops work until the owner answers. The full wording is in Part 1 of the playbook. Keep going on everything that does not depend on the answer. Separately, ask the owner before any action that cannot be undone.

| | Decision | What waits for it | State |
|---|---|---|---|
| A | Name | The step that renames the site carries the answer out. Until then the working title "Chess Insights" stays, held in one place in the code. | Answered on 17 December 2026 |
| B | Art direction | Step 9b. It does not start until the owner picks one. | Not reached |
| C | Hosting | The move in step 11. Prepare everything else meanwhile. | Not reached |
| D | Stored summaries | Step 10, part 3 (instant share pages). Build the other parts of step 10 meanwhile. | Not reached |
| E | Charging | Collecting any email address in step 12's demand test, and any billing. | Not reached |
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
- [x] **Loading announcements.** The loading status is announced to screen readers again on every repaint. Closed in step 3 ([#4](https://github.com/Sheckyboy88/chess-insights/pull/4)): the line above the report, which now shows how loading goes, is not a live region. What is worth hearing (the first report, the last, a stop, trouble) is said once, in a region of its own, and the report is drawn again at most every 2 seconds while months arrive. (`tests/unit/ui/app-workers.test.ts`, "the line above the report" › "tells a screen reader what is worth hearing, and only that", and `tests/unit/worker/host.test.ts`, "draws the report again at most every two seconds while months arrive, and once more, in full, when the last is in".)
- [ ] **Focus lost with the status.** The status area is drawn afresh each time, so a button in it that has the keyboard focus loses it: after "Cancel" the focus is on nothing, and the next Tab goes on from where the button was, to the foot of the page and not to the username box. It was so before step 2. Step 3 ([#4](https://github.com/Sheckyboy88/chess-insights/pull/4)) closed part of it. Progress is now a line above the report whose buttons ("Cancel", "Resume", "Try now") hand the keyboard to each other, and which hands it to the top of the report when it goes away. A part of the report that is drawn again keeps the keyboard where it was. (`tests/unit/ui/app-workers.test.ts`, "the keyboard", and "keeps the keyboard in the page when the line above the report goes away with it on "Cancel"".) Still lost: "Cancel" in the status area, pressed before the first line of progress; the same "Cancel" when that first line hides the status area; and "Try again" after an error. Each draws the status area again, or hides it, with the keyboard in it. Rule 5 asks for better. Fits: step 9b. (No test of those three. Seen in a test of the page written to check them, and not kept.)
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
- [x] The not-affiliated statement names chess.com only. The copy in the hero is hidden as soon as a username is submitted, so a report carries the statement in the footer alone. Closed in step 3 ([#4](https://github.com/Sheckyboy88/chess-insights/pull/4)): the hero and the footer both name Chess.com and Lichess. The copy in the hero is still hidden once a lookup starts, and the footer still carries the statement. (`static.test.ts`, "what the page says about itself" › "says, in the hero and in the footer, that it is not affiliated with Chess.com or Lichess".)

### Also found by step 2

Step 2 moved the code without changing what it does, so it kept every defect it found. Each one below is pinned by a test, named here, so that the step that fixes it has to change that test and say so. A few have no test: the line then says so, and says how the defect was seen. How to do that honestly is in [tests/README.md](../tests/README.md).

Loading. Fits: step 3, which rebuilds it.

- [x] A second username typed while the first is loading shows "Stopped. Enter a username to start again." over the second lookup's own line, until its first answer arrives. Closed in step 3 ([#4](https://github.com/Sheckyboy88/chess-insights/pull/4)): anything a worker sends about a lookup that a newer one has replaced is dropped. (`page-trouble.test.ts`, "says nothing more of the first name once a second is typed during its load, where the old page said "Stopped" over the second name", and `tests/unit/ui/app-workers.test.ts`, "an answer about a lookup that another has replaced, from the worker that has both" › "is dropped: the replaced lookup’s line, its stop and its error write nothing".)
- [x] A lookup that is replaced by another still draws its report if every month of it was in the browser's cache, and its name takes first place in the list of recent names. The second lookup then loads over it. This and the line above came from one habit: an answer about a lookup that had been replaced was still acted on. Closed in step 3 ([#4](https://github.com/Sheckyboy88/chess-insights/pull/4)), as the line above. (`page-trouble.test.ts`, "draws a replaced name no more when every month of it was kept, where the old page drew it after all", and `tests/unit/ui/app-workers.test.ts`, "is dropped when it is a report: the replaced name is neither drawn nor remembered".)
- [x] After a username fails, "Try again" loads the last username that worked, not the one that failed. When none has worked yet, it loads whatever the username box holds at that moment, which is the name that failed unless the visitor has typed in the box since. Closed in step 3 ([#4](https://github.com/Sheckyboy88/chess-insights/pull/4)): "Try again" asks again for the lookup that failed. (`page-trouble.test.ts`, "keeps the old report and its filters hidden behind a name that is then refused, and "Try again" tries that name again, where the old page loaded the last name that worked", and `tests/unit/ui/app-workers.test.ts`, "leaves "Try again" about the lookup that failed, and not about the report that was showing".)
- [x] One game that cannot be read loses its whole month. The report opens without that month, says only that the month could not be loaded, and asks for it again on every visit. Closed in step 3 ([#4](https://github.com/Sheckyboy88/chess-insights/pull/4)): the month is kept without that game, and the report says how many games could not be read. (`page-trouble.test.ts`, "keeps the rest of a month in which one game cannot be read, where the old page lost the whole month", and `tests/unit/data/chesscom.test.ts`, "keeps the rest of a month in which one game cannot be read, where the page before step 3 lost the whole month".)
- [x] A stored month with no list of games in it fails the whole load with the browser's own error text. Closed in step 3 ([#4](https://github.com/Sheckyboy88/chess-insights/pull/4)): every value the browser keeps is checked when it is read, and a month in another shape is left out and asked for again. (`page-cache.test.ts`, "loads the report over a stored month with no games in it at all, where the old page failed the whole load".)
- [x] When the browser's `ci-users` entry is not a list of names, every load fails with the browser's own error text, and when it is the text `null` the page stops as it opens. Anything else on the same origin could write that entry. Closed in step 3 ([#4](https://github.com/Sheckyboy88/chess-insights/pull/4)): the recent list is now `ci-careers`, and `ci-users` is read once to begin it, as an empty list when it is not a list. (`page-cache.test.ts`, "when what is stored under its name is not a list of names" › "loads the report when it is %s, where the old page could finish no load at all" and "follows a link and loads the report when it is %s, where the old page stopped as it opened and could finish no load".)
- [x] The page hands each month to the cache and does not wait for the write, so a visitor who leaves the moment the report appears can lose the last month written. Closed in step 3 ([#4](https://github.com/Sheckyboy88/chess-insights/pull/4)): a month and the details of its games are kept in one transaction, and the report hears of the month only once that transaction has completed. (`tests/unit/data/chesscom.test.ts` and `tests/unit/data/lichess.test.ts`, "keeps each month, with the details of its games, before it tells the report of it", and `tests/unit/data/store.test.ts`, "resolves a put only once its transaction has completed".)
- [x] "1 months came from this browser's cache." Closed in step 3 ([#4](https://github.com/Sheckyboy88/chess-insights/pull/4)): the line above the report says "1 month was already in this browser." (`tests/unit/worker/words.test.ts`, "says how many months were already in this browser: %s".)

The engine check. Fits: step 6.

- [x] A check that is still running when the filters change paints its result into the card of the new selection: losses of every game type under a heading of rapid games. Closed in step 3 ([#4](https://github.com/Sheckyboy88/chess-insights/pull/4)), from its review: a check writes only into the card it was started in, and stops once that card is drawn again. (`page-engine.test.ts`, "stops the check when the filters change, and leaves the new selection's card waiting to be started, where the old page painted the old selection's losses into it", and `tests/unit/ui/app-workers.test.ts`, "stops when its report is drawn again for another selection, and leaves the card drawn there waiting to be started".)
- [x] A check that is still running when another player's report arrives paints the first player's losses into the second player's report. Since step 3 the check asks for no months, so typing a name no longer stops it while it fetches them, as it could on the old page: the losses reach the next report whenever that report arrives before the check ends. Closed in step 3 ([#4](https://github.com/Sheckyboy88/chess-insights/pull/4)), from its review: a check stops once another lookup takes its report's place, and the worker gives the moves of losses only for its newest lookup. (`page-engine.test.ts`, "leaves the next player's report alone when it arrives before the check ends, where the old page painted the first player's losses into it", and "stops the check when another name is typed: the old page while it asks for months, the new page, which asks for none, at the loss it has got to". `tests/unit/ui/app-workers.test.ts`, "the engine check". `tests/unit/worker/host.test.ts`, "are not read for a lookup that another lookup has replaced".)
- [x] Changing the selection brings the button back while a check runs, and a second check then shares the engine with the first. Closed in step 3 ([#4](https://github.com/Sheckyboy88/chess-insights/pull/4)), from its review: the first check stops once its card is drawn again, and a second check waits for the engine to answer the first one's last position before it asks about its own. (`page-engine.test.ts`, "gives a second check started while the first runs the engine to itself, where the old page let the two share it", and `tests/unit/ui/app-workers.test.ts`, "waits for the engine to answer the position an earlier check asked about before it asks about its own".)
- [x] A loss whose opponent is missing from the archive stops the whole check with the browser's own error text. Closed in step 3 ([#4](https://github.com/Sheckyboy88/chess-insights/pull/4)): the check reads each loss from what the browser keeps, and checks it. (`page-engine.test.ts`, "checks a loss with no opponent in the archive, where the old page stopped the whole check".) How it lists that loss is under "Also found by step 3".
- [ ] "Try again" after a check has stopped checks ten losses, whatever number was chosen before. (`page-engine.test.ts`, "checks ten losses after "Try again", whatever number was chosen, as it always has".)
- [ ] An evaluation that rounds to nothing keeps its sign: four hundredths of a pawn is shown as "+0.0". (`tests/unit/ui/engine-html.test.ts`, "keeps the sign of an edge too small to show, as the page always has".)

Elsewhere.

- [x] The privacy sentence names "chess.com's public API". The page also asks for the player's avatar at the address their chess.com profile gives, which is chess.com's image host. It sends no referrer. Either the sentence should say so or the page should stop drawing the remote picture. Closed in step 3 ([#4](https://github.com/Sheckyboy88/chess-insights/pull/4)): the sentence no longer names the hosts the page asks. It says where games come from, "Your games come from chess.com or Lichess straight to this browser and stay in it.", which the picture does not contradict. The picture is still drawn, with no referrer, and [DATA.md](DATA.md) lists it among the page's requests. Since step 3's review it is drawn only from chess.com's image host, whatever the profile gives. (`CHANGED_WORDS` in `tests/support/twin.ts`, which holds the new sentence, `page-load.test.ts`, "shows an avatar only from an https address, and links only to chess.com", and `tests/unit/ui/small-parts.test.ts`, "shows the picture only from chess.com's image host, and sends no referrer with it".)
- [ ] A browser that cannot start the engine from the site's own copy now gets "The engine could not start in this browser" where the old page would have tried a second copy on unpkg.com. Nobody has measured how often the first copy fails. Fits: step 6, which rebuilds the engine at scale. (`page-engine.test.ts`, the two tests named "changed on purpose".)
- [x] Choosing a game type draws the whole row of filters again, so the keyboard focus falls back to the top of the page and a keyboard user has to find the row again. The two boxes and the tick keep the focus. Closed in step 3 ([#4](https://github.com/Sheckyboy88/chess-insights/pull/4)): a part of the report that is drawn again keeps the keyboard where it was, here on the chip that was pressed. (`tests/unit/ui/app-workers.test.ts`, "the keyboard" › "stays on a filter chip when the row of filters is drawn again around it".)
- [ ] The page names Stockfish's licence and links to its source repository. The licence text the site serves (`engine/Copying.txt`) and the note beside it that names the exact source (`engine/README.md`) are linked from nowhere on the page. It was so before step 2. Fits: step 11, with the other site basics.

The page's own files. New in step 2, because the page is now a page, a stylesheet, a script and two workers.

- [ ] A name submitted in the moment between the form being drawn and the end of the page being read is sent off by the browser as a plain form, and the page opens again empty. The old page had the same moment. From the end of the page onward the form, the recent reports and "Cancel" are held until the script takes them. Fits: step 9b, which rebuilds the page. (No test: `tests/README.md` says why under "Deliberate differences".)
- [x] A worker whose file is slow to arrive, and neither arrives nor fails, is waited for without a word: the page shows "Looking up" and "Cancel", and "Cancel" is answered with "Stopped" only when the worker comes. The worker then reads the lookup before the "Cancel" behind it, so the lookup's first request, for the profile, is sent to chess.com although the visitor had stopped it. Rule 2 asks for better. The old page had no worker, and its "Cancel" answered at once. Closed in step 3 ([#4](https://github.com/Sheckyboy88/chess-insights/pull/4)): what the page asks of a worker waits until the worker says it is ready, "Cancel" says "Stopped" at once, and a lookup stopped while it waits is taken back, so neither it nor the stop is sent. A worker that is only slow is still waited for. (`tests/unit/worker/connect.test.ts`, "a worker that has not said it is ready" › "never hears of a lookup that was stopped while it waited: the stop takes the lookup back, and neither is sent", and `tests/unit/ui/app-workers.test.ts`, ""Cancel" before the worker’s first word says "Stopped" at once".)
- [ ] "Reload the page", in the sentence a page shows when its script did not arrive, is a link to the page's own address. A browser may answer that from its cache for the ten minutes GitHub Pages allows, so after a release that replaced the script the link can show the same sentence again. The browser's own reload asks the server. When the link carries a name it is a new address and is always asked for. Fits: step 11, with hosting. (No test. Seen by the last review in Chromium against a server that sent `max-age=600`.)
- [ ] A worker that stops after its lookup has ended is not mentioned, and the one the next message starts in its place holds no report. The filters then change nothing, and the engine check says "There is no report to check.", until the visitor opens the report again. Step 3 sends the visit's time with every message, so the sample is no longer written around 1970, but the new worker still has nothing to draw from. Fits: a follow-up of step 3, or step 9b. (`tests/unit/worker/host.test.ts`, "the moves of losses, for the engine check" › "asked for before any lookup are answered with why". The page's side has no test.)
- [ ] A stylesheet that does not arrive leaves the page plain and working, and nothing says so. Fits: step 9b. (No test. Seen in Chromium.)
- [ ] The engine starts only if its `.wasm` file is served as `application/wasm`. Served as `application/octet-stream`, it had not answered after 40 seconds in Chromium, and the card gives up at 135. GitHub Pages serves the file correctly, and the check of the live site runs the engine on every deploy. A new host must serve it the same way. Fits: step 11. (`tests/live/live.spec.ts`, "the sample report opens and Stockfish checks five of its losses".)

The tests and CI. Found on 14 December 2026, when the first run of `main` after step 2 failed.

- [ ] **Why Chromium had no picture to give.** One comparison of the home page stopped on "Unable to capture screenshot", on files that had passed 17 minutes before, and a second run of the same commit passed. What brought it about is not known. Known: two things bring those words, and in both the browser's GPU process dies while the picture is taken. A page too tall for Chromium to draw does it every time. Killing that process four times during one picture does it often, and how often depends on when the kills land: 31 times of 40 with one script, 7 of 40 with another. Keeping the machine busy does not. Not known: whether the GPU process died on CI that day, and of what. CI keeps nothing the browser says about itself. Since [#3](https://github.com/Sheckyboy88/chess-insights/pull/3) a refused picture is taken again once, and the run's page on GitHub carries a warning with the page's address, the browser's GPU process then and before its first picture, how many GPU processes the browser has lost by its own count and how each ended, and the machine's load and free memory. "crashed" is a process ended by a signal that a fault raises, as when it stops itself for a page too tall ("exit code 5", or 100 on a machine that keeps a core dump). "killed from outside" is one ended by a kill signal, which is what a machine short of memory sends. Whoever sees the first real warning: write here what it shows. If that is not enough, the browser's own output says more, and Playwright passes it on when it is run with `DEBUG=pw:browser` (about 500 lines for a whole run). One lead, not followed: with Playwright's older way of taking pictures (`PLAYWRIGHT_LEGACY_SCREENSHOT=1`), killing the GPU process brought no refusal in 12 tries of 12. A page too tall is refused under it all the same. Nothing shows that this is what happened on CI, and that setting changes how every picture is taken. Fits: whoever sees the warning. (`tests/e2e/pictures.spec.ts`, `tests/unit/e2e/retake.test.ts`, and "A picture the browser could not take" in `tests/README.md`.)
- [ ] **A run can spend most of its time fetching system packages.** Every run installs the browsers' system packages from Ubuntu's mirror. On 14 December one run spent 15 of its 22 minutes there, and a deploy waits for that. Fits: step 11, with hosting. (No test. Seen in the steps of [run 21](https://github.com/Sheckyboy88/chess-insights/actions/runs/49342676020).)
- [ ] **The comparison of Stockfish's own verdicts can skip itself.** "Stockfish itself gives the same verdicts on the same five losses" puts the two pages' results side by side only if no search took 330 ms or more of its 400, because a search that runs out of time does not give the same answer twice. On a slower machine it skips, and the run is green with "1 skipped" in its summary. Every run on CI has run it so far. On a cloud machine it skipped itself in four full runs on the afternoon of 14 December, when the machine was slow, and ran in the others. Fits: step 6, which rebuilds the engine check. (`tests/e2e/parity.spec.ts`.)

### Also found by step 3

Step 3 rebuilt loading and found these on the way, in the code and in its tests, and kept them. Each is pinned by a test where there is one, named here. Where there is none, the line says how the defect was seen. [DATA.md](DATA.md) keeps its own list of where the code falls short of the two sites' documentation: see the last line.

Loading, and what the page says about it.

- [ ] **Findings from part of a career.** A report that was stopped, or whose site is in trouble, is drawn as final: it gives findings for the games that loaded, with a note of the months that have not, where a report that is still loading gives none. A question for step 4, which writes the evidence rules: should a career with months missing have findings, and if it should, how is each graded? (`tests/unit/worker/host.test.ts`, "chess.com blocking this browser" › "stops at once on 'Archive crawl was too heavy for this API', draws the report for what has loaded, and says what happened and when to try again".)
- [ ] **Drawn twice at once.** A report whose games are all in this browser already (an account brought up to date in the last five minutes in the same tab, or a PGN file) is still drawn first as a report in progress, and a moment later in full. The headline "Findings come once every game is in." and the tile "peak so far" can flash up, and a screen reader may hear "First report: 300 games so far." and then "Report ready: 300 games." Fits: a follow-up of step 3, or step 9b. (No test. Seen in a test of the worker written to check it, and not kept.)
- [ ] **A large report in a tab in the background.** A large report goes into the page a piece at a time, each piece on a timer of the page's own, and a browser slows the timers of a tab in the background: Chromium to one a second, and after five minutes to as few as one a minute. In a tab left behind while a long career loads, the report can then be whole, and the line above it say that every game is in, minutes late, or only once the visitor comes back, when the rest goes in at once. Fits: step 9b. (No test. Read from the code and from Chromium's account of its timers, not seen.)
- [ ] **The sample starts again on "Resume".** "Cancel" and then "Resume" on the sample report writes the sample afresh and builds it from its newest month again, where a real account carries on from what has arrived. The sample's worker makes a new store for each lookup (`src/worker/sample.worker.ts`). Nothing is downloaded either way. Fits: step 9b. (`tests/unit/worker/host.test.ts`, "the sample report" › "is written afresh for the clock of each lookup", shows the fresh start for a new lookup. "Resume" on the sample has no test of its own.)
- [x] **A pause is named whole.** The note under a paused site gives the whole pause, "Try again in about an hour", however much of it is left, so a visitor who reloads 50 minutes into it is still told about an hour. Closed in step 3 ([#4](https://github.com/Sheckyboy88/chess-insights/pull/4)), from its review: the note says what the pause has left, from "about an hour" down to "a minute". (`tests/unit/worker/host.test.ts`, "a site that asks this browser to slow down" › "is said to have as long left as it has, after part of it has passed, by this page or by one reloaded", and `tests/unit/ui/page-pause.test.ts`, "a site that is still paused when the visitor comes back" › "is said to be paused for as long as the pause has left, and is asked nothing until it ends".)
- [ ] **Trouble on one site is not said while the other loads.** In a career on both sites, the line above the report says nothing of a site that has stopped or been paused while the other is still loading: its title is "Loading games for …" and its note is empty until loading ends. A question for step 9b: should it say so at once? (`tests/unit/worker/words.test.ts`, "is loading while any account is, and says nothing yet of another in trouble".)
- [ ] **"Stopped answering" for four kinds of trouble.** Two failed months in a row, a 5xx, no answer, and an answer that is not JSON are all titled "chess.com stopped answering", or the same of Lichess, with "Try again in a few minutes." A site that sent a 5xx or something that is not JSON did answer. Since step 3's review any other status that is not ok (a 400, or a 401 to a request without a token) is titled "chess.com answered with an error" and named ("It answered 400."), and a Lichess token that Lichess answers 401 is dropped and the games go on loading without it. Fits: step 9b, which rewrites the copy. (`tests/unit/worker/words.test.ts`, "chess.com, %s" and "names the status of an error".)
- [x] The sentence that a Lichess sign-in was refused, by the visitor at Lichess or by Lichess itself, goes to screen readers only, as the report opens. A sighted visitor sees the download carry on, and the offer to sign in again. Closed in step 3 ([#4](https://github.com/Sheckyboy88/chess-insights/pull/4)), from its review: the sentence is also shown in the line above the report, under how far the download has got, while its games load. (`tests/unit/ui/app-workers.test.ts`, "signing in with Lichess" › "opens the report without a token when the visitor said no at Lichess, and says so where it can be read and heard", and `tests/e2e/lichess.spec.ts`, "a visitor who says no at Lichess is brought back, and the games load without a token".)
- [ ] A PGN file chosen before the page's script has arrived is not read, and nothing says so: the lines that hold the page until then hold the form, the recent reports and "Cancel", and not the file. The browser may not notice the same file chosen again. Fits: step 9b, which rebuilds the page. (No test. Read from the code: `holdPage` in `src/ui/first-paint.ts` listens for no file, and the app does not look for one when it takes the page.)

A report of several accounts, and what the browser keeps.

- [ ] **Games with nothing to delete them.** A report goes on the recent list only once it is drawn in full, and an account's games are deleted only when it leaves that list. The games of a lookup that is replaced, or whose tab closes, before its full report, and of a PGN file read and then stopped or replaced before its report, stay in the browser until the visitor clears the site's data. Fits: a follow-up of step 3, or step 9b. (No test. Read from the code by step 3's review: `rememberCareer` in `src/ui/app.ts` and `drop` in `src/worker/host.ts`.)
- [ ] A PGN file being read to add to a report is stopped without a word when an account is taken out, or "Resume" or "Try now" is pressed, while it is read: the form stays open and says nothing. Fits: step 9b. (`tests/unit/ui/app-workers.test.ts`, "stops reading a file to add when another lookup starts, whether the report stays meanwhile or not".)
- [ ] The list of a report's accounts does not say what became of each: an account with no games in the report (no such player, a closed account, a download stopped before its first month) is listed like the rest, and the reason is given elsewhere: in a warning in the report, or in the line above it. Fits: step 9b. (`tests/unit/ui/small-parts.test.ts`, "lists an account that has nothing in the report, with its "Remove", and counts it, but is not named after it".)
- [ ] The filters' boxes are edged in `--line` on `--bg`, 1.27:1 in light and 1.37:1 in dark, under the 3:1 that WCAG 1.4.11 asks of a control's edge. It was so on the old page, whose stylesheet is kept word for word. The form that adds an account, which had the same edge, now uses `--mute` (6.4:1 and 8.0:1). Fits: step 9b. (`static.test.ts`, "draws the edge of each box of the form that adds an account at 3:1 or more against the page, light and dark (WCAG 1.4.11)", holds the form, and nothing holds the filters.)

Small things in what the page writes.

- [ ] "1 variant games (like Chess960) are left out." The count has no singular, as on the old page (`reportView` in `src/ui/report-html.ts`). Fits: step 9b. (No test: no fixture has a career with one variant game.)
- [ ] A loss whose opponent the archive does not name is listed in the engine check as "vs  (?)", with two spaces. Fits: step 6. (`page-engine.test.ts`, "checks a loss with no opponent in the archive, where the old page stopped the whole check".)
- [ ] A closed Lichess account is named in lower case, as the box leaves what was typed ("someplayer's Lichess account has been closed."), because the profile, which has the name's capitals, is not passed on once it says the account is closed (`syncLichess` in `src/data/lichess.ts`). Fits: step 9b. (`tests/unit/worker/host.test.ts`, "a lookup with nothing to show" › "of %s ends in the sentence the page shows, and says nothing after it", for a closed Lichess account.)
- [ ] A PGN file is refused above 200 MiB (209,715,200 bytes), and the refusal says "over 200 MB" (`MAX_FILE` in `src/data/pgn-upload.ts`). A file of 205 MB, as a Mac counts, is read. Fits: step 9b. (No test of the boundary.)

Reading games.

- [ ] A Lichess game without `createdAt` is dropped and not counted, where every other game that cannot be read is counted under the report ("1 game couldn't be read, so it is left out."). Lichess's specification says every game has one. Fits: a follow-up of step 3. (No test. Read from the code: `syncLichess` in `src/data/lichess.ts` files a game by its `createdAt` before it reads it.)
- [ ] In a game that starts from a set position with Black to move, the eight clock readings of the record go to the wrong sides: the first ply is counted as White's, as `parse.ts` has always counted it. Fits: step 6, whose blunder model reads the clock at every move. (`tests/unit/core/record.test.ts`, "counts the first ply as White's, as parse.ts does, also from a position with Black to move".)
- [ ] **A PGN file in no order of date is held whole.** A reading keeps each month once its last game is read, so a file whose months are mixed from end to end holds its player's games until near its end: 133 MB for 79,000 games in a file of 199 MB, in Node 22, where a file in order of date holds 24 MB. No phone's browser was measured. Fits: step 9b, or before launch. (`tests/unit/data/pgn-upload.test.ts`, "what a reading holds, and when it keeps a month", holds files in order of date only. The figures are in the message of the commit that made the reading keep months as it goes.)
- [ ] **Months of a file left behind.** A reading keeps a file's months as it goes. Stopped, it takes away what it kept of a file that is new, but a tab closed during the second reading leaves those months in the store with nothing that will delete them. Two tabs that read the same new file at once can lose months too: if one is stopped, it takes away what the other has kept so far, because a worker knows only its own readings. Fits: a follow-up of step 3, with the review's note that an account whose lookup never ends keeps its months for good. (No test. Read from the code: `readFile` in `src/data/pgn-upload.ts`.)
- [ ] **Times a file does not give.** A game from a file with a date and no time starts at midnight, and a game from Lichess's export ends when it starts, so the sittings of such a file, and anything else read from when games were played, rest on times the file does not give. Fits: step 4, which decides what may be claimed. (No test. Found by the review of step 3, in `when` and `dates` in `src/core/record.ts`.)

The tests.

- [ ] **The audit of the tests reaches only the analysis.** `npm run audit:mutations` was run over `src/core` in step 2, before step 3 added the rules of chess, the reading of the three sources and PGN files to it. `src/data`, `src/ui` and `src/worker` have never been audited, and the tool has no tests listed for `src/worker`, so it refuses that folder (`SUITES` in `tools/mutation-audit.ts`). Step 2 asked step 3 to audit the loading code's tests before changing it. Step 3 ran no audit: it checked its new modules by hand as it wrote them, making mistakes in them and seeing tests fail (commits `8a40ab4` and `fcc357f`), and those checks are not kept. Fits: a follow-up of step 3, before step 4 builds on the analysis. (See "The mutation audit" in `tests/README.md`.)

What the sites ask.

- [ ] **Where the code falls short of the two sites' documentation.** [DATA.md](DATA.md) lists three under that heading: a profile or a list of months answered 410 is asked for again at the next lookup, a 301 is not remembered, and a tab can leave the turn-taking without a word, when its database closes under it or a lease cannot be written, and then ask a site while another tab does, which rule 2 forbids. (Step 3 fixed the other five it found: a month answered 410, a `Retry-After` that would shorten Lichess's minute, two tabs asking for the same months, a Lichess token that had stopped working, and months blamed on chess.com while the browser was offline.) Delete each line there as it is fixed, and tick this when the list is empty. Fits: a follow-up of step 3, and before launch at the latest.
- [ ] **Whose token it is.** A Lichess token goes with the requests for the account the visitor pressed "Sign in with Lichess" for, the name the page asks Lichess to sign in. A visitor who signs in at Lichess as another account sends that account's token with those requests, and Lichess learns which of its accounts looked the player up. Asking Lichess whose token it is (`/api/account`, one request more) would close it. Fits: a follow-up of step 3. (No test: the stand-in signs in the account it is asked for. Read from the code: `finishSignIn` in `src/ui/app.ts`.)
- [ ] **A token kept after "Cancel".** "Cancel" pressed before the line above the report has appeared, in the page or before its script arrives, says "Stopped" and leaves the Lichess token in the tab with nothing on the page that could use it, until the next lookup gives it back or the tab closes. A reload of the same address uses it again. Fits: a follow-up of step 3. (No test. Read from the code: the "Cancel" handler and the start-up in `src/ui/app.ts`.)

## Notes for step 3

Left by step 2. Delete each note once it is dealt with, and this section with the last.

- **Three seconds.** Step 3 is done when the 20,000-game fixture shows a first report in under 3 seconds and the page's thread is never held for more than 100 ms (rule 4, and the step's brief). Step 2 did not try. Delete this note when the end-to-end tests that measure both pass on CI.

## Notes for step 4

Left by step 2.

- **A career with nothing planted in it still gets findings.** `src/fixtures/README.md` has a table of what today's analysis says about each fixture and about a career where no effect was planted. Today's thresholds report differences that are chance. The fixtures keep the truth beside every game (`truth` in the generator), so a new evidence rule can be scored against it: how often it finds what was planted, and how often it finds something in nothing.
- **The golden files pin today's numbers.** When step 4 changes a number on purpose, retire the golden comparison for it as `tests/README.md` describes. Do not rewrite a golden file from the new code.
- **Score a rule against the chance each result was drawn from, not against the planted sizes.** A group of games shows the planted effect, plus whatever else falls on the same games, plus the rating's own mark, plus chance. In the 3,000-game fixture the sixth game of a sitting or later scores 10.1 points below the first, where 3 were planted: 4.6 planted in all, 0.1 from the rating, 5.4 chance. `truth.p` beside each game is the chance its result was drawn from, and `truth.elo` is the part that is not planted. `src/fixtures/README.md` has the figures, and `tests/unit/fixtures/document.test.ts` works them out.
- **The clock's planted pace shows as much less.** The player spends thinking time 1.2 times as fast, and over a career has used about 1.07 times the opponents' time, because a clock stops at zero. And the site records the last clock of a side that lost on time as zero, whatever the archive shows. A rule about clocks has both to deal with. The clock comparisons in `tests/unit/fixtures/career.test.ts` rest on the three fixtures and one career with nothing planted. Run them over other seeds (`seededFixture`, `nullFixture`) before trusting a rule about clocks.
