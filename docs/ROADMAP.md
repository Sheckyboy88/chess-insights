# Roadmap

The status board for the run-book in [PLAYBOOK.md](PLAYBOOK.md). Read it at the start of every session, after [CLAUDE.md](../CLAUDE.md) and the playbook.

Last updated on 13 December 2026 by step 1.

## How to keep this file true

- The states are: not started, in progress, in review, merged.
- Update your own row in your step's pull request. Set it to "in review" when you open the pull request and to "merged" in the last commit before you merge.
- This file changes on `main` only when a pull request merges. So `main` shows merged work, and work in flight shows on its branch and in the open pull requests.
- The private steps (8, 12 and 13) are listed by number and state only. Their briefs and what they produce are not in this repository. They have no branch of their own, so the next pull request to merge brings their state up to date.
- Put a question for the owner in the "Open questions" column and in your update to the owner. Keep working unless the question is one of the decision points below.

## Steps

In the order the playbook runs them.

### Now, side by side

| Step | What | State | Pull request | Open questions |
|---|---|---|---|---|
| 1 | Write the brief into the repository | in review | [#1](https://github.com/Sheckyboy88/chess-insights/pull/1) | None |
| 8 | Private | in progress | | Leads to decision A |

### Then one after another, each merged before the next begins

| Step | What | State | Pull request | Open questions |
|---|---|---|---|---|
| 2 | Build the safety net and a real project structure | not started | | See the notes for step 2 below |
| 3 | Rebuild how games get in | not started | | |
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
| 10 | Give people something to post | not started | | Part 3 waits for decision D and for the host from step 11 |
| 11 | Move to a real home | not started | | Waits for decision C |
| 12 | Private | not started | | Waits for decision E |
| 13 | Private | not started | | Leads to decision F |

### Step 14, at three checkpoints

| Run | When | State | Report sent to the owner |
|---|---|---|---|
| First | After step 4b | not started | |
| Second | After step 9b | not started | |
| Third | Before launch | not started | |

At each checkpoint, also ask the owner to open a real report in a real browser and say what it showed and how long it took. Cloud machines cannot load real chess.com archives.

## Decision points

The only places where work stops for the owner. The full wording is in Part 1 of the playbook. Keep going on everything that does not depend on the answer.

| | Decision | What waits for it | State |
|---|---|---|---|
| A | Name | Nothing yet. The working title "Chess Insights" stays, held in one place in the code, until the owner chooses. | Not reached |
| B | Art direction | Step 9b | Not reached |
| C | Hosting | Step 11 | Not reached |
| D | Stored summaries | Step 10, part 3 (instant share pages) | Not reached |
| E | Charging | Step 12 | Not reached |
| F | Launch | Step 13 | Not reached |

Record each answer here with its date, and add it to the decisions log in `CLAUDE.md`.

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
- [ ] **Unescaped value.** The tile label built from `R.cls` (about line 755 of `index.html` at `086c8f4`) is the one remote value written to the page without escaping. Fits: step 2, when the interface code moves.
- [ ] **Privacy claim.** The home page says nothing is sent to any server except chess.com, while the page loads Google Fonts and can fall back to unpkg for the engine. Fits: step 11 at the latest, which self-hosts the fonts. Rule 3 is broken on the live site until this closes, so sooner is better. Step 2 could bundle the fonts and drop the fallback without any visible change.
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

### Also named in the evidence, and in no step's brief

Step 1 found these three in items 3 and 4 of the evidence. No step's brief mentions them, so they are listed here to keep them from being lost.

- [ ] The engine card says ten losses take "about a minute". The reviewer measured 12 seconds. Fits: step 6.
- [ ] A move that turned a forced mate into +3.2 was labelled a blunder. Fits: step 6.
- [ ] 21% of text on the phone report is under 13px. Fits: step 9b.

## Notes for step 2

Left by step 1. Delete each note once it is dealt with.

- **Pages source.** GitHub Pages serves the repository root from `main`. If the deploy moves to GitHub Actions, the owner has to change the Pages source by hand in the repository settings. On 13 December 2026 a cloud session could not reach the Pages settings through the GitHub API. Tell the owner exactly where to click, as the step says.
- **Screenshots in pull requests.** The GitHub API offers no way to attach an image to a pull request. One way round it: commit the Playwright screenshots as baselines, so the "Files changed" tab of each pull request shows every image with its before and after.
- **The name in one place.** The visible name is in four places in `index.html` (lines 6, 8, 175 and 212). It is also inside two storage keys: the IndexedDB database `chess-insights` and the `localStorage` key `ci-users`. Put the visible name in one constant. Leave the storage keys as they are, or migrate them, because renaming them orphans every returning visitor's cache.
- **Documents on the live site.** Because Pages serves the repository root, `CLAUDE.md` and `docs/` are reachable on the live site. They are public in the repository anyway. Once the site is built and deployed from a build folder, they no longer will be.
