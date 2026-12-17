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

Requests leave from the visitor's browser, from the worker that loads games (`src/worker/loader.worker.ts`), and only when the visitor asks for a report: by submitting a name, opening a link to a report, or pressing a button such as "Resume" or "Try now". The one exception is a Lichess token this tab holds and no longer needs, which is given back to Lichess (`DELETE /api/token`) once its download is complete, and as soon as the page opens without its account, the home page and the sample included (see "Signing in with Lichess"). Every request to either site goes through one client, `src/data/client.ts`, which sends no referrer and no cookies (`referrerPolicy: 'no-referrer'` and `credentials: 'omit'`). A visitor who is signed in to either site in the same browser is therefore an anonymous client to its API, unless they sign in to Lichess through this site.

Besides the two APIs, the page:

- loads the player's picture from the address in their chess.com profile, with no referrer, and only when that address is on chess.com's image host, `images.chesscomfiles.com`, whatever the profile gives (`AVATAR_HOST` in `src/ui/who-html.ts`);
- asks the site's own server for the worker's address (a `HEAD` request) after a site has given no answer at all, to tell whether the browser is offline (`probe` in `loader.worker.ts`);
- sends the visitor to `https://lichess.org/oauth` when they choose to sign in with Lichess.

The sample report asks neither site for anything, except that opening it gives back a Lichess token the tab still holds, as above. Its worker answers from the 3,000-game fixture (`src/worker/sample.worker.ts`). Development mode asks neither site anything. In development the worker talks to the stand-ins the development server provides, and refuses every other address unless `LIVE_API` is exactly `1`: whenever either stand-in is in place, the worker's fetch refuses every origin but its own (`sitesOf` in `src/worker/sites.ts`, with `sameOriginOnly` from `client.ts`), and `tools/dev-api.ts` decides which stand-ins a page is built with. A build carries no stand-in's address, and asks the two sites themselves.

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

**One request at a time.** The client keeps a line for each site. A request to `api.chess.com` waits until the one before it has finished, waits included, and requests are served in the order they came (`createClient` in `client.ts`). The browser's tabs take turns as well: a tab sends only while it holds the site's lease, a value in IndexedDB that is taken or renewed in one transaction, so two tabs cannot both hold it (`lease` in `store.ts`, `leaseTurn` in `client.ts`). The lease lasts 15 seconds (`LEASE_MS`), is renewed every 5 seconds while a tab holds it, and is given back when it is done with. A tab that is waiting keeps a place in the site's line, a list kept beside the lease, and looks again five times a second (`LOOK_MS`). The lease goes to the tab that has waited longest, so a tab that gives it back and asks again goes behind a tab that was waiting. A renewal that finds another tab holding the lease, because the browser held this tab still for longer than the lease, loses the turn: the request on its way is let go, and made again at the tab's next turn. A lease or a place in the line that ends later than one this tab would write was not written by a tab on this clock, and is not believed. A page that closes or reloads writes its worker's name under `ci-gone` in localStorage, and the site's other pages free that worker's lease and its place in the line at once instead of waiting out the 15 seconds. Where the browser cannot keep anything (see "The database"), there is no lease to share, and each tab keeps only its own line. A lease that cannot be written, on a full disk say, lets the tab go ahead in its own line only. chess.com and Lichess each have their own line and their own lease, so a report with an account on each site asks both sites at once, one request each.

**The turn is the gate.** A tab that is given the turn reads the site's pause (see "Stopping, and the circuit breaker") before it sends anything. While a pause runs, the turn is given straight back and the lookup ends and says why, a lookup that was already running in another tab included. A source writes its pause while it still holds the turn, so no tab is given the turn between the trouble and the pause. After a 429 the site is quiet for every tab, the one that was told included, for as long as the request waits, and after the last 429 for the shortest wait the site asks for (none for chess.com, a minute for Lichess), even when the request is stopped (`quiet` in `store.ts`). No tab is given the turn while the site is quiet.

**Two tabs, one account.** Two tabs can load the same account at the same time. The profile and the list of archives are asked for in one turn. Before it asks for a month, a tab takes its turn at the site and keeps it while it looks in the store again, asks, and keeps the month (`hold` in `client.ts`, and `syncChessCom` in `chesscom.ts`). A finished month that the other tab has kept since this lookup began is used as it is, and not asked for. A month is kept before the turn is given back, so a tab that looks once it has the turn finds every month finished before it. The month in progress is never finished, so each tab asks for it. Where the browser cannot keep anything, the tabs share neither the turn nor the months, and each asks for every month.

