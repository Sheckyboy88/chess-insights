# Playbook

This is the owner's run-book for rebuilding this site, written on 13 December 2026 as a message in the project chat. Parts 1 and 2 of that message are below the line, copied word for word.

Before you read it:

- Do not edit, reflow or reformat this file, and keep formatters and linters away from it. The one exception is correcting a copying error against the owner's original message. When the plan changes, record the change in [ROADMAP.md](ROADMAP.md) and in the decisions log in [CLAUDE.md](../CLAUDE.md).
- The run-book has a third part that is private. It holds steps 8, 12 and 13, and it is not in this repository. Never commit it, or anything those steps produce, except pages that ship on the site.
- Line numbers in the evidence refer to `index.html` at commit `086c8f4`, the version that was reviewed.
- In item 6 of the working method, "here" means the project chat where the owner posted the run-book.
- The text was written as a chat message and not as Markdown, so GitHub joins some of its lines and flattens the results table. The raw file shows it as written.

The message opened with these lines:

> RUN-BOOK: REBUILD CHESS INSIGHTS AS A FULL-HISTORY PRODUCT
>
> I had this site reviewed. This message holds what the review found, where I want to take the product, and sixteen steps. I want all of it done. Work through it on your own, in the order given, and stop for me only at the decision points in Part 1.
>
> Repository: Sheckyboy88/chess-insights (public). Live site: https://sheckyboy88.github.io/chess-insights/
> When it was reviewed on 13 December 2026 (commit 086c8f4) it was a single index.html of 1,051 lines on GitHub Pages, with no build step, tests or CI. If you cannot read and push to that repository from this project, stop and tell me.

Thirteen of the sixteen steps are in Part 2 below. The other three are the private ones.

---

PART 1. HOW TO RUN THIS

Goal
Make this the career retrospective for online chess players: a player's whole history, every game of every year, read honestly. Success is a visitor who gets a true and memorable account of their chess within seconds, wants to share it, and has a reason to come back.

Pace
Quality matters more than speed, and credits are not a constraint. Use fresh sessions, parallel work and independent reviewers wherever they improve the result. I expect this to take many sessions.

Working method
1. Save Parts 1 and 2 of this message word for word as docs/PLAYBOOK.md. Keep a status board in docs/ROADMAP.md: one line per step with its state (not started, in progress, in review, merged), its pull request and any open question. Start every working session by reading CLAUDE.md, docs/PLAYBOOK.md and docs/ROADMAP.md.
2. One step, one branch, one pull request. Give each step a fresh context where you can (a new thread, session or subagent), and run independent steps in parallel.
3. Prove each step. Run its tests, attach screenshots at 1440px, 390px and in dark mode for anything a visitor can see, and say plainly what you could not verify.
4. Before a merge, have a reviewer that did not write the code check the pull request. Fix what it finds.
5. Merge a step yourself once CI is green, its "done when" checks pass and the reviewer finds nothing blocking. After every merge, load the live site and confirm it works. If it is broken, revert first and fix second. If you cannot merge, tell me which pull request to merge and carry on from that branch.
6. After each step, post a short update here: what changed for a visitor, the pull request, what you verified and how, what you could not verify, and anything you need from me. Keep working while you wait for my answers.
7. Some steps say to propose a plan and wait for my go-ahead. In this run, write the plan into the pull request, have the independent reviewer challenge it, explain it to me in plain words in your update, and carry on. Stop only at the decision points below.

Order
- Start now, side by side: step 1 and step 8.
- Then 2, 3, 4 and 4b, one after another. Each merges before the next begins.
- Then in parallel: 5, 6, 7 and 9a.
- Then 9b, 10, 11, 12 and 13.
- Run step 14 at three checkpoints and send me its report each time: after 4b, after 9b, and before launch.

Decision points
Stop for my answer at each of these, and keep going on everything that does not depend on it.
A. Name. Step 8 gives me three candidates. Until I choose, keep the working title "Chess Insights" and hold the name in one place in the code, so that one edit changes it everywhere.
B. Art direction. Step 9a gives me three. Do not start step 9b until I pick one.
C. Hosting. Before step 11, recommend a host and a domain plan, and list exactly what I must do by hand. Prepare everything else and wait.
D. Stored summaries. Before you build the instant share pages (step 10, part 3), show me the storage and consent design and wait. Build the other parts of step 10 meanwhile. Part 3 also needs the host from step 11.
E. Charging. Before the demand test in step 12 collects any email address, show me where it would be stored and wait. Draft the message to chess.com; I will send it myself. Build no billing until I say so.
F. Launch. Step 13 produces drafts. I publish them.

