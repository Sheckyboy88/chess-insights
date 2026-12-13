# Fixtures

Synthetic game histories in the shape of chess.com's monthly archives, and a stand-in for chess.com's API that serves them.

chess.com refuses game archives to cloud machines, and this project does not work around that. So everything that runs on a cloud machine or in CI (development, the tests, the sample report on the live site) runs on these.

## The three standard fixtures

| Account | Standard games | Variant games on top | Span | Months with games | Blitz rating | Profile |
|---|---|---|---|---|---|---|
| `synthetic-player-300-games` | 300 | 9 | January to December 2026 | 12 | 898 to 1019 | has a picture |
| `synthetic-player-3000-games` | 3,000 | 86 | May 2022 to December 2026 | 51 | 927 to 1493 | has a real name, "Synthetic Player" |
| `synthetic-player-20000-games` | 20,000 | 570 | November 2010 to December 2026 | 194 | 949 to 1722 | nothing extra |

Each name is longer than the 25 characters chess.com allows, so none can be a real account.

Every fixture has bullet, blitz, rapid and daily games, a dozen time controls, about 2% unrated games, about 5% draws, a few games with no opening name, and some with accuracy scores. All end by the evening of 10 December 2026. The tests set the clock to noon on 13 December 2026 (`FIXTURE_NOW`), so "the current month" and "the last 3 months" mean the same thing on every run.

They are defined in `standard.ts`. `careerOf(FIXTURES[3000].spec)` builds one. The same call always gives the same games, on any machine: the generator is seeded, never reads the clock and never calls `Math.random`. Each golden file begins with a hash of the fixture's archive, which tells "the fixture changed" apart from "the analysis changed".

## The shape of a game

`render.ts` writes each game with the fields chess.com's archive has: `url`, `pgn`, `time_control`, `end_time`, `rated`, `tcn`, `uuid`, `initial_setup`, `fen`, `time_class`, `rules`, `white` and `black` (each with `rating`, `result`, `@id`, `username`, `uuid`), `eco` (the opening's address), `accuracies` on some games and `start_time` on daily games.

- The PGN carries chess.com's tags (`ECOUrl`, `UTCDate`, `UTCTime`, `Termination`, `Link` and the rest) and, in live games, a `{[%clk 0:04:59.9]}` comment after every move.
- A rating is the player's rating **after** the game, as in real archives.
- `tcn` matches the moves. In daily games castling is written as the king taking its own rook, as chess.com writes it.
- Daily games that ended before 2016 have no clock comments, and later ones have them. Both shapes turn up in real archives.

**What has not been checked.** The shape follows chess.com's documentation and what the old page read. Nobody has compared it with a real archive from this repository, because a cloud machine cannot fetch one. Where chess.com's own line between daily games with and without clocks falls is a guess. If a real archive turns out to differ, change `render.ts` and say so in the pull request.

## How a career is written

`career.ts` decides the facts of each game, and the order matters:

1. The colour, the opponent, the opening, the length and the time control are fixed first.
2. The result is drawn from a stated probability.
3. How the game ended is chosen last, and never changes the result.

So every effect in the data is one that was put there on purpose.

- **A hidden strength.** The player has a strength the archive never shows: a smooth curve over the career. The rating the archive does show starts there and then moves only as ratings do, up after a win and down after a loss. Opponents are matched to the shown rating, and the result is drawn from the hidden strength (the Elo expectation, with 12 points for White). A player who is improving therefore wins more than half the time until the rating catches up, and after a win the next opponent is a little stronger. Both are true of real data, and both produce patterns that are not about the player at all.
- **Legal chess.** Every game is cut from a pool of 672 legal games (`pool.data.ts`), played out once by `tools/build-pool.ts` with a chess library from a book of 75 named opening lines (`book.ts`). The site ships no chess library. A test replays the whole pool and checks every move, every `tcn` and every final position.
- **Clocks.** `clocks.ts` runs both clocks down move by move. A game that ends on time ends with that side's clock at zero.
- **The truth.** Each game carries a `truth`: the probability its result was drawn from, the part of it that came from strength, opponent and colour, each planted effect that applied, both ratings before the game, and its place in a sitting.

## What is planted, and what a report shows

Planted in all three standard fixtures (`PLANTED` in `standard.ts`). A point is one hundredth of a game.

| Planted | Size |
|---|---|
| After two straight losses in a sitting | 6 points worse |
| From the sixth game of a sitting | 3 points worse |
| The Scotch Game (Schmidt Variation) as White | 6 points better |
| The Philidor Defense (Exchange Variation) as Black | 6 points worse |
| Games longer than 60 moves | 5 points better |
| The player's clock runs down 1.2 times as fast as the opponents' | |
| A lost game is 1.5 times as likely to end on time | 27% of decisive games end on time otherwise |

