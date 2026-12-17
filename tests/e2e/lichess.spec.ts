// Lichess, in the build, in a real browser. A stand-in answers for lichess.org from the fixtures
// (src/fixtures/mock-lichess.ts, through `surround` in support/site.ts), so nothing here reaches
// Lichess. Lichess asks a client for one request at a time and a minute's wait after a 429
// (docs/DATA.md); these tests hold the page to both, and to what it says when Lichess will not
// serve it. Signing in with Lichess goes there and back through the same stand-in.

import type { Page } from '@playwright/test';
import {
  expect,
  HOSTS,
  LICHESS_USERS,
  NEW,
  note,
  reportDone,
  storedMonths,
  stripText,
  test,
  USERS,
  type Net,
  type Sent,
} from './support/site.ts';

/** Every request for Lichess, as "METHOD path" without the query. */
const asked = (net: Net): string[] =>
  net.sent.filter((s) => s.host === HOSTS.lichess).map((s) => `${s.method} ${s.path.split('?')[0]}`);
/** The requests for a player's games, in order. */
const exportsOf = (net: Net, name: string): Sent[] =>
  net.sent.filter((s) => s.host === HOSTS.lichess && s.path.startsWith(`/api/games/user/${name}?`));
const query = (s: Sent): URLSearchParams => new URLSearchParams(s.path.split('?')[1] ?? '');
const openLichess = async (page: Page, name: string): Promise<void> => {
  await page.goto(`${NEW}?l=${name}`);
  await reportDone(page, 60_000);
};
/** The first millisecond of December 2026, the month the visit is in. */
const DECEMBER = Date.UTC(2026, 11, 1);

test('a Lichess account loads in two requests, one at a time, and a second visit asks only for the month in progress', async ({
  visitor,
}) => {
  const { page, net } = await visitor();
  net.latency = 10;
  const name = LICHESS_USERS[800];
  await openLichess(page, name);
  await expect(page.locator('#who h2')).toHaveText('Synthetic-Lichess-800-Games');
  await expect(page.locator('#who p')).toContainText('800 games from');
  await expect(page.locator('#body .card')).toHaveCount(8);
  // The profile, then every game in one stream, newest first, as lines of JSON. No sign-in, so no token.
  expect(asked(net)).toEqual([`GET /api/user/${name}`, `GET /api/games/user/${name}`]);
  const [first] = exportsOf(net, name);
  expect(first.headers.accept).toBe('application/x-ndjson');
  expect(query(first).get('sort')).toBe('dateDesc');
  expect(query(first).has('until')).toBe(false);
  expect(net.sent.some((s) => 'authorization' in s.headers)).toBe(false);
  expect(net.most[HOSTS.lichess]).toBe(1);
  expect(net.api.log).toEqual([]);
  // Every month from the account's first to this one is kept.
  const kept = (await storedMonths(page)).filter((k) => k.startsWith(`lichess:${name}|`));
  expect(kept.length).toBeGreaterThan(12);
  expect(kept).toContain(`lichess:${name}|2026/12`);

  // A second visit: the finished months come from the browser. Only the month in progress is
  // asked for, from a millisecond before it began.
  const from = net.sent.length;
  await openLichess(page, name);
  const again = net.sent.slice(from);
  expect(again.map((s) => `${s.method} ${s.path.split('?')[0]}`)).toEqual([
    `GET /api/user/${name}`,
    `GET /api/games/user/${name}`,
  ]);
  expect(query(again[1]).get('since')).toBe(String(DECEMBER - 1));
  expect(query(again[1]).has('until')).toBe(false);
  await expect(page.locator('#who p')).toContainText('800 games from');
});