Limits
- Spend no money and make no commitments in my name. No domains, paid plans, new accounts, emails, public posts, or messages to chess.com or Lichess.
- This repository is public. Commit no secrets. Commit nothing from Part 3 except pages that ship on the site.
- chess.com refuses game-archive downloads from cloud machines (see the evidence below). Do not disguise the client or look for a way around that. Develop against fixtures and a mock API.
- Visitors' game data stays in their browser until I approve decision D.
- Never skip, weaken or delete a test to get a green build. No force-pushes to main.
- The site must keep saying, where visitors can see it, that it is not affiliated with chess.com or Lichess.
- Ask me before any action you cannot undo.

What I will do
Cloud machines cannot load real chess.com archives. At each checkpoint, ask me to open my own report in my own browser and tell you what I saw and how long it took. From step 2 onward, keep a sample report one click from the home page, built from the fixtures, so I can try every release on my phone.

Evidence from the review

1. Most findings are noise.
The reviewer ran the site's own functions (CI.sessions, CI.stats and CI.findings from the core script) on "null" histories. A null history is a realistic blitz history in which each result is drawn again from the rating gap alone (Elo expected score, 12 points of edge for White, 4.7% draws), the two players' clock readings are swapped at random, and 27% of decisive games end on time whatever else happened. Nothing about openings, game length, streaks, sessions or clocks has any effect in such a history, so every finding of kind op, len, short, tilt, ses or clock is false.

   Games    Reports with a false finding    False findings per report    Headline is false
   200      47%                             0.6                          31%
   500      98%                             3.3                          92%
   1,000    100%                            4.1                          99%
   2,000    100%                            3.7                          100%
   5,000    89%                             1.7                          81%
   18,000   16%                             0.2                          12%

300 histories per row, 100 for the last. Most of the false findings are "best opening" and "weakest opening".
Causes: raw score percentages with no adjustment for opponent strength. Fixed thresholds (30 games, gaps of 4 to 8 points) when the chance error on a score from 30 games is about 9 points. Picking the best and worst of about a dozen groups. Universal facts presented as personal ones (nearly everyone scores better with White; many blitz losses end on time). And the rating system itself, which gives a slightly stronger opponent after a win.

2. The loader is fragile (function load in index.html, about lines 637 to 705).
- Four workers fetch months in parallel (line 686). chess.com's documentation says: "Serial access is unlimited. Parallel requests may trigger rate limiting, resulting in a '429 Too Many Requests' response."
- Finished months are cached in IndexedDB, which is right. A first visit to a 16-year account still makes 194 archive requests, and every visitor to a shared link repeats them.
- Nothing is drawn until the last month arrives.
- There is no circuit breaker. A failed month is retried and then skipped. If every month fails, the visitor ends at "No standard chess games found". A refusal that arrives without CORS headers is retried five times over about 10 seconds per month first.
- The engine check downloads months a second time (line 955), because the stored record keeps only the first 8 plies of each game.
- From a cloud machine, every monthly archive request returned HTTP 403 with this body: "Blocked: Archive crawl was too heavy for this API. Use If-None-Match, gzip, and a much lower rate — or ask on the Chess.com developer forum for bulk access." The profile, stats and archive-list endpoints still returned 200. A headless browser received a Cloudflare challenge. Other developers report that ordinary browsers still worked in November 2026.
- A caution on conditional requests. In a browser, a hand-set If-None-Match header triggers a CORS preflight, and chess.com may not answer it. Nobody has tested that from a real browser yet.

3. The engine is fast enough for the whole history.
Today it runs "go depth 12 movetime 400" on the last 5 to 20 losses and calls a move a blunder when the winning chance drops by 0.3 or more. Measured in one worker on a 4-core cloud machine: 578 positions in 12.4 seconds and 1,311 in 31.1 seconds, so about 45 positions a second. For 18,669 games that means about 7 minutes for one position per game, 21 minutes for three, and 8 hours for every position. The page says ten losses take "about a minute"; they took 12 seconds. A rate measured on 10 moves is drawn as a full bar. A move that turned a forced mate into +3.2 was labelled a blunder. There is no board and no better move shown.