**Waiting, and giving up.** The waits are the same every time (`CHESS_COM_POLICY` in `client.ts`):

| Answer | Waits before asking again | Then |
|---|---|---|
| 429 | 2, 4, 8 and 16 seconds. A `Retry-After` of up to five minutes, in whole seconds or as an HTTP date, takes the place of the wait it comes with | "slow down": the download ends. A `Retry-After` of more than five minutes is not waited out: the download ends at once, as "later" |
| 5xx, no answer at all, or an ok answer that is not JSON | 1, 2 and 4 seconds | the request has failed |
| 404 or 410 | none | not found. For a month, a 410 is an answer and not a failure: see "Finished months" |
| 403 | none | refused, or blocked when its text says "archive crawl was too heavy" (in any case) |
| Any other status that is not ok (400, 401, …) | none | an error: the request has failed |

The two lists of waits are counted apart, so one request is sent at most eight times. A body cut off half way counts as no answer. A page can read `Retry-After` only when the site names it in `Access-Control-Expose-Headers`, and neither site's documentation says that it does, so the waits in the table may be the only ones the client ever uses.

**Asking conditionally.** Every request is made with `cache: 'no-cache'` (`fresh` in `client.ts`): the profile, the list of archives and every month. When the browser holds a copy, it sends the `ETag` and `Last-Modified` that came with it, and when chess.com answers 304 it hands the page that copy. When it holds none, the request is an ordinary one. No header is set by hand, so nothing asks chess.com's leave first. A finished month is asked for the same way, though it never changes: a copy the browser kept while the month was still being played, handed back without asking, would be kept as the finished month for good.

**Finished months.** A month is finished once it is over in UTC, except that the month before stays open on the first two days of a month, while late results arrive (`firstOpen` in `src/data/months.ts`). The visitor's clock decides, at the moment the list of archives arrives. A finished month is kept with `done: true` and never asked for again (`syncChessCom` in `chesscom.ts`). An open month is kept as well, and asked for again on the next visit. A month that chess.com answers 410 is kept as finished whatever its date, with no games and marked `gone`, and never asked for again, as chess.com asks. A 410 is an answer and not a failure, so it does not count towards two failed months in a row, and two failed months with it between them are not two in a row. A 404 for a month is still a failure, and the month is asked for again at the next lookup. So is a month answered with something other than a list of games (`readMonth` in `chesscom.ts`): kept, it would stand for a month with no games for good. So a first visit sends two requests and then one per month (196 for the 194 months of the 20,000-game fixture), and a later visit usually sends three: the profile, the list and the month in progress, with a fourth on the first two days of a month. Looking up again an account that was brought up to date in the last five minutes, in the same tab, sends nothing unless the visitor presses "Try now" (`FRESH_MS` in `src/worker/host.ts`).

**Newest first, kept as it comes.** Months are asked for newest first. Each is kept with the details of its games in one IndexedDB transaction, and the report hears of it only once that transaction has completed. So "Cancel", "Resume" and a reload carry on from what has arrived and never start over. The report is drawn after the first month, and again at most every 2 seconds while more arrive (`REDRAW_MS` in `host.ts`).

**Stopping, and the circuit breaker.** A download ends, and the report is drawn from what has loaded, when chess.com refuses (any 403), when it still answers 429 after every wait or asks for a wait of more than five minutes, when the profile or the list of archives cannot be had, or when two months in a row fail. It also ends when the browser seems to be offline, and then nothing is paused (see "No answer at all"). One month that fails on its own is named under the report and asked for again at the next lookup. When a download ends in one of the other ways, chess.com is paused for every account and every tab (`PAUSE_MS` in `src/data/breaker.ts`):

| Why | Pause |
|---|---|
| The block ("archive crawl was too heavy") | 1 hour |
| Any other 403 | 1 hour |
| Still 429 after every wait | 10 minutes |
| A 429 whose `Retry-After` asked for more than five minutes | as long as it asked: 10 minutes at the least, an hour at the most (`PAUSE_CAP`) |
| Two months in a row failed | 5 minutes |
| The profile or the list failed: an error, no answer, or an answer that is not JSON | 5 minutes |

The pause is kept in IndexedDB, under `breaker|chess.com` in the store `state`, so a reload or another tab keeps to it: a lookup during a pause shows what the browser has kept, says why, and asks chess.com nothing, and a lookup already running in another tab is refused its next turn and says the same. "Try now" ends the pause and asks at once, once the site is no longer quiet after a 429. It is the only way past a pause before it ends.