What the site's analysis, as it stood at step 2, says about each fixture, and about a career with **nothing** planted (`nullFixture('c', 2500, 4)`):

| | 300 games | 3,000 games | 20,000 games | Nothing planted, 2,500 games |
|---|---|---|---|---|
| Score after two or more losses, against after a win | 65.0% (20 games) against 53.3% | 46.5% against 53.3% | 44.6% against 50.1% | 47.0% against 52.3% |
| Sixth game or later, against the first | 57.8% against 50.6% | 46.3% against 56.3% | 47.6% against 52.8% | 50.5% against 50.6% |
| Scotch Game as White, against White overall | 58.8% (17 games) against 57.3% | 68.0% (133) against 55.6% | 56.2% (813) against 52.3% | not planted |
| Philidor Defense as Black, against Black overall | 25.0% (12 games) against 49.6% | 46.5% (130) against 50.5% | 42.1% (840) against 48.8% | not planted |
| Games past move 60, against all games | 63.0% (27 games) against 53.7% | 59.6% against 53.1% | 54.3% against 50.6% | 52.1% against 51.5% |
| 5-minute losses on time, against wins | 34% against 39% | 43% against 27% | 41% against 26% | 30% against 25% |

Four things to take from this table. Step 4 builds the evidence rules on them.

- **Small samples lie.** In the 300-game fixture the planted "6 points worse after two losses" shows up as 11.7 points *better*, over 20 games.
- **Nothing planted is not nothing shown.** The career with nothing planted still shows a 5-point drop after two losses. That is chance: 286 games leave a score uncertain by about 3 points either way. The old findings report it as a finding. They also name a "weakest opening" and a "best opening" in that career, which are chance too.
- **The rating leaves a mark of its own.** After a loss the shown rating drops and the next opponent is a little weaker, and after a win a little stronger, while the player's strength has not moved. So even with nothing planted, a score "after a win" runs slightly low and a score "after losses" slightly high. A comparison of raw scores cannot tell that from the player.
- **Effects overlap.** Late games in a sitting are often also games after two losses, so the 3,000-game fixture shows a 10-point drop for the sixth game where 3 points were planted.

`tests/unit/fixtures/career.test.ts` checks the planted sizes against the truth directly: over the 20,000-game career, each effect shows at its planted size where it acts alone, and in no group do results stray from their stated probabilities by more than chance allows. It also checks that a career with nothing planted shows nothing across some 180 groups.

To test an analysis against the truth, compare what it reports with `game.truth` for the same games. `nullFixture(seed, games)` gives a career where the right answer to every question is "nothing here", and `seededFixture(seed, games)` gives another career like the standard ones.

## The stand-in for chess.com's API

`mock-api.ts` is one function from a request path to what chess.com would answer: the profile, the list of monthly archives, a month of games, with an `etag`, and "not found" for any name it does not know. It can also fail the way chess.com does. `dev-server.ts` lists the accounts it serves in development and in the end-to-end tests:

| Account | What happens |
|---|---|
| The three fixtures | They load. |
| `synthetic-no-games-yet` | A profile with no archives. |
| `synthetic-two-months-fail` | Two months answer 500 every time, so the report says games are missing. Loading takes 34 seconds of retries. |
| `synthetic-archives-refused` | Every month is refused with the 403 and the text chess.com sends to cloud machines. |
| `synthetic-rate-limited-once` | Every month answers 429 once and then succeeds. |
| `synthetic-connection-drops` | Every month's first request is cut off. The second succeeds. |
| `synthetic-awkward-archive-1` | A small archive written by hand (`awkward.ts`), full of games that are hard to read: fields missing, result codes the site does not know, clocks with holes, a duplicate, a game that is not the player's, lengths and gaps that sit exactly on the site's thresholds. |

It is used in three places: behind `npm run dev` (at `/mock-api`), in the end-to-end tests (answering for `https://api.chess.com/pub/`), and inside the sample report.

## The sample report

`sample.ts` serves the 3,000-game fixture under the name "Sample Player", which has a space in it and so cannot be a chess.com username. The games are moved forward in whole weeks so that the last one ended within the week before the visit: "Last 3 months" always has games in it, and weekdays and hours stay where they were. Game addresses are not chess.com addresses, so the report draws no link to a game or a profile that does not exist.

## Changing a fixture

A change to the generator changes every number the golden files hold. After one:

1. Run `npm run goldens`. It rewrites `tests/characterisation/golden/` from the **old** code's reading of the new fixtures.
2. Read the diff. It should show the change you made and nothing else.
3. If the pool or the book changed, run `npm run fixtures:pool` first.

The sample report on the live site changes with the 3,000-game fixture. Say so in the pull request.
