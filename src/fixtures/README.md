# Fixtures

Synthetic game histories, written out as chess.com's monthly archives or as Lichess's export of a player's games, and a stand-in for each site's API that serves them.

chess.com refuses game archives to cloud machines, and this project does not work around that. Lichess is not asked from them either. So everything that runs on a cloud machine or in CI (development, the tests, the sample report on the live site) runs on these.

## The three standard fixtures

| Account | Standard games | Variant games on top | Span | Months with games | Blitz rating: first game, highest, last | Profile |
|---|---|---|---|---|---|---|
| `synthetic-player-300-games` | 300 | 9 | January to December 2026 | 12 | 865, 1019, 1019 | has a picture |
| `synthetic-player-3000-games` | 3,000 | 86 | May 2022 to December 2026 | 51 | 956, 1540, 1493 | has a real name, "Synthetic Player" |
| `synthetic-player-20000-games` | 20,000 | 570 | November 2010 to December 2026 | 194 | 919, 1901, 1722 | nothing extra |

The blitz rating is the one the archive shows after the game, which is what the report's rating card reads.

Each name is longer than the 25 characters chess.com allows, so none can be a real account.

Every fixture has bullet, blitz, rapid and daily games, eleven or twelve time controls, about 2% unrated games, 4% to 6% draws, under 1% of games with no opening name, and accuracy scores on about 13% of games. All end by the evening of 10 December 2026. The tests set the clock to noon on 13 December 2026 (`FIXTURE_NOW`), so "the current month" and "the last 3 months" mean the same thing on every run.

They are defined in `standard.ts`. `careerOf(FIXTURES[3000].spec)` builds one. The same call always gives the same games, on any machine: the generator is seeded, never reads the clock and never calls `Math.random`. Each golden file begins with a hash of the fixture's archive, which tells "the fixture changed" apart from "the analysis changed".

Every figure in this document's tables, and in the notes under them, is worked out again from the code by `tests/unit/fixtures/document.test.ts`. If a fixture changes, that test fails and shows the lines this document should have.

## The shape of a game

`render.ts` writes each game with the fields chess.com's archive has: `url`, `pgn`, `time_control`, `end_time`, `rated`, `tcn`, `uuid`, `initial_setup`, `fen`, `time_class`, `rules`, `white` and `black` (each with `rating`, `result`, `@id`, `username`, `uuid`), `eco` (the opening's address), `accuracies` on some games and `start_time` on daily games.

- The PGN carries chess.com's tags (`ECOUrl`, `UTCDate`, `UTCTime`, `Termination`, `Link` and the rest) and, in live games, a `{[%clk 0:04:59.9]}` comment after every move.
- A rating is the player's rating **after** the game, as in real archives.
- `tcn` matches the moves. In daily games castling is written as the king taking its own rook, as chess.com writes it.
- Daily games that ended before 2016 have no clock comments, and later ones have them. Both shapes turn up in real archives.

**What has not been checked.** The shape follows chess.com's documentation and what the old page read. Nobody has compared it with a real archive from this repository, because a cloud machine cannot fetch one. Where chess.com's own line between daily games with and without clocks falls is a guess. If a real archive turns out to differ, change `render.ts` and say so in the pull request.

### On Lichess

`lichess.ts` writes the same career as Lichess would: each game as one line of the export of a player's games, or as PGN, and the player's public profile. Either stand-in gives the same games from one career, with the same moves, clocks, results, ratings and times. Where the two sites differ, it follows Lichess:

- A rating is the player's rating **before** the game, with what the game did to it beside it (`ratingDiff`).
- Times are in milliseconds, and clocks in hundredths of a second.
- How fast a game is follows Lichess's rule, so two of the fixtures' time controls change class: 5 minutes with 5 seconds a move is rapid there and blitz on chess.com, and 30 minutes is classical there and rapid on chess.com. The career keeps one rating for each of chess.com's classes, so those games carry the rating of the class chess.com puts them in.

**What has not been checked.** The shape follows Lichess's published specification, and nobody has compared it with a real export. Three things the specification leaves open are read one way by default and the other way by `OTHER_READING` in `mock-lichess.ts`, and the site's reader is tested against both: whether a game that began at the very millisecond of `since` is in the export, the same for `until`, and whether a game that ended in the middle of a turn has one more clock reading than it has moves.

## How a career is written

`career.ts` decides the facts of each game, and the order matters:

1. The colour, the opponent, the opening, the length and the time control are fixed first.
2. The result is drawn from a stated probability.
3. How the game ended is chosen last, and never changes the result.