**No answer at all.** A refusal without CORS headers and a dropped connection look the same to a page. After the last attempt of a request that got no answer, the worker asks the site's own server for the worker's own address. When the site's own server did not answer either, the browser seems to be offline: the download ends at once, whether the request was for the profile, the list of archives or a month, the page says so, and nothing is paused. Such a month is not counted as failed, nor towards two in a row, and the note under the report counts it among the months that haven't loaded. When the site's own server did answer, chess.com is said to have stopped answering: the profile or the list ends the download, a month is a failed month, and the breaker works as above.

**What the visitor is told.** The line above the report says what happened and when to try again (`troubleTitle` and `troubleNote` in `src/worker/words.ts`, and `emptyMessage` in `host.ts` when nothing has loaded). The site's own copy keeps American spelling.

| What happened | Title | Then |
|---|---|---|
| No such player: 404 or 410 on the profile | | "There's no chess.com player called "…". Check the spelling and try again." |
| The block | "chess.com has stopped serving this browser for now" | "chess.com said the archive crawl was too heavy for its API, which is how it blocks a client for a while. Try again in about an hour." |
| Any other 403 | "chess.com refused this browser's requests" | "It answered 403, which means no. Try again in about an hour." |
| Still 429 after every wait | "chess.com asked this browser to slow down" | "It went on answering 429, too many requests, after every wait. Try again in about 10 minutes." |
| A 429 that asked for more than five minutes | "chess.com asked this browser to slow down" | "It answered 429, too many requests, and asked for a wait of more than five minutes. Try again in about an hour." (for an hour) |
| The profile or the list answered with an error | "chess.com answered with an error" | "It answered 400. Try again in a few minutes." |
| Two months in a row failed | "chess.com stopped answering" | "Two months in a row failed to load. Try again in a few minutes." |
| No answer to a request, the profile, the list or a month, from chess.com or from the site's own server | "This browser seems to be offline" | "Try again once it is back online." |

The time in the note is what is left of the pause when the line is drawn (`timeLeft`): "about an hour" while more than 55 minutes are left, then "about 55 minutes" down to "about 6 minutes", "a few minutes" down to 2, and "a minute". A visitor who reloads 55 minutes into an hour's pause is told "Try again in a few minutes."

During a wait the line says so: "chess.com asked this browser to slow down. Asking again in 4 seconds." (`waitNote`). While another tab has the site, the line says "Waiting for a turn to ask chess.com…", with "Another tab is asking chess.com, so this one waits its turn.", and while the site is quiet after a 429 in any tab, "chess.com asked this browser to slow down. Asking again in 52 seconds." Before any site is asked, while what this browser kept is read, it says "Looking in this browser first…". It names only the sites it is asking.

The note under the report's headline names the months that are missing (`reportView` in `src/ui/report-html.ts`): "Couldn't load 2 months (2026/06, 2026/09), so those games are missing." for months that failed, and "chess.com no longer has 1 month (2019/05), so those games are missing." for months chess.com answered 410. Each names four months at most.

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

**One request at a time**, by the same line, lease and gate as chess.com, on `lichess.org`. A stream holds the site until it has been read to its end or given up, and one given up is cancelled before the next request goes (`open` in `client.ts`, `lines` in `lichess.ts`). The sign-in's two requests to `/api/token` take their turns too, and keep Lichess's quiet, but are made while Lichess is paused, because a pause is about the games and the sign-in is the visitor's own. As for chess.com, before it asks for a run of months a tab takes its turn and looks in the store again: the months another tab has finished since this lookup began are used as they are, only the rest are asked for, and every month the turn finished is kept before the turn is given back. The profile and the first run of months are asked for in one turn.

**A long stream takes turns.** An export can run for minutes, and it is one request. When another tab is waiting for Lichess, the stream is let go between two months, once the turn has been renewed at least once (5 seconds), and the rest of the run is asked for at this tab's next turn (`wanted` on the hold in `client.ts`, `syncLichess` in `lichess.ts`). So no tab waits for the whole of another's download.

**429.** One wait of 60 seconds (`LICHESS_POLICY` in `client.ts`), then the download ends and Lichess is paused for 10 minutes. Lichess is quiet for every tab for a minute after the last 429 as well, so "Try now" pressed at once, or a tab waiting in line, waits out what is left of the minute, and says so. A `Retry-After` longer than a minute, up to five minutes, is obeyed. A shorter one never cuts the minute (`least` in the policy). A longer one ends the download at once and pauses Lichess for as long as it asked, an hour at most, as for chess.com. After an error, no answer, or an answer that is not JSON, the waits are 1, 2 and 4 seconds, as for chess.com, and the breaker pauses Lichess for an hour after a 403 and for 5 minutes after the rest, as it does chess.com.

