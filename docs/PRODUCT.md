# Product

Why this product exists, who it is for, and why its rules are what they are. [CLAUDE.md](../CLAUDE.md) gives the orders and this file gives the reasons.

The direction is the owner's, set on 13 December 2026 in the run-book ([PLAYBOOK.md](PLAYBOOK.md)). The reasoning around it was written in step 1. Correct it when it turns out to be wrong.

## In one paragraph

This is the career retrospective for online chess players. A player types a username and gets an account of their whole chess history, every game of every year: what kind of player they have been, what has changed, what costs them games, and how all of that compares with players like them. Every claim carries a grade that says how well the games support it. The promise is one sentence: **your whole chess career, and only what it can prove.**

## The position

We analyse whole histories and never one game at a time.

Single-game review already belongs to chess.com and Lichess. They have the board, the engine and the player's attention at the moment a game ends, and we would lose to them there. The home page led with it until 21 December 2026: the hero showed one position with an evaluation bar, which is the look of single-game review.

Looking at the whole history is not enough of a difference by itself either, because several free dashboards already claim "whole history". The same averages over more games are not a reason to choose us. We win on three things.

### Proof: every claim is graded

The audience comes because they feel stuck and want to know why. A wrong answer is worse than no answer, because it sends a player off to repair something that was never broken.

Today's site gives wrong answers, and the review measured how often. The reviewer ran its analysis on simulated players who have no strengths or weaknesses at all, whose results come only from the rating gap and White's first-move edge. Whatever the site reports about openings, game length, streaks, sessions or clocks in such a history is false by construction. On histories of 500 to 2,000 games, 98 to 100 percent of reports contained a false finding.

| Games in the history | Reports with a false finding | False findings per report | Headline is false |
|---|---|---|---|
| 200 | 47% | 0.6 | 31% |
| 500 | 98% | 3.3 | 92% |
| 1,000 | 100% | 4.1 | 99% |
| 2,000 | 100% | 3.7 | 100% |
| 5,000 | 89% | 1.7 | 81% |
| 18,000 | 16% | 0.2 | 12% |

Each row is 300 simulated histories, and the last is 100. The full account is in the playbook under "Evidence from the review".

The causes are ordinary ones. Raw percentages with no adjustment for the strength of the opposition. Thresholds far below the noise: the chance error on a score from 30 games is about 9 points. Picking the best and the worst out of a dozen groups. Things that are true of nearly everyone presented as if they were personal. And the rating system itself, which gives a slightly stronger opponent after a win.

So proof is the product. Each claim is measured against what the ratings predicted, carries an interval, and has to survive a correction for the number of comparisons on the page. It is graded as confirmed, likely, or too early to tell. A confirmed claim must hold in more than one period of the history, and a "too early" claim says how many more games it needs. Step 4 writes the actual rules in `docs/EVIDENCE.md`; this paragraph is only their shape.

"We cannot tell yet" is an acceptable thing for this site to say. A false finding is not.

### Career: eras, rivals, records, one picture

"Whole history" has to mean more than a larger sample. Ten thousand games have a shape that no average shows: chapters, a peak, binges and breaks, opponents met again and again, an opening taken up and later dropped. That shape is the part a player will remember and want to show someone.

Counts and records are facts, so the report can lead with them. The longest winning streak, the busiest day and the biggest upset need no statistical test. Only inferences go through the evidence rules.

### Comparison: every number beside what is normal

"29% of your losses are on time" means nothing until the player knows what is normal at their rating and time control. Nearly everyone scores better with White, so the fact worth showing is how this player's gap compares with the usual one. A number with no comparison leaves the reader to supply their own.

Where no fair comparison exists, we say so. We do not invent one.

## Who it is for

Active chess.com and Lichess players, roughly 600 to 2200 rated, who feel stuck and want to know why.

Our reading of them, to be tested: they have played enough games for patterns to exist, and they care enough to look. Most have no coach. They already use single-game review, which tells them what went wrong in one game and not what keeps going wrong.

Later: coaches, and players preparing for a specific opponent. Both want the same analysis pointed at someone else's history. We build nothing for them yet. The one thing to keep in mind now is that the username typed in is not always the visitor's own.

## The promise

**Your whole chess career, and only what it can prove.**

The first half commits us to completeness: every game of every year, from every account the player wants to include, through a loader that can be trusted to fetch them all, to resume, and to say plainly what is missing.

The second half commits us to restraint. What we leave out matters as much as what we show. If the games cannot support a claim, it does not appear as a finding, however good it would look on a share card.

## The rules, and why they never bend

Each rule is here because breaking it would break the promise or put the product at risk. Where today's site already breaks one, that is noted, because those are the first things to fix.

1. **Statistical honesty.** Nothing is presented as a finding unless it passes the evidence rules in `docs/EVIDENCE.md`. The reason is the section on proof above. Today the site breaks this rule in almost every report on a history of 500 to 2,000 games.

2. **Good API citizenship.** Requests to chess.com are started by the user, sent one at a time, cached and conditional, and there is no server-side scraping. We depend on a free public API whose documentation says that serial access is unlimited and that parallel requests may be rate limited. The requests leave from the visitor's own browser, so it is the visitor who gets refused when we misbehave. Today the loader sends four requests at once, has no circuit breaker, and makes every visitor to a shared link repeat the whole download.