4. Presentation.
- The hero shows one position with an evaluation bar, which is the look of single-game review.
- Phone at 390px: the first screen holds the hero, avatar, two buttons and four filter rows, and no finding. The report is 10,505px tall, 12.4 screens. 21% of text is under 13px.
- Contrast against the AA minimum of 4.5 to 1: white labels on the win, draw and loss colours measure 3.9, 3.1 and 4.3 (2.8 and 3.3 on win and loss in dark mode). The small green and red differences measure 3.9 and 4.3.
- No comparison with other players, no career view, nothing to share but a link, nothing that changes between visits, and no next step.

5. Smaller defects. Close each one in the step where it fits and tick it in docs/ROADMAP.md.
- family() cuts opening names at the first of Opening, Defense, Game, Gambit, Attack, System or Countergambit. Every "King's Pawn Opening" and "Queen's Pawn Opening" line lands in one row. "Italian Game" and "Giuoco Piano Game" appear as two openings. "Nimzowitsch Larsen Attack" loses its hyphen.
- "As White: Sicilian Defense" reads as my choice when it was my opponent's.
- The filters (cls, tc, per, rated) are not in the URL.
- Paired cards stretch to equal height and leave blank space.
- "Score (wins + half of draws)" needs plain words.
- The loading status is announced to screen readers again on every repaint.
- The tile label built from R.cls (about line 755) is the one remote value written to the page without escaping.
- The home page says nothing is sent to any server except chess.com, while the page loads Google Fonts and can fall back to unpkg for the engine.
- Missing: preview image, canonical URL, sitemap, robots file, favicon, manifest, 404 page, privacy policy, terms.
- GitHub Pages sends cache-control max-age=600 for everything, including the 7 MB engine.

Keep what works: everything runs in the browser, the page weighs 26 KB compressed, card titles are sentences that state the finding, the clock comparison at moves 10, 20 and 30 is original, newest months load first, and the footer explains how each number is worked out.


PART 2. THE STEPS

Each step is written as a brief for one session. "I" is me, the owner.


STEP 1. Write the brief into the repository

You are joining this project as lead engineer and product partner. The repository is a single static page (index.html) deployed on GitHub Pages. Before changing any behaviour, write the standing brief that every future session will start from.

Create CLAUDE.md (short and imperative) and docs/PRODUCT.md (the reasoning), based on this direction:

PRODUCT. The career retrospective for online chess players. We analyse a player's entire game history, every game of every year, and never one game at a time. Single-game review already belongs to chess.com and Lichess, and several free dashboards already claim "whole history". We win on three things: proof (every claim graded), career (eras, rivals, records, one picture) and comparison (every number beside what is normal for players like you).

AUDIENCE. Active chess.com and Lichess players, roughly 600 to 2200 rated, who feel stuck and want to know why. Later: coaches, and players preparing for a specific opponent.

PROMISE. Your whole chess career, and only what it can prove.

RULES THAT NEVER BEND.
1. Statistical honesty. Nothing is presented as a finding unless it passes the evidence rules in docs/EVIDENCE.md (a later task writes them).
2. Good API citizenship. Requests to chess.com are started by the user, sent one at a time, cached and conditional. No server-side scraping.
3. Privacy. Game data stays in the browser unless the user explicitly chooses to share a summary. What the site says about privacy must match what the code does.
4. Speed. A meaningful result within 3 seconds of submitting a username, even for a 20,000-game account.
5. Access. WCAG 2.2 AA, keyboard and screen-reader usable, designed for phones first.
6. Independence. We are not affiliated with chess.com or Lichess, say so plainly, and never reuse their feature names or look.
7. Proof of work. Every pull request shows passing tests and screenshots at 1440px, 390px and in dark mode.

VOICE. Plain, specific, a little dry. Numbers before adjectives. Never flatter and never scold.

Also record in CLAUDE.md: how to run, test and deploy; the architecture as you find it today; and a dated decisions log. Do not change index.html in this task. Open a pull request.

In this run, add docs/PLAYBOOK.md and docs/ROADMAP.md to the same pull request.


STEP 2. Build the safety net and a real project structure

Goal: make this codebase safe to change quickly. No visible behaviour changes in this task.

