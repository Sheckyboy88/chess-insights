# Data

Where the site's games come from, what each source asks of a client, how the site keeps to it, and what the browser keeps of each game. [CLAUDE.md](../CLAUDE.md) gives the rules this serves (rule 2, good API citizenship, and rule 3, privacy), and step 3 of [PLAYBOOK.md](PLAYBOOK.md) is the brief.

Written in step 3, on 17 December 2026, the day both sites' documentation was read. No request has been sent to chess.com's API or to Lichess's from the machines this project is built on. So what this file says about how the sites answer comes from their documentation, from step 1's review, or from the stand-ins in `src/fixtures/`, and what that leaves unchecked is listed at the end. Correct this file when either site's documentation changes, or the code does.

## Where games come from

A report is made from up to four accounts (`MAX_ACCOUNTS` in `src/data/accounts.ts`): chess.com usernames, Lichess usernames and PGN files, in any mix. chess.com and Lichess tell the report what they have in the same way, and end in the same few ways (`Feed` and `Outcome` in `src/data/source.ts`).

| Source | What is asked for | Code |
|---|---|---|
| chess.com's Published-Data API, `https://api.chess.com/pub` | The profile, the list of monthly archives, then every month this browser does not have, newest first | `src/data/chesscom.ts` |
| Lichess's API, `https://lichess.org` | The profile, then the games this browser does not have, newest first, as a stream of JSON lines, in one request on most visits | `src/data/lichess.ts` |
| A PGN file | Nothing: the file is read in the browser | `src/data/pgn-upload.ts` |

Requests leave from the visitor's browser, from the worker that loads games (`src/worker/loader.worker.ts`), and only when the visitor asks for a report: by submitting a name, opening a link to a report, or pressing a button such as "Resume" or "Try now". Every request to either site goes through one client, `src/data/client.ts`, which sends no referrer and no cookies (`referrerPolicy: 'no-referrer'` and `credentials: 'omit'`). A visitor who is signed in to either site in the same browser is therefore an anonymous client to its API, unless they sign in to Lichess through this site.

Besides the two APIs, the page:

- loads the player's picture from the address in their chess.com profile, which is on chess.com's image host, with no referrer;
- asks the site's own server for the worker's address (a `HEAD` request) after a site has given no answer at all, to tell whether the browser is offline (`probe` in `loader.worker.ts`);
- sends the visitor to `https://lichess.org/oauth` when they choose to sign in with Lichess.

The sample report and development mode ask neither site anything. The sample's worker answers from the 3,000-game fixture (`src/worker/sample.worker.ts`). In development the worker talks to the stand-ins the development server provides, and refuses every other address unless `LIVE_API` is exactly `1` (`sameOriginOnly` in `client.ts`, and `tools/dev-api.ts`).

## chess.com

### What its documentation asks

