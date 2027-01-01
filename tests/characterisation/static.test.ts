// The parts of the page that are served as they are: the frozen page itself, the stylesheet,
// the fonts, the head, the name, and the addresses the page is allowed to know.

import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { SITE_NAME } from '../../src/config/site.ts';
import { CLASSES, OTHER } from '../../src/ui/career/river.ts';
import { GAMES, longDiagonal, madeUpCareer } from '../../src/ui/hero-art.ts';
import { diagonal, iconHref, LOGO_COLOURS } from '../../src/ui/logo.ts';
import { fillPage } from '../../tools/page.ts';
import { LEGACY_SHA256, legacyHtml, sha256 } from '../support/legacy.ts';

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
/**
 * How a colour looks with protanopia and with deuteranopia, at full strength, as a matrix on
 * linear RGB: Machado, Oliveira and Fernandes (2009), as the dataviz validator has them.
 */
const PROTAN = [
  [0.152286, 1.052583, -0.204868],
  [0.114503, 0.786281, 0.099216],
  [-0.003882, -0.048116, 1.051998],
];
const DEUTAN = [
  [0.367322, 0.860646, -0.227968],
  [0.280085, 0.672501, 0.047413],
  [-0.01182, 0.04294, 0.968881],
];
/** How far apart two colours written #rrggbb are, in OKLab times 100, to normal sight or with `sight`. */
const apart = (one: string, two: string, sight?: number[][]): number => {
  const lab = (hex: string): number[] => {
    let [r, g, b] = [1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    if (sight) [r, g, b] = sight.map(([x, y, z]) => Math.min(1, Math.max(0, x * r + y * g + z * b)));
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [
      0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
  };
  const [a, b] = [lab(one), lab(two)];
  return 100 * Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
};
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
  // The site's own since its new look of 21 December 2026, which the owner asked for: a colour
  // theme of night blue and gold, a logo, and motion where tasteful. Until then the stylesheet was
  // the old page's, word for word, with the rules of steps 2 and 3 after it, and these tests held
  // it so. Each colour is now held to what it sits on, light and dark, as WCAG 2.2 AA asks.
  const styles = read('src/styles.css');
  /** The custom properties set in a block, by name. */
  const colours = (block: string): Record<string, string> =>
    Object.fromEntries(
      [...block.matchAll(/--([\w-]+):(#[0-9a-f]{3}(?:[0-9a-f]{3})?)\b/gi)].map((m) => [m[1], m[2]]),
    );
  const light = colours(/\n:root\{([^{}]*)\}/.exec(styles)![1]);
  const dark = {
    ...light,
    ...colours(/\(prefers-color-scheme:dark\)\{:root\{([^{}]*)\}/.exec(styles)![1]),
  };
  const hero = colours(/\n\.hero\{([^{}]*)\}/.exec(styles)![1]);
  const schemes = { light, dark };

  it('brings in the fonts first', () => {
    expect(styles.startsWith('@import "./fonts.css";\n')).toBe(true);
  });

  it('writes every colour that differs between light and dark as a custom property, set in the two blocks at the top', () => {
    // Outside those blocks a colour is written only for the hero, which is night blue in both
    // schemes, and for the shadow under a card, which is a custom property too.
    const bare = styles.replace(/\/\*[\s\S]*?\*\//g, '');
    const rules = [...bare.matchAll(/(?<=^|[{}])\s*([^{}@]+)\{([^{}]*)\}/g)].filter(
      (m) => !/^:root$/.test(m[1].trim()),
    );
    const coloured = rules.filter((m) => /#[0-9a-f]{3,8}\b|rgba?\(/i.test(m[2]));
    expect(coloured.length).toBeGreaterThan(0);
    for (const m of coloured)
      for (const selector of m[1].split(','))
        expect(selector.trim(), m[0]).toMatch(/^(\.hero|\.brand|\.go|\.note)\b/);
    // And every class those selectors name is in the hero and nowhere else on the page.
    const page = new JSDOM(fillPage(read('index.html'), '')).window.document;
    for (const cls of ['brand', 'go', 'note'])
      for (const el of page.getElementsByClassName(cls)) expect(el.closest('#hero'), cls).not.toBeNull();
  });

  it('draws text at 4.5:1 or more against what it sits on, light and dark (WCAG 1.4.3)', () => {
    for (const [scheme, c] of Object.entries(schemes)) {
      for (const ground of ['page', 'bg', 'zone'])
        for (const ink of ['ink', 'mute', 'you', 'loss-ink', 'win'])
          expect(contrast(c[ink], c[ground]), `${scheme}: --${ink} on --${ground}`).toBeGreaterThanOrEqual(
            4.5,
          );
      // The words on a bar of wins, draws or losses, on a primary button, and on a chosen chip or a note.
      for (const [ink, ground] of [
        ['on-win', 'win'],
        ['on-draw', 'draw'],
        ['on-loss', 'loss'],
        ['on-you', 'you'],
        ['bg', 'ink'],
      ])
        expect(contrast(c[ink], c[ground]), `${scheme}: --${ink} on --${ground}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('draws wins, draws, losses, the opponent and the focus ring at 3:1 or more against what they sit on (WCAG 1.4.11)', () => {
    for (const [scheme, c] of Object.entries(schemes))
      for (const ground of ['page', 'bg', 'zone'])
        for (const mark of ['win', 'draw', 'loss', 'opp', 'you', 'focus'])
          expect(contrast(c[mark], c[ground]), `${scheme}: --${mark} on --${ground}`).toBeGreaterThanOrEqual(
            3,
          );
  });

  it('draws the hero, night blue in both schemes, with text at 4.5:1 or more and its focus ring at 3:1 or more', () => {
    const night = light.brand;
    expect(dark.brand).toBe(night);
    for (const ink of ['#fff', hero.soft, light.gold])
      expect(contrast(ink, night), `${ink} on the hero`).toBeGreaterThanOrEqual(4.5);
    expect(styles).toContain('.hero{--focus:var(--gold);');
    expect(contrast(light.gold, night)).toBeGreaterThanOrEqual(3);
    // The form: dark words on white boxes, and the button's dark words on gold.
    expect(styles).toContain(
      '.go input,.go select{font-size:17px;min-height:52px;border-radius:12px;border:2px solid transparent;background:#fff;color:#141a3a}',
    );
    expect(styles).toContain('.go input::placeholder{color:#5b6180}');
    expect(contrast('#5b6180', '#fff')).toBeGreaterThanOrEqual(4.5);
    expect(styles).toMatch(/\n\.go button\{[^}]*background:var\(--gold\);color:#141a3a;/);
    expect(contrast('#141a3a', light.gold)).toBeGreaterThanOrEqual(4.5);
  });

  it("draws the chessboard of the logo and of the hero's picture so that its 64 squares can be told apart, and the gold line stands out from them", () => {
    const night = light.brand;
    // The logo, which the build draws, and the picture, which the page draws: the same gold, on a
    // board of the same two blues.
    const { gold, light: pale, dark: deep } = LOGO_COLOURS;
    expect([gold, pale, deep]).toEqual([light.gold, hero.light, hero.dark]);
    // In the logo, where a square is four pixels wide, a light one and a dark one are 2:1 or more
    // apart. The gold is 3:1 or more against both and against the hero, and further from each of
    // them than they are from each other.
    expect(contrast(pale, deep)).toBeGreaterThanOrEqual(2);
    for (const ground of [night, pale, deep]) {
      expect(contrast(gold, ground)).toBeGreaterThanOrEqual(3);
      expect(contrast(gold, ground)).toBeGreaterThan(contrast(pale, deep));
    }
    // In the picture the squares are drawn fainter, the more so the further away, and the hero shows
    // through them. At the far corner a light one and a dark one are still 1.5:1 or more apart.
    const faint = (colour: string, strength: number): string =>
      '#' +
      [1, 3, 5]
        .map((i) => [colour, night].map((c) => parseInt(c.slice(i, i + 2), 16)))
        .map(([c, under]) => Math.round(c * strength + under * (1 - strength)))
        .map((c) => c.toString(16).padStart(2, '0'))
        .join('');
    const tiles = longDiagonal(madeUpCareer(GAMES), 100);
    const [farLight, farDark] = (['light', 'dark'] as const).map((name) =>
      faint(LOGO_COLOURS[name], tiles.filter((t) => t.colour === name).at(-1)!.strength),
    );
    expect(contrast(farLight, farDark)).toBeGreaterThanOrEqual(1.5);
  });

  it("gives the career section the report's colours for a win, a draw and a loss, and its offer the hero's night blue and gold", () => {
    const career = read('src/ui/career/career.css');
    /** The declarations of the first rule for `selector` that begins a line, after `from`. */
    const rule = (selector: string, from = 0): string => {
      const at = career.indexOf(`\n${selector} {\n`, from);
      expect(at, selector).toBeGreaterThan(-1);
      return career.slice(at, career.indexOf('}', at));
    };
    const results = (block: string): string[] =>
      ['cw', 'cd', 'cl'].map((name) => new RegExp(`--${name}: (#[0-9a-f]{6});`).exec(block)![1]);
    // The same colours, so that what the report and the section say of a game look alike, and so
    // that the contrast held above for the report's holds for the section's.
    expect(results(rule('.career'))).toEqual([light.win, light.draw, light.loss]);
    const darkAt = career.indexOf('@media (prefers-color-scheme: dark)');
    expect(results(rule('  .career', darkAt))).toEqual([dark.win, dark.draw, dark.loss]);
    // The offer: white words on night blue, a gold button with night-blue words, and a gold ring
    // for the keyboard's focus, as in the hero.
    expect(rule('.cr-pass')).toMatch(
      /--focus: var\(--gold\);[^}]*background: var\(--brand\);\s*color: #fff;/,
    );
    expect(rule('.cr-pass .btn.pri')).toMatch(
      /background: var\(--gold\);\s*border-color: var\(--gold\);\s*color: var\(--brand\);/,
    );
    expect(dark.brand).toBe(light.brand);
    expect(contrast('#fff', light.brand)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(light.brand, light.gold)).toBeGreaterThanOrEqual(4.5);
  });

  it("draws the career picture, where the stylesheet gives it no colour, in the light scheme's own", () => {
    const section = colours(
      /\n\.career \{([^{}]*)\}/.exec(read('src/ui/career/career.css'))![1].replace(/: /g, ':'),
    );
    // The picture on the page, and the two the copy to keep draws: each colour it reads, with the
    // one it takes when there is none.
    const fallbacks = [...read('src/ui/career/career.ts').matchAll(/v\('--([\w-]+)', '(#[0-9a-f]{3,6})'\)/g)];
    expect(fallbacks.length).toBeGreaterThanOrEqual(14);
    for (const [, name, hex] of fallbacks) expect(hex, name).toBe({ ...light, ...section }[name]);
  });

  it('rings the focus on every dark surface in a colour that shows on it (WCAG 1.4.11)', () => {
    // A surface of ink or of the night blue is dark in the light theme, where the page's ring is
    // indigo, and ink is light in the dark theme, where it is gold. So every rule that paints such
    // a surface sets the ring for what is inside it, or is listed here with why it need not.
    const career = read('src/ui/career/career.css');
    const NEED_NOT: Record<string, string> = {
      '.chips button[aria-checked=true]':
        'the chosen chip is the button itself: its ring is drawn outside it, on the page',
      '.srow .trk b': 'a mark on a bar, which nothing can focus',
      '.tip': "the rating chart's note, which the pointer passes through and nothing in it can be focused",
    };
    const dark: string[] = [];
    const ringed = new Map<string, string>();
    for (const sheet of [styles, career].map((css) => css.replace(/\/\*[\s\S]*?\*\//g, '')))
      for (const m of sheet.matchAll(/(?<=^|[{}])\s*([^{}@]+)\{([^{}]*)\}/g)) {
        const selector = m[1].trim().replace(/\s+/g, ' ');
        const focus = /--focus:\s*var\(--([\w-]+)\)/.exec(m[2]);
        if (focus) ringed.set(selector, focus[1]);
        if (/(?:^|;|\s)background:\s*var\(--(ink|brand)\)/.test(m[2])) dark.push(selector);
      }
    expect(dark.sort()).toEqual([
      '.chips button[aria-checked=true]',
      '.cr-pass',
      '.cr-tip',
      '.hero',
      '.srow .trk b',
      '.tip',
    ]);
    for (const selector of dark) {
      if (NEED_NOT[selector]) continue;
      const ring = ringed.get(selector);
      expect(ring, selector).toBeDefined();
      const ground = selector === '.cr-tip' ? 'ink' : 'brand';
      for (const [scheme, c] of Object.entries(schemes))
        expect(contrast(c[ring!], c[ground]), `${scheme}: the ring in ${selector}`).toBeGreaterThanOrEqual(3);
    }
  });

  it('draws each time class in a colour of its own, 3:1 or more against the card, and every two apart, light and dark (WCAG 1.4.11)', () => {
    // Every two, not only two that are neighbours in the river: the rating lines cross each other
    // in any order. 15 apart to normal sight and 8 with protanopia or deuteranopia, which is what
    // the dataviz validator asks of a palette for a chart.
    const career = read('src/ui/career/career.css');
    const classes = (block: string): Record<string, string> =>
      Object.fromEntries([...block.matchAll(/--k-(\w+): (#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));
    const darkAt = career.indexOf('@media (prefers-color-scheme: dark)');
    const sets = {
      light: classes(/\n\.career \{([^{}]*)\}/.exec(career)![1]),
      dark: classes(/\n {2}\.career \{([^{}]*)\}/.exec(career.slice(darkAt))![1]),
    };
    const names = [...CLASSES, OTHER];
    for (const [scheme, k] of Object.entries(sets)) {
      expect(Object.keys(k), scheme).toEqual(names);
      const card = schemes[scheme as keyof typeof schemes].bg;
      for (const name of names)
        expect(contrast(k[name], card), `${scheme}: ${name}`).toBeGreaterThanOrEqual(3);
      for (let i = 0; i < names.length; i++)
        for (let j = i + 1; j < names.length; j++) {
          const pair = `${scheme}: ${names[i]} and ${names[j]}`;
          const [a, b] = [k[names[i]], k[names[j]]];
          expect(apart(a, b), pair).toBeGreaterThanOrEqual(15);
          expect(apart(a, b, PROTAN), `${pair}, protanopia`).toBeGreaterThanOrEqual(8);
          expect(apart(a, b, DEUTAN), `${pair}, deuteranopia`).toBeGreaterThanOrEqual(8);
        }
    }
    // And each class's rule takes its colour.
    for (const name of names) expect(career).toContain(`\n.k-${name} {\n  --k: var(--k-${name});\n}`);
  });

  it('takes the ring of the focus away only where the keyboard did not bring the focus (WCAG 2.4.7)', () => {
    // A rule that takes the ring away on :focus alone takes it away from the keyboard too, in the
    // browsers that do not know :focus-visible (Chrome before 86, Safari before 15.4), where the
    // site still runs. So it is written :focus:not(:focus-visible), which those browsers drop
    // whole, or is for an element the keyboard cannot reach, listed here with why.
    const career = read('src/ui/career/career.css');
    const UNREACHED: Record<string, string> = {
      '.cr-full-h:focus': 'the heading of the full career, which only the page focuses (tabindex -1)',
    };
    let rules = 0;
    for (const sheet of [styles, career].map((css) => css.replace(/\/\*[\s\S]*?\*\//g, '')))
      for (const m of sheet.matchAll(/(?<=^|[{}])\s*([^{}@]+)\{([^{}]*)\}/g)) {
        if (!/(?:^|[;\s])outline:\s*(?:none|0)\b/.test(m[2])) continue;
        rules++;
        for (const selector of m[1].split(',').map((sel) => sel.trim()))
          if (!UNREACHED[selector]) expect(selector).toMatch(/:focus:not\(:focus-visible\)$/);
      }
    expect(rules).toBeGreaterThan(0);
    expect(read('src/ui/career/html.ts')).toContain('<h3 class="cr-full-h" id="cr-full-h" tabindex="-1">');
  });

  it('shows a name in the river once the river has run in under it, and moves it only where motion is welcome', () => {
    const career = read('src/ui/career/career.css');
    const motion = /\n@media \(prefers-reduced-motion: no-preference\) \{([\s\S]*?)\n\}/.exec(career)![1];
    const run = /\n {2}\.cr-river,\n {2}\.cr-lines \{\n {4}animation: cr-run ([\d.]+)s [^;]+ both;/.exec(
      motion,
    )!;
    const name = /\n {2}\.cr-in \{\n {4}animation: cr-name ([\d.]+)s ([\d.]+)s [\w-]+ both;/.exec(motion)!;
    const [river, fade, wait] = [run[1], name[1], name[2]].map(Number);
    // Unseen while it waits, which `both` holds it to, from no opacity, until the river has run
    // more than half its time, and whole as the river ends.
    expect(career).toMatch(/\n@keyframes cr-name \{\n {2}from \{\n {4}opacity: 0;\n {2}\}\n\}/);
    expect(wait).toBeGreaterThan(river / 2);
    expect(wait + fade).toBeCloseTo(river, 5);
    // Nowhere else is a name moved.
    expect(career.split('animation: cr-name')).toHaveLength(2);
  });

  it('lets a visitor zoom the page with two fingers over a chart that reads a finger drawn across it (WCAG 1.4.4)', () => {
    // pan-y alone would keep the page from zooming there. A browser that does not know
    // pinch-zoom (Firefox before 85) drops the second line and keeps the first, manipulation,
    // which lets the page zoom there too. No rule of the section keeps the page from zooming.
    const career = read('src/ui/career/career.css');
    expect(career).toMatch(
      /\n\.cr-read \{[^}]*touch-action: manipulation;\n {2}touch-action: pan-y pinch-zoom;/,
    );
    expect([...career.matchAll(/touch-action: ([\w -]+);/g)].map((m) => m[1]).sort()).toEqual([
      'manipulation',
      'manipulation',
      'pan-y pinch-zoom',
    ]);
  });

  it('draws the edge of each box of the form that adds an account at 3:1 or more against the page, light and dark (WCAG 1.4.11)', () => {
    const rule = /\n\.add input:not\(\[type=file\]\),\.add select\{([^{}]*)\}/.exec(styles)![1];
    const edge = /(?:^|;)border:1px solid var\(--([\w-]+)\)/.exec(rule)![1];
    for (const c of [light, dark])
      for (const ground of ['page', 'bg']) expect(contrast(c[edge], c[ground])).toBeGreaterThanOrEqual(3);
  });

  it("hides the hero's notes, its picture and its long words once a lookup folds it away, as the old page did", () => {
    expect(styles).toMatch(
      /\n\.hero\.compact::before,\.hero\.compact \.art,\.hero\.compact \.sub,\.hero\.compact \.kick,\.hero\.compact \.note\.legal,\.hero\.compact \.note\.sample,\.hero\.compact \.note\.file,\.hero\.compact #recent:empty\{display:none\}/,
    );
    // The headline stays for a screen reader, which reads the page by its headings.
    expect(styles).toContain('.sr,.hero.compact h1{position:absolute;');
  });

  it('moves only for a visitor who has not asked for less motion', () => {
    // Every animation, written whole or a part at a time, in either stylesheet, is inside a block
    // that is for a visitor who has not asked for less, and every transition is switched off for
    // one who has. The career section's stylesheet is written out over many lines, so it is read
    // with its comments and its spaces taken out.
    const career = read('src/ui/career/career.css')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\s*([{}:;,])\s*/g, '$1')
      .replace(/\s+/g, ' ');
    const allowed = /@media \(prefers-reduced-motion:no-preference\)\{(?:[^{}]*\{[^{}]*\})*\}/g;
    for (const [name, css] of [
      ['styles.css', styles],
      ['career.css', career],
    ]) {
      const animations = [...css.matchAll(/animation(?:-[a-z-]+)?\s*:/g)].map((m) => m.index);
      expect(animations.length, name).toBeGreaterThan(0);
      const spans = [...css.matchAll(allowed)].map((m) => [m.index, m.index + m[0].length]);
      for (const at of animations)
        expect(
          spans.some(([a, b]) => at > a && at < b),
          `${name}: animation at ${at}`,
        ).toBe(true);
      // And none of it repeats.
      expect(css, name).not.toMatch(/infinite|iteration-count/);
    }
    expect(styles).toContain('@media (prefers-reduced-motion:reduce){*{transition:none!important}}');
  });

  it("climbs the logo's line a square at a time, once, in the order the logo draws them, with the board", () => {
    // The logo writes the board and then the line's squares, each a rect of its own, in the order
    // the line climbs (tests/unit/ui/hero.test.ts). Each square after the first begins a little
    // after the one before, so that the line climbs from the board's corner and on past it.
    expect(styles).toContain('\n@keyframes climb{from{opacity:0;transform:translate(-5px,5px)}}\n');
    const motion = /\n@media \(prefers-reduced-motion:no-preference\)\{(.*)\}\n/.exec(styles)![1];
    const [all, ...rest] = [...motion.matchAll(/([^{}]*\.logo\b[^{}]*)\{([^{}]*)\}/g)].map((m) => [
      m[1],
      m[2],
    ]);
    // Once, as no count is given. A square is out of sight until its turn (`backwards`), and
    // nothing holds it once it is there, so the logo rests as it is drawn.
    expect(all).toEqual(['.logo path,.logo rect', 'animation:climb .5s cubic-bezier(.2,.8,.2,1) backwards']);
    // A wait for each square after the first, and no other rule for the logo.
    const squares = diagonal().length;
    expect(rest.map(([selector]) => selector)).toEqual(
      Array.from({ length: squares - 1 }, (_, i) => `.logo rect:nth-child(${i + 2})`),
    );
    const waits = rest.map(([, body]) => Number(/^animation-delay:([\d.]+)s$/.exec(body)![1]));
    expect(waits[0]).toBeGreaterThan(0);
    for (let i = 1; i < waits.length; i++) expect(waits[i]).toBeGreaterThan(waits[i - 1]);
    // All of it within a second.
    expect(waits.at(-1)! + 0.5).toBeLessThanOrEqual(1);
    // And nothing outside that block moves the logo, or gives it a look of its own but its size and
    // its place beside the name. Nor is a square cut off at the edge of the logo's box, which each
    // of them comes in from outside.
    const outside = styles.replace(motion, '').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(outside.match(/[^{}\n]*\.logo\b[^{}]*\{[^{}]*\}/g)).toEqual([
      '.brand .logo{width:48px;height:48px;margin-top:-16px;flex:none;overflow:visible}',
    ]);
  });

  it("keeps the place of the hero's picture empty until the script draws in it", () => {
    // A page whose script did not arrive shows no caption under an empty canvas.
    expect(styles).toContain('\n.art:not(.on){visibility:hidden}\n');
  });

  it("lights the end of the line in the hero's picture once the line is there, takes no press from what is under it, and is not printed", () => {
    const light = /\n\.hero \.lit::before\{([^{}]*)\}\n/.exec(styles)![1];
    const said = Object.fromEntries([...light.matchAll(/([\w-]+):([^;]*)/g)].map((m) => [m[1], m[2]]));
    // A square box on the picture's top right corner, moved out by its margin. Its middle is the
    // far corner of the last game (tests/unit/ui/hero.test.ts holds where the line goes).
    expect(said).toMatchObject({ position: 'absolute', top: '0', right: '0' });
    expect(styles).toMatch(/\n\.art\{position:relative;/);
    const [width, height, margin] = ['width', 'padding-top', 'margin'].map((name) =>
      Number(/^(-?[\d.]+)%$/.exec(said[name])![1]),
    );
    expect(height).toBe(width);
    expect(width).toBeLessThan(50);
    const [x, y] = longDiagonal(madeUpCareer(GAMES), 100).at(-1)!.corners[2];
    for (const end of [100 - x, y]) expect(Math.abs(margin + width / 2 - end)).toBeLessThan(0.3);
    // Fainter all the way from its middle to its edge, where nothing is left of it.
    const [, stops] = /^radial-gradient\(closest-side,#[0-9a-f]{6},(.*),transparent\)$/.exec(
      said.background,
    )!;
    const fades = [...stops.matchAll(/rgba\(245,184,61,([\d.]+)\) (\d+)%/g)].map((m) => [+m[1], +m[2]]);
    expect(fades.map(([alpha, at]) => `rgba(245,184,61,${String(alpha).slice(1)}) ${at}%`).join()).toBe(
      stops,
    );
    for (let i = 1; i < fades.length; i++) {
      expect(fades[i][0]).toBeLessThan(fades[i - 1][0]);
      expect(fades[i][1]).toBeGreaterThan(fades[i - 1][1]);
    }
    expect(fades[0][0]).toBeLessThanOrEqual(0.5);
    // It reaches over the words beside the picture, and leaves them to the pointer.
    expect(said['pointer-events']).toBe('none');
    // Chrome prints a gradient as a white box, over whatever is under it.
    expect(styles).toContain('\n@media print{.hero .lit::before{display:none}}\n');
    // It comes up from nothing, and the script says when. No other rule touches it.
    expect(styles).toContain('\n@keyframes glow{from{opacity:0}}\n');
    expect(styles.match(/[^{}\n]*\.lit\b[^{}]*\{[^{}]*\}/g)).toEqual([
      `.hero .lit::before{${light}}`,
      '.hero .lit::before{display:none}',
      '.lit::before{animation:glow .9s backwards}',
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
  // Narrowed again by the new look of 21 December 2026, which the owner asked for: the name they
  // chose (decision A), the line a link to the site is shared with, the colour a phone's browser
  // draws around the page, and the icon, which is the logo. Each is read back as the old page had it.
  const SAID_BY_THE_NEW_LOOK: [string, string][] = [
    [`<title>${SITE_NAME} · `, '<title>Chess Insights · '],
    [
      `<meta property="og:title" content="${SITE_NAME}: every game you've played, as one long game">`,
      '<meta property="og:title" content="Chess Insights: what\'s really costing you games">',
    ],
    ['<meta name="theme-color" content="#141a3a">', '<meta name="theme-color" content="#1f3fd6">'],
    [
      `<link rel="icon" href="${iconHref().replace(/&/g, '&amp;')}">`,
      /<link rel="icon"[^>]*>/.exec(legacyHtml())![0],
    ],
  ];
  const unsaid = (tag: string): string =>
    [...SAID_BY_THE_NEW_LOOK, ...SAID_BY_STEP_3].reduce((t, [now, before]) => t.split(now).join(before), tag);

  // Narrowed in step 3's second review: the page tells the browser to send no referrer, where the
  // old page left it to the browser. That one tag is left out here, and tested on its own below.
  const NO_REFERRER = '<meta name="referrer" content="no-referrer">';

  it('says what the old page said, but for where the styles and fonts come from, for Lichess and files, for the referrer, and for the new name, look and icon', () => {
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
    // What changed: the title and both descriptions name Lichess, the description files, and the
    // title, the shared line, the bar's colour and the icon are the new look's.
    const changed = now.filter((tag, i) => tag !== old[i]);
    expect(
      changed.map((tag) => /^<(\w+) (\w+)="([^"]*)"/.exec(tag)?.slice(1, 4).join(' ') ?? tag.slice(0, 7)),
    ).toEqual([
      '<title>',
      'meta name description',
      'meta property og:title',
      'meta property og:description',
      'meta name theme-color',
      'link rel icon',
    ]);
    expect(changed[0]).toBe(`<title>${SITE_NAME} · analyze any chess.com or Lichess player</title>`);
    expect(changed[1]).toContain('Enter a chess.com or Lichess username, or read a PGN file, to see');
    expect(changed[2]).toContain(`content="${SITE_NAME}: `);
    expect(changed[3]).toContain('chess.com or Lichess');
    expect(changed[5]).toContain('href="data:image/svg+xml,');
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

  it('is the name the owner chose, in the four places the old page had its working title', () => {
    // Decision A, answered on 17 December 2026, and carried out with the new look.
    expect(SITE_NAME).toBe('One Long Game');
    const count = (html: string, name: string): number => html.split(name).length - 1;
    const old = legacyHtml();
    const oldMarkup =
      old.slice(0, old.indexOf('<style>')) +
      old.slice(old.indexOf('</style>'), old.indexOf('<script id="core">'));
    expect(count(oldMarkup, 'Chess Insights')).toBe(4);
    expect(count(page(), SITE_NAME)).toBe(4);
    expect(count(page(), 'Chess Insights')).toBe(0);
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

  it("says under the hero's picture that it is an illustration, and the career in it made up", () => {
    const canvas = doc.querySelector('.hero .art canvas')!;
    expect(canvas.id).toBe('hero-art');
    expect(canvas.nextElementSibling!.tagName).toBe('FIGCAPTION');
    expect(canvas.nextElementSibling!.textContent).toMatch(/^An illustration: a made-up career\b/);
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