**A stream cut off** is asked for again from the month it was in, after 1, 2 and 4 seconds (`CUT_RETRIES` in `lichess.ts`). A fourth cut ends the download with "no answer", and Lichess is paused for 5 minutes. Each run of months has its own three tries. **A stream that is stopped** ("Cancel", another lookup, a page closed) keeps and tells nothing more, not even games that have already arrived; the month being kept at the moment of the stop may still be told.

**The profile** is read field by field (`profileOf` in `lichess.ts`): a username or an id that is not text is not used, and the report is then shown under the name the visitor typed. An account said to be opened before 2010, after today, or at a time that is no date at all, is taken to be opened in January 2010, or this month.

**Months.** Lichess has no monthly archives, so the site makes them: a Lichess game is filed under the UTC month it began in (`createdAt`), from the month the account was opened (January 2010 when the profile does not say) to the month of the visit. The months this browser lacks are asked for as runs of consecutive months, one request per run, newest run first: on a first visit that is one request in all. A run is asked for from a millisecond before its oldest month (`since`) to the first millisecond after its newest (`until`), so that all its games come whether Lichess counts those bounds in or out, and a game from a month either side is left out. The account's first month needs no `since`, and the month of the visit no `until`. Neither is ever below Lichess's minimum, 70 milliseconds into 2013 (`EARLIEST` in `lichess.ts`): a run that begins before then is asked for with no `since`, because a `since` raised to the minimum would lose the run's games from before it, and a run that ends before then with the earliest `until` there is. The games come newest first, so a stream is let go at the first game from before the run it asked for, and a run with no `since` costs Lichess one game more. As the stream passes from one month into an older one, the newer is complete and is kept at once, so a stream that is cut off, stopped or reloaded loses only the month it was in.

**Finished months.** As for chess.com, a month is finished once it is over in UTC, with the month before still open on the first two days of a month. A Lichess month also stays open while a game begun in it is still being played. That is the only reason the export asks for games in progress (`ongoing=true`): they are not kept. A finished month is never asked for again. A later visit usually sends two requests: the profile, and the games since the start of the month in progress.

**What is asked for.** `moves`, `clocks`, `opening`, `accuracy`, `lastFen`, `ongoing`, `finished` and `sort=dateDesc`, with `Accept: application/x-ndjson`, and the token as `Authorization: Bearer` when there is one.

**What the visitor is told** is the chess.com wording with Lichess in its place, and "…'s Lichess account has been closed." for an account whose profile says `disabled`.

### Signing in with Lichess

While a Lichess account is loading without a token, the line above the report offers "Sign in with Lichess", because Lichess sends players their own games faster. The flow is the reference's (`src/ui/sign-in.ts`; `signIn`, `finishSignIn`, `signedIn` and `signOut` in `src/ui/app.ts`; the token requests in `src/worker/host.ts`):

