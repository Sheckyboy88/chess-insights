// A copy of the report to keep: one HTML file, made in the browser from the report as the page
// shows it, which the visitor downloads. It holds the report's top, the career section with
// whatever of it is open, the cards, and the footer's notes, with the page's stylesheet and the
// picture of every game as two images, one for a light setting and one for dark. It runs no
// script and asks nothing of any machine (its own content security policy says so), so it opens
// in any browser, offline, without this site, chess.com or Lichess, for as long as the visitor
// keeps it. Nothing is sent anywhere: the file goes from the page to the browser's downloads.
//
// The career section writes the button and calls this (career.ts). Everyone can download what
// their report shows. A buyer's copy holds the part they paid for, which is how a payment is
// delivered on the day it is made (src/config/payments.ts).

import { SITE_NAME } from '../../config/site.ts';
import { MON } from '../../core/format.ts';
import { esc } from '../esc.ts';

/** The button that downloads the report, with a line that says what the file is and one for how it went. */
export const keepHtml = (words: string, busy: boolean): string =>
  `<p class="cr-keep" id="cr-keep"><button class="btn" type="button" id="cr-dl"${busy ? ' aria-disabled="true"' : ''}>Download this report</button> <span>One file with all of this report as it is now. It opens in any browser, without this site.</span> <span class="cr-keep-msg" id="cr-keep-msg" role="status">${esc(words)}</span></p>`;

/** The picture of every game, as the file shows it: one image for a light setting, one for dark. */
export interface Pictures {
  light: string;
  dark: string;
  alt: string;
  width: number;
  height: number;
}

/** A rule of a stylesheet, as much of it as the file reads. */
type Rule = CSSRule & {
  selectorText?: string;
  style?: CSSStyleDeclaration;
  media?: MediaList;
  cssRules?: CSSRuleList;
};

/** Every rule of a document's stylesheets, top-level ones in order, or none for a sheet that cannot be read. */
function rulesOf(doc: Document): Rule[] {
  const out: Rule[] = [];
  for (const sheet of Array.from(doc.styleSheets)) {
    try {
      out.push(...(Array.from(sheet.cssRules) as Rule[]));
    } catch {
      // A sheet from another origin, which the page does not have: nothing to read.
    }
  }
  return out;
}

/**
 * The colours the stylesheets give `:root` and the career section, in a light setting or in dark,
 * as `var(--name)` would read them there. The picture is drawn in each, for the file's two images.
 */
export function palette(doc: Document, dark: boolean): (name: string, fallback: string) => string {
  const vars = new Map<string, string>();
  const take = (rules: readonly Rule[], inDark: boolean): void => {
    for (const r of rules) {
      if (r.style && (r.selectorText === ':root' || r.selectorText === '.career')) {
        if (inDark && !dark) continue;
        for (const n of Array.from(r.style))
          if (n.startsWith('--')) vars.set(n, r.style.getPropertyValue(n).trim());
      } else if (r.cssRules && r.media && /prefers-color-scheme:\s*dark/.test(r.media.mediaText))
        take(Array.from(r.cssRules), true);
    }
  };
  take(rulesOf(doc), false);
  return (name, fallback) => vars.get(name) || fallback;
}

/**
 * The page's stylesheets as one, less the fonts, which stay with the site: the file falls back to
 * the system's. A stylesheet written in the page, as the career section's is, goes in as written,
 * less its comments, with the fallbacks an older browser reads, which the browser that saves the
 * file drops from its own reading of it. The comments go first, so that one naming a font or an
 * import takes nothing after it with it. One the page links to can be had only as the browser read it.
 */
function styles(doc: Document): string {
  const out: string[] = [];
  for (const sheet of Array.from(doc.styleSheets)) {
    const node = sheet.ownerNode;
    if (node?.nodeName === 'STYLE') {
      out.push(
        (node.textContent ?? '')
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .replace(/@font-face\s*\{[^}]*\}/gi, '')
          .replace(/@import[^;]*;/gi, ''),
      );
      continue;
    }
    let rules: Rule[] = [];
    try {
      rules = Array.from(sheet.cssRules);
    } catch {
      // A sheet from another origin, which the page does not have: nothing to read.
    }
    out.push(
      rules
        .filter((r) => !/^@(font-face|import)\b/i.test(r.cssText))
        .map((r) => r.cssText)
        .join('\n'),
    );
  }
  return out.join('\n');
}