test('a Lichess account that is told to slow down waits a minute, asks once more, then says so and offers "Try now", which keeps the minute after the last 429', async ({
  visitor,
}, info) => {
  test.setTimeout(240_000);
  const { page, net } = await visitor();
  const name = LICHESS_USERS.rateLimited;
  await page.goto(`${NEW}?l=${name}`);
  // The export answered 429. The page waits a whole minute before it asks again, as Lichess asks.
  await expect
    .poll(() => stripText(page), { timeout: 30_000 })
    .toContain('Lichess asked this browser to slow down. Asking again in 1 minute.');
  await expect
    .poll(() => stripText(page), { timeout: 90_000 })
    .toBe(
      'Lichess asked this browser to slow down · Nothing has loaded yet. · It went on answering 429, too many requests, after every wait. Try again in about 10 minutes.',
    );
  await expect(page.locator('#strip-try')).toBeVisible();
  await expect(page.locator('#strip-cancel')).toBeHidden();
  const tries = exportsOf(net, name);
  expect(tries).toHaveLength(2);
  const gap = tries[1].at - tries[0].at;
  note(info, 'wait', `the export was asked for again ${gap} ms after the first 429`);
  // The worker waits on its own timer, which can fire a few milliseconds early by this clock.
  expect(gap).toBeGreaterThanOrEqual(59_900);
  // Nothing else was asked of Lichess meanwhile, and nothing of anyone else.
  expect(asked(net)).toEqual([
    `GET /api/user/${name}`,
    `GET /api/games/user/${name}`,
    `GET /api/games/user/${name}`,
  ]);
  expect(net.api.log).toEqual([]);

  // "Try now" is the visitor's way past the pause, and not past the minute Lichess asks for after
  // a 429: the page says what it waits for, and asks once the minute after the last 429 is over.
  const before = net.sent.length;
  await page.locator('#strip-try').click();
  await expect
    .poll(() => stripText(page), { timeout: 10_000 })
    .toContain('Lichess asked this browser to slow down. Asking again in');
  expect(net.sent).toHaveLength(before);
  await expect.poll(() => exportsOf(net, name).length, { timeout: 75_000 }).toBe(3);
  const after = exportsOf(net, name)[2].at - tries[1].at;
  note(info, 'try now', `the export was asked for again ${after} ms after the last 429 was asked for`);
  expect(after).toBeGreaterThanOrEqual(59_900);
  expect(net.sent.slice(before).map((s) => s.path.split('?')[0])).toEqual([
    `/api/user/${name}`,
    `/api/games/user/${name}`,
  ]);
});

test('a closed Lichess account is said to be closed, and nothing more is asked', async ({ visitor }) => {
  const { page, net } = await visitor();
  const name = LICHESS_USERS.closed;
  await page.goto(`${NEW}?l=${name}`);
  await expect(page.locator('#status .err')).toContainText(
    `Couldn't load games. ${name}'s Lichess account has been closed.`,
  );
  await expect(page.locator('#report')).toBeHidden();
  expect(asked(net)).toEqual([`GET /api/user/${name}`]);
});

test('a Lichess stream that stops half way through a game is asked for again from where it stopped', async ({
  visitor,
}) => {
  // The stand-in sends the first export as far as half way through the 151st game, and ends it
  // there: the last line is not whole, so the page knows the stream did not end.
  const { page, net } = await visitor();
  const name = LICHESS_USERS.streamCut;
  await openLichess(page, name);
  await expect(page.locator('#who p')).toContainText('300 games from Jan 2026 to Dec 2026');
  const tries = exportsOf(net, name);
  expect(tries).toHaveLength(2);
  expect(query(tries[0]).has('until')).toBe(false);
  // The second asks for the games before the first millisecond of the month after the last
  // whole one: the month the stream was in when it stopped, and those before it.
  const until = Number(query(tries[1]).get('until'));
  expect(new Date(until).getUTCDate()).toBe(1);
  expect(until % 86_400_000).toBe(0);
  expect(until).toBeLessThanOrEqual(DECEMBER + 31 * 86_400_000);
  // After a second's wait.
  expect(tries[1].at - tries[0].at).toBeGreaterThanOrEqual(950);
  expect(net.most[HOSTS.lichess]).toBe(1);
});