- The page makes a verifier of 64 random characters and a state of 24, from the browser's `crypto.getRandomValues`. It keeps both in `sessionStorage` under `ci-lichess-pkce`, with the report to open afterwards, stops the download, and sends the visitor to `/oauth` with the `S256` challenge, the site's host as `client_id`, the page's address without its query as `redirect_uri`, and the account being loaded as `username`. It asks for no scope: the export needs none.
- When the visitor comes back the state must match. If it does not, the page says the sign-in couldn't be finished in this tab and asks for the username again. If the visitor said no at Lichess, the report opens and the games load without a token, and the line above the report says so while they load, as the page says it to a screen reader. Otherwise the code and the verifier are exchanged for a token, and the report opens again and carries on where it stopped.
- The page never waits for the sign-in without end. A worker that fails before it has finished the sign-in ends it with "Couldn't load games.", and "Try again" opens the report without the sign-in: the code is good for one use, and is not sent again. "Cancel", or another name, before the page's script has arrived leaves the sign-in unfinished: the code and the state leave the address and the verifier is forgotten, so a reload does not finish it after all.
- The token is kept in this tab only (`sessionStorage`, under `ci-lichess-token`), with the Lichess account it was signed in for: the one the visitor pressed "Sign in with Lichess" for. It goes with the requests for that account's profile and games, and with no other's: names are compared as Lichess compares them, without regard to case (`sameLichessName` in `src/data/accounts.ts`). Another Lichess player in the same report loads at the pace of a visitor who has not signed in, because a token sent with that player's requests would tell Lichess whose account looked them up. The token is never kept in IndexedDB or localStorage, and never sent anywhere but Lichess.
- A token can stop working while the tab holds it: the player can revoke it at Lichess, and a duplicated tab carries a copy of the session storage, so one copy can give back a token the other still sends. Lichess answers such a token with 401, as OAuth servers do. The worker then drops it at once, and makes the request again without it (`asking` in `lichess.ts`). It tells the page (`signed-out`), which forgets the token if it still holds that one, and gives nothing back for it. While the games load, the line above the report says "The Lichess sign-in has ended, so the games now load without it, more slowly.", once a lookup, and offers the sign-in again. A 401 to a request without a token is an error, as any other status that is not ok.
- It is given back (`DELETE /api/token`) when the download is complete; as soon as the page opens a report without that account, or no report (the account taken out, another name, the sample, a file read for a report of its own, the home page); when a newer sign-in takes its place; and at once if the visitor pressed "Cancel" while the sign-in was being finished. A download that is stopped, or ends in trouble, keeps the token in the tab while the report still has that account, so that "Resume" and "Try now" carry on at the faster rate. A tab closed before the download is complete loses the token without giving it back, and Lichess keeps it valid until it expires, which its reference says to expect after a year.

## PGN files