Read on 17 December 2026: [Published-Data API](https://www.chess.com/news/view/published-data-api). The page is marked "Updated: Apr 22, 2026" at the top and "Last reviewed and updated: 2022-05-10" at the foot.

- **Serial requests.** "Your serial access rate is unlimited": a client that waits for each answer before it sends the next request should never be limited. Requests made in parallel may be refused, and a client should be ready for "429 Too Many Requests". The page gives no rate in requests per second, and says nothing about how long to wait after a 429.
- **Blocking.** chess.com may block an application entirely for abnormal or suspicious activity. A client whose user agent is recognisable and carries contact details may be contacted before it is blocked.
- **Caching.** Every answer carries `ETag` and `Last-Modified`. A request that sends `If-None-Match` or `If-Modified-Since` is answered 304 when nothing has changed. chess.com's CDN may answer from its own cache a request made sooner than the answer's `Cache-Control` max-age. The page gives two refresh rates: at most once every 12 hours in one place, and at most once every 24 hours "if not noted otherwise" in another. Nothing is noted for the game archives.
- **Status codes.** The page lists 200, 301, 304, 404, 410 and 429. After a 301 a client should remember the new address and use it from then on. A 410 means there will never be data at that address, and a client should not ask for it again. 403 is not mentioned.
- **Browsers.** Any client or browser that speaks HTTP may call the endpoints, and every address takes a `callback` parameter for JSONP. CORS is not mentioned.
- **The archives.** `/pub/player/{username}/games/archives` lists the addresses of a player's monthly archives "in ascending chronological order". `/pub/player/{username}/games/{YYYY}/{MM}` holds the live and daily games the player finished in that month. For each game the page documents `white` and `black` (each with `username`, `rating`, `result` and `@id`), `accuracies`, `url`, `fen`, `pgn`, `start_time` (daily games only), `end_time`, `time_control`, `rules`, `eco`, `tournament` and `match`.

What the documentation does not say, and this project knows from step 1's review ("Evidence from the review" in the playbook):

- chess.com refuses monthly archives to cloud machines with a 403 whose text begins "Blocked: Archive crawl was too heavy for this API" and suggests `If-None-Match`, gzip and a much lower rate. The profile and the list of archives were still served.
- A refusal can arrive without CORS headers. A page cannot read such an answer: to the page it is a dropped connection, with no status and no text.
- A hand-set `If-None-Match` header makes the browser ask chess.com's leave first, in a CORS preflight, and nobody has seen whether chess.com answers one.

The site also reads four fields of an archived game that the documentation does not list: `time_class`, `rated`, `initial_setup` and `tcn`. The page before step 3 read the first two.

### How the site keeps to it

**One request at a time.** The client keeps a line for each site. A request to `api.chess.com` waits until the one before it has finished, waits included, and requests are served in the order they came (`createClient` in `client.ts`). The browser's tabs take turns as well: a tab sends only while it holds the site's lease, a value in IndexedDB that is taken or renewed in one transaction, so two tabs cannot both hold it (`leaseTurn`). The lease lasts 15 seconds (`LEASE_MS`), is renewed every 5 seconds while a request runs, and is given back when it ends. A tab that is waiting tries for it once a second. A page that closes or reloads writes its worker's name under `ci-gone` in localStorage, and the site's other pages free that worker's lease at once instead of waiting out the 15 seconds. Where the browser cannot keep anything (see "The database"), there is no lease to share, and each tab keeps only its own line. chess.com and Lichess each have their own line and their own lease, so a report with an account on each site asks both sites at once, one request each.

**Waiting, and giving up.** The waits are the same every time (`CHESS_COM_POLICY` in `client.ts`):

| Answer | Waits before asking again | Then |
|---|---|---|
| 429 | 2, 4, 8 and 16 seconds. A `Retry-After` of a whole number of seconds up to 300 takes the place of the wait it comes with | "slow down": the download ends |
| 5xx, no answer at all, or an ok answer that is not JSON | 1, 2 and 4 seconds | the request has failed |
| 404 or 410 | none | not found |
| 403 | none | refused, or blocked when its text says "archive crawl was too heavy" (in any case) |
| Any other status that is not ok | none | the request has failed |

The two lists of waits are counted apart, so one request is sent at most eight times. A body cut off half way counts as no answer.

**Asking conditionally.** The profile, the list of archives and a month that is not finished are asked for with `cache: 'no-cache'` (`fresh` in `client.ts`). When the browser holds a copy, it sends the `ETag` and `Last-Modified` that came with it, and when chess.com answers 304 it hands the page that copy. When it holds none, the request is an ordinary one. No header is set by hand, so nothing asks chess.com's leave first. A finished month is asked for with `cache: 'default'`, which lets the browser answer from its own cache.

**Finished months.** A month is finished once it is over in UTC, except that the month before stays open on the first two days of a month, while late results arrive (`firstOpen` in `src/data/months.ts`). The visitor's clock decides, at the moment the list of archives arrives. A finished month is kept with `done: true` and never asked for again (`syncChessCom` in `chesscom.ts`). An open month is kept as well, and asked for again on the next visit. So a first visit sends two requests and then one per month (196 for the 194 months of the 20,000-game fixture), and a later visit usually sends three: the profile, the list and the month in progress, with a fourth on the first two days of a month. Looking up again an account that was brought up to date in the last five minutes, in the same tab, sends nothing unless the visitor presses "Try now" (`FRESH_MS` in `src/worker/host.ts`).

**Newest first, kept as it comes.** Months are asked for newest first. Each is kept with the details of its games in one IndexedDB transaction, and the report hears of it only once that transaction has completed. So "Cancel", "Resume" and a reload carry on from what has arrived and never start over. The report is drawn after the first month, and again at most every 2 seconds while more arrive (`REDRAW_MS` in `host.ts`).

**Stopping, and the circuit breaker.** A download ends, and the report is drawn from what has loaded, when chess.com refuses (any 403), when it still answers 429 after every wait, when the profile or the list of archives cannot be had, or when two months in a row fail. One month that fails on its own is named under the report and asked for again at the next lookup. When a download ends in one of those ways, chess.com is paused for every account and every tab (`PAUSE_MS` in `src/data/breaker.ts`):

| Why | Pause |
|---|---|
| The block ("archive crawl was too heavy") | 1 hour |
| Any other 403 | 1 hour |
| Still 429 after every wait | 10 minutes |
| Two months in a row failed | 5 minutes |
| The profile or the list failed: an error, no answer, or an answer that is not JSON | 5 minutes |

The pause is kept in IndexedDB, under `breaker|chess.com` in the store `state`, so a reload or another tab keeps to it: a lookup during a pause shows what the browser has kept, says why, and asks chess.com nothing. "Try now" ends the pause and asks at once. It is the only way past a pause before it ends.

**No answer at all.** A refusal without CORS headers and a dropped connection look the same to a page. After the last attempt of a request that got no answer, the worker asks the site's own server for the worker's own address. When the profile or the list of archives got no answer and the site's own server did not answer either, the page says the browser seems to be offline, and nothing is paused. In every other case chess.com is said to have stopped answering, and the breaker works as above. A month that gets no answer counts as a failed month whatever the site's own server did, so two of them in a row are reported as two failed months, and chess.com is paused for 5 minutes, even when the browser has gone offline.

**What the visitor is told.** The line above the report says what happened and when to try again (`troubleTitle` and `troubleNote` in `src/worker/words.ts`, and `emptyMessage` in `host.ts` when nothing has loaded). The site's own copy keeps American spelling.

| What happened | Title | Then |
|---|---|---|
| No such player: 404 or 410 on the profile | | "There's no chess.com player called "…". Check the spelling and try again." |
| The block | "chess.com has stopped serving this browser for now" | "chess.com said the archive crawl was too heavy for its API, which is how it blocks a client for a while. Try again in about an hour." |
| Any other 403 | "chess.com refused this browser's requests" | "It answered 403, which means no. Try again in about an hour." |
| Still 429 after every wait | "chess.com asked this browser to slow down" | "It went on answering 429, too many requests, after every wait. Try again in about 10 minutes." |
| Two months in a row failed | "chess.com stopped answering" | "Two months in a row failed to load. Try again in a few minutes." |
| No answer to the profile or the list, from chess.com or from the site's own server | "This browser seems to be offline" | "Try again once it is back online." |

During a wait the line says so: "chess.com asked this browser to slow down. Asking again in 4 seconds." (`waitNote`). The note names the whole pause and not what is left of it, so a visitor who reloads 50 minutes into an hour's pause is still told about an hour.

## Lichess

### What its documentation asks

Read on 17 December 2026:

- [API Tips](https://lichess.org/page/api-tips), from a copy of the page taken on 16 December 2026.
- The [API reference](https://lichess.org/api). That page is drawn by a script, so it was read from the specification it is published from, in the [lichess-org/api](https://github.com/lichess-org/api) repository, at version 2.0.187: the introduction, and the entries for the export of a user's games, a user's public data, and OAuth.

What they ask:

- **One request at a time.** Both pages say so.
- **429.** The tips page asks for "a full minute" before the API is used again. The reference says a minute is enough in most cases, but "some limits may require longer", and asks a client to lower its rate before it tries again. Neither mentions `Retry-After`.
- **The export of a user's games**, `GET /api/games/user/{username}`: every game, newest first, as PGN or as one JSON object per line (ndjson), best read as a stream. It is throttled: "25 games per second" to an anonymous request, 30 to a request with an OAuth token, and 60 to players downloading their own games, and the reference warns that the rate may be lower. So 20,000 games take at least 13 minutes 20 seconds anonymously, 11 minutes 7 seconds with a token, and 5 minutes 33 seconds for their owner.
- **Its parameters.** `since` and `until` keep the games "played" since or until a time in milliseconds, and the reference gives both a minimum of 1356998400070, 70 milliseconds after the start of 2013 (UTC). In JSON, `clocks` come in centiseconds, `accuracy` is offered only in JSON, and `lastFen` needs `Accept: application/x-ndjson`. `ongoing` adds games in progress, 3 to 60 seconds behind. The answer carries `Access-Control-Allow-Origin: *`.
- **A user's public data**, `GET /api/user/{username}`, also with `Access-Control-Allow-Origin: *`. The reference lists only its 200 answer.
- **OAuth.** Lichess accepts unregistered public clients: no client secret, and any client id unique to the application. The flow is the authorisation code flow with PKCE, and `S256` is the only challenge method accepted. `GET /oauth` takes `response_type=code`, `client_id`, `redirect_uri`, `code_challenge_method=S256` and `code_challenge` (the base64url SHA-256 of the verifier), and may take `scope`, `username` (a hint at the account to sign in as) and `state`. The verifier and the state are to be kept in session storage, and the state checked when the visitor comes back. `POST /api/token`, form-encoded, exchanges the code for a token, given `grant_type=authorization_code`, `code`, `code_verifier`, and the same `redirect_uri` and `client_id`. Tokens are long-lived ("expect one year") unless revoked, and there are no refresh tokens. `DELETE /api/token`, with the token as `Bearer`, revokes it, and is answered 204.

### How the site keeps to it

**One request at a time**, by the same line and lease as chess.com, on `lichess.org`. A stream holds the site until it has been read to its end or given up, and one given up is cancelled before the next request goes (`open` in `client.ts`, `lines` in `lichess.ts`). The sign-in's two requests to `/api/token` take their turns too.

**429.** One wait of 60 seconds (`LICHESS_POLICY` in `client.ts`), then the download ends and Lichess is paused for 10 minutes. After an error, no answer, or an answer that is not JSON, the waits are 1, 2 and 4 seconds, as for chess.com, and the breaker pauses Lichess for an hour after a 403 and for 5 minutes after the rest, as it does chess.com.

**A stream cut off** is asked for again from the month it was in, after 1, 2 and 4 seconds (`CUT_RETRIES` in `lichess.ts`). A fourth cut ends the download with "no answer", and Lichess is paused for 5 minutes. Each run of months has its own three tries.

**Months.** Lichess has no monthly archives, so the site makes them: a Lichess game is filed under the UTC month it began in (`createdAt`), from the month the account was opened (January 2010 when the profile does not say) to the month of the visit. The months this browser lacks are asked for as runs of consecutive months, one request per run, newest run first: on a first visit that is one request in all. A run is asked for from a millisecond before its oldest month (`since`) to the first millisecond after its newest (`until`), so that all its games come whether Lichess counts those bounds in or out, and a game from a month either side is left out. The account's first month needs no `since`, and the month of the visit no `until`. As the stream passes from one month into an older one, the newer is complete and is kept at once, so a stream that is cut off, stopped or reloaded loses only the month it was in.

**Finished months.** As for chess.com, a month is finished once it is over in UTC, with the month before still open on the first two days of a month. A Lichess month also stays open while a game begun in it is still being played. That is the only reason the export asks for games in progress (`ongoing=true`): they are not kept. A finished month is never asked for again. A later visit usually sends two requests: the profile, and the games since the start of the month in progress.

**What is asked for.** `moves`, `clocks`, `opening`, `accuracy`, `lastFen`, `ongoing`, `finished` and `sort=dateDesc`, with `Accept: application/x-ndjson`, and the token as `Authorization: Bearer` when there is one.

**What the visitor is told** is the chess.com wording with Lichess in its place, and "…'s Lichess account has been closed." for an account whose profile says `disabled`.

### Signing in with Lichess

While a Lichess account is loading without a token, the line above the report offers "Sign in with Lichess", because Lichess sends players their own games faster. The flow is the reference's (`src/ui/sign-in.ts`; `signIn`, `finishSignIn`, `signedIn` and `signOut` in `src/ui/app.ts`; the token requests in `src/worker/host.ts`):

- The page makes a verifier of 64 random characters and a state of 24, from the browser's `crypto.getRandomValues`. It keeps both in `sessionStorage` under `ci-lichess-pkce`, with the report to open afterwards, stops the download, and sends the visitor to `/oauth` with the `S256` challenge, the site's host as `client_id`, the page's address without its query as `redirect_uri`, and the account being loaded as `username`. It asks for no scope: the export needs none.
- When the visitor comes back the state must match. If it does not, the page says the sign-in couldn't be finished in this tab and asks for the username again. If the visitor said no at Lichess, the report opens and the games load without a token. Otherwise the code and the verifier are exchanged for a token, and the report opens again and carries on where it stopped.
- The token is kept in this tab only (`sessionStorage`, under `ci-lichess-token`) and sent with the requests for the profile and the games. It is never kept in IndexedDB or localStorage, and never sent anywhere but Lichess.
- It is given back (`DELETE /api/token`) when the download is complete, and at once if the visitor pressed "Cancel" while the sign-in was being finished. A download that is stopped, or ends in trouble, keeps the token in the tab, so that "Resume" and "Try now" carry on at the faster rate. A tab closed before the download is complete loses the token without giving it back, and Lichess keeps it valid until it expires, which its reference says to expect after a year.

## PGN files

A file is read in this browser and never sent anywhere (`src/data/pgn-upload.ts`). It may be up to 200 MB (`MAX_FILE`), and is read twice, a megabyte at a time: first to find whose games they are (the name that plays in most of them) and to name the file by its bytes, then to read that player's games. The games are kept like an account's, under `file:` and 16 hexadecimal digits made from the file's bytes and size, by the UTC month each game ended in, and every month of a file is finished. Games played by others are counted and left out. A game that gives its own address (in a `Link` tag, as chess.com writes, or as a Lichess game's address in `Site`) is known by that address, so a game that is in a file and also loaded from its site is counted once.

## What is kept of each game

Two objects for each game, kept apart so that drawing a report reads only the smaller one (`src/core/types.ts`, made in `src/core/record.ts`):

- **The record** (`GameRecord`, in the store `months`), which the report reads on every redraw: `u` the game's address, `t` and `s` its end and start in seconds, `c` the player's colour, `r` the result, `m` how it ended, `k` the time class, `tc` the time control, `ra` whether it was rated, `me` and `op` the two ratings after the game, `e` the opening's slug, `p` the first 8 plies, `n` the number of plies, and `ck` eight clock readings.
- **The detail** (`GameDetail`, in the store `details`): `u` again, `site`, `o` the opponent's name, `mv` every move, `cl` every clock reading, `f` the final position, `sf` the starting position when it is not the usual one, `ac` the accuracy scores, `rs` how it ended for each side, and `op` the opening.

What the brief asks to keep, and where each comes from:

| The brief asks for | Kept as | From chess.com | From Lichess | From a PGN file |
|---|---|---|---|---|
| Opponent's name | `o` | the other side's `username` | the other side's `user.name`, or `name` for a player with no account | the `White` or `Black` tag |
| Opponent's rating | `op`, after the game | the other side's `rating` | `rating` plus `ratingDiff` | `WhiteElo` or `BlackElo`, plus `WhiteRatingDiff` or `BlackRatingDiff` where there is one |
| All moves | `mv`, in chess.com's move code (tcn) | the PGN's moves, replayed; the archive's own `tcn` only when the PGN has none | `moves`, replayed | the moves, replayed |
| Every clock reading | `cl`: the clock after each ply, in tenths of a second, -1 for a ply without one | the PGN's `[%clk]` comments | `clocks` | the `[%clk]` comments |
| Start and end time | `s` and `t`, in seconds | the PGN's `UTCDate` and `UTCTime`; `end_time` | `createdAt`; `lastMoveAt` | `UTCDate` and `UTCTime`, or `Date` and `Time`; `EndDate` and `EndTime`, which chess.com writes and Lichess does not, else the start |
| Final position | `f`, as FEN | `fen`, else the replay's | `lastFen`, else the replay's | the replay's, else the `CurrentPosition` tag |
| Termination | `rs`, each side's result in chess.com's codes, and `m`, the loser's | each side's `result` | `status` and `winner`, put into chess.com's codes | the result, the board, and the `Termination` tag |
| Accuracy scores | `ac`, the player's then the opponent's | `accuracies`, when both are there | each side's `analysis.accuracy`, when both are there: only games Lichess has analysed | never |
| Opening URL | `op`, and its slug in the record's `e` | `eco`, which is an address, else the PGN's `ECOUrl` | none: Lichess gives a code and a name, kept as "B90 Sicilian Defense: Najdorf Variation", with a slug made from the name | `ECOUrl`, else the `ECO` and `Opening` tags |

- A field a source does not give is left empty (`''`, 0, or an empty list for `cl`) or left out (`ac` and `sf`). Nothing is made up.
- The moves are kept in tcn, as the brief asks, but not as chess.com's own string: they are replayed from the PGN and written again. The two differ in one way: in daily games chess.com's `tcn` writes castling as the king taking its own rook, and the kept string writes it as the king's move of two squares. The archive's `tcn` is read only when the PGN has no moves, so a `tcn` that does not match its PGN is never kept.
- Lichess's statuses become chess.com's codes in `lostBy` and `drawnBy` in `record.ts`. Lichess's "timeout" is a player who left the game, kept as "abandoned", and its "outoftime" is a flag fall, kept as "timeout".
- The engine check reads moves and clocks from the store `details` (`moves` in `host.ts`), and never downloads a month. A game whose details could not be kept, on a full disk, is left out of the check.
- A game is known by its address, `u`, so a game in two accounts of one report, or in a file and online, is counted once (`collect` in `src/core/collect.ts`).

## The database

IndexedDB database `chess-insights-2`, version 1 (`DB_NAME`, `DB_VERSION` and `MIGRATIONS` in `src/data/store.ts`), with four stores. Keys are given with each value.

| Store | Key | Value |
|---|---|---|
| `months` | `<account>\|<YYYY/MM>` | `{ f: 1, g, v, x, done, at }`: the month's records in the order the games ended, the count of variant games left out, the count of games that could not be read, whether the month is finished, and when it was kept, in ms |
| `details` | `<account>\|<YYYY/MM>` | `{ f: 1, d }`: the details, in the order of `g` |
| `accounts` | `<account>` | `{ f: 1, profile, at, plan }`: the profile as the site gave it, when the account was last checked, and the list of its months (for a file, its name, its size and the count of games by others) |
| `state` | a name | `{ f: 1, v }` for a small value: the breakers, `breaker\|chess.com` and `breaker\|lichess`. `{ f: 1, tab, until }` for a lease: `lease\|api.chess.com` and `lease\|lichess.org` |

`<account>` is `chess.com:<username>`, `lichess:<username>` or `file:<16 hexadecimal digits>`, with usernames in lower case.

- **Checked when read.** Every value carries the format number `f: 1`, and is checked for its shape when it is read, each record and detail field by field, because any script on the same origin can write to the database. A value in another shape is left out. A month with one record of the wrong shape is left out whole, and asked for again.
- **Kept whole.** A month and its details are written in one transaction, and the source waits for it to complete. A visitor who leaves the moment a month appears loses nothing.
- **Versions.** `MIGRATIONS[i]` takes the database from version i to version i + 1, in the upgrade transaction. There is one, which makes the four stores, and a later format adds another. If a migration fails, the upgrade is undone and the page works in memory. A tab still open on an older release lets a newer release upgrade the database: it closes its connection and carries on in memory, starting empty. An older release that finds a newer database works in memory and leaves the database alone.
- **In memory.** The site works without the database: in a private window, with storage turned off, without IndexedDB, when an upgrade is still blocked after 1 second, or when the database has not answered after 2 seconds, as some versions of Safari leave a first open. Then nothing outlasts the page, and finished months are asked for again on the next visit.
- **Deleting.** The last eight reports opened are kept in localStorage (`RECENT_KEEP` in `src/ui/recent.ts`). When an account is in none of them any more, its months, details and account entry are deleted (`drop` in `store.ts`). The accounts of the report on the screen are kept.

**The database from before step 3** is `chess-insights` at version 1, with one store, `months`, holding `{ s: 3, g, v }` under `<username>|<YYYY/MM>`. Step 3 never opens it: nothing is migrated from it and nothing deletes it. Its records hold the first 8 plies and 8 clock readings of each game, so they could not give the engine check its moves, which the brief says must never need a download. Left alone, it lets the page from before step 3 be put back and still find what it wrote, which is the reason `store.ts` gives. The cost is that a returning visitor's history is downloaded once more, and the old months stay in their browser until they clear the site's data.

The rest of what the browser keeps:

| Where | Key | What |
|---|---|---|
| localStorage | `ci-careers` | The last eight reports: the query that opens each one, and its label |
| localStorage | `ci-users` | The page before step 3's list of chess.com usernames. Read once, to begin `ci-careers` when it does not exist, and left as it is |
| localStorage | `ci-gone` | The loader workers of pages closed in the last 15 seconds, so that a reload can take their turn to ask a site at once |
| sessionStorage | `ci-lichess-pkce` | A Lichess sign-in in progress: the verifier, the state, the report to open, the redirect address and the client id. Removed when the visitor comes back |
| sessionStorage | `ci-lichess-token` | The Lichess token, while a download uses it |

## Decisions taken where the documentation is silent

Taken in step 3. The owner can overrule any of them.

1. **The browser revalidates, and no header is set by hand.** This is the brief's default: `cache: 'no-cache'` and no `If-None-Match`, because a hand-set `If-None-Match` brings a preflight that chess.com may not answer. A request is then conditional only while the browser still holds a copy with its validators, and the page cannot tell a 304 from a 200: after a 304 the browser hands it the stored copy, with status 200. Nobody has tried the header in a real browser, which the brief names as the condition for changing this.
2. **One line for each site, and a lease between tabs**, rather than one request in flight for the whole page. The two sites are asked side by side. The lease runs out after 15 seconds, so a tab that closed without saying so holds a site for no longer than that.
3. **The waits.** Neither site gives figures, except Lichess's minute. After an error or no answer, the waits double from 1 second, for both sites. After a 429 they double from 2 seconds for chess.com, and are one minute for Lichess. A `Retry-After` of up to five minutes is obeyed. No randomness is added: the waits are the same every time, which lets the tests control time.
4. **When to stop.** A refusal, or a 429 that outlasts every wait, ends the download at once, because it is about the site and not the month. Other trouble with one month costs that month alone, and two failed months in a row end the download. Trouble with the profile, the list of archives or a Lichess stream ends it too.
5. **The breaker's pauses**: an hour after a refusal or the block, whose length chess.com does not give; ten minutes after 429s that outlasted every wait; five minutes after anything else; none when the browser seems to be offline. A pause holds across reloads and tabs, and the visitor can always end it with "Try now".
6. **Telling a silent site from a dead connection.** A refusal without CORS headers cannot be read, so the page asks its own server and says either that the site stopped answering or that the browser seems to be offline. It never names a refusal it could not see.
7. **When a month is finished**: by the visitor's clock, in UTC, with two days' grace for the month before, and for Lichess not while a game begun in it is still being played.
8. **Lichess's months** are made from when each game began, because its export has no archives, and a month counts as complete once the stream has passed it.
9. **Five quiet minutes in a tab.** An account brought up to date in the last five minutes, in the same tab, is not asked again unless the visitor presses "Try now".
10. **The Lichess token** is asked for only when the visitor chooses to sign in, with no scope. It lives in the tab's session storage, is used for the download, and is given back when the download is complete.
11. **No contact details in a user agent.** chess.com offers a warning before a block to a client that sends them. A `User-Agent` set by a page is not one of the headers a browser sends without a preflight, and some browsers refuse to set it at all. Publishing contact details would also be the owner's decision. The breaker is the site's answer to a block.
12. **A new database, and the old one left alone**, as above.
13. **The moves in tcn, written from the PGN**, as above.

## Where the code falls short

Of the documentation, or of the brief. Known on 17 December 2026. Delete each line when the code is fixed.

- **A month answered 410 is asked for again.** chess.com says not to ask again for an address that answered 410. The site treats 404 and 410 alike, and a month that answers either is named as failed and asked for again at the next lookup (`syncChessCom` in `chesscom.ts`).
- **A 301 is not remembered.** chess.com asks a client to keep a redirect's new address. The browser follows a redirect itself and the site keeps no record of it, so every lookup is redirected again unless the browser's own cache remembers.
- **A `Retry-After` under a minute would shorten Lichess's minute.** The client obeys a `Retry-After` of a whole number of seconds up to 300 for either site (`retryAfter` in `client.ts`), so a shorter one from Lichess would cut the full minute its tips page asks for. Nothing says Lichess sends the header.
- **Two tabs that load the same account at the same time each ask for every month**, taking turns. A tab reads what the browser has kept when its lookup starts and does not look again, so a finished month the other tab has just kept is asked for a second time.
- **A Lichess token that stops working is kept.** A token can stop working while a tab still holds it: the player can revoke it, and a duplicated tab carries a copy of the session storage, so one copy can give back a token the other still sends. The stand-in refuses such a token with 401, as OAuth servers do. The client counts a 401 as an error and does not ask again, Lichess is paused for 5 minutes, and the tab goes on sending the same token until it is closed.

## What could not be verified

No request has been sent to chess.com's API or to Lichess's from the machines this project is built on: chess.com refuses archives to cloud machines, and the project does not work around that. The behaviour this file describes is tested against the stand-ins (`src/fixtures/mock-api.ts` and `src/fixtures/mock-lichess.ts`), mostly in `tests/unit/data/` and `tests/unit/worker/`, and the stand-ins follow the documentation and step 1's evidence. These stay open until someone checks them in an ordinary browser:

chess.com

- Whether chess.com answers a CORS preflight. The site never needs one for chess.com, so this matters only if the brief's `If-None-Match` is to be tried.
- Whether chess.com answers the browser's revalidation with a 304, and the browser then hands the page its stored copy. The page cannot tell a 304 from a 200, so only the browser's own network log can show it.
- How long chess.com's `Cache-Control` lets a copy live. A finished month is asked for with `cache: 'default'`, so the browser may answer from its own cache. If it held a copy taken while the month was still being played, and chess.com let that copy live longer than the two days of grace, the site would keep it as the finished month and never ask again.
- Whether a refusal reaches an ordinary browser with CORS headers, so that the page reads the 403 and its text, or without them, so that it looks like a dropped connection; and whether the text still contains "Archive crawl was too heavy".
- Whether real archives carry the fields the documentation does not list (`time_class`, `rated`, `initial_setup` and `tcn`), and which games lack clock comments. `src/fixtures/README.md` lists what the fixtures assume.

Lichess

- The sign-in from end to end: the consent page, the way back, the exchange of the code from a browser, the token on the export (an `Authorization` header, which brings a preflight that Lichess has to answer), and the 204 when the token is given back.
- Which of a game's times `since`, `until` and the export's order go by. The reference says games "played". The site assumes the time a game began (`createdAt`), as the stand-in does, and leaves out any game outside the months it asked for.
- Whether Lichess refuses a `since` or an `until` below its documented minimum. The site can send one for an account opened before 2013: an `until` when a download resumes at a month of 2012 or earlier, and a `since` when a run of missing months begins in January 2013 or earlier but after the account's first month. An answer of 400 would count as an error, without asking again, and such an account would stop at the same place on every visit.
- Whether a long export can end cleanly before its last game. The site takes a stream that ends without an error as complete, and keeps every month down to the oldest it asked for as finished. Months past an early end would be kept empty and never asked for again.
- Whether Lichess sends `Retry-After`, and how much longer than a minute "some limits" need.
- The rate the stream runs at. The documented rates are ceilings.
- What Lichess answers for an unknown user and a closed account. The site expects 404, and a profile with `disabled`.