So every effect in the data is one that was put there on purpose.

- **A hidden strength.** The player has a strength the archive never shows: a smooth curve over the career. The rating the archive does show starts there and then moves only as ratings do, up after a win and down after a loss. Opponents are matched to the shown rating, and the result is drawn from the hidden strength (the Elo expectation, with 12 points for White). A player who is improving therefore wins more than half the time until the rating catches up, and after a win the next opponent is a little stronger. Both are true of real data, and both produce patterns that are not about the player at all.
- **Legal chess.** Every game is cut from a pool of 672 legal games (`pool.data.ts`), played out once by `tools/build-pool.ts` with a chess library from a book of 75 named opening lines (`book.ts`). The site ships no chess library. A test replays the whole pool and checks every move, every `tcn` and every final position.
- **Clocks.** `clocks.ts` runs both clocks down move by move. A side that loses on time makes its last move with a little left, never nothing and under a tenth of its starting time, and the flag falls while it thinks about the next. That is what the archive shows. The site, like the old page, then records that side's last reading as zero.
- **The truth.** Each game carries a `truth`: the probability its result was drawn from (`p`), the part of it that came from strength, opponent and colour (`elo`), each of the five effects planted on the result that applied, the hidden strength, both ratings before the game, its place in a sitting and its length band. The two effects planted on the clock are not in it. The pace is beside the game as `useW` and `useB`, and how the game ended is its `termination`.

## What is planted, and what a report shows

Planted in all three standard fixtures (`PLANTED` in `standard.ts`). A point is one hundredth of a game.

| Planted | Size |
|---|---|
| After two straight losses in a sitting | 6 points worse |
| From the sixth game of a sitting | 3 points worse |
| The Scotch Game (Schmidt Variation) as White | 6 points better |
| The Philidor Defense (Exchange Variation) as Black | 6 points worse |
| Games longer than 60 moves | 5 points better |
| The player spends thinking time 1.2 times as fast as the opponents | Over a whole career the player has used 1.07, 1.08 and 1.08 times the opponents' time in the three fixtures. A clock stops at zero, and a long game takes both sides near it, so the planted pace never shows in full |
| A lost game is 1.5 times as likely to end on time | 27% of decisive games end on time otherwise |

What the site's analysis, as it stood at step 2, says about each fixture, and about a career with **nothing** planted (`nullFixture('c', 2500, 4)`). The number of games behind each score is in brackets.

| | 300 games | 3,000 games | 20,000 games | Nothing planted, 2,500 games |
|---|---|---|---|---|
| Score after two or more losses, against after a win | 65.0% (20) against 53.3% (106) | 46.5% (357) against 53.3% (1,058) | 44.6% (2,393) against 50.1% (6,850) | 47.0% (286) against 52.3% (925) |
| Sixth game or later, against the first | 57.8% (45) against 50.6% (80) | 46.3% (655) against 56.3% (711) | 47.6% (4,223) against 52.8% (4,849) | 50.5% (584) against 50.6% (630) |
| Scotch Game as White, against White overall | 58.8% (17) against 57.3% (158) | 68.0% (133) against 55.6% (1,537) | 56.2% (813) against 52.3% (10,127) | not planted |
| Philidor Defense as Black, against Black overall | 25.0% (12) against 49.6% (142) | 46.5% (130) against 50.5% (1,463) | 42.1% (840) against 48.8% (9,873) | not planted |
| Games past move 60, against all games | 63.0% (27) against 53.7% (300) | 59.6% (256) against 53.1% (3,000) | 54.3% (1,852) against 50.6% (20,000) | 52.1% (213) against 51.5% (2,500) |
| 5-minute losses that ended on time, against wins | 34.2% (of 38) against 39.2% (of 51) | 43.1% (of 353) against 27.3% (of 370) | 41.1% (of 2,484) against 25.7% (of 2,525) | 30.2% (of 311) against 25.1% (of 323) |

Four things to take from this table. Step 4 builds the evidence rules on them.