/** What the filters are set to, in a few words: "Blitz · All time controls · Last 12 months · Rated only". */
function shown(doc: Document): string {
  const chip = doc.querySelector('#filters [aria-checked="true"]');
  const kind = chip?.firstChild?.textContent?.trim() || 'All';
  const option = (id: string): string => {
    const s = doc.getElementById(id) as HTMLSelectElement | null;
    return (s && s.options[s.selectedIndex]?.textContent?.trim()) || 'All';
  };
  const tc = option('f-tc').replace(/\s*\([\d,]+\)$/, '');
  const rated = (doc.getElementById('f-rated') as HTMLInputElement | null)?.checked;
  return [
    kind === 'All' ? 'All games' : kind,
    tc === 'All' ? 'All time controls' : tc,
    option('f-per') === 'All' ? 'All time' : option('f-per'),
    rated ? 'Rated only' : 'Rated and unrated',
  ].join(' · ');
}

/** Roles of controls that the file has none of. */
const CONTROL_ROLES =
  /^(application|button|radio|radiogroup|status|progressbar|switch|tab|tablist|tabpanel)$/;

/** A PNG's data address, or nothing: only such an image goes into the file. */
const png = (url: string): string => (/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(url) ? url : '');

/**
 * Take out of a copy of the report everything that needs the page: controls, the lock, what is
 * hidden, and what is said of this browser, which keeps nothing of a file.
 */
function clean(root: Element, pictures: Pictures | null): void {
  const all = (sel: string): Element[] => Array.from(root.querySelectorAll(sel));
  // The sample's note ends by asking for a username above, where the file has no box.
  for (const note of all('#sample-note')) {
    const t = note.lastChild;
    if (t?.nodeType === 3)
      t.textContent = (t.textContent ?? '').replace(/\s*Enter .+ above to see your own\.$/, '');
  }
  // The picture of every game, as its two images, or nothing where there is no picture.
  for (const box of all('#cr-pic-box'))
    box.outerHTML =
      pictures && png(pictures.light) && png(pictures.dark)
        ? `<div class="cr-pic-box"><picture><source media="(prefers-color-scheme: dark)" srcset="${png(pictures.dark)}"><img src="${png(pictures.light)}" alt="${esc(pictures.alt)}" width="${pictures.width}" height="${pictures.height}"></picture></div>`
        : '';
  // An engine check that was not run says nothing in a file that cannot run it.
  for (const card of all('#c-eng')) if (!card.querySelector('.eng-games')) card.remove();
  // The player's picture is chess.com's, and the file asks nothing of anyone: their initial instead.
  for (const img of all('img'))
    if (!png(img.getAttribute('src') ?? ''))
      img.outerHTML = `<div class="ph" aria-hidden="true">${esc(whose(root).charAt(0).toUpperCase())}</div>`;
  for (const el of all(
    '[hidden], script, canvas, button, select, input, textarea, form, label, #add, #filters, #who .acts, #not-kept, .cr-keep, .cr-kept, .cr-preview, .cr-locked, #cr-tip, #cr-hl, #cr-say',
  ))
    el.remove();
  // A band's name in the river is shown where it fits at the page's width and in its font, which
  // a file opened elsewhere may not have: the legend above the river names the bands.
  for (const el of all('.cr-in')) el.remove();
  for (const el of all('*')) {
    for (const a of Array.from(el.attributes)) {
      const n = a.name;
      if (
        n === 'tabindex' ||
        /^on/i.test(n) ||
        (n === 'role' && CONTROL_ROLES.test(a.value)) ||
        (/^aria-/.test(n) && !/^aria-(hidden|label|labelledby|describedby)$/.test(n))
      )
        el.removeAttribute(n);
    }
    // Links out stay links, sending no referrer; a link within the site has nowhere to go from a file.
    if (el.localName === 'a') {
      const href = el.getAttribute('href') ?? '';
      if (/^(https:|mailto:)/i.test(href)) el.setAttribute('rel', 'noopener noreferrer');
      else el.replaceWith(...Array.from(el.childNodes));
    }
  }
  // Paragraphs left empty by the controls taken out of them.
  for (const p of all('p')) if (!p.children.length && !p.textContent?.trim()) p.remove();
}