test('a career of a chess.com account and a Lichess account loads both, one request at a time on each site', async ({
  visitor,
}) => {
  const { page, net } = await visitor();
  net.latency = 10;
  const name = LICHESS_USERS[800];
  await page.goto(`${NEW}?u=${USERS[300]}&l=${name}`);
  await reportDone(page, 90_000);
  await expect(page.locator('#who')).toContainText(USERS[300]);
  await expect(page.locator('#who')).toContainText('Synthetic-Lichess-800-Games');
  await expect(page.locator('.kpi b').first()).toHaveText('1,100');
  expect(net.api.log).toHaveLength(14);
  expect(asked(net)).toEqual([`GET /api/user/${name}`, `GET /api/games/user/${name}`]);
  expect(net.most).toEqual({ [HOSTS.chessCom]: 1, [HOSTS.lichess]: 1 });
  // The report is kept in the recent list by the address that opens it.
  const recent = await page.evaluate(() => JSON.parse(localStorage.getItem('ci-careers') ?? '[]') as unknown);
  expect(recent).toEqual([{ q: `u=${USERS[300]}&l=${name}`, label: `${USERS[300]} + ${name}` }]);
});

test('an account added to a report is loaded, and the one already there is not asked for again', async ({
  visitor,
}) => {
  const { page, net } = await visitor();
  const name = LICHESS_USERS[800];
  await page.goto(`${NEW}?u=${USERS[300]}`);
  await reportDone(page);
  const before = net.api.log.length;
  await page.locator('#add-open').click();
  await expect(page.locator('#add')).toBeVisible();
  await expect(page.locator('#add-user')).toBeFocused();
  await page.locator('#add-site').selectOption('lichess');
  await page.locator('#add-user').fill(name);
  await page.locator('#add-user').press('Enter');
  await expect(page.locator('#add')).toBeHidden();
  await expect(page).toHaveURL(`${NEW}?u=${USERS[300]}&l=${name}`);
  await reportDone(page, 60_000);
  await expect(page.locator('.kpi b').first()).toHaveText('1,100');
  // chess.com was asked nothing more: the account was brought up to date a moment ago in this tab.
  expect(net.api.log.slice(before)).toEqual([]);
  expect(asked(net)).toEqual([`GET /api/user/${name}`, `GET /api/games/user/${name}`]);
});

test('on a phone, the choice of site sits beside the username, and the button goes under them, as it went under the username before', async ({
  visitor,
}) => {
  const { page } = await visitor({ look: 'phone' });
  await page.goto(NEW);
  const [site, user, go] = await Promise.all(
    ['#site', '#user', '#go button'].map((s) =>
      page
        .locator(s)
        .boundingBox()
        .then((box) => box!),
    ),
  );
  expect(user.y).toBe(site.y);
  expect(user.x).toBeGreaterThan(site.x + site.width);
  expect(go.y).toBeGreaterThan(user.y + user.height);
  expect(go.x).toBe(site.x);
});