- **Small samples lie.** In the 300-game fixture the planted "6 points worse after two losses" shows up as 11.7 points *better*, over 20 games.
- **Nothing planted is not nothing shown.** The career with nothing planted still shows a 5.3-point drop after two losses. That is chance: 286 games leave a score uncertain by about 3 points either way. The old findings report it as a finding. They also name a "weakest opening" and a "best opening" in that career, which are chance too.
- **The rating leaves a mark of its own.** After a loss the shown rating drops and the next opponent is a little weaker, and after a win a little stronger, while the player's strength has not moved. Over 200,000 games with nothing planted, the expected score is 50.0% in the first game of a sitting, 49.5% after a win and 51.0% after two or more losses. A comparison of raw scores cannot tell that from the player.
- **Effects overlap, and chance is as large as either.** In the 3,000-game fixture the sixth game of a sitting or later scores 10.1 points below the first game of a sitting, where 3 points were planted for late games. Of those 10.1 points, 4.6 were planted: the 3 points for a late game, and the 6 for a game after two straight losses, which 27% of them also are. Another 0.1 comes from the rating, and 5.4 are chance: 2.1 standard errors, which is as far out as chance puts about one career in thirty.

`tests/unit/fixtures/career.test.ts` checks the planted sizes against the truth directly: over the 20,000-game career, each of the five effects on the result shows at its planted size where it acts alone, losses end on time more often than wins by the planted factor, and in no group do results stray from their stated probabilities by more than chance allows. It checks the clocks of each fixture as the archive shows them. It also checks that a career with nothing planted shows nothing across some 180 groups.

To test an analysis against the truth, compare what it reports with `game.truth` for the same games, and above all with `truth.p`, the chance each result was drawn from. The planted sizes alone are not what a group of games should show: the groups overlap, the rating adds its own part, and the rest is chance, as the last two notes say. `nullFixture(seed, games)` gives a career where the right answer to every question is "nothing here", and `seededFixture(seed, games)` gives another career like the standard ones.

## The stand-in for chess.com's API

`mock-api.ts` is one function from a request path to what chess.com would answer: the profile, the list of monthly archives, a month of games, with an `etag` (and 304 to a request that names it), and "not found" for any name it does not know. It can also fail the way chess.com does. `mockPlayers` in `dev-server.ts` lists the accounts it serves in development and in the end-to-end tests:

| Account | What happens |
|---|---|
| The three fixtures | They load. |
| `synthetic-no-games-yet` | A profile with no archives. |
| `synthetic-two-months-fail` | Two months answer 500 every time, so the report says games are missing. Loading takes 14 seconds of retries. |
| `synthetic-archives-refused` | Every month is refused with the 403 and the text chess.com sends to cloud machines. The site stops at the first month and then asks chess.com nothing for an hour, for any account, unless the visitor presses "Try now". |
| `synthetic-rate-limited-once` | Every month answers 429 once and then succeeds. Loading takes 24 seconds of retries. |
| `synthetic-connection-drops` | Every month's first request is cut off. The second succeeds. Loading takes 12 seconds of retries. |
| `synthetic-never-answers` | Every request is cut off, the profile's included, every time. After 7 seconds of retries the site asks its own server, which answers, so it says chess.com stopped answering, and then asks chess.com nothing for 5 minutes, for any account, unless the visitor presses "Try now". |
| `synthetic-awkward-archive-1` | A small archive written by hand (`awkward.ts`), full of games that are hard to read: fields missing, result codes the site does not know, clocks with holes, a duplicate, a game that is not the player's, lengths and gaps that sit exactly on the site's thresholds. |

In development, Chromium sends a request cut off on a connection it has used before once more, at once and by itself, so there `synthetic-connection-drops` loads in about two seconds with no retry. The roadmap lists it.

A first visit to a fixture sends 14 requests to the stand-in for the 300-game fixture, 53 for the 3,000-game one and 196 for the 20,000-game one: the profile, the list of months, and then each month once.

It is used in four places: behind `npm run dev` (at `/mock-api`), in the unit tests (through `tests/support/stand-ins.ts`), in the end-to-end tests (answering for `https://api.chess.com/pub/`), and inside the sample report.

## The stand-in for Lichess

`mock-lichess.ts` is one function from a request to what Lichess would answer: a profile, the export of a player's games (as JSON lines or as PGN, newest first), the steps of signing in, and the profile of whoever a token belongs to. The export obeys every parameter the site sends, and most of the others, and says how fast Lichess would send it: 25 games a second, 30 with a token, 60 when the games are the signed-in player's own. Signing in checks the code verifier against its challenge, takes each code once, and refuses a token it never gave or one that was given up. The stand-in has a clock of its own, which stands still until a test moves it: a game that has begun and not ended is still being played.

What it leaves out is written at the top of `mock-lichess.ts`: it answers no preflight request (the development server answers those itself), it lets a reader have several requests open at once, and it does not hold back the latest moves of a game still being played, as Lichess does.

`lichessPlayers` in `dev-server.ts` lists the accounts it serves in development. Any other name is "not found".