1. Fixtures and a mock API. chess.com refuses bulk archive downloads from cloud machines, so development and CI must run without it. Write a generator that produces realistic synthetic game histories in the exact shape of chess.com's monthly archive JSON (PGN with clock comments, tcn, opening URL, time class, ratings, results) at three sizes: 300, 3,000 and 20,000 games. Plant known effects in them (for example, scoring 6 points worse after two straight losses) so analyses can be tested against a known truth. Add a development and test mode that serves these in place of api.chess.com.
2. Characterisation tests. Pin down what today's analysis code (the window.CI core inside index.html) outputs for each fixture, so a refactor cannot silently change a number.
3. Structure. Move from one 1,051-line HTML file to a small typed project: Vite and TypeScript, analysis in pure modules with unit tests, loading and parsing in a Web Worker, interface code separate from analysis. Stay light on dependencies and keep static hosting working.
4. End-to-end checks. Playwright tests that load each fixture, wait for the report, run the engine check on five games, and save screenshots at 1440px, 390px and dark mode.
5. CI. GitHub Actions running lint, type checks, unit tests and end-to-end tests on every pull request, and deploying main to GitHub Pages.

Write the plan and file layout into the pull request before you build. Done when CI is green, the deployed site behaves exactly as before, and the pull request shows matching before and after screenshots.

In this run, make one visible exception: put a sample report one click from the home page, built from the 3,000-game fixture. If GitHub Pages has to switch to deploying from GitHub Actions and you cannot change that setting yourself, tell me exactly where to click.


STEP 3. Rebuild how games get in

Goal: rebuild ingestion. A full-history product depends on it more than on anything else.

Today: four parallel requests; the report appears only after the last month has loaded; a shared link makes every visitor repeat the whole download; failed months are retried and skipped one at a time with no explanation; and the stored record throws away most of each game.

Build:
1. A polite chess.com client. Read the current Published-Data API documentation first, follow it, and summarise what it requires in docs/DATA.md. It says "Serial access is unlimited. Parallel requests may trigger rate limiting", and that every response carries ETag and Last-Modified headers. So:
   - One request in flight, with exponential backoff.
   - Finished months never change. Never request one twice.
   - Make the request for the month in progress conditional. In a browser, a hand-set If-None-Match header triggers a CORS preflight that chess.com may not answer, so let the browser revalidate (fetch with cache: "no-cache") unless a real browser shows that the header works.
   - Specific messages for 404, 429 and 403, including chess.com's "Archive crawl was too heavy for this API" block.
   - A circuit breaker. After a refusal, or after two failed months in a row, stop asking, show the report for what has loaded, and say what happened and when to retry. Today a blocked visitor waits through every month and is then told that no games were found.
2. Progressive results. Newest months first. The report renders after the first month and sharpens as older months arrive ("12 of 185 months: covers 2025 to 2026 so far"). Cancel, resume and reload must not start over.
3. A richer stored record per game, in a versioned IndexedDB schema with migration: opponent name and rating, all moves (keep the compact tcn string), every clock reading, start and end time, final position, termination, chess.com's accuracy scores where present, opening URL. The engine check must never need to download a month again; today it does.
4. Two more sources behind the same interface: Lichess and PGN file upload. Follow Lichess's API rules (one request at a time; its export streams 25 games a second anonymously and 60 a second for a player's own games after sign-in, so offer sign-in with OAuth). A player can combine accounts from both sites into one career.

Verify against the fixtures and mock API, and add a Lichess mock. Done when the 20,000-game fixture shows a first report in under 3 seconds, the main thread is never blocked for more than 100 ms, and tests cover the resume, rate-limit and block paths.


STEP 4. Build the evidence engine

Goal: make every claim on this site statistically defensible. That is the product's central promise, and today the site breaks it.

