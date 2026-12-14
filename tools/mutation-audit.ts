// An audit of the safety net: make one small deliberate mistake in the code, run the tests,
// and see whether any of them notices. Repeat for every such mistake the code has room for.
//
//   npm run audit:mutations                    the analysis (src/core) against its tests
//   npm run audit:mutations -- src/data        another folder
//   npm run audit:mutations -- --jobs 2 --out .scratch/audit.json
//   npm run audit:mutations -- --fresh         forget a run that was cut short, and start again
//
// A mistake ("mutant") is one operator turned into its neighbour (< into <=, && into ||,
// + into -), one number nudged, one `!` dropped, or one true turned false. Nothing on disk is
// changed: vitest.mutation.config.ts swaps the text in as the file is loaded.
//
// Each mutant is run twice: against the characterisation tests, which compare the code with the
// page as it was, and against the unit tests. A mutant that both let through is a survivor: a
// change to a number that the tests would not have caught. The run ends by listing them.
// It takes a while (about an hour and a half for src/core on four cores) and is not part of CI.
// Every verdict is written down as it is reached, in .scratch/, so a run that is cut short
// carries on from where it stopped the next time it is started, as long as the code has not
// changed under it.

import { spawn } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { cpus } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export interface Mutant {
  /** The file, from the root of the repository. */
  file: string;
  /** Where the text to replace starts and ends. */
  start: number;
  end: number;
  from: string;
  to: string;
  line: number;
}

/** The test files each folder's mutants are run against: [characterisation, unit]. */
const SUITES: Record<string, [string[], string[]]> = {
  'src/core': [
    [
      'tests/characterisation/core.test.ts',
      'tests/characterisation/functions.test.ts',
      'tests/characterisation/fuzz.test.ts',
    ],
    ['tests/unit/core'],
  ],
  'src/data': [
    [
      'tests/characterisation/page-load.test.ts',
      'tests/characterisation/page-cache.test.ts',
      'tests/characterisation/page-trouble.test.ts',
    ],
    ['tests/unit/data', 'tests/unit/worker'],
  ],
  'src/ui': [
    [
      'tests/characterisation/page-report.test.ts',
      'tests/characterisation/page-load.test.ts',
      'tests/characterisation/page-engine.test.ts',
      'tests/characterisation/page-cache.test.ts',
      'tests/characterisation/page-trouble.test.ts',
      'tests/characterisation/static.test.ts',
    ],
    ['tests/unit/ui', 'tests/unit/tools'],
  ],
};

const SWAPS: Partial<Record<ts.SyntaxKind, string>> = {
  [ts.SyntaxKind.LessThanToken]: '<=',
  [ts.SyntaxKind.LessThanEqualsToken]: '<',
  [ts.SyntaxKind.GreaterThanToken]: '>=',
  [ts.SyntaxKind.GreaterThanEqualsToken]: '>',
  [ts.SyntaxKind.EqualsEqualsEqualsToken]: '!==',
  [ts.SyntaxKind.ExclamationEqualsEqualsToken]: '===',
  [ts.SyntaxKind.EqualsEqualsToken]: '!=',
  [ts.SyntaxKind.ExclamationEqualsToken]: '==',
  [ts.SyntaxKind.AmpersandAmpersandToken]: '||',
  [ts.SyntaxKind.BarBarToken]: '&&',
  [ts.SyntaxKind.PlusToken]: '-',
  [ts.SyntaxKind.MinusToken]: '+',
  [ts.SyntaxKind.AsteriskToken]: '/',
  [ts.SyntaxKind.SlashToken]: '*',
  [ts.SyntaxKind.PlusEqualsToken]: '-=',
  [ts.SyntaxKind.MinusEqualsToken]: '+=',
};

const isText = (n: ts.Node): boolean =>
  ts.isStringLiteralLike(n) || ts.isTemplateExpression(n) || ts.isNoSubstitutionTemplateLiteral(n);

/** A number a little off: a whole number goes up by one, any other by a tenth of itself. */
function nudged(text: string): string | null {
  const v = Number(text);
  if (!Number.isFinite(v)) return null;
  return Number.isInteger(v) ? String(v + 1) : String(Number((v * 1.1).toPrecision(6)));
}

