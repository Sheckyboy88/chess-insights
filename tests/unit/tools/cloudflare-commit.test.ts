// Which commit the site on Cloudflare serves, beside the one a run tested, and what the run says
// about it (tools/cloudflare-commit.ts). The functions and the command are tried against a world
// written here, the requests against stand-ins on this machine, and the script itself as the
// workflow starts it, against stand-ins for the site and for GitHub's API.

import { execFile } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import {
  afterFailure,
  afterWait,
  annotation,
  command,
  look,
  published,
  realWorld,
  replaced,
  siteOf,
  waitFor,
  type Relation,
  type Seen,
  type World,
} from '../../../tools/cloudflare-commit.ts';

const THIS = '1111111111111111111111111111111111111111';
const LATER = '2222222222222222222222222222222222222222';
const EARLIER = '0000000000000000000000000000000000000000';
const BRANCH = '3333333333333333333333333333333333333333';
const SITE = 'https://site.example/';

type Answer = { status: number; body: string } | Error;
const serving = (commit: string): Answer => ({ status: 200, body: JSON.stringify({ commit }) + '\n' });

/**
 * A world in which the site gives `answers` in turn, the last one for ever after, and GitHub says
 * how two commits stand from `relations` ("<base>...<head>"): an Error there is a request to
 * GitHub that failed, and a pair not there is "unknown". Sleeping moves the clock on.
 */
function world(answers: Answer[], relations: Record<string, Relation | Error> = {}) {
  let clock = 1_700_000_000_000;
  const asked: string[] = [];
  const compared: string[] = [];
  const slept: number[] = [];
  const w: World = {
    get(url) {
      asked.push(url);
      const answer = answers.length > 1 ? answers.shift() : answers[0];
      if (!answer) throw new Error('no answer written for this test');
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
    },
    compare(base, head) {
      compared.push(`${base}...${head}`);
      const relation = relations[`${base}...${head}`] ?? 'unknown';
      return relation instanceof Error ? Promise.reject(relation) : Promise.resolve(relation);
    },
    sleep(ms) {
      slept.push(ms);
      clock += ms;
      return Promise.resolve();
    },
    now: () => clock,
  };
  return { w, asked, compared, slept, waited: () => slept.reduce((a, b) => a + b, 0) };
}

/** A later commit of main: after this one, and main's newest. */
const laterOnMain: Record<string, Relation> = {
  [`${THIS}...${LATER}`]: 'ahead',
  [`${LATER}...main`]: 'identical',
};
/** An earlier commit of main. */
const earlierOnMain: Record<string, Relation> = { [`${THIS}...${EARLIER}`]: 'behind' };

/** The servers a test started, closed after it, whatever their requests are doing. */
const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(closers.splice(0).map((close) => close()));
});