Evidence. When the current analysis runs on simulated players who have no strengths or weaknesses (results drawn only from the rating gap and White's first-move edge), it still reports false findings in 98 to 100 percent of reports for histories of 500 to 2,000 games, mostly "best opening" and "weakest opening" claims. The headline itself is false more than 90 percent of the time. Causes: raw score percentages with no adjustment for opponent strength; fixed thresholds (30 games, 4 to 8 points) far below the noise; picking the best and worst of a dozen groups; and universal facts shown as personal ones.

Build one evidence module that every analysis must pass through:
1. Measure against expectation. Expected score for each game from the rating gap. Report group effects as points above or below expected, and convert them to an approximate rating value.
2. Shrink small groups toward the player's own average, and attach an interval to every estimate.
3. Control false discoveries across all the comparisons shown in one report. Grade each claim as confirmed, likely, or too early to tell. A "too early" claim says how many more games it needs.
4. Replicate over time. A confirmed claim must hold in more than one period of the history, and each claim says whether it is still true in the last 12 months.
5. Separate universal facts from personal ones. Nearly everyone scores better with White; show only how the player's gap compares with normal.

Write docs/EVIDENCE.md in plain language; it will become a public "how we know" page. Add two permanent tests. First: across 1,000 simulated no-effect players at several history sizes, at most 5 percent of reports may contain a confirmed false claim. Second: planted effects of realistic size must be detected in histories of 5,000 games or more. Rewrite the headline and findings to use the grades. Write the statistical design into docs/EVIDENCE.md first, and have an independent reviewer acting as a sceptical statistician challenge it before you build.


STEP 4b. Red-team the evidence engine

Act as a sceptical statistician. You did not write this code. Review docs/EVIDENCE.md and the evidence module, and try to make the site state something false.

Look for: confounding from the rating system itself (after a win the next opponent is slightly stronger); survivorship in clock statistics (only games that reached move 30 are counted); mixing eras in which the player's rating differed by hundreds of points; Simpson's paradox across time controls; the session definition; games treated as independent when they are not; and anything that flips when the history is cut in half.

For each problem you can demonstrate, add a failing test built on a simulated player that triggers it, then fix it. Finish with a short report: what broke, what you fixed, and what you tried that held up.


STEP 5. Add the career layer

Goal: add the analyses that justify "full history" as the product. All of them use data we already download and none needs an engine. Anything inferential goes through the evidence module. Counts and records are stated as facts.

1. Eras. Split the career into chapters from changes in activity, rating and repertoire, and name each from its data ("The blitz binge, March 2020 to June 2021: 4,212 games, peak 1651").
2. Then and now. For every finding, show how it changed across eras ("the French once cost you about 40 rating points; since 2023 it costs none").
3. Records. Longest winning and losing streaks, biggest upset, fastest win, longest game, busiest day, total hours at the board.
4. Rhythm. Results by hour and by weekday in the viewer's time zone, session length, and a calendar of every day played.
5. Rivals. Most-played opponents, best and worst head-to-head records, what happens in rematches after a loss.
6. Strength of opposition. Results against higher- and lower-rated players, and performance rating by year.
7. Repertoire over time. What the player chose each year as White and as Black, shown as a tree of moves. Do not rely on chess.com's opening names; they put unrelated lines under "King's Pawn Opening".
8. One signature picture. Every game of the career as one mark on a single canvas, in order, coloured by result, so streaks, binges and breaks are visible at a glance. Any game can be opened from it.
9. Since last time. Remember the previous visit in the browser. On a return visit, lead with what changed: new games, rating, records broken, and movement on any leak the player chose to track.

Each analysis is data plus one plain sentence. Add fixtures with planted eras and rivals, and test against them.


STEP 6. Take the engine to history scale

Goal: use Stockfish across the whole career in place of the last ten losses.

Budget. On a cloud test machine the bundled engine evaluated about 45 positions a second at depth 12 in one worker. Measure again on a mid-range phone and a laptop before fixing any numbers. At that speed a few positions per game are affordable for an entire history; every position of every game is not.

Build a background analysis queue: a worker pool sized to the device, pausable, resumable across visits, results stored in IndexedDB, newest games first. Then these passes, in order:
1. Final-position audit of every game: resigned while level or better, lost on time while winning, won from a lost position, agreed a draw while winning.
2. Opening exit: the evaluation after move 12 of every game, grouped by repertoire line, to separate a bad opening from a bad middlegame.
3. A blunder model from a random sample of complete games (start with 300): blunder rate by phase of the game and by time left on the clock. It grows as the queue keeps running.
4. Use chess.com's own accuracy scores wherever a game already carries them.

Show coverage honestly ("engine has covered 4,100 of 18,669 games"). Send every claim through the evidence module. Never draw a rate from a handful of moves as a full bar. Keep single-game detail to a link out.

Finally, Stockfish is GPLv3. The repository already ships the licence text and an engine readme. Check what the licence requires of a site that serves the engine to browsers, add a visible notice with a pointer to the exact source beside the engine, and record it in docs/LICENSING.md.


STEP 7. Add comparisons with players like you

Goal: give every number a comparison. "29% of your losses are on time" means nothing until the player knows what is normal at their rating and time control.

Build an offline pipeline, separate from the website, that reads the Lichess open game database (released under CC0, with clock data since April 2017) and produces small static percentile tables by rating band and time control for each statistic we show: share of losses on time, clock use at moves 10, 20 and 30, game length, colour gap, draw rate, session length, results after a loss, and the rest. Document the licence, the sample, and how Lichess rating bands are mapped to chess.com ratings, with the caveats in plain words.

Ship the tables as static JSON. On each statistic show the player against players like them: a percentile and a simple range bar. Where no fair comparison exists, say so. Do not invent one.


STEP 9a. Render three art directions

Design task. Read CLAUDE.md and docs/PRODUCT.md first.

The current look (blue hero, Inter and Space Grotesk, white cards, a chessboard with an evaluation bar) is clean and anonymous. The hero shows one position being analysed, which is the opposite of our position.

Produce three distinct art directions for the product. Use the name I chose in step 8, or the working title if I have not chosen yet. Build each as working HTML rendered against the 20,000-game fixture. No mood boards. Each direction includes: (1) the first screen of the home page; (2) the first screen of a finished report, on desktop and on a phone; (3) one signature visual built from the whole career; (4) a share card at 1200 by 630 and at 1080 by 1920. Each needs its own palette, type pairing and chart style, and one idea no other chess site has. Avoid chess clichés (knight logos, wood grain, green boards) unless a direction makes one new. All three must meet AA contrast in light and dark, and none may resemble chess.com or Lichess.

Put the screenshots side by side on one comparison page and tell me the trade-offs. Publish that page where I can open it on my phone (an unlinked path on the live site, marked noindex, is fine) and send me the link. I will pick one. Do not blend them.


STEP 9b. Build the design system and turn the report into a story

Build the art direction I picked into the product.

1. A design system in code: colour, type, spacing and motion tokens, chart primitives and components, documented on a /styleguide page.
2. Restructure the report from eight equal cards into a story with a point of view, in this order: who you are as a player (one sentence and a player type); your career at a glance (the signature picture, eras, records); your three biggest leaks, each with its cost in rating points and its confidence grade; what you do well; the lab (every table and filter, for people who want to dig); what to do next.
3. Phones first. A real finding is visible on the first screen at 390px without scrolling. Add section navigation. Design charts for narrow screens; do not shrink desktop charts.
4. States. Loading that reveals results as they arrive. Small-history states that are honest about what cannot be known yet. Errors that offer a next step.
5. Filters live in the URL, so any view can be shared.

Budgets: Lighthouse performance and accessibility of at least 95 on the report with the 3,000-game fixture. Attach screenshots of every section at 1440px, 390px and dark mode.


STEP 10. Give people something to post

Goal: give people something they want to post, and make shared links open instantly.

1. Player types. Define 12 to 16 types from measurable traits across the whole career (pace, risk, stamina, opening loyalty, comeback rate and similar). Each has a name, a one-line description, original art in the house style, and the rule that assigns it. Do not name types after real players or streamers. Assignment must be stable (ten more games should not flip it) and must use the evidence module.
2. Share cards, generated in the browser as images: career card, player-type card, "this year" card, single-statistic cards. Portrait and landscape. Every card carries the site address.
3. Instant share pages. With the player's explicit consent, store a small summary (never raw games) behind a short link, served by an edge function with a proper preview image, so a shared link opens in under a second. The server never fetches from chess.com. Include a delete-my-page control, rate limits and abuse handling.
4. Compare. Two players side by side, from their summaries.

Write the player-type model into the pull request and carry on. The storage design for part 3 is decision D: show it to me and wait.


STEP 11. Move to a real home

Move the site from GitHub Pages to the host and domain agreed at decision C.

Set up: caching and security headers, including the cross-origin isolation headers that multi-threaded Stockfish needs; a content security policy; self-hosted fonts (today the page loads Google Fonts while saying nothing is sent anywhere except chess.com); privacy-respecting analytics with these events: username submitted, first result shown, history completed, engine started, share created, share viewed, upgrade clicked.

Add: preview images, sitemap, robots file, canonical URLs, a real 404 page, error monitoring, a privacy policy and terms that match what the code does, a clear statement that we are not affiliated with chess.com or Lichess, and the Stockfish notice.

Give me a short list of what I must do by hand (DNS, accounts, keys). Never put secrets in the repository.


STEP 14. Review before every release

Act as an independent reviewer. You did not write this code, and you fix nothing in this session.

Run the full test suite against the fixtures. Then review the site as a first-time visitor, on a phone and on a desktop. Report in priority order: anything false or unsupported that the site tells a player; anything broken; anything slow, with numbers; anything a new visitor would not understand within five seconds; accessibility failures; and the three changes that would most improve the product next. Attach screenshots.