test.describe('signing in with Lichess', () => {
  /** Hold the export of games, so that the line above the report offers to sign in while it waits. */
  const holdExport = (net: Net): (() => void) => {
    let release = (): void => undefined;
    const held = new Promise<void>((r) => (release = r));
    net.before = (path) => (path.startsWith('/api/games/user/') ? held : undefined);
    return () => {
      net.before = null;
      release();
    };
  };

  test('goes to Lichess and back, exchanges the code for a token, loads the games with it, and gives it back', async ({
    visitor,
  }) => {
    const { page, net } = await visitor();
    const name = LICHESS_USERS[800];
    const release = holdExport(net);
    await page.goto(`${NEW}?l=${name}`);
    // The offer names the account its button signs in for, and so does the button's name.
    await expect(page.locator('#strip-sign')).toContainText(
      `Is ${name} your Lichess account? Lichess sends a player their own games faster once they sign in.`,
    );
    await page.getByRole('button', { name: `Sign in with Lichess as ${name}`, exact: true }).click();
    // The page went to Lichess's consent screen, and the stand-in said yes and sent it back.
    await page.waitForURL(/[?&]code=/);
    release();
    await reportDone(page, 60_000);
    await expect(page).toHaveURL(`${NEW}?l=${name}`);
    await expect(page.locator('#who h2')).toHaveText('Synthetic-Lichess-800-Games');

    const oauth = net.sent.find((s) => s.host === HOSTS.lichess && s.path.startsWith('/oauth?'))!;
    // The page sends no referrer, so Lichess is not told the address of the report the visitor left.
    expect(oauth.headers.referer).toBeUndefined();
    const q = query(oauth);
    expect(Object.fromEntries(q)).toEqual({
      response_type: 'code',
      client_id: new URL(NEW).host,
      redirect_uri: NEW,
      code_challenge_method: 'S256',
      code_challenge: expect.stringMatching(/^[\w-]{43}$/) as unknown as string,
      state: expect.stringMatching(/^[\w-]{24}$/) as unknown as string,
      username: name,
    });
    // The code and the secret were exchanged for a token, as a form, with nothing else.
    const exchange = net.lichess.requests.find((r) => r.method === 'POST')!;
    const form = new URLSearchParams(exchange.body);
    expect([...form.keys()].sort()).toEqual([
      'client_id',
      'code',
      'code_verifier',
      'grant_type',
      'redirect_uri',
    ]);
    expect(form.get('grant_type')).toBe('authorization_code');
    expect(form.get('redirect_uri')).toBe(NEW);
    expect(form.get('client_id')).toBe(new URL(NEW).host);
    expect(form.get('code_verifier')).toMatch(/^[\w-]{64}$/);
    // Then the games, with the token, and the token given back once every game was in.
    await expect
      .poll(() => asked(net).slice(asked(net).indexOf('POST /api/token') + 1))
      .toEqual([`GET /api/user/${name}`, `GET /api/games/user/${name}`, 'DELETE /api/token']);
    const all = net.sent.filter((s) => s.host === HOSTS.lichess);
    const exchanged = all.findIndex((s) => s.method === 'POST');
    const withToken = all.slice(exchanged + 1);
    const bearer = withToken[0].headers.authorization;
    expect(bearer).toMatch(/^Bearer lio_\w{32}$/);
    for (const s of withToken) expect(s.headers.authorization).toBe(bearer);
    // Before the sign-in, nothing carried a token.
    for (const s of all.slice(0, exchanged)) expect(s.headers.authorization).toBeUndefined();
    // Nothing of the sign-in is kept: not the secret, and not the token.
    expect(
      await page.evaluate(() => [
        sessionStorage.getItem('ci-lichess-pkce'),
        sessionStorage.getItem('ci-lichess-token'),
        Object.keys(localStorage).filter((k) => k.includes('lichess')),
      ]),
    ).toEqual([null, null, []]);
    expect(net.api.log).toEqual([]);
  });

  test('a visitor who says no at Lichess is brought back, and the games load without a token', async ({
    visitor,
  }) => {
    const { page, net } = await visitor({ refuseSignIn: true });
    const name = LICHESS_USERS[800];
    const release = holdExport(net);
    await page.goto(`${NEW}?l=${name}`);
    await page.locator('#sign-in').click();
    await page.waitForURL(/[?&]error=access_denied/);
    // Said while the games load: once the report is drawn, the same place says how far it has got.
    await expect(page.locator('#say')).toHaveText(
      'Not signed in with Lichess. The games load without it, more slowly.',
    );
    // And shown, where a visitor who does not use a screen reader reads it: under the line above
    // the report, beside the offer to sign in again, while the games load.
    await expect(page.locator('#strip-note')).toBeVisible();
    await expect(page.locator('#strip-note')).toContainText(
      'Not signed in with Lichess. The games load without it, more slowly.',
    );
    await expect(page.locator('#strip-sign')).toBeVisible();
    release();
    await reportDone(page, 60_000);
    await expect(page).toHaveURL(`${NEW}?l=${name}`);
    expect(asked(net)).not.toContain('POST /api/token');
    expect(net.sent.some((s) => 'authorization' in s.headers)).toBe(false);
    await expect(page.locator('#who p')).toContainText('800 games from');
  });
});