/** A server on this machine that answers with `answer`, and the requests it was sent. */
async function serve(answer: (req: IncomingMessage, res: ServerResponse) => void) {
  const seen: IncomingMessage[] = [];
  const server = createServer((req, res) => {
    seen.push(req);
    answer(req, res);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  closers.push(
    () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  );
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen };
}

/** What a promise came to within `ms`: an answer, a failure, or nothing yet. */
const within = (ms: number, promise: Promise<unknown>) =>
  Promise.race([
    promise.then(
      (value) => ({ answered: value }),
      (error: unknown) => ({ failed: String(error) }),
    ),
    new Promise((done) => setTimeout(() => done('still waiting'), ms)),
  ]);

describe("the site's address", () => {
  it('ends in one slash', () => {
    expect(siteOf('https://site.example')).toBe(SITE);
    expect(siteOf('https://site.example/')).toBe(SITE);
    expect(siteOf('https://site.example//')).toBe(SITE);
    expect(siteOf('https://site.example/sub')).toBe('https://site.example/sub/');
  });
});

describe('what the site serves, read once', () => {
  it('is this commit, without asking GitHub', async () => {
    const { w, asked, compared } = world([serving(THIS)]);
    expect(await look(SITE, THIS, w, 1)).toEqual({ kind: 'this' });
    expect(compared).toEqual([]);
    expect(asked).toHaveLength(1);
  });

  it('is asked for at an address no cache has seen, under the site, with or without its slash', async () => {
    const { w, asked } = world([serving(THIS)]);
    await look('https://site.example', THIS, w, 1);
    await look(SITE, THIS, w, 2);
    expect(asked[0]).toMatch(/^https:\/\/site\.example\/version\.json\?check=\d+-1$/);
    expect(asked[1]).toMatch(/^https:\/\/site\.example\/version\.json\?check=\d+-2$/);
  });

  it('is a later commit of main when it comes after this one and main has it', async () => {
    const newest = world([serving(LATER)], laterOnMain);
    expect(await look(SITE, THIS, newest.w, 1)).toEqual({ kind: 'later', commit: LATER });
    expect(newest.compared).toEqual([`${THIS}...${LATER}`, `${LATER}...main`]);
    const before = world([serving(LATER)], { [`${THIS}...${LATER}`]: 'ahead', [`${LATER}...main`]: 'ahead' });
    expect(await look(SITE, THIS, before.w, 1)).toEqual({ kind: 'later', commit: LATER });
  });

  it('is another commit when it comes after this one on a branch that main does not have', async () => {
    // As a branch built on this commit and published by hand would be.
    const { w } = world([serving(BRANCH)], {
      [`${THIS}...${BRANCH}`]: 'ahead',
      [`${BRANCH}...main`]: 'diverged',
    });
    expect(await look(SITE, THIS, w, 1)).toEqual({ kind: 'other', commit: BRANCH });
  });

  it('is an earlier commit when it comes before this one', async () => {
    const { w, compared } = world([serving(EARLIER)], earlierOnMain);
    expect(await look(SITE, THIS, w, 1)).toEqual({ kind: 'earlier', commit: EARLIER });
    expect(compared).toEqual([`${THIS}...${EARLIER}`]);
  });

  it('is another commit when it has gone another way from this one', async () => {
    const { w } = world([serving(BRANCH)], { [`${THIS}...${BRANCH}`]: 'diverged' });
    expect(await look(SITE, THIS, w, 1)).toEqual({ kind: 'other', commit: BRANCH });
  });

  it.each<[string, Record<string, Relation | Error>]>([
    ['GitHub cannot say how it stands to this commit', {}],
    ['asking GitHub fails', { [`${THIS}...${LATER}`]: new Error('fetch failed') }],
    ['GitHub cannot say whether main has it', { [`${THIS}...${LATER}`]: 'ahead' }],
    [
      'asking whether main has it fails',
      { [`${THIS}...${LATER}`]: 'ahead', [`${LATER}...main`]: new Error('x') },
    ],
  ])('is a commit not placed when %s', async (_, relations) => {
    const { w } = world([serving(LATER)], relations);
    expect(await look(SITE, THIS, w, 1)).toEqual({ kind: 'unplaced', commit: LATER });
  });

  it('is unreachable when the site answers with anything but 200, or not at all', async () => {
    expect(await look(SITE, THIS, world([{ status: 404, body: '' }]).w, 1)).toEqual({
      kind: 'unreachable',
      why: 'HTTP 404',
    });
    const busy = world([{ status: 503, body: JSON.stringify({ commit: THIS }) }]);
    expect(await look(SITE, THIS, busy.w, 1)).toEqual({ kind: 'unreachable', why: 'HTTP 503' });
    expect(await look(SITE, THIS, world([new Error('getaddrinfo ENOTFOUND')]).w, 1)).toEqual({
      kind: 'unreachable',
      why: 'no answer',
    });
  });

  it.each([
    ['not JSON', '<!doctype html><title>Not here</title>'],
    ['JSON null', 'null'],
    ['no commit', '{}'],
    ['a commit that is not a string', '{"commit":1111}'],
    ['the stamp of a build that git could not name', '{"commit":"unknown"}'],
    ['a short commit', '{"commit":"1111111"}'],
    ['a commit in capitals', `{"commit":"${'A'.repeat(40)}"}`],
    ['markup', '{"commit":"<b>::error title=x::y</b>"}'],
    ['a commit with more after it', `{"commit":"${THIS}\\n::error::y"}`],
  ])('names no commit when version.json holds %s', async (_, body) => {
    const { w, compared } = world([{ status: 200, body }]);
    expect(await look(SITE, THIS, w, 1)).toEqual({ kind: 'no commit' });
    expect(compared).toEqual([]);
  });
});

describe('waiting for the site', () => {
  it('ends at once when the site already serves this commit', async () => {
    const { w, asked, slept } = world([serving(THIS)]);
    expect(await waitFor(SITE, THIS, w, 360_000, published)).toEqual({ kind: 'this' });
    expect(asked).toHaveLength(1);
    expect(slept).toEqual([]);
  });

  it('asks every 5 seconds until this commit is served', async () => {
    const answers = [serving(EARLIER), { status: 404, body: '' }, new Error('reset'), serving(THIS)];
    const { w, asked, slept } = world(answers, earlierOnMain);
    expect(await waitFor(SITE, THIS, w, 360_000, published)).toEqual({ kind: 'this' });
    expect(asked).toHaveLength(4);
    expect(slept).toEqual([5_000, 5_000, 5_000]);
  });

  it('ends at a later commit of main before the check', async () => {
    const { w, asked } = world([serving(LATER)], laterOnMain);
    expect(await waitFor(SITE, THIS, w, 360_000, published)).toEqual({ kind: 'later', commit: LATER });
    expect(asked).toHaveLength(1);
  });

  it('gives up after its limit, with what it saw last', async () => {
    const { w, asked, waited } = world([serving(EARLIER)], earlierOnMain);
    expect(await waitFor(SITE, THIS, w, 360_000, published)).toEqual({ kind: 'earlier', commit: EARLIER });
    // Asked at 0, 5, ... 360 seconds.
    expect(asked).toHaveLength(73);
    expect(waited()).toBe(360_000);
  });

  it('after a failed check, goes on asking while this commit is served, in case a later one comes', async () => {
    const { w, asked } = world([serving(THIS), serving(THIS), serving(LATER)], laterOnMain);
    expect(await waitFor(SITE, THIS, w, 30_000, replaced)).toEqual({ kind: 'later', commit: LATER });
    expect(asked).toHaveLength(3);
  });

  it('after a failed check, stops at its limit when no later commit comes', async () => {
    const { w, asked, waited } = world([serving(THIS)]);
    expect(await waitFor(SITE, THIS, w, 30_000, replaced)).toEqual({ kind: 'this' });
    expect(asked).toHaveLength(7);
    expect(waited()).toBe(30_000);
  });
});

describe('what a run says before the check', () => {
  it('goes on to the check when Cloudflare serves this commit', () => {
    expect(afterWait({ kind: 'this' })).toEqual({
      level: 'notice',
      text: 'Cloudflare serves the build of this commit.',
    });
  });

  it('checks nothing, with a warning, when Cloudflare serves a later commit of main', () => {
    const said = afterWait({ kind: 'later', commit: LATER });
    expect(said.level).toBe('warning');
    expect(said.later).toBe(LATER);
    expect(said.text).toContain(LATER);
    expect(said.text).toContain('The run of that commit checks it.');
  });

  it.each<[Seen, string]>([
    [{ kind: 'earlier', commit: EARLIER }, 'or the site was rolled back to that commit'],
    [{ kind: 'other', commit: BRANCH }, 'neither this commit'],
    [{ kind: 'unplaced', commit: LATER }, 'GitHub could not say how that commit stands'],
    [{ kind: 'no commit' }, 'names no commit'],
    [{ kind: 'unreachable', why: 'HTTP 404' }, 'no version.json (HTTP 404)'],
  ])('fails after six minutes of %j', (seen, words) => {
    const said = afterWait(seen);
    expect(said.level).toBe('error');
    expect(said.later).toBeUndefined();
    expect(said.text).toContain(words);
    expect(said.text).toContain('After six minutes');
  });
});

describe('what a run says after a failed check', () => {
  it('passes with a warning when a later commit of main took its place meanwhile', () => {
    const said = afterFailure({ kind: 'later', commit: LATER });
    expect(said.level).toBe('warning');
    expect(said.text).toContain(LATER);
    expect(said.text).toContain("the errors above may be about that commit's files");
  });

  it('fails when an earlier commit of main is served now, saying it may have been rolled back', () => {
    const said = afterFailure({ kind: 'earlier', commit: EARLIER });
    expect(said.level).toBe('error');
    expect(said.text).toContain('it may have been rolled back');
    expect(said.text).toContain('revert its pull request on main too, or the next push publishes it again');
  });

  it('fails when GitHub could not place what is served, saying what to do either way', () => {
    const said = afterFailure({ kind: 'unplaced', commit: LATER });
    expect(said.level).toBe('error');
    expect(said.text).toContain('If that is a later commit of main, its run checks it. If not:');
    expect(said.text).toContain('revert the pull request on main');
  });

  it.each<[Seen]>([
    [{ kind: 'this' }],
    [{ kind: 'other', commit: BRANCH }],
    [{ kind: 'no commit' }],
    [{ kind: 'unreachable', why: 'no answer' }],
  ])('fails, saying to roll back and then revert, when %j', (seen) => {
    const said = afterFailure(seen);
    expect(said.level).toBe('error');
    expect(said.text).toContain('roll back');
    expect(said.text).toContain('revert the pull request on main');
  });
});

describe('an annotation', () => {
  it('is one line in the form GitHub reads, with no %', () => {
    expect(annotation('warning', 'Two\nlines,\r\n100% sure.')).toBe(
      '::warning title=Cloudflare::Two lines,  100  sure.',
    );
  });
});

describe('the command', () => {
  const ENV = { LIVE_URL: SITE, EXPECT_COMMIT: THIS };

  /** Runs the command in `w`, and gives its exit code and what it wrote. */
  async function run(mode: string | undefined, w: World, env: Record<string, string | undefined> = ENV) {
    const log: string[] = [];
    const error: string[] = [];
    const output: string[] = [];
    const code = await command(mode, env, w, {
      log: (line) => log.push(line),
      error: (line) => error.push(line),
      output: (line) => output.push(line),
    });
    return { code, log, error, output };
  }

  it.each<[string | undefined, Record<string, string | undefined>]>([
    ['wait', { EXPECT_COMMIT: THIS }],
    ['wait', { LIVE_URL: SITE }],
    ['wait', { LIVE_URL: 'site.example', EXPECT_COMMIT: THIS }],
    ['wait', { LIVE_URL: SITE, EXPECT_COMMIT: 'unknown' }],
    ['look', ENV],
    [undefined, ENV],
  ])('will not start as %s with %j', async (mode, env) => {
    const { w, asked } = world([serving(THIS)]);
    const result = await run(mode, w, env);
    expect(result).toMatchObject({ code: 2, log: [], output: [] });
    expect(result.error[0]).toMatch(/^Usage:/);
    expect(asked).toEqual([]);
  });

  it('waits for this commit, then passes with a notice and sets nothing', async () => {
    const { w, asked } = world([serving(EARLIER), serving(EARLIER), serving(THIS)], earlierOnMain);
    expect(await run('wait', w)).toEqual({
      code: 0,
      log: ['::notice title=Cloudflare::Cloudflare serves the build of this commit.'],
      error: [],
      output: [],
    });
    expect(asked).toHaveLength(3);
  });

  it('passes at a later commit of main with a warning, and tells the job to check nothing', async () => {
    const result = await run('wait', world([serving(LATER)], laterOnMain).w);
    expect(result).toMatchObject({ code: 0, output: [`later=${LATER}`] });
    expect(result.log).toHaveLength(1);
    expect(result.log[0]).toMatch(
      new RegExp(`^::warning title=Cloudflare::Cloudflare already serves ${LATER}, `),
    );
  });

  it.each<[string, Answer, Record<string, Relation | Error>]>([
    ['an earlier commit', serving(EARLIER), earlierOnMain],
    ['a commit GitHub cannot place', serving(LATER), { [`${THIS}...${LATER}`]: new Error('fetch failed') }],
    ['no version.json', { status: 404, body: '' }, {}],
  ])('fails after six minutes, and not before, of %s', async (_, answer, relations) => {
    const { w, asked, waited } = world([answer], relations);
    const result = await run('wait', w);
    expect(result).toMatchObject({ code: 1, output: [] });
    expect(result.log).toHaveLength(1);
    expect(result.log[0]).toMatch(/^::error title=Cloudflare::After six minutes /);
    expect(asked).toHaveLength(73);
    expect(waited()).toBe(360_000);
  });

  it('goes on waiting through a request to GitHub that failed', async () => {
    const answers = [serving(LATER), serving(LATER), serving(LATER)];
    let failures = 2;
    const { w, asked } = world(answers);
    w.compare = (base, head) => {
      if (failures-- > 0) return Promise.reject(new Error('fetch failed'));
      return Promise.resolve(laterOnMain[`${base}...${head}`] ?? 'unknown');
    };
    expect(await run('wait', w)).toMatchObject({ code: 0, output: [`later=${LATER}`] });
    expect(asked).toHaveLength(3);
  });

  it('after a failed check, fails after 30 seconds of this commit, saying to roll back and revert', async () => {
    const { w, asked, waited } = world([serving(THIS)]);
    const result = await run('failed', w);
    expect(result).toMatchObject({ code: 1, output: [] });
    expect(result.log).toEqual([
      expect.stringMatching(/^::error title=Cloudflare::The site on Cloudflare did not pass/),
    ]);
    expect(result.log[0]).toContain('revert the pull request on main');
    expect(asked).toHaveLength(7);
    expect(waited()).toBe(30_000);
  });

  it('after a failed check, passes with a warning once a later commit of main is served', async () => {
    const { w, asked } = world([serving(THIS), serving(LATER)], laterOnMain);
    const result = await run('failed', w);
    expect(result).toMatchObject({ code: 0, output: [] });
    expect(result.log[0]).toMatch(
      /^::warning title=Cloudflare::The check failed, and Cloudflare now serves /,
    );
    expect(asked).toHaveLength(2);
  });

  it.each<[string, Answer, Record<string, Relation | Error>, string]>([
    ['an earlier commit', serving(EARLIER), earlierOnMain, 'it may have been rolled back'],
    ['a commit GitHub cannot place', serving(LATER), {}, 'which GitHub could not place'],
    ['no answer', new Error('reset'), {}, 'roll back'],
  ])('after a failed check, fails at 30 seconds of %s', async (_, answer, relations, words) => {
    const { w, asked } = world([answer], relations);
    const result = await run('failed', w);
    expect(result.code).toBe(1);
    expect(result.log[0]).toMatch(/^::error title=Cloudflare::/);
    expect(result.log[0]).toContain(words);
    expect(asked).toHaveLength(7);
  });
});

describe('the requests', () => {
  it('ask GitHub as this repository, with the token, and read how two commits stand', async () => {
    const api = await serve((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ status: 'behind' }));
    });
    expect(await realWorld(api.url, 'owner/repo', 'a-token').compare(THIS, 'main')).toBe('behind');
    expect(api.seen[0]?.url).toBe(`/repos/owner/repo/compare/${THIS}...main`);
    expect(api.seen[0]?.headers.authorization).toBe('Bearer a-token');
    expect(api.seen[0]?.headers.accept).toBe('application/vnd.github+json');
  });

  it.each<[string, (res: ServerResponse) => void]>([
    [
      'an error, whatever its body says',
      (res) => res.writeHead(500).end(JSON.stringify({ status: 'ahead' })),
    ],
    ['a refusal', (res) => res.writeHead(403).end('{"message":"Forbidden","status":"403"}')],
    ['a status GitHub does not give', (res) => res.writeHead(200).end('{"status":"sideways"}')],
    ['a page that is not JSON', (res) => res.writeHead(200).end('<!doctype html><title>Unicorn</title>')],
    ['a dropped connection', (res) => res.socket?.destroy()],
  ])('read GitHub as not knowing, on %s', async (_, answer) => {
    const api = await serve((_req, res) => answer(res));
    expect(await realWorld(api.url, 'owner/repo', undefined).compare(THIS, LATER)).toBe('unknown');
  });

  it('give GitHub a time limit, and read it as not knowing', async () => {
    const api = await serve(() => undefined);
    const w = realWorld(api.url, 'owner/repo', undefined, 200);
    expect(await within(5_000, w.compare(THIS, LATER))).toEqual({ answered: 'unknown' });
  });

  it('read the site, and give it a time limit too', async () => {
    const site = await serve((_req, res) => res.writeHead(200).end('{"commit":"x"}'));
    expect(
      await realWorld('http://127.0.0.1:1', 'owner/repo', undefined).get(`${site.url}/version.json`),
    ).toEqual({
      status: 200,
      body: '{"commit":"x"}',
    });
    const silent = await serve(() => undefined);
    const w = realWorld('http://127.0.0.1:1', 'owner/repo', undefined, 200);
    const outcome = await within(5_000, w.get(`${silent.url}/version.json`));
    expect(outcome).toHaveProperty('failed');
  });
});

