// The copy of a report to keep (src/ui/career/keep.ts): one HTML file made in the browser from the
// report as the page shows it, which runs no script and asks nothing of any machine, so that it
// opens anywhere, offline, for as long as it is kept. How the career section offers it is in
// career-view.test.ts, and a browser saves one and opens it in tests/e2e/career.spec.ts.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { SITE_NAME } from '../../../src/config/site.ts';
import { defaultFilters } from '../../../src/core/filters.ts';
import type { Filters } from '../../../src/core/types.ts';
import {
  keepHtml,
  palette,
  pngOf,
  reportFile,
  saveFile,
  type Pictures,
} from '../../../src/ui/career/keep.ts';
import { filtersView } from '../../../src/ui/filters-html.ts';
import { sampleBannerHtml } from '../../../src/ui/sample-html.ts';
import { whoHtml } from '../../../src/ui/who-html.ts';
import { fillPage } from '../../../tools/page.ts';
import { download, loadNew, standardPlayer } from '../../support/archives.ts';

const PAGE = fillPage(
  readFileSync(fileURLToPath(new URL('../../../index.html', import.meta.url)), 'utf8'),
  '',
);
const GAMES = loadNew(download(standardPlayer(300))).games;
const LIGHT = 'data:image/png;base64,iVBORw0KGgo=';
const DARK = 'data:image/png;base64,iVBORw0KGgoAAAA=';
const PICTURES: Pictures = {
  light: LIGHT,
  dark: DARK,
  alt: 'Every game as one square.',
  width: 600,
  height: 210,
};
/** When the copy is saved, by the visitor's clock. */
const SAVED = new Date(2026, 11, 21, 21, 41);

/**
 * The stylesheet the tests' page has: the page's colours, the career section's, the fonts, a rule
 * with the end of a style element in it, a fallback, and comments that name an import and a font.
 */
const CSS = [
  ':root { --bg: #fff; --ink: #0f1220; --line: #e1e4ee; }',
  '.career { --cw: #036639; --cl: #ec5e1a; }',
  '@media (prefers-color-scheme: dark) { :root { --bg: #0e1016; --ink: #e9ebf2; } .career { --cw: #3fb37f; } }',
  "@font-face { font-family: Inter; src: url('./fonts/inter-latin.woff2') format('woff2'); }",
  '.x::after { content: "</style><script>alert(1)</script>"; }',
  '.cr-recs { grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); grid-template-columns: repeat(auto-fill, minmax(min(100%, 250px), 1fr)); }',
  '/* The fonts were an @import once */ .after-import { color: red; }',
  '/* No @font-face { here */ .after-font { color: blue; }',
].join('\n');

/**
 * The career section much as the page leaves it for a buyer: the picture, a record, the river with
 * a band's name shown in it and another's hidden, the full career, the download.
 */
const CAREER = `<header class="cr-head"><h2 id="cr-h" tabindex="-1">300 games, Jan 2024 to Dec 2026</h2></header><figure class="cr-pic"><p class="cr-hl" id="cr-hl" hidden></p><div class="cr-pic-box" id="cr-pic-box"><canvas id="cr-c" tabindex="0" role="application" aria-label="Every game as one square."></canvas><div class="cr-tip" id="cr-tip" hidden></div></div><p class="sr" id="cr-say" aria-live="polite"></p></figure><ul class="cr-recs cr-free"><li class="cr-rec"><b>12</b> wins in a row <button class="cr-show" type="button" data-show="win" aria-pressed="false">Show on the picture</button> <a href="https://www.chess.com/game/live/1" target="_blank" rel="noopener">The last game</a></li></ul><div class="grid cr-cards"><article class="card cr-card wide" id="cr-river"><h3>Month by month</h3><div class="cr-legend cr-ks"><span><i class="k-blitz"></i>Blitz 280</span><span><i class="k-rapid"></i>Rapid 20</span></div><div class="cr-read cr-river-box" style="margin-right:66px" tabindex="0" role="application" data-read="river" data-n="36" aria-label="Games each month by time class."><svg class="cr-river" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true"><path class="k-blitz" d="M0 20L1000 20L1000 70L0 70Z"/><path class="k-rapid" d="M0 70L1000 70L1000 80L0 80Z"/></svg><span class="cr-in k-blitz" style="left:50.00%;top:45.00%" data-w="300" aria-hidden="true">Blitz</span><span class="cr-in k-rapid" style="left:20.00%;top:75.00%" data-w="900" hidden aria-hidden="true">Rapid</span></div></article></div><div class="cr-rest" id="cr-rest"><section class="cr-full" aria-labelledby="cr-full-h"><h3 class="cr-full-h" id="cr-full-h" tabindex="-1">The full career</h3><p class="cr-kept">Unlocked with your key, which this browser keeps.</p>${keepHtml('Handed to your browser to save.', false)}<ul class="cr-recs cr-wall"><li class="cr-rec">Longest unbeaten run</li></ul></section></div><p class="cr-about">Records follow the filters above.</p>`;