/** Every mutant a file has room for. */
export function mutantsOf(file: string, text: string): Mutant[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const out: Mutant[] = [];
  const add = (start: number, end: number, to: string): void => {
    out.push({
      file,
      start,
      end,
      from: text.slice(start, end),
      to,
      line: sf.getLineAndCharacterOfPosition(start).line + 1,
    });
  };
  const visit = (node: ts.Node): void => {
    // Types are not code: a mistake there changes nothing that runs.
    if (ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return;
    if (ts.isBinaryExpression(node)) {
      const to = SWAPS[node.operatorToken.kind];
      // Joining text with + is not arithmetic, and turning it into - only makes "NaN".
      const joins =
        (node.operatorToken.kind === ts.SyntaxKind.PlusToken ||
          node.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken) &&
        (isText(node.left) || isText(node.right));
      if (to && !joins) add(node.operatorToken.getStart(sf), node.operatorToken.getEnd(), to);
    } else if (ts.isNumericLiteral(node)) {
      const to = nudged(node.text);
      if (to !== null) add(node.getStart(sf), node.getEnd(), to);
    } else if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.ExclamationToken) {
      add(node.getStart(sf), node.getStart(sf) + 1, '');
    } else if (
      (ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) &&
      (node.operator === ts.SyntaxKind.PlusPlusToken || node.operator === ts.SyntaxKind.MinusMinusToken)
    ) {
      const at = ts.isPrefixUnaryExpression(node) ? node.getStart(sf) : node.getEnd() - 2;
      add(at, at + 2, node.operator === ts.SyntaxKind.PlusPlusToken ? '--' : '++');
    } else if (node.kind === ts.SyntaxKind.TrueKeyword) {
      add(node.getStart(sf), node.getEnd(), 'false');
    } else if (node.kind === ts.SyntaxKind.FalseKeyword) {
      add(node.getStart(sf), node.getEnd(), 'true');
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

type Verdict = 'caught' | 'missed' | 'not loaded' | 'timed out';

/** Run test files with a mutant in place. `mutant` null is the code as it is. */
function run(tests: string[], mutant: Mutant | null, marker: string): Promise<Verdict> {
  return new Promise((done) => {
    rmSync(marker, { force: true });
    const child = spawn(
      process.execPath,
      [
        'node_modules/vitest/vitest.mjs',
        'run',
        '--config',
        'vitest.mutation.config.ts',
        '--bail',
        '1',
        '--reporter',
        'dot',
        ...tests,
      ],
      {
        cwd: ROOT,
        stdio: 'ignore',
        env: {
          ...process.env,
          MUTANT: mutant ? JSON.stringify(mutant) : '',
          MUTANT_MARKER: marker,
        },
      },
    );
    // A mutant can make a loop that never ends. That is a failing test too.
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      done('timed out');
    }, 180_000);
    child.on('exit', (code) => {
      clearTimeout(timer);
      let loaded = true;
      try {
        readFileSync(marker);
      } catch {
        loaded = false;
      }
      done(mutant && !loaded ? 'not loaded' : code === 0 ? 'missed' : 'caught');
    });
  });
}

interface Result extends Mutant {
  /** The line of source the mutant is on, trimmed. */
  source: string;
  characterisation: Verdict;
  unit: Verdict;
}

function sourceFiles(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith('.ts') && !e.name.endsWith('.d.ts'))
    .map((e) => relative(ROOT, join(e.parentPath, e.name)).split('\\').join('/'))
    .filter((f) => !f.endsWith('/types.ts') && !f.endsWith('.data.ts'))
    .sort();
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const flag = (name: string): string | undefined => {
    const i = args.indexOf(name);
    return i >= 0 ? args.splice(i, 2)[1] : undefined;
  };
  const jobs = Number(flag('--jobs')) || Math.max(1, cpus().length - 1);
  const out = flag('--out');
  const only = flag('--only');
  const fresh = args.includes('--fresh');
  if (fresh) args.splice(args.indexOf('--fresh'), 1);
  const dir = (args[0] ?? 'src/core').replace(/\/$/, '');
  if (!(dir in SUITES))
    throw new Error(`No tests are listed for ${dir}. Known: ${Object.keys(SUITES).join(', ')}.`);
  const [characterisation, unit] = SUITES[dir];
  const scratch = join(ROOT, '.scratch', 'mutation');
  mkdirSync(scratch, { recursive: true });

  const mutants = sourceFiles(dir)
    .filter((f) => !only || f.includes(only))
    .flatMap((f) => mutantsOf(f, readFileSync(join(ROOT, f), 'utf8')));

  // What an earlier run of the same mutants found, if it was cut short. A verdict is kept only
  // for a mutant that is still exactly where it was: same file, same place, same text.
  const progress = join(ROOT, '.scratch', `mutation-audit.${dir.replace(/\W+/g, '-')}.jsonl`);
  const name = (m: Mutant): string => `${m.file}:${m.start}:${m.end}:${m.from}:${m.to}`;
  const known = new Map<string, Result>();
  if (fresh) rmSync(progress, { force: true });
  if (existsSync(progress))
    for (const line of readFileSync(progress, 'utf8').split('\n')) {
      if (!line.trim()) continue;
      const r = JSON.parse(line) as Result;
      known.set(name(r), r);
    }
  const kept = mutants.filter((m) => known.has(name(m))).length;
  console.info(
    `${mutants.length} mutants in ${dir}, ${jobs} at a time.` +
      (kept ? ` ${kept} have their verdict from a run that was cut short.` : ''),
  );

  // The tests must pass on the code as it is, or a failure says nothing about a mutant.
  for (const tests of [characterisation, unit]) {
    const clean = await run(tests, null, join(scratch, 'marker-0'));
    if (clean !== 'missed') throw new Error(`These tests do not pass as the code is: ${tests.join(' ')}`);
  }

  const results: Result[] = [];
  let next = 0;
  const started = Date.now();
  const lines = new Map<string, string[]>();
  const sourceLine = (m: Mutant): string => {
    let l = lines.get(m.file);
    if (!l) lines.set(m.file, (l = readFileSync(join(ROOT, m.file), 'utf8').split('\n')));
    return l[m.line - 1].trim();
  };
  await Promise.all(
    Array.from({ length: jobs }, async (_, job) => {
      const marker = join(scratch, `marker-${job}`);
      for (;;) {
        const i = next++;
        if (i >= mutants.length) return;
        const m = mutants[i];
        const before = known.get(name(m));
        if (before) {
          results[i] = before;
          continue;
        }
        const c = await run(characterisation, m, marker);
        const u = await run(unit, m, marker);
        results[i] = { ...m, source: sourceLine(m), characterisation: c, unit: u };
        appendFileSync(progress, JSON.stringify(results[i]) + '\n');
        const doneCount = results.filter(Boolean).length;
        if (doneCount % 25 === 0)
          console.info(
            `  ${doneCount} of ${mutants.length} after ${Math.round((Date.now() - started) / 1000)} s`,
          );
      }
    }),
  );
  rmSync(scratch, { recursive: true, force: true });
  rmSync(progress, { force: true });

  const caught = (v: Verdict): boolean => v === 'caught' || v === 'timed out';
  const survivors = results.filter((r) => !caught(r.characterisation) && !caught(r.unit));
  const byFile = new Map<string, Result[]>();
  for (const r of results) byFile.set(r.file, [...(byFile.get(r.file) ?? []), r]);
  console.info('');
  console.info('file                               mutants  characterisation  unit  either  survive');
  for (const [file, rs] of byFile) {
    const c = rs.filter((r) => caught(r.characterisation)).length;
    const u = rs.filter((r) => caught(r.unit)).length;
    const e = rs.filter((r) => caught(r.characterisation) || caught(r.unit)).length;
    console.info(
      `${file.padEnd(34)} ${String(rs.length).padStart(7)}  ${String(c).padStart(16)}  ${String(u).padStart(4)}  ${String(e).padStart(6)}  ${String(rs.length - e).padStart(7)}`,
    );
  }
  const total = results.length;
  const c = results.filter((r) => caught(r.characterisation)).length;
  const u = results.filter((r) => caught(r.unit)).length;
  console.info(
    `\n${total} mutants. The characterisation tests caught ${c}, the unit tests ${u}, one or the other ${total - survivors.length}. ${survivors.length} survived.`,
  );
  // A mutant that makes a loop run for ever is caught too: the tests never finish.
  const endless = results.filter((r) => r.characterisation === 'timed out' || r.unit === 'timed out').length;
  const unloaded = results.filter(
    (r) => r.characterisation === 'not loaded' && r.unit === 'not loaded',
  ).length;
  if (endless) console.info(`${endless} of those caught were caught by tests that never finished.`);
  if (unloaded) console.info(`${unloaded} sit in code that neither set of tests loads at all.`);
  if (survivors.length) {
    console.info('\nSurvivors (file:line  from -> to   source):');
    for (const s of survivors)
      console.info(`  ${s.file}:${s.line}  ${s.from || '(nothing)'} -> ${s.to || '(nothing)'}   ${s.source}`);
  }
  if (out) {
    mkdirSync(dirname(resolve(ROOT, out)), { recursive: true });
    writeFileSync(resolve(ROOT, out), JSON.stringify(results, null, 1) + '\n');
    console.info(`\nEvery result is in ${out}.`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