describe('the script, as the workflow starts it', () => {
  const TOOL = fileURLToPath(new URL('../../../tools/cloudflare-commit.ts', import.meta.url));
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  /** The site on Cloudflare, serving the build of `commit`. */
  const site = (commit: string) =>
    serve((req, res) => {
      if (req.url?.startsWith('/version.json?check=')) res.end(JSON.stringify({ commit }));
      else res.writeHead(404).end();
    });

  function run(args: string[], env: Record<string, string>) {
    const dir = mkdtempSync(join(tmpdir(), 'cloudflare-commit-'));
    dirs.push(dir);
    const output = join(dir, 'output');
    return new Promise<{ code: number; stdout: string; stderr: string; output: string | null }>((done) => {
      execFile(
        process.execPath,
        [TOOL, ...args],
        {
          env: {
            ...process.env,
            GITHUB_REPOSITORY: 'owner/repo',
            GH_TOKEN: 'a-token',
            // Unless a test gives a stand-in, GitHub's API is an address on this machine where
            // nothing listens, so that no request leaves it, whatever the job running the tests
            // has set.
            GITHUB_API_URL: 'http://127.0.0.1:1',
            ...env,
            // Always this test's own file, never that of a job running the tests.
            GITHUB_OUTPUT: output,
          },
          // Each of these runs ends within a second. One that waits has gone wrong: it is
          // stopped, and its result is no exit code.
          timeout: 20_000,
          killSignal: 'SIGKILL',
        },
        (error, stdout, stderr) =>
          done({
            code: error ? (typeof error.code === 'number' ? error.code : -1) : 0,
            stdout,
            stderr,
            output: existsSync(output) ? readFileSync(output, 'utf8') : null,
          }),
      );
    });
  }

  it('will not start without the address, the commit and what to do', async () => {
    const result = await run([], { LIVE_URL: '', EXPECT_COMMIT: '' });
    expect(result).toMatchObject({ code: 2, stdout: '', output: null });
    expect(result.stderr).toContain('Usage:');
  });

  it('says on the run page that Cloudflare serves this commit, and passes', async () => {
    const { url } = await site(THIS);
    const result = await run(['wait'], { LIVE_URL: `${url}/`, EXPECT_COMMIT: THIS });
    expect(result).toMatchObject({ code: 0, output: null });
    expect(result.stdout).toBe('::notice title=Cloudflare::Cloudflare serves the build of this commit.\n');
  });

  it("asks GitHub's API at the address it is given, and hands the job a later commit of main", async () => {
    const { url } = await site(LATER);
    const api = await serve((req, res) => {
      const pair = /^\/repos\/owner\/repo\/compare\/(.+)$/.exec(req.url ?? '')?.[1];
      const status = pair && { [`${THIS}...${LATER}`]: 'ahead', [`${LATER}...main`]: 'identical' }[pair];
      if (status) res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ status }));
      else res.writeHead(404).end();
    });
    const result = await run(['wait'], { LIVE_URL: url, EXPECT_COMMIT: THIS, GITHUB_API_URL: `${api.url}/` });
    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(
      new RegExp(`^::warning title=Cloudflare::Cloudflare already serves ${LATER}, `),
    );
    expect(result.output).toBe(`later=${LATER}\n`);
    expect(api.seen.map((req) => req.url)).toEqual([
      `/repos/owner/repo/compare/${THIS}...${LATER}`,
      `/repos/owner/repo/compare/${LATER}...main`,
    ]);
    expect(api.seen.every((req) => req.headers.authorization === 'Bearer a-token')).toBe(true);
  });
});