/** The cards: an engine check not run, and one with what needs the page. */
const BODY = `<div class="card" id="c-eng"><h3>Engine check</h3><div id="eng"><label>Losses to check <select id="eng-n"><option>10</option></select></label><button class="btn pri" type="button" id="eng-go">Run engine check</button></div></div><div class="card" id="c-open" tabindex="-1" onclick="steal()"><h3 aria-expanded="false" role="button">Openings</h3><p>Add <a href="?u=hikaru&amp;l=ben">ben on Lichess</a> to compare.</p><details><summary>More</summary><p>Italian Game</p></details><p hidden>Not shown</p><div role="radiogroup" aria-describedby="c-open"><span role="radio" aria-checked="true">All</span></div><svg width="40" height="20"><a href="?u=x&amp;l=y"><text x="0" y="10">here</text></a><a href="https://www.chess.com/game/live/2"><text x="20" y="10">there</text></a></svg></div><p class="warn" id="not-kept">This browser isn't keeping these games, so the next visit downloads them again.</p>`;

/** A page with Hikaru's report on it, its filters set to `f`. */
function page(f: Partial<Filters> = {}) {
  const { window } = new JSDOM(PAGE, { url: 'https://example.test/chess-insights/?u=hikaru' });
  const doc = window.document;
  doc.getElementById('report')!.hidden = false;
  doc.getElementById('who')!.innerHTML = whoHtml(
    {
      username: 'Hikaru',
      title: 'GM',
      avatar: 'https://images.chesscomfiles.com/uploads/v1/user/15448422.88c010c1.200x200o.3c5619f5441e.png',
      url: 'https://www.chess.com/member/hikaru',
    },
    'hikaru',
    GAMES,
  );
  doc.getElementById('filters')!.innerHTML = filtersView(GAMES, { ...defaultFilters(), ...f }).html;
  const career = doc.getElementById('career')!;
  career.hidden = false;
  career.innerHTML = CAREER;
  doc.getElementById('body')!.innerHTML = BODY;
  // Set as text, as a stylesheet is read: written in the page's HTML, `</style>` would end it.
  const style = doc.createElement('style');
  style.textContent = CSS;
  doc.head.appendChild(style);
  return { window, doc };
}

/** The copy of a page's report, read back as a document. */
function copyOf(doc: Document, pictures: Pictures | null = PICTURES) {
  const file = reportFile(doc, SAVED, pictures);
  return { ...file, d: new JSDOM(file.html).window.document };
}