A file is read in this browser and never sent anywhere (`src/data/pgn-upload.ts`). It may be up to 200 MB (`MAX_FILE`), and is read twice, a megabyte at a time: first to find whose games they are (the name that plays in most of them), to count that player's games in each month, and to name the file by its bytes, then to read that player's games. The games are kept like an account's, under `file:` and 16 hexadecimal digits made from the file's bytes and size, by the UTC month each game ended in, and every month of a file is finished. Games played by others are counted and left out. A game that gives its own address (in a `Link` tag, as chess.com writes, or as a Lichess game's address in `Site`) is known by that address, so a game that is in a file and also loaded from its site is counted once.

**What a reading holds.** The second reading keeps each month as soon as its last game has been read, by the counts of the first, so it holds a month or two of games and not the file: 1.4 MB for the 3,000-game fixture's file, where it held 44 MB, and under 8 MB for the 20,000-game fixture's, where it held 314 MB (measured in Node 22). A file whose months are mixed from end to end holds more, up to all of its player's games: 133 MB for 79,000 games, of the size the two sites write, in a file of 199 MB. That is why the limit stays at 200 MB. A file made of games far smaller than any site writes holds far more, about 11 bytes for every byte of the file: one player's games of about 70 bytes each with their months mixed (354 MB for a file of 32 MB), or games each between two players seen nowhere else, since the first reading counts every name (376 MB for 35 MB), in Node 22. A file of 200 MB of either kind would hold about 2 GB, more than a phone gives a worker. The roadmap lists it ("A PGN file in no order of date, or of tiny games, is held whole"). The reader holds no line past 4 MB (a longer one is read in parts, as if it ended at its last space), no comment past its first 64 KB (a clock is read from there), and no game past 12,000 plies (`MAX_PLIES` in `src/core/pgn-file.ts`, past any game the fifty-move rule allows), so no game makes it hold more than about half a megabyte. A game longer than that cannot be read. Text that is no game's is passed over: a file with none has no games, and a line of notes between two games is not someone else's game.

**A reading that stops.** A file read for a report of its own is the lookup, and stops with it. A file added to a report is read beside that report's lookup, under an id of its own, and the report goes on as it was; closing the form that adds it, or any new lookup, stops it. Either way, a reading that is stopped takes away what it kept of a file that is new, and leaves a file kept before as it was.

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
- A rating from Lichess or from a file is held to four digits, and a change of rating to four (`fourDigits` in `record.ts`). Anything else is no rating, so that one absurd number cannot reach the rating chart.

## The database

IndexedDB database `chess-insights-2`, version 1 (`DB_NAME`, `DB_VERSION` and `MIGRATIONS` in `src/data/store.ts`), with four stores. Keys are given with each value.

| Store | Key | Value |
|---|---|---|
| `months` | `<account>\|<YYYY/MM>` | `{ f: 1, g, v, x, done, at }`: the month's records in the order the games ended, the count of variant games left out, the count of games that could not be read, whether the month is finished, and when it was kept, in ms. A month chess.com answered 410 has no games and carries `gone: true` as well. Only ever true: a month without it is one chess.com still has, as is every month kept before the mark existed |
| `details` | `<account>\|<YYYY/MM>` | `{ f: 1, d }`: the details, in the order of `g` |
| `accounts` | `<account>` | `{ f: 1, profile, at, plan }`: the profile as the site gave it, when the account was last checked, and the list of its months (for a file, its name, its size and the count of games by others) |
| `state` | a name | `{ f: 1, v }` for a small value: the breakers, `breaker\|chess.com` and `breaker\|lichess`, as `{ until, why }`, with the `status` of an error; the tabs waiting for a site's turn, in order, `line\|api.chess.com` and `line\|lichess.org`, as a list of `{ tab, until }`; and the time before which no tab may ask a site after a 429, `quiet\|api.chess.com` and `quiet\|lichess.org`, in ms. `{ f: 1, tab, until }` for a lease: `lease\|api.chess.com` and `lease\|lichess.org` |

`<account>` is `chess.com:<username>`, `lichess:<username>` or `file:<16 hexadecimal digits>`, with usernames in lower case.

- **Checked when read.** Every value carries the format number `f: 1`, and is checked for its shape when it is read, each record and detail field by field, because any script on the same origin can write to the database. A value in another shape is left out. A month with one record of the wrong shape is left out whole, and asked for again.
- **Kept whole.** A month and its details are written in one transaction, and the source waits for it to complete. A visitor who leaves the moment a month appears loses nothing.
- **Versions.** `MIGRATIONS[i]` takes the database from version i to version i + 1, in the upgrade transaction. There is one, which makes the four stores, and a later format adds another. If a migration fails, the upgrade is undone and the page works in memory. A tab still open on an older release lets a newer release upgrade the database: it closes its connection and carries on in memory, starting empty. An older release that finds a newer database works in memory and leaves the database alone.
- **In memory.** The site works without the database: in a private window, with storage turned off, without IndexedDB, when an upgrade is still blocked after 1 second, or when the database has not answered after 2 seconds, as some versions of Safari leave a first open. Then nothing outlasts the page, and finished months are asked for again on the next visit.
- **Deleting.** The last eight reports opened are kept in localStorage (`RECENT_KEEP` in `src/ui/recent.ts`). When an account is in none of them any more, its months, details and account entry are deleted (`drop` in `store.ts`). The accounts of the report on the screen are kept. A report goes on the list only once it is drawn in full, so the games of a lookup that is replaced, or whose tab closes, before then stay until the visitor clears the site's data. The roadmap lists it ("Games with nothing to delete them").

**The database from before step 3** is `chess-insights` at version 1, with one store, `months`, holding `{ s: 3, g, v }` under `<username>|<YYYY/MM>`. Step 3 never opens it: nothing is migrated from it and nothing deletes it. Its records hold the first 8 plies and 8 clock readings of each game, so they could not give the engine check its moves, which the brief says must never need a download. Left alone, it lets the page from before step 3 be put back and still find what it wrote, which is the reason `store.ts` gives. The cost is that a returning visitor's history is downloaded once more, and the old months stay in their browser until they clear the site's data.

The rest of what the browser keeps:

| Where | Key | What |
|---|---|---|
| localStorage | `ci-careers` | The last eight reports: the query that opens each one, and its label |
| localStorage | `ci-users` | The page before step 3's list of chess.com usernames. Read once, to begin `ci-careers` when it does not exist, and left as it is |
| localStorage | `ci-gone` | The loader workers of pages closed in the last 15 seconds, so that a reload can take their turn to ask a site at once |
| sessionStorage | `ci-lichess-pkce` | A Lichess sign-in in progress: the verifier, the state, the report to open, the redirect address and the client id. Removed when the visitor comes back |
| sessionStorage | `ci-lichess-token` | The Lichess token and the account it was signed in for, while that account's download uses it |

## Decisions taken where the documentation is silent

Taken in step 3. The owner can overrule any of them.

1. **The browser revalidates, and no header is set by hand.** This is the brief's default: `cache: 'no-cache'` and no `If-None-Match`, because a hand-set `If-None-Match` brings a preflight that chess.com may not answer. A request is then conditional only while the browser still holds a copy with its validators, and the page cannot tell a 304 from a 200: after a 304 the browser hands it the stored copy, with status 200. Nobody has tried the header in a real browser, which the brief names as the condition for changing this. Every request is made with `no-cache`, a finished month's too: a finished month is asked for once, so revalidating it costs nothing, and a copy the browser took while the month was still being played is never kept as the finished month.
2. **One line for each site, and a lease between tabs**, rather than one request in flight for the whole page. The two sites are asked side by side. The lease runs out after 15 seconds, so a tab that closed without saying so holds a site for no longer than that. A tab keeps its turn while it looks in the store again, asks for a month, or a run of months on Lichess, and keeps what comes, so that two tabs loading one account ask for each finished month once between them. Tabs that wait for a site stand in a line, and the turn goes to the one that has waited longest. A waiting tab looks five times a second, so a turn given back costs the next tab 200 ms at most. A Lichess stream gives the turn up between two months when another tab waits, after 5 seconds at least, so that two tabs do not hand it back and forth at every month.
3. **The waits.** Neither site gives figures, except Lichess's minute. After an error or no answer, the waits double from 1 second, for both sites. After a 429 they double from 2 seconds for chess.com, and are one minute for Lichess. A `Retry-After` of up to five minutes is obeyed, in seconds or as an HTTP date, except that one from Lichess never makes the wait shorter than its minute. One of more than five minutes is not waited for: a page that sits still that long helps nobody, so the download ends and the site is paused for as long as it asked, but for an hour at most, the pause after a refusal. Every tab keeps the wait after a 429, and Lichess's minute after the last one. No randomness is added: the waits are the same every time, which lets the tests control time.
4. **When to stop.** A refusal, or a 429 that outlasts every wait or asks for more than five minutes, ends the download at once, because it is about the site and not the month. So does a request that gets no answer while the site's own server does not answer either, because that is about the browser, and every month after it would go the same way. Other trouble with one month costs that month alone, and two failed months in a row end the download. Trouble with the profile, the list of archives or a Lichess stream ends it too. A month chess.com answers 410 is not trouble: chess.com has answered, and the month is kept as gone.
5. **The breaker's pauses**: an hour after a refusal or the block, whose length chess.com does not give; ten minutes after 429s that outlasted every wait; as long as a longer `Retry-After` asked, from ten minutes to an hour; five minutes after anything else; none when the browser seems to be offline. A pause holds across reloads and tabs, reaches a lookup already running in another tab at its next turn, and the visitor can always end it with "Try now". The page says how much of it is left.
6. **Telling a silent site from a dead connection.** A refusal without CORS headers cannot be read, so the page asks its own server and says either that the site stopped answering or that the browser seems to be offline. It never names a refusal it could not see.
7. **When a month is finished**: by the visitor's clock, in UTC, with two days' grace for the month before, and for Lichess not while a game begun in it is still being played. A month chess.com answers 410 is finished at once, whatever its date.
8. **Lichess's months** are made from when each game began, because its export has no archives, and a month counts as complete once the stream has passed it.
9. **Five quiet minutes in a tab.** An account brought up to date in the last five minutes, in the same tab, is not asked again unless the visitor presses "Try now".
10. **The Lichess token** is asked for only when the visitor chooses to sign in, with no scope. It lives in the tab's session storage with the account it was signed in for, goes only with that account's requests, and is given back when the download is complete, when the page opens a report without that account or no report, and when a newer sign-in takes its place. A token sent with another player's requests would tell Lichess whose account looked that player up, and a token kept for nothing is only a risk. A token Lichess answers with 401 is dropped at once, and the games load without it: the sign-in only makes them faster, so the download goes on, and the visitor is told and offered the sign-in again.
11. **No contact details in a user agent.** chess.com offers a warning before a block to a client that sends them. A `User-Agent` set by a page is not one of the headers a browser sends without a preflight, and some browsers refuse to set it at all. Publishing contact details would also be the owner's decision. The breaker is the site's answer to a block.
12. **A new database, and the old one left alone**, as above.
13. **The moves in tcn, written from the PGN**, as above.
14. **A month chess.com answers 410** is kept with no games and marked `gone`, and the note under the report names it apart from the months that failed to load. chess.com says there will never be data at that address, so even the month in progress is kept as finished. A 404 for a month says less, and stays a failure, asked for again at the next lookup. A 410 for the profile or the list of archives is still a player who is not there.
15. **Lichess before 2013.** Lichess's export takes no `since` or `until` earlier than 70 milliseconds into 2013, though Lichess began in 2010. A run of months that begins before then is asked for with no `since`, rather than with a `since` raised to the minimum, which would lose the run's games from before it. The stream is let go at the first game from before the run, so that Lichess does not go on sending the account's older games. A run that ends before then is asked for with the earliest `until` there is, and any game from January 2013 that comes with it is left out.
16. **A chess.com month without a list of games** is a failed month, asked for again at the next lookup, and not a month with no games. chess.com sends a month with no games as an empty list, so a body without one says nothing about the month, and kept as finished it would hide the month's games for good.
17. **An error is not tried again.** A status that is not ok and is not a 403, 404, 410, 429 or 5xx (a 400, say) gets the same answer when asked again, so it fails at once, and the page names the status.

## Where the code falls short

Of the documentation, or of the brief. Known on 17 December 2026. Delete each line when the code is fixed.

- **A profile or a list of archives answered 410 is asked for again** whenever a visitor looks the name up. chess.com asks a client not to ask again for an address that answered 410. The site keeps nothing about a player who is not there: the visitor is told there is no such player, and the next lookup of that name asks again. Only a month answered 410 is kept (`syncChessCom` in `chesscom.ts`).
- **A 301 is not remembered.** chess.com asks a client to keep a redirect's new address. The browser follows a redirect itself and the site keeps no record of it, so every lookup is redirected again unless the browser's own cache remembers.
- **A tab can leave the turn-taking without a word.** When the database closes under a tab (a newer release takes it over, or the browser closes it), the tab carries on in memory, and when a lease cannot be written (a full disk), the tab goes ahead. Either way it keeps only its own line, and can ask a site while another tab does. Workers have no other shared store that every supported browser offers.

## What could not be verified

No request has been sent to chess.com's API or to Lichess's from the machines this project is built on: chess.com refuses archives to cloud machines, and the project does not work around that. The behaviour this file describes is tested against the stand-ins (`src/fixtures/mock-api.ts` and `src/fixtures/mock-lichess.ts`), mostly in `tests/unit/data/` and `tests/unit/worker/`, and the stand-ins follow the documentation and step 1's evidence. These stay open until someone checks them in an ordinary browser:

chess.com

- Whether chess.com answers a CORS preflight. The site never needs one for chess.com, so this matters only if the brief's `If-None-Match` is to be tried.
- Whether chess.com answers the browser's revalidation with a 304, and the browser then hands the page its stored copy. The page cannot tell a 304 from a 200, so only the browser's own network log can show it.
- Whether a refusal reaches an ordinary browser with CORS headers, so that the page reads the 403 and its text, or without them, so that it looks like a dropped connection; and whether the text still contains "Archive crawl was too heavy".
- When chess.com answers 410 for a month. Its documentation lists the status but gives no case for an archive. A month answered 410 is kept with no games and never asked for again, so a 410 sent by mistake would cost that month in this browser until the account drops out of the last eight reports or the visitor clears the site's data.
- Whether chess.com sends `Retry-After` with a 429, and names it in `Access-Control-Expose-Headers`, without which a page cannot read it.
- Whether real archives carry the fields the documentation does not list (`time_class`, `rated`, `initial_setup` and `tcn`), and which games lack clock comments. `src/fixtures/README.md` lists what the fixtures assume.

Lichess

- The sign-in from end to end: the consent page, the way back, the exchange of the code from a browser, the token on the export (an `Authorization` header, which brings a preflight that Lichess has to answer), and the 204 when the token is given back.
- Which of a game's times `since`, `until` and the export's order go by. The reference says games "played". The site assumes the time a game began (`createdAt`), as the stand-in does. It leaves out any game outside the months it asked for, keeps a month as complete once the stream passes into an older one, and lets a stream go at the first game from before the run it asked for. If the order went by another time, a game listed after one from an older month would be lost.
- How Lichess answers a `since` or an `until` below its documented minimum. The site never sends one, and the tests' stand-in refuses one with 400 (`strictly` in `tests/unit/data/lichess.test.ts`), but the development stand-in takes any.
- Whether a long export can end cleanly before its last game. The site takes a stream that ends without an error as complete, and keeps every month down to the oldest it asked for as finished. Months past an early end would be kept empty and never asked for again.
- What Lichess answers to a token it no longer takes. The site expects 401, as the stand-in sends and as OAuth servers do. A 403 would be taken as a refusal and pause Lichess for an hour, and any other status as an error that pauses it for 5 minutes, and in both cases the tab would keep the token.
- Whether Lichess sends `Retry-After`, and exposes it to a page (`Access-Control-Expose-Headers`), and how much longer than a minute "some limits" need.
- The rate the stream runs at. The documented rates are ceilings.
- What Lichess answers for an unknown user and a closed account. The site expects 404, and a profile with `disabled`.