3. **Privacy.** Game data stays in the browser unless the user explicitly chooses to share a summary, and what the site says about privacy must match what the code does. The games are public, but a profile of when someone plays, how they tilt and whom they lose to is new information that we would be creating about them. The second half of the rule matters as much as the first. Today the home page says nothing is sent to any server except chess.com, while the page loads fonts from Google on every visit and can fetch the engine from unpkg. That sentence is false and has to be made true.

4. **Speed.** A meaningful result within 3 seconds of submitting a username, even for a 20,000-game account. The goal is an account of someone's chess "within seconds". A visitor left watching a progress bar has been given time to leave. Today nothing is drawn until the last month arrives, and a first visit to a 16-year account makes 194 archive requests.

5. **Access.** WCAG 2.2 AA, usable by keyboard and by screen reader, designed for phones first. Our assumption, to be tested: most visitors arrive on a phone, from a link that someone posted. Today, at 390px, the first screen shows no finding, the report runs to 12.4 screens, 21% of the text is under 13px, and several colour pairs miss the contrast minimum of 4.5 to 1.

6. **Independence.** We are not affiliated with chess.com or Lichess, we say so plainly, and we never reuse their feature names or their look. A visitor must never take this for an official product of either site, and neither site should have cause to think we are passing ourselves off as one. Today the site says it is not affiliated with chess.com, in a note on the home page and in the footer. The note is hidden as soon as a username is submitted, so a report says it in the footer alone. Lichess is not named yet.

7. **Proof of work.** Every pull request shows passing tests and screenshots at 1440px, 390px and in dark mode. This project is built across many sessions that share no memory. Nobody can check the work by trusting its author, so each change carries its own evidence, including a plain statement of what could not be verified.

## Voice

Plain, specific, a little dry. Numbers before adjectives. Never flatter and never scold.

The reader is an adult who asked a direct question about something they care about. Give them the number, then the comparison, then the grade, and let them draw the conclusion. A title is a sentence that states the finding, which the site already does and should keep doing. Each analysis is data plus one plain sentence.

| Not this | This |
|---|---|
| "Amazing! You're an endgame wizard." | "Past move 60 you score 6 points above what your ratings predict. Confirmed over 1,900 games." |
| "You keep throwing games away on the clock." | "29% of your blitz losses are on time. For players near your rating the usual figure is 21%." |
| "Your weakest opening is the Caro-Kann." (said after 31 games) | "Caro-Kann: too early to tell. About 150 more games would settle it." |
| "Something went wrong." | "chess.com stopped answering after 12 of 185 months. This report covers 2025 to 2026. Try again in an hour for the rest." |

The figures in these examples are invented to show the form.

The words for the grades are confirmed, likely, and too early to tell. Do not decorate them.

## What success looks like

The goal is a visitor who gets a true and memorable account of their chess within seconds, wants to share it, and has a reason to come back. The playbook gives each part a check.

| The goal says | How we will know |
|---|---|
| True | Across 1,000 simulated players with no real effects, at most 5 percent of reports contain a confirmed false claim. Planted effects of realistic size are detected in histories of 5,000 games or more. (Step 4.) |
| Within seconds | The 20,000-game fixture shows a first report in under 3 seconds, and the main thread is never blocked for more than 100 ms. (Step 3.) |
| Memorable | One picture of the whole career, eras named from their data, and records. A real finding on the first screen at 390px. (Steps 5 and 9b.) |
| Wants to share it | Share cards and player types, and shared links that open in under a second. (Step 10.) |
| A reason to come back | On a return visit, the report leads with what changed since last time. (Step 5.) |

Fixtures cannot stand in for everything. Cloud machines cannot load real archives, so at each checkpoint the owner opens a real report in a real browser and says what it showed and how long it took.

## What we keep

The review found things that already work. Do not lose them in the rebuild.

- Everything runs in the browser.
- The page is small: 26 KB compressed.
- Card titles are sentences that state the finding.
- The clock comparison at moves 10, 20 and 30 is original.
- Newest months load first.
- The footer explains how each number is worked out.

## Where the rules pull against each other

These are the trade-offs a session is most likely to meet. The resolutions are the ones the playbook already implies.

- **Honest and memorable.** Most histories prove less than a player hopes. Do not lower the bar. Facts (records, eras, the signature picture) carry the memorable part, and inference stays behind the evidence rules.
- **Fast and polite.** One request at a time means a long history takes minutes to download in full. So the first result comes from the newest month and sharpens as older months arrive, a finished month is never requested twice, and a shared link should not make the next visitor repeat the download.
- **Private and shareable.** Sharing is the user's explicit choice. It stores a small summary and never raw games, and the user can delete it. Until the owner approves that design, no game data leaves the browser.
- **Whole history and a phone.** Twenty thousand games on a mid-range phone means parsing off the main thread, a proper stored record, and an engine budget measured on real devices. A few positions per game are affordable for a whole history. Every position of every game is not.
- **Depth and the first five seconds.** The report is a story with a point of view, and the tables and filters live in a lab for people who want to dig.

## What this file is not

- The plan and its order are in [PLAYBOOK.md](PLAYBOOK.md).
- The state of the plan, the decision points and the open defects are in [ROADMAP.md](ROADMAP.md).
- The evidence rules will be in `docs/EVIDENCE.md`, written in step 4.
- The name is the owner's decision: One Long Game, chosen on 17 December 2026 and on the site since 21 December 2026. "Chess Insights" was the working title.