describe('the copy of a report', () => {
  it('is one HTML file, named for the player and the day, and says when it was saved and what it shows', () => {
    const { doc } = page({ cls: 'blitz', rated: true });
    const { name, html, d } = copyOf(doc);
    expect(SITE_NAME).toBe('One Long Game');
    expect(name).toBe('one-long-game-hikaru-2026-12-21.html');
    expect(html.startsWith('<!DOCTYPE html>\n<html lang="en">')).toBe(true);
    expect(d.title).toBe('One Long Game: Hikaru, Dec 21, 2026 at 9:41 PM');
    expect([...d.querySelectorAll('.keep-top p')].map((p) => p.textContent)).toEqual([
      'One Long Game · A copy of this report, saved on Dec 21, 2026 at 9:41 PM. It holds the games as they were then. Everything is in this file, so it opens without a connection.',
      'Shown: Blitz · All time controls · All time · Rated only.',
    ]);
    // The report, and the page's footer, with the sentence that says the site is not affiliated.
    expect(d.querySelector('main.wrap > #report #who h2')!.textContent).toBe('GMHikaru');
    expect(d.querySelector('main.wrap > #report #career .cr-wall')).not.toBeNull();
    expect(d.querySelector('footer')!.textContent).toContain(
      'One Long Game is not affiliated with or endorsed by Chess.com or Lichess.',
    );
    // A report with every filter at its widest says so.
    expect(copyOf(page().doc).d.querySelectorAll('.keep-top p')[1].textContent).toBe(
      'Shown: All games · All time controls · All time · Rated and unrated.',
    );
  });

  it('runs no script and asks nothing of any machine: its own policy says so', () => {
    const { d, html } = copyOf(page().doc);
    expect(d.querySelector('meta[http-equiv="Content-Security-Policy"]')!.getAttribute('content')).toBe(
      "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
    );
    expect(d.querySelector('meta[name="referrer"]')!.getAttribute('content')).toBe('no-referrer');
    expect(
      d.querySelectorAll('script, iframe, object, embed, link, base, form, canvas, video, audio'),
    ).toHaveLength(0);
    for (const img of d.querySelectorAll('img'))
      expect(img.getAttribute('src')).toMatch(/^data:image\/png;base64,/);
    for (const el of d.querySelectorAll('*'))
      for (const a of el.getAttributeNames()) expect(a, el.outerHTML.slice(0, 80)).not.toMatch(/^on/);
    // Every link leaves for chess.com or Lichess, with no referrer, and opens only when pressed.
    const links = [...d.querySelectorAll('a')];
    expect(links.length).toBeGreaterThan(2);
    for (const a of links) {
      expect(a.getAttribute('href')).toMatch(/^https:\/\//);
      expect(a.getAttribute('rel')).toBe('noopener noreferrer');
    }
    // A link in a chart is cleaned as any other: within the site it is its words, out of it it
    // sends no referrer.
    expect(d.querySelector('svg a[href^="?"]')).toBeNull();
    expect(d.querySelector('#c-open svg')!.textContent).toBe('herethere');
    expect(d.querySelector('#c-open svg a')!.getAttribute('rel')).toBe('noopener noreferrer');
    // The fonts stay with the site, and a style element in the stylesheet is not one in the file.
    const style = d.querySelector('style')!.textContent;
    expect(style).not.toMatch(/@font-face|url\(/);
    expect(style).toContain('--cw: #036639');
    // A stylesheet written in the page goes in as written, with the fallback an older browser
    // reads, which a browser's own reading of it drops. Phones keep the text's size.
    expect(style).toContain(
      'grid-template-columns: repeat(auto-fill, minmax(250px, 1fr)); grid-template-columns: repeat(auto-fill, minmax(min(100%, 250px), 1fr));',
    );
    expect(style).toContain('html{-webkit-text-size-adjust:100%}');
    // Less its comments, and a comment that names an import or a font takes no rule with it.
    expect(style).not.toContain('/*');
    expect(style).toContain('.after-import { color: red; }');
    expect(style).toContain('.after-font { color: blue; }');
    // Only the end of a style element ends one: what follows it there is text.
    expect(html).toContain('<\\/style><script>alert(1)</script>');
    expect(d.querySelectorAll('style')).toHaveLength(1);
  });

  it('leaves out what needs the page: the controls, the filters, the lock, the notes and what is hidden', () => {
    const { d } = copyOf(page().doc);
    expect(
      d.querySelectorAll(
        'button, select, input, textarea, label, #add, #filters, #who .acts, #cr-keep, .cr-kept, #cr-tip, #cr-hl, #cr-say, [hidden]',
      ),
    ).toHaveLength(0);
    // What the page says of this browser is not true of a file.
    expect(d.getElementById('not-kept')).toBeNull();
    // An engine check not run says nothing in a file that cannot run it.
    expect(d.getElementById('c-eng')).toBeNull();
    expect(d.getElementById('c-open')!.textContent).toContain('Italian Game');
    expect(d.getElementById('c-open')!.textContent).not.toContain('Not shown');
    // A link within the site has nowhere to go from a file: its words stay.
    expect(d.getElementById('c-open')!.querySelector('p')!.innerHTML).toBe('Add ben on Lichess to compare.');
    // Nothing is left for the keyboard, and no control is named where there is none.
    for (const el of d.querySelectorAll('*')) {
      expect(el.hasAttribute('tabindex'), el.tagName).toBe(false);
      expect(el.getAttribute('role') ?? '').not.toMatch(/^(application|button|radio|radiogroup|status)$/);
      for (const a of el.getAttributeNames())
        if (a.startsWith('aria-')) expect(a).toMatch(/^aria-(hidden|label|labelledby|describedby)$/);
    }
    expect(d.querySelector('.cr-full')!.getAttribute('aria-labelledby')).toBe('cr-full-h');
    // The player's picture is chess.com's: their initial instead.
    expect(d.querySelector('#who .ph')!.textContent).toBe('H');
    expect(d.querySelector('#who img')).toBeNull();
    // The river stays, and its legend, but no band's name in it: each is shown where it fits at
    // the page's width and in its font, which a file opened elsewhere may not have.
    expect(d.querySelectorAll('#cr-river .cr-river path')).toHaveLength(2);
    expect(d.querySelector('#cr-river .cr-legend')!.textContent).toBe('Blitz 280Rapid 20');
    expect(d.querySelectorAll('.cr-in')).toHaveLength(0);
  });

  it('keeps an engine check that was run, without its buttons or the paragraph they leave empty', () => {
    const { doc } = page();
    doc.getElementById('c-eng')!.innerHTML =
      '<h3>Engine check</h3><div id="eng"><h4>The games</h4><div class="eng-games"><p>Loss to ben: a blunder on move 23</p></div><p><button class="btn" type="button" id="eng-go">Run again</button> <label>Losses <select id="eng-n"><option>10</option></select></label></p></div>';
    const { d } = copyOf(doc);
    expect(d.querySelector('#c-eng .eng-games')!.textContent).toBe('Loss to ben: a blunder on move 23');
    expect(d.querySelectorAll('#c-eng button, #c-eng select, #c-eng label')).toHaveLength(0);
    expect([...d.querySelectorAll('#c-eng p')].map((p) => p.textContent)).toEqual([
      'Loss to ben: a blunder on move 23',
    ]);
  });

  it('keeps the sample’s note that its games are synthetic, without its ask for a username above', () => {
    const { doc } = page();
    doc.getElementById('report')!.insertAdjacentHTML('afterbegin', sampleBannerHtml(3000));
    expect(doc.getElementById('sample-note')!.textContent).toMatch(
      / Enter a chess\.com or Lichess username above to see your own\.$/,
    );
    const { d } = copyOf(doc);
    expect(d.getElementById('sample-note')!.textContent).toBe(
      "This is a sample report. Its 3,000 games are synthetic: a generator wrote them, and there is no real player or opponent behind any of them. They are analyzed exactly as a real account's games would be.",
    );
  });

  it('puts the picture of every game in as two images, light and dark, or nothing', () => {
    const { doc } = page();
    const { d } = copyOf(doc);
    const source = d.querySelector('.cr-pic-box picture source')!;
    expect(source.getAttribute('media')).toBe('(prefers-color-scheme: dark)');
    expect(source.getAttribute('srcset')).toBe(DARK);
    const img = d.querySelector('.cr-pic-box picture img')!;
    expect([...img.attributes].map((a) => [a.name, a.value])).toEqual([
      ['src', LIGHT],
      ['alt', 'Every game as one square.'],
      ['width', '600'],
      ['height', '210'],
    ]);
    // No picture, or one that is not a PNG's data, leaves the box out.
    expect(copyOf(doc, null).d.querySelector('.cr-pic-box, picture')).toBeNull();
    for (const bad of ['https://example.test/x.png', 'data:image/svg+xml,<svg/>', `${LIGHT}"onerror="x`])
      expect(copyOf(doc, { ...PICTURES, dark: bad }).d.querySelector('.cr-pic-box, picture'), bad).toBeNull();
  });

  it('leaves the page as it was', () => {
    const { doc } = page();
    const before = doc.body.innerHTML;
    copyOf(doc);
    expect(doc.body.innerHTML).toBe(before);
  });

  it('is named for the player in letters and digits, without accents, and for the day in the visitor’s calendar', () => {
    const { doc } = page();
    const name = (who: string): string => {
      doc.querySelector('#who h2')!.innerHTML = who;
      return reportFile(doc, new Date(2027, 0, 2, 0, 5), null).name;
    };
    expect(name('<span class="tt">IM</span>Ünïcode_Player!!')).toBe(
      'one-long-game-unicode-player-2027-01-02.html',
    );
    expect(name('Магнус')).toBe('one-long-game-report-2027-01-02.html');
    expect(name('x'.repeat(60))).toBe(`one-long-game-${'x'.repeat(40)}-2027-01-02.html`);
    expect(reportFile(doc, new Date(2027, 0, 2, 0, 5), null).html).toContain(
      'saved on Jan 2, 2027 at 12:05 AM',
    );
    expect(reportFile(doc, new Date(2027, 0, 2, 12, 5), null).html).toContain(
      'saved on Jan 2, 2027 at 12:05 PM',
    );
  });

  it('cannot be made where there is no report', () => {
    const { doc } = page();
    doc.getElementById('report')!.remove();
    expect(() => reportFile(doc, SAVED, null)).toThrow('There is no report on the page.');
  });
});

describe('the colours of the picture in the copy', () => {
  it('are the stylesheets’ colours for the page and the career section, in a light setting or in dark', () => {
    const { doc } = page();
    const light = palette(doc, false);
    const dark = palette(doc, true);
    expect([light('--bg', '?'), light('--ink', '?'), light('--cw', '?'), light('--cl', '?')]).toEqual([
      '#fff',
      '#0f1220',
      '#036639',
      '#ec5e1a',
    ]);
    // Dark keeps what it does not change.
    expect([dark('--bg', '?'), dark('--ink', '?'), dark('--cw', '?'), dark('--cl', '?')]).toEqual([
      '#0e1016',
      '#e9ebf2',
      '#3fb37f',
      '#ec5e1a',
    ]);
    expect(light('--nothing', '#123456')).toBe('#123456');
  });
});

describe('handing the file to the browser', () => {
  it('downloads it under its name, from an address that is let go a minute later', async () => {
    const { window } = new JSDOM('<!DOCTYPE html><body></body>');
    let blob: Blob | null = null;
    const made: string[] = [];
    window.URL.createObjectURL = (b: Blob) => {
      blob = b;
      made.push('blob:report');
      return 'blob:report';
    };
    const revoked: string[] = [];
    window.URL.revokeObjectURL = (url: string) => void revoked.push(url);
    const clicked: { href: string; download: string; inPage: boolean }[] = [];
    window.HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      clicked.push({ href: this.getAttribute('href')!, download: this.download, inPage: this.isConnected });
    };
    const later: [() => void, number][] = [];
    window.setTimeout = ((fn: () => void, ms: number) => later.push([fn, ms])) as never;
    saveFile(
      window as unknown as Window & typeof globalThis,
      'chess-insights-hikaru.html',
      '<!DOCTYPE html><p>Hi</p>',
    );
    expect(clicked).toEqual([{ href: 'blob:report', download: 'chess-insights-hikaru.html', inPage: true }]);
    expect(window.document.querySelector('a')).toBeNull();
    expect(blob!.type).toBe('text/html;charset=utf-8');
    expect(await blob!.text()).toBe('<!DOCTYPE html><p>Hi</p>');
    expect(later.map(([, ms]) => ms)).toEqual([60 * 1000]);
    expect(revoked).toEqual([]);
    later[0][0]();
    expect(revoked).toEqual(['blob:report']);
  });
});

describe('a canvas as a PNG', () => {
  const win = () => new JSDOM('').window as unknown as Window & typeof globalThis;

  it('is read from its blob, or from toDataURL where there is no toBlob', async () => {
    const w = win();
    const canvas = w.document.createElement('canvas');
    canvas.toBlob = (done: BlobCallback) => done(new w.Blob(['png'], { type: 'image/png' }));
    expect(await pngOf(canvas, w)).toBe('data:image/png;base64,cG5n');
    // A browser without toBlob (Safari before 11): the canvas has none of its own.
    const old = w.document.createElement('canvas');
    Object.defineProperty(old, 'toBlob', { value: undefined });
    old.toDataURL = () => LIGHT;
    expect(await pngOf(old, w)).toBe(LIGHT);
  });

  it('fails, with words, when the browser makes no picture', async () => {
    const w = win();
    const canvas = w.document.createElement('canvas');
    canvas.toBlob = (done: BlobCallback) => done(null);
    await expect(pngOf(canvas, w)).rejects.toThrow('The browser could not draw the picture.');
  });
});
