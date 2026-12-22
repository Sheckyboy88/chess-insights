// Which commit the site on Cloudflare is the build of, beside the commit a run of the workflow
// tested. Cloudflare publishes every push to main by itself, a minute or two after it, while the
// workflow tests the same commit for about a quarter of an hour. So by the time the
// `verify-cloudflare` job (.github/workflows/ci.yml) checks the site, Cloudflare may serve this
// commit, or already a later one, and a later one may arrive while the check runs.
//
//   node tools/cloudflare-commit.ts wait     Before the check. Waits up to six minutes for
//                                            Cloudflare to serve this commit. A later commit of
//                                            main ends the wait too: its own run checks it, so
//                                            this run writes `later=<commit>` to GITHUB_OUTPUT
//                                            and checks nothing more.
//   node tools/cloudflare-commit.ts failed   After a check that failed. Asks for up to 30
//                                            seconds whether a later commit of main took this
//                                            one's place while the check ran, which is not a
//                                            broken site, and otherwise says what to do.
//
// It reads LIVE_URL (the site's address), EXPECT_COMMIT (the commit this run tested),
// GITHUB_API_URL, GITHUB_REPOSITORY and GH_TOKEN, asks the site for version.json and GitHub how
// two commits stand, and says what it found on the run's page: a notice, a warning or an error.
// It ends with 1 after an error, and with 2 when it is not told enough to start. A commit is
// written on the page only once it has been read as one: anything else the site says is left out.
// GitHub's API failing now and then is no error: it is asked again at the next look.

import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** What Cloudflare serves, beside the commit this run tested. */
export type Seen =
  | { kind: 'this' }
  /** A later commit of main. The run of that commit checks it. */
  | { kind: 'later'; commit: string }
  /** An earlier commit of main: this one not published yet, or not at all, or rolled back. */
  | { kind: 'earlier'; commit: string }
  /** A commit that GitHub places neither before nor after this one on main, such as a branch's. */
  | { kind: 'other'; commit: string }
  /** A commit that GitHub could not place: its API failed, refused or did not answer. */
  | { kind: 'unplaced'; commit: string }
  | { kind: 'no commit' }
  | { kind: 'unreachable'; why: string };

/** How GitHub says two commits stand: the `status` of `compare/<base>...<head>`. */
export type Relation = 'ahead' | 'behind' | 'identical' | 'diverged' | 'unknown';

/** What the tool asks of the world, given as an argument so that a test can stand in for it. */
export interface World {
  get(url: string): Promise<{ status: number; body: string }>;
  compare(base: string, head: string): Promise<Relation>;
  sleep(ms: number): Promise<void>;
  now(): number;
}

type Level = 'notice' | 'warning' | 'error';

const COMMIT = /^[0-9a-f]{40}$/;