/** "2026-12-21": the day, in the visitor's calendar, for the file's name. */
const isoDay = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Letters and digits, less their accents, the rest a dash: what a file's name is made of. */
const slug = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/, '');

/** Who the report is of: its top's heading, without a title such as GM. */
function whose(root: ParentNode): string {
  const h = root.querySelector('#who h2')?.cloneNode(true) as Element | undefined;
  h?.querySelector('.tt')?.remove();
  return h?.textContent?.trim() || 'Report';
}

/**
 * The report on the page as one file: its name ("one-long-game-hikaru-2026-12-21.html") and its
 * HTML. `now` is when it is saved, by the visitor's clock. `pictures` are the images of the career
 * picture, or null when there is none to draw.
 */
export function reportFile(
  doc: Document,
  now: Date,
  pictures: Pictures | null,
): { name: string; html: string } {
  const report = doc.getElementById('report');
  if (!report) throw new Error('There is no report on the page.');
  const copy = report.cloneNode(true) as Element;
  copy.removeAttribute('hidden');
  clean(copy, pictures);
  const footer = doc.querySelector('footer')?.cloneNode(true) as Element | undefined;
  if (footer) clean(footer, null);
  const who = whose(doc);
  const h = now.getHours();
  const when = `${MON[now.getMonth()]} ${now.getDate()}, ${now.getFullYear()} at ${h % 12 || 12}:${String(now.getMinutes()).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
  const css = `${styles(doc)}\nhtml{-webkit-text-size-adjust:100%}.keep-top{padding:14px 0;background:var(--zone);border-bottom:1px solid var(--line);color:var(--mute);font-size:14px}.keep-top p{margin:4px 0}.keep-top b{color:var(--ink)}.cr-pic-box img{display:block;max-width:100%;height:auto}`;
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="referrer" content="no-referrer">
<title>${esc(`${SITE_NAME}: ${who}, ${when}`)}</title>
<style>
${css.replace(/<\/style/gi, '<\\/style')}
</style>
</head>
<body>
<header class="keep-top"><div class="wrap"><p><b>${esc(SITE_NAME)}</b> · A copy of this report, saved on ${esc(when)}. It holds the games as they were then. Everything is in this file, so it opens without a connection.</p><p>Shown: ${esc(shown(doc))}.</p></div></header>
<main class="wrap">${copy.outerHTML}</main>
${footer ? footer.outerHTML : ''}
</body>
</html>
`;
  return { name: `${slug(SITE_NAME) || 'report'}-${slug(who) || 'report'}-${isoDay(now)}.html`, html };
}

/** Hand the file to the browser to save, as a download. */
export function saveFile(win: Window & typeof globalThis, name: string, html: string): void {
  const url = win.URL.createObjectURL(new win.Blob([html], { type: 'text/html;charset=utf-8' }));
  const a = win.document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  a.hidden = true;
  win.document.body.appendChild(a);
  a.click();
  a.remove();
  // Freed once the browser has had time to read it.
  win.setTimeout(() => win.URL.revokeObjectURL(url), 60 * 1000);
}

/** A canvas as a PNG's data address, made off the page's thread where the browser can. */
export function pngOf(canvas: HTMLCanvasElement, win: Window & typeof globalThis): Promise<string> {
  return new Promise((done, failed) => {
    if (!canvas.toBlob) return done(canvas.toDataURL('image/png'));
    canvas.toBlob((blob) => {
      if (!blob) return failed(new Error('The browser could not draw the picture.'));
      const r = new win.FileReader();
      r.onload = () => done(typeof r.result === 'string' ? r.result : '');
      r.onerror = () => failed(r.error ?? new Error('The browser could not read the picture.'));
      r.readAsDataURL(blob);
    }, 'image/png');
  });
}
