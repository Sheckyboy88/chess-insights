// The parts of the page that are served as they are: the frozen page itself, the stylesheet,
// the fonts, the head, the name, and the addresses the page is allowed to know.

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { SITE_NAME } from '../../src/config/site.ts';
import { fillPage } from '../../tools/page.ts';
import { LEGACY_SHA256, legacyHtml, legacyStyle, sha256 } from '../support/legacy.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const read = (path: string): string => readFileSync(ROOT + path, 'utf8');
/** Every file under a folder of the repository, as a path from the root. */
const under = (dir: string): string[] =>
  readdirSync(ROOT + dir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => relative(ROOT, join(e.parentPath, e.name)).split(sep).join('/'))
    .sort();

const page = (): string => fillPage(read('index.html'), '');
/** The contrast of two colours written #rgb or #rrggbb, worked out as WCAG 2.2 does. */
const contrast = (one: string, two: string): number => {
  const light = (hex: string): number => {
    const six = hex.length === 4 ? hex.replace(/[0-9a-f]/gi, '$&$&') : hex;
    const [r, g, b] = [1, 3, 5]
      .map((i) => parseInt(six.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [hi, lo] = [light(one), light(two)].sort((a, b) => b - a);
  return (hi + 0.05) / (lo + 0.05);
};
const SAMPLE_MARK =
  "/* Added in step 2 for the sample report. Everything above this line is the old page's stylesheet, word for word. */\n";
const STEP_3_MARK =
  '/* Added in step 3: the site in the form, PGN files, the line above a report while games load, and a report of several accounts. */\n';

describe('the frozen page', () => {
  it('is the page of commit 086c8f4, byte for byte', () => {
    expect(sha256(readFileSync(ROOT + 'tests/legacy/index.html'))).toBe(LEGACY_SHA256);
  });
});

describe('the golden files', () => {
  it('are the only snapshots the tests keep, so `npm run goldens` can rewrite nothing but them', () => {
    // `npm run goldens` is Vitest told to write its snapshots again. The golden files are
    // written from the old code. Any other snapshot under tests/ would be written again by the
    // same command, from whatever code it was a snapshot of.
    const taken = under('tests')
      .filter((f) => f.endsWith('.ts'))
      .flatMap((f) =>
        read(f)
          .split('\n')
          .filter((line) => /toMatch\w*Snapshot\(/.test(line))
          .map((line) => `${f}: ${line.trim()}`),
      );
    const golden = 'toMatchFile' + 'Snapshot';
    expect(taken).toEqual([
      `tests/characterisation/core.test.ts: await expect(was).${golden}(\`./golden/\${name}.txt\`);`,
    ]);
    expect(read('package.json')).toContain('"goldens": "vitest run tests/characterisation -u"');
    // And in that test, what is written to the file is what the old code said.
    expect(read('tests/characterisation/core.test.ts')).toContain('const was = golden(d, o, OLD);');
  });
});

describe('the way back to the page from before step 2', () => {
  // The workflow can publish the frozen page as the live site (see "Deploy" in CLAUDE.md).
  // That job runs only by hand, on main, so nothing would notice if it fell out of step
  // with the files it publishes. These tests read the workflow as text and hold it to them.
  const workflow = read('.github/workflows/ci.yml');
  const uses = (action: string): string[] =>
    [...workflow.matchAll(new RegExp(`uses: ${action}@(\\S+)`, 'g'))].map((m) => m[1]);

  it('publishes the frozen page, and refuses any page but the one these tests pin', () => {
    expect([...workflow.matchAll(/OLD_PAGE_SHA256: (\S+)/g)].map((m) => m[1])).toEqual([LEGACY_SHA256]);
    expect(workflow).toContain('cp tests/legacy/index.html old-site/index.html');
    expect(workflow).toContain('echo "$OLD_PAGE_SHA256  old-site/index.html" | sha256sum --check');
  });

  it('puts the engine where the old page looks for it', () => {
    expect(workflow).toContain('cp -r public/engine old-site/engine');
    // The old page starts the engine from this address, beside itself, and the engine
    // fetches its other half from beside itself in turn.
    expect(legacyHtml()).toContain("'engine/stockfish-18-lite-single'");
    expect(under('public/engine')).toEqual(
      expect.arrayContaining([
        'public/engine/stockfish-18-lite-single.js',
        'public/engine/stockfish-18-lite-single.wasm',
      ]),
    );
  });

  it('uses the same version of each publishing action as the job that every pull request runs', () => {
    // A pull request never publishes, so it would not notice a version that does not exist.
    // The "publish-actions" job makes GitHub fetch the two actions on every pull request.
    // That proves something only while every job names the same versions.
    for (const action of ['actions/upload-pages-artifact', 'actions/deploy-pages']) {
      const versions = uses(action);
      // The deploy of main, the way back, and the job on pull requests.
      expect(versions, action).toHaveLength(3);
      expect(new Set(versions).size, action).toBe(1);
    }
  });
});

describe('the stylesheet', () => {
  const styles = read('src/styles.css');
  const old = '@import "./fonts.css";' + legacyStyle();

  it("is the old page's, word for word, after one line that brings in the fonts", () => {
    expect(styles.startsWith(old)).toBe(true);
  });

  /** The rules after a mark, up to the next mark or the end, and that nothing else is there. */
  const rulesAfter = (added: string, mark: string, next?: string): string[][] => {
    const block = added.slice(mark.length, next ? added.indexOf(next) : undefined);
    const rules = [...block.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
    expect(rules.length).toBeGreaterThan(0);
    expect(rules.map((r) => r[0].trim()).join('\n') + '\n').toBe(block);
    return rules.map((r) => r[1].split(',').map((one) => one.trim()));
  };

  it('adds rules after it for the sample report, and then for what step 3 added to the page, and nothing else', () => {
    const added = styles.slice(old.length);
    expect(added.startsWith(SAMPLE_MARK)).toBe(true);
    expect(added).toContain(STEP_3_MARK);
    for (const selectors of rulesAfter(added, SAMPLE_MARK, STEP_3_MARK))
      for (const one of selectors)
        expect(one).toMatch(/^(\.hero\.compact )?(\.note\.sample|\.sample-note)\b/);
    // Step 3: the site in the form, the line for a PGN file, the line above a report while games
    // load, the form that adds an account, and the list of a report's accounts.
    const step3 = added.slice(added.indexOf(STEP_3_MARK));
    for (const selectors of rulesAfter(step3, STEP_3_MARK))
      for (const one of selectors)
        expect(one).toMatch(
          /^(\.go select|(\.hero\.compact )?\.note\.file\b|\.strip\b|\.add\b|#add-out\b|\.who \.(accts|drop)\b)/,
        );
  });

  it('hides the line that offers the sample wherever the old page hid its other notes', () => {
    // Once a lookup starts the hero shrinks, and the old page hid its small print there. The
    // new line goes with it, so that a report, and a load on its way, look as they did.
    expect(old).toContain('.hero.compact .note.legal{display:none}');
    expect(styles.slice(old.length)).toContain('.hero.compact .note.sample{display:none}');
  });

  it('has no colour that depends on the page being light or dark outside the custom properties, beyond what the old page had', () => {
    const added = styles.slice(old.length + SAMPLE_MARK.length);
    // White on the hero, which is the brand colour in both schemes, as the old page's own notes
    // are. And the site's select in the form is drawn as the old page drew the username box beside
    // it, white with dark text in both schemes: the same two colours as that box's rule.
    expect(old).toContain(
      '.go input{flex:1 1 230px;font-size:17px;padding:12px 16px;min-height:52px;border-radius:12px;border:2px solid transparent;background:#fff;color:#0f1220}',
    );
    // Colours are read in the declarations only: "#add-out" is an element, not a colour.
    const declarations = [...added.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]).join(';');
    expect(declarations.match(/#[0-9a-f]{3,8}\b/gi) ?? []).toEqual(['#fff', '#fff', '#0f1220', '#fff']);
    expect(added).toContain(
      '.go select{flex:0 0 auto;font-size:17px;padding:0 12px;min-height:52px;border-radius:12px;border:2px solid transparent;background:#fff;color:#0f1220}',
    );
  });

  it('draws the edge of each box of the form that adds an account at 3:1 or more against the page, light and dark (WCAG 1.4.11)', () => {
    const colours = (block: string): Record<string, string> =>
      Object.fromEntries(
        [...block.matchAll(/--([\w-]+):(#[0-9a-f]{3}(?:[0-9a-f]{3})?)\b/gi)].map((m) => [m[1], m[2]]),
      );
    const light = colours(/:root\{([^{}]*)\}/.exec(styles)![1]);
    const dark = {
      ...light,
      ...colours(/\(prefers-color-scheme:dark\)\{:root\{([^{}]*)\}/.exec(styles)![1]),
    };
    const rule = /\n\.add input:not\(\[type=file\]\),\.add select\{([^{}]*)\}/.exec(styles)![1];
    const edge = /(?:^|;)border:1px solid var\(--([\w-]+)\)/.exec(rule)![1];
    expect([contrast(light[edge], light.bg), contrast(dark[edge], dark.bg)].map((c) => c >= 3)).toEqual([
      true,
      true,
    ]);
  });
});

describe('the fonts', () => {
  // The old page asked Google Fonts for its stylesheet on every visit. What Google answered
  // is kept in tests/e2e/support/google-fonts.css, and the font files it named are now the
  // site's own, under the names google-fonts.json gives them.
  const google = read('tests/e2e/support/google-fonts.css');
  const names = JSON.parse(read('tests/e2e/support/google-fonts.json')) as Record<string, string>;

  it('are the faces Google served to the old page, with each address replaced by a file of the site', () => {
    let local = google;
    for (const [address, file] of Object.entries(names)) local = local.replaceAll(address, `./fonts/${file}`);
    expect(local).not.toContain('https://');
    expect(read('src/fonts.css')).toBe(local);
  });

  it('are all there, and nothing else is', () => {
    expect(under('src/fonts').map((p) => p.replace('src/fonts/', ''))).toEqual(Object.values(names).sort());
  });

  it("cover what the old page's link asked for", () => {
    const link = /<link href="https:\/\/fonts\.googleapis\.com\/css2\?([^"]+)"/.exec(legacyHtml())![1];
    expect(link).toBe('family=Inter:wght@400;500;600&family=Space+Grotesk:wght@500;700&display=swap');
    const faces = [
      ...read('src/fonts.css').matchAll(
        /font-family: '([^']+)';\s+font-style: normal;\s+font-weight: (\d+);\s+font-display: (\w+);/g,
      ),
    ];
    const asked = new Set(faces.map((f) => `${f[1]} ${f[2]} ${f[3]}`));
    expect([...asked].sort()).toEqual([
      'Inter 400 swap',
      'Inter 500 swap',
      'Inter 600 swap',
      'Space Grotesk 500 swap',
      'Space Grotesk 700 swap',
    ]);
  });

  it('come with their licences', () => {
    expect(read('public/licenses/Inter-OFL.txt')).toContain('SIL OPEN FONT LICENSE');
    expect(read('public/licenses/SpaceGrotesk-OFL.txt')).toContain('SIL OPEN FONT LICENSE');
  });
});

describe('the head of the page', () => {
  const head = (html: string): string[] =>
    [...new JSDOM(html).window.document.head.children].map((el) => el.outerHTML);

  // Narrowed in step 3, which brought in Lichess and PGN files: the title and the two descriptions
  // say so, and are compared with the old page's words with those additions taken out again.
  const SAID_BY_STEP_3: [string, string][] = [
    ['chess.com or Lichess', 'chess.com'],
    ['Enter a chess.com username, or read a PGN file, to see', 'Enter a chess.com username to see'],
  ];
  const unsaid = (tag: string): string =>
    SAID_BY_STEP_3.reduce((t, [now, before]) => t.split(now).join(before), tag);

  // Narrowed in step 3's second review: the page tells the browser to send no referrer, where the
  // old page left it to the browser. That one tag is left out here, and tested on its own below.
  const NO_REFERRER = '<meta name="referrer" content="no-referrer">';

  it('says what the old page said, but for where the styles and fonts come from, for Lichess and files, and for the referrer', () => {
    const old = head(legacyHtml()).filter(
      (tag) =>
        !tag.startsWith('<style>') &&
        !tag.includes('fonts.googleapis.com') &&
        !tag.includes('fonts.gstatic.com'),
    );
    const now = head(page()).filter(
      (tag) => tag !== '<link rel="stylesheet" href="./src/styles.css">' && tag !== NO_REFERRER,
    );
    expect(now.map(unsaid)).toEqual(old);
    expect(old).toHaveLength(8);
    // What changed: the title and both descriptions name Lichess, and the description files.
    const changed = now.filter((tag, i) => tag !== old[i]);
    expect(changed).toHaveLength(3);
    for (const tag of changed) expect(tag).toContain('chess.com or Lichess');
    expect(changed.join('')).toContain('or read a PGN file');
  });

  it('tells the browser to send no referrer, which the old page did not, before anything is asked for', () => {
    // Without it, Chrome before 85 and Firefox before 87, where the site runs, send the whole
    // address (every account in the report, and a file's id) with a link followed from the page
    // and with the visitor sent to Lichess to sign in.
    const tags = head(page());
    expect(tags.filter((tag) => tag.includes('referrer'))).toEqual([NO_REFERRER]);
    expect(tags.indexOf(NO_REFERRER)).toBeLessThan(tags.findIndex((tag) => tag.startsWith('<link')));
    expect(head(legacyHtml()).filter((tag) => tag.includes('referrer'))).toEqual([]);
  });

  it('asks no other site for anything', () => {
    const doc = new JSDOM(page()).window.document;
    const fetched = [...doc.querySelectorAll('link[href], script[src], img[src], iframe[src]')].map(
      (el) => el.getAttribute('href') ?? el.getAttribute('src') ?? '',
    );
    expect(fetched.filter((a) => !a.startsWith('data:'))).toEqual(['./src/styles.css', './src/main.ts']);
  });
});

describe('the name', () => {
  it('is written in one place, and the page takes it from there', () => {
    const holders = ['index.html', ...under('src')].filter(
      (path) => /\.(ts|css|html)$/.test(path) && read(path).includes(SITE_NAME),
    );
    expect(holders).toEqual(['src/config/site.ts']);
    expect(read('index.html').match(/%SITE_NAME%/g)).toHaveLength(4);
    // No blank of the page is left unfilled.
    expect(page()).not.toMatch(/%[A-Z_]+%/);
  });

  it('is the name the old page had, in the same four places', () => {
    const count = (html: string): number => html.split(SITE_NAME).length - 1;
    const old = legacyHtml();
    const oldMarkup =
      old.slice(0, old.indexOf('<style>')) +
      old.slice(old.indexOf('</style>'), old.indexOf('<script id="core">'));
    expect(count(oldMarkup)).toBe(4);
    expect(count(page())).toBe(4);
  });
});

describe('what the page says about itself', () => {
  const doc = new JSDOM(page()).window.document;

  // Changed on purpose in step 3, which brought Lichess in: the statement names both sites. The old
  // page named Chess.com only, in the same two places.
  it('says, in the hero and in the footer, that it is not affiliated with Chess.com or Lichess', () => {
    expect(doc.querySelector('.hero .legal')!.textContent).toContain(
      'Not affiliated with Chess.com or Lichess.',
    );
    expect(doc.querySelector('footer')!.textContent).toContain(
      `${SITE_NAME} is not affiliated with or endorsed by Chess.com or Lichess.`,
    );
    const before = new JSDOM(legacyHtml()).window.document;
    expect(before.querySelector('.hero .legal')!.textContent).toContain('Not affiliated with Chess.com.');
    expect(before.querySelector('footer')!.textContent).toContain(
      'is not affiliated with or endorsed by Chess.com.',
    );
  });

  it('gives each box a name of its own, so that a list of the fields tells the form that adds an account from the one at the top', () => {
    const names = [...doc.querySelectorAll('input, select, textarea')].map(
      (box) =>
        box.getAttribute('aria-label') ?? doc.querySelector(`label[for="${box.id}"]`)?.textContent ?? '',
    );
    expect(names).toEqual([
      'Site',
      'Username',
      'Or read a PGN file',
      'Site of the account to add',
      'Username to add',
      'Or a PGN file',
    ]);
  });

  it('puts the sample report one click from the home page, and says its games are synthetic', () => {
    const link = doc.querySelector<HTMLAnchorElement>('.hero a[href="?sample"]')!;
    expect(link.textContent).toBe('See a sample report');
    expect(link.parentElement!.textContent).toBe('See a sample report, built from 3,000 synthetic games.');
  });
});

describe('the addresses the site knows', () => {
  // Everything a visitor's browser is sent, outside the fixtures the sample report is made of.
  const shipped = ['index.html', ...under('src').filter((p) => !p.startsWith('src/fixtures/'))].filter((p) =>
    /\.(ts|css|html)$/.test(p),
  );

  it('are chess.com, Lichess, and two links a visitor may follow', () => {
    const hosts = new Set<string>();
    for (const path of shipped)
      for (const m of read(path).matchAll(/https?:\\?\/\\?\/([A-Za-z0-9.\\-]+)/g))
        hosts.add(m[1].replaceAll('\\', ''));
    expect([...hosts].sort()).toEqual([
      // The API the games come from.
      'api.chess.com',
      // A link in the footer, to the engine's source.
      'github.com',
      // chess.com's image host, the one place a player's picture is shown from (step 3, from its review).
      'images.chesscomfiles.com',
      // Lichess: its API, the page where a visitor signs in, and the address of a game read from it.
      'lichess.org',
      // Links to a player's profile and to a game, and the pattern that allows no other.
      'www.chess.com',
      // The name of the SVG format, inside the icon. Nothing is fetched from it.
      'www.w3.org',
    ]);
  });

  it('do not include the CDN the old page fell back on, or Google Fonts', () => {
    for (const path of shipped) expect(read(path), path).not.toMatch(/unpkg|googleapis|gstatic|jsdelivr/);
  });
});