/** The site's address, ending in one slash. */
export const siteOf = (address: string): string => address.replace(/\/*$/, '/');

/** How GitHub says two commits stand, and "unknown" when asking it failed. */
async function relation(world: World, base: string, head: string): Promise<Relation> {
  try {
    return await world.compare(base, head);
  } catch {
    return 'unknown';
  }
}

/** Asks the site once which commit it is the build of, and GitHub where that commit stands. */
export async function look(site: string, expected: string, world: World, attempt: number): Promise<Seen> {
  let answer: { status: number; body: string };
  try {
    // An address no cache has seen, so that the answer is today's.
    answer = await world.get(`${siteOf(site)}version.json?check=${world.now()}-${attempt}`);
  } catch {
    return { kind: 'unreachable', why: 'no answer' };
  }
  if (answer.status !== 200) return { kind: 'unreachable', why: `HTTP ${answer.status}` };
  let commit: unknown;
  try {
    commit = (JSON.parse(answer.body) as { commit?: unknown } | null)?.commit;
  } catch {
    return { kind: 'no commit' };
  }
  if (typeof commit !== 'string' || !COMMIT.test(commit)) return { kind: 'no commit' };
  if (commit === expected) return { kind: 'this' };
  const fromThis = await relation(world, expected, commit);
  // This commit is on main, so one before it is too.
  if (fromThis === 'behind') return { kind: 'earlier', commit };
  if (fromThis === 'ahead') {
    // Later than this commit, and on main: an ancestor of main's newest commit, or that commit.
    const toMain = await relation(world, commit, 'main');
    if (toMain === 'ahead' || toMain === 'identical') return { kind: 'later', commit };
    return toMain === 'unknown' ? { kind: 'unplaced', commit } : { kind: 'other', commit };
  }
  return fromThis === 'unknown' ? { kind: 'unplaced', commit } : { kind: 'other', commit };
}

/** Before the check: this commit or a later one of main ends the wait. */
export const published = (seen: Seen): boolean => seen.kind === 'this' || seen.kind === 'later';

/** After a check that failed: only a later commit of main ends the wait. */
export const replaced = (seen: Seen): boolean => seen.kind === 'later';

/**
 * Asks every 5 seconds until what the site serves is `enough`, or `limitMs` has passed, and
 * gives what it saw last.
 */
export async function waitFor(
  site: string,
  expected: string,
  world: World,
  limitMs: number,
  enough: (seen: Seen) => boolean,
): Promise<Seen> {
  const end = world.now() + limitMs;
  for (let attempt = 1; ; attempt++) {
    const seen = await look(site, expected, world, attempt);
    if (enough(seen) || world.now() >= end) return seen;
    await world.sleep(5_000);
  }
}

const DEPLOYMENTS =
  "Cloudflare's dashboard lists what was deployed, and when: Workers & Pages, chess-insights, Deployments.";
const BROKEN =
  "Look at the failed step first: it says what differed. To put the version before back at once: Cloudflare's dashboard, Workers & Pages, chess-insights, Deployments, roll back. Then revert the pull request on main, which Cloudflare publishes as it publishes every push.";

/** What a run says, and whether the job goes on, for what `wait` found at the end of its wait. */
export function afterWait(seen: Seen): { level: Level; text: string; later?: string } {
  switch (seen.kind) {
    case 'this':
      return { level: 'notice', text: 'Cloudflare serves the build of this commit.' };
    case 'later':
      return {
        level: 'warning',
        text: `Cloudflare already serves ${seen.commit}, a later commit of main, so this run checks nothing there. The run of that commit checks it.`,
        later: seen.commit,
      };
    case 'earlier':
      return {
        level: 'error',
        text: `After six minutes Cloudflare still serves ${seen.commit}, an earlier commit of main. Either its build of this commit failed or has not finished, or the site was rolled back to that commit. ${DEPLOYMENTS}`,
      };
    case 'other':
      return {
        level: 'error',
        text: `After six minutes Cloudflare serves ${seen.commit}, which is neither this commit nor one of main before or after it, such as a branch's, published by hand. ${DEPLOYMENTS}`,
      };
    case 'unplaced':
      return {
        level: 'error',
        text: `After six minutes Cloudflare serves ${seen.commit}, and GitHub could not say how that commit stands to this one, so this run cannot tell a later commit of main from anything else. Run this job again once GitHub answers.`,
      };
    case 'no commit':
      return {
        level: 'error',
        text: "After six minutes Cloudflare's version.json still names no commit. Its build of this commit failed, or the site is not this project's build.",
      };
    case 'unreachable':
      return {
        level: 'error',
        text: `After six minutes Cloudflare still gives no version.json (${seen.why}). The site may be down, or its address in the workflow wrong.`,
      };
  }
}

/** What a run says, and whether the job fails, for what `failed` found once the check had failed. */
export function afterFailure(seen: Seen): { level: 'warning' | 'error'; text: string } {
  switch (seen.kind) {
    case 'later':
      return {
        level: 'warning',
        text: `The check failed, and Cloudflare now serves ${seen.commit}, a later commit of main, published while this run checked, so the errors above may be about that commit's files. The run of that commit checks it.`,
      };
    case 'earlier':
      return {
        level: 'error',
        text: `The site on Cloudflare did not pass its check, and Cloudflare now serves ${seen.commit}, an earlier commit of main: it may have been rolled back while this run checked. If this commit is broken, revert its pull request on main too, or the next push publishes it again. ${DEPLOYMENTS}`,
      };
    case 'unplaced':
      return {
        level: 'error',
        text: `The site on Cloudflare did not pass its check, and Cloudflare now serves ${seen.commit}, which GitHub could not place against this commit. If that is a later commit of main, its run checks it. If not: ${BROKEN}`,
      };
    default:
      return { level: 'error', text: `The site on Cloudflare did not pass its check. ${BROKEN}` };
  }
}

/** A line GitHub reads as an annotation on the run's page: one line, with no `%`. */
export const annotation = (level: Level, text: string): string =>
  `::${level} title=Cloudflare::${text.replace(/[%\r\n]/g, ' ')}`;

/** Where the command writes: the step's log, its errors, and its outputs. */
export interface Out {
  log(line: string): void;
  error(line: string): void;
  output(line: string): void;
}

/** The command, given what it reads (`env`), the world and where to write. Gives its exit code. */
export async function command(
  mode: string | undefined,
  env: Record<string, string | undefined>,
  world: World,
  out: Out,
): Promise<number> {
  const site = env.LIVE_URL ?? '';
  const expected = env.EXPECT_COMMIT ?? '';
  if (!/^https?:\/\/\S+$/.test(site) || !COMMIT.test(expected) || (mode !== 'wait' && mode !== 'failed')) {
    out.error(
      'Usage: LIVE_URL=<address> EXPECT_COMMIT=<40 hex digits> node tools/cloudflare-commit.ts wait|failed',
    );
    return 2;
  }
  if (mode === 'wait') {
    const said = afterWait(await waitFor(site, expected, world, 360_000, published));
    out.log(annotation(said.level, said.text));
    if (said.later) out.output(`later=${said.later}`);
    return said.level === 'error' ? 1 : 0;
  }
  // Cloudflare moves to a new version within seconds, so a check can fail on the old version's
  // files while a later commit arrives, and the first answer here can still be the old one's.
  // So the site is asked for 30 seconds, unless a later commit of main shows sooner.
  const said = afterFailure(await waitFor(site, expected, world, 30_000, replaced));
  out.log(annotation(said.level, said.text));
  return said.level === 'error' ? 1 : 0;
}

/**
 * The world as it is: the site and GitHub's API over the network, each given `timeoutMs` for
 * its whole answer, and the machine's clock.
 */
export function realWorld(
  api: string,
  repository: string,
  token: string | undefined,
  timeoutMs = 20_000,
): World {
  const agent = { 'user-agent': 'chess-insights live check' };
  return {
    async get(url) {
      const r = await fetch(url, { headers: agent, signal: AbortSignal.timeout(timeoutMs) });
      return { status: r.status, body: await r.text() };
    },
    async compare(base, head) {
      try {
        const r = await fetch(`${api}/repos/${repository}/compare/${base}...${head}`, {
          headers: {
            ...agent,
            accept: 'application/vnd.github+json',
            'x-github-api-version': '2022-11-28',
            ...(token ? { authorization: `Bearer ${token}` } : {}),
          },
          signal: AbortSignal.timeout(timeoutMs),
        });
        // Only a 200 says how two commits stand. GitHub's errors carry a `status` of their own.
        if (r.status !== 200) return 'unknown';
        const status = ((await r.json()) as { status?: unknown } | null)?.status;
        return status === 'ahead' || status === 'behind' || status === 'identical' || status === 'diverged'
          ? status
          : 'unknown';
      } catch {
        // No answer, none in time, or one that is not JSON.
        return 'unknown';
      }
    },
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
    now: () => Date.now(),
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const env = process.env;
  const world = realWorld(
    // GitHub's runners give its API's address. A test gives a stand-in's.
    (env.GITHUB_API_URL ?? 'https://api.github.com').replace(/\/+$/, ''),
    env.GITHUB_REPOSITORY ?? 'Sheckyboy88/chess-insights',
    env.GH_TOKEN,
  );
  process.exitCode = await command(process.argv[2], env, world, {
    log: (line) => console.info(line),
    error: (line) => console.error(line),
    output: (line) => {
      if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${line}\n`);
    },
  });
}