| Account | What happens |
|---|---|
| `synthetic-lichess-800-games` | A career of its own: 800 standard games and 23 variant games, all ended within three years. |
| `synthetic-lichess-3000-games` | The career of `synthetic-player-3000-games`, so the two stand-ins can be compared. |
| `synthetic-lichess-limited-once` | The first request for games answers 429, and every later one succeeds. The site waits the minute Lichess asks for, then loads. |
| `synthetic-lichess-rate-limited` | Every request for games answers 429, and the profile still loads. After one minute's wait the site stops, and then asks Lichess nothing for ten minutes, for any account, unless the visitor presses "Try now". |
| `synthetic-lichess-stream-cut` | The first request for games is cut off after 150 games, halfway through the next one. The site asks again a second later, from the month it had reached, and the second request completes. |
| `synthetic-lichess-two-playing` | The two newest games are still being played. In development they never end, so their month stays open and is asked for again on the next visit. |
| `synthetic-lichess-closed` | A closed account. |

The last five are the 309 games of `synthetic-player-300-games` under other names.

In development the stand-in's clock stands at the moment the last of these games ended, on the evening of 8 December 2026, and the development server sends the export a game at a time, at the pace the stand-in names. It is used there (at `/mock-lichess`) and in the unit tests.

In development each stand-in is made once and kept, so a failure that comes "once" comes once while the server runs: start `npm run dev` again to see it again. A pause that the site starts is kept in the browser, and outlasts the server.

## The stand-in for Polar

`mock-polar.ts` is one function from a request to what Polar would answer about a licence key (`mockPolar`): activating a key in a browser, and checking a kept key again, each as Polar's documentation describes it, and a page in place of Polar's checkout, which shows a key and takes no payment. `STAND_IN` is how development sells through it: its address on the development server, its organisation, its checkout, a placeholder price, `$X`, and three browsers to a key. It is used behind `npm run dev` (at `/mock-polar`), where `pass=polar` in a report's address sells through it, in the unit tests, and in the end-to-end tests of development mode. Nothing here or there sends Polar a request or takes a payment.

| Key | What happens |
|---|---|
| `SYNTHETIC-PASS` | Activates, in any number of browsers, and holds. The checkout page shows it. |
| `SYNTHETIC-PASS-REFUNDED` | Activates, and is refunded at once: checked again, Polar answers 404. |
| `SYNTHETIC-PASS-FULL` | Refused: in use in as many browsers as it allows (403). |
| `SYNTHETIC-PASS-BUSY` | Polar asks for a pause (429, with `retry-after: 60`). |
| `SYNTHETIC-PASS-DOWN` | Polar is in trouble (503). |
| `SYNTHETIC-PASS-OFFLINE` | No answer at all: the connection drops. |

Any other key is one Polar does not know (404), and so is any of these sent with another organisation's id, except the three that stand for a pause, trouble and no answer, which come first, as they would at Polar. A body that is not JSON, or lacks a field, is refused as Polar's validation refuses it (422). An activation's id is made from its key (`activationOf`), the same every time, so that tests can share the stand-in: it keeps no count of a key's activations, and answers no preflight, since the development server serves it on the page's own origin. An address where Polar has no endpoint is answered 404 without Polar's words (`{"detail": "Not Found"}`), as the framework Polar's API is built on answers one, so that a page asking at the wrong address is told of trouble and never that a key was refused.

## The sample report

`sample.ts` serves the 3,000-game fixture under the name "Sample Player", which has a space in it and so cannot be a chess.com username. The games are moved forward in whole weeks so that the last one ended within the week before the visit: "Last 3 months" always has games in it, and weekdays and hours stay where they were. Game addresses are not chess.com addresses, so the report draws no link to a game or a profile that does not exist.

`sampleFetch` stands in for `fetch` in the sample report's worker. It answers the site's ordinary chess.com source from the stand-in, on a later turn as a network would, and refuses any other address.

## Changing a fixture

A change to the generator changes every number the golden files hold. After one:

1. If the pool or the book changed, run `npm run fixtures:pool` first.
2. Run `npm run goldens`. It rewrites `tests/characterisation/golden/` from the **old** code's reading of the new fixtures.
3. Read the diff. It should show the change you made and nothing else.
4. Run `npx vitest run tests/unit/fixtures/document.test.ts` and correct the figures in this document from what it shows, and the one in `docs/DATA.md`.

The sample report on the live site changes with the 3,000-game fixture. Say so in the pull request.
