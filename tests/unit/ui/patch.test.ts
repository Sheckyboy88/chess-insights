// Writing a part of the report again, keeping what is still there (src/ui/patch.ts): the part
// ends exactly as if it had been written afresh, an element that is still there is the same
// element, one whose name has changed is replaced, and a part written from nothing goes in a
// piece at a time, in order.

import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { makeRng, type Rng } from '../../../src/fixtures/prng.ts';
import { more, named, nameOf, patch, type Rest } from '../../../src/ui/patch.ts';

const { document } = new JSDOM('<!doctype html><body></body>').window;

/** A part holding `markup`, written as the page used to write it. */
function part(markup: string): HTMLElement {
  const box = document.createElement('div');
  box.innerHTML = markup;
  return box;
}

/** What `markup` is once written afresh: the part as a browser serialises it. */
const fresh = (markup: string): string => part(markup).innerHTML;

/** That two lists hold the very same elements, in order. toEqual would take look-alikes. */
function sameElements(actual: Element[], expected: Element[]): void {
  expect(actual).toHaveLength(expected.length);
  actual.forEach((el, i) => expect(el).toBe(expected[i]));
}

/** Lay `markup` over `box`, with room for everything. */
const over = (box: HTMLElement, markup: string): void => {
  expect(patch(box, markup, Infinity)).toEqual([]);
};

describe('a part written again over itself', () => {
  it('ends as the markup written afresh would, keeping each element that is still there', () => {
    const box = part(
      '<div class="lead"><h2 id="headline">Findings come once every game is in.</h2><p>3 games</p></div>',
    );
    const h2 = box.querySelector('h2')!;
    const p = box.querySelector('p')!;
    const markup = '<div class="lead"><h2 id="headline">You score 52%.</h2><p>4 games</p></div>';
    over(box, markup);
    expect(box.innerHTML).toBe(fresh(markup));
    expect(box.querySelector('h2')).toBe(h2);
    expect(box.querySelector('p')).toBe(p);
  });

  it('changes an attribute in place, and keeps the order a fresh element would have', () => {
    const box = part(
      '<button type="button" role="radio" data-cls="blitz" aria-checked="false">Blitz<span>3</span></button>',
    );
    const chip = box.firstElementChild!;
    const markup =
      '<button type="button" role="radio" data-cls="blitz" aria-checked="true">Blitz<span>4</span></button>';
    over(box, markup);
    expect(box.firstElementChild).toBe(chip);
    expect(box.innerHTML).toBe(fresh(markup));
    // An attribute that comes or goes is put back in the order the markup gives.
    over(box, '<button data-cls="blitz" class="on" type="button">Blitz</button>');
    expect(box.firstElementChild).toBe(chip);
    expect(box.innerHTML).toBe(fresh('<button data-cls="blitz" class="on" type="button">Blitz</button>'));
  });

  it('replaces an element whose name has changed, and never makes one account’s "Remove" another’s', () => {
    const box = part(
      '<ul><li>anna <button class="drop" data-drop="chess.com:anna">Remove</button></li><li>ben <button class="drop" data-drop="chess.com:ben">Remove</button></li></ul>',
    );
    const ben = box.querySelector('[data-drop="chess.com:ben"]')!;
    const anna = box.querySelector('[data-drop="chess.com:anna"]')!;
    const markup =
      '<ul><li>ben <button class="drop" data-drop="chess.com:ben">Remove</button></li><li>cleo <button class="drop" data-drop="chess.com:cleo">Remove</button></li></ul>';
    over(box, markup);
    expect(box.innerHTML).toBe(fresh(markup));
    // The item that holds ben's "Remove" is kept, with the button, and anna's is gone with hers.
    expect(box.querySelector('[data-drop="chess.com:ben"]')).toBe(ben);
    expect(box.querySelector('li')).toBe(ben.parentNode);
    expect(anna.isConnected).toBe(false);
    expect([...box.querySelectorAll('button')].map((b) => b.getAttribute('data-drop'))).toEqual([
      'chess.com:ben',
      'chess.com:cleo',
    ]);
  });

  it('knows an element with no name by the named elements it holds, and keeps one with none where it is', () => {
    const box = part('<div>3 games</div><div><button id="copy">Copy</button></div>');
    const [line, acts] = [...box.children];
    // The line is gone. The box of buttons is not made from it: the box that holds the button is.
    const markup = '<div><button id="copy">Copy</button><button id="add-open">Add</button></div>';
    over(box, markup);
    expect(box.innerHTML).toBe(fresh(markup));
    expect(box.firstElementChild).toBe(acts);
    expect(line.isConnected).toBe(false);
    // Two paragraphs that hold nothing named are one paragraph, written again.
    const box2 = part('<p>3 games</p>');
    const q = box2.firstElementChild;
    over(box2, '<p>4 games</p>');
    expect(box2.firstElementChild).toBe(q);
  });

  it('keeps the elements around one that comes in or goes', () => {
    const box = part('<div class="lead">a</div><div class="grid">b</div>');
    const [lead, grid] = [...box.children];
    over(box, '<div class="lead">a</div><p class="warn">note</p><div class="grid">b</div>');
    expect(box.children[0]).toBe(lead);
    expect(box.children[2]).toBe(grid);
    over(box, '<div class="lead">a</div><div class="grid">b</div>');
    sameElements([...box.children], [lead, grid]);
    over(box, '<div class="grid">b</div>');
    sameElements([...box.children], [grid]);
  });

  it('keeps a list, and has it show the choice its markup marks, whatever was chosen in it', () => {
    const box = part(
      '<select id="f-tc"><option value="all">All</option><option value="300">5 min (3)</option></select>',
    );
    const select = box.querySelector('select')!;
    select.value = '300';
    over(
      box,
      '<select id="f-tc"><option value="all">All</option><option value="300">5 min (4)</option></select>',
    );
    expect(box.querySelector('select')).toBe(select);
    expect(select.value).toBe('all');
    const markup =
      '<select id="f-tc"><option value="all">All</option><option value="600">10 min (1)</option><option value="300" selected="">5 min (5)</option></select>';
    over(box, markup);
    expect(box.querySelector('select')).toBe(select);
    expect(select.value).toBe('300');
    expect(box.innerHTML).toBe(fresh(markup));
  });

  it('has a box show the tick its markup gives', () => {
    const box = part('<input type="checkbox" id="f-rated">');
    const tick = box.querySelector('input')!;
    tick.checked = true;
    over(box, '<input type="checkbox" id="f-rated">');
    expect(tick.checked).toBe(false);
    over(box, '<input type="checkbox" id="f-rated" checked="">');
    expect(box.querySelector('input')).toBe(tick);
    expect(tick.checked).toBe(true);
  });

  it('keeps the tabindex the page gave a heading so that the keyboard can rest on it', () => {
    const box = part('<h2 id="headline">Findings come once every game is in.</h2>');
    box.querySelector('h2')!.setAttribute('tabindex', '-1');
    over(box, '<h2 id="headline">You score 52%.</h2>');
    expect(box.innerHTML).toBe('<h2 id="headline" tabindex="-1">You score 52%.</h2>');
  });

  it('brings a part larger than a piece up to date a piece at a time, from the top, keeping every element', () => {
    const rows = (v: string): string =>
      Array.from({ length: 40 }, (_, i) => `<tr id="r${i}"><td>${v}</td><td>${i}</td></tr>`).join('');
    const box = part(`<table><tbody>${rows('3 games')}</tbody></table>`);
    const kept = [...box.querySelectorAll('tr')];
    const markup = `<table><tbody>${rows('4 games')}</tbody></table>`;
    // Which rows are up to date: always the first ones, more of them after each piece.
    const done = (): number => {
      const now = kept.map((tr) => tr.firstElementChild!.textContent === '4 games');
      const n = now.includes(false) ? now.indexOf(false) : now.length;
      expect(now.slice(n).every((x) => !x)).toBe(true);
      return n;
    };
    let rest = patch(box, markup, 30);
    const counts = [done()];
    while (rest.length) {
      rest = more(rest, 30);
      counts.push(done());
    }
    expect(counts.length).toBeGreaterThanOrEqual(4);
    expect(counts[0]).toBeGreaterThan(0);
    for (let i = 1; i < counts.length; i++) expect(counts[i]).toBeGreaterThan(counts[i - 1]);
    expect(counts[counts.length - 1]).toBe(40);
    expect(box.innerHTML).toBe(fresh(markup));
    sameElements([...box.querySelectorAll('tr')], kept);
  });

  it('knows the items of a list by what they hold in a later piece too', () => {
    const items = (names: string[]): string =>
      `<ul>${names.map((n) => `<li>${n} <button class="drop" data-drop="${n}">Remove</button></li>`).join('')}</ul>`;
    const names = Array.from({ length: 12 }, (_, i) => `player${i}`);
    const filler = (v: string): string => `<p>${v}</p>`.repeat(6);
    const box = part(filler('3 games') + items(names));
    const buttons = [...box.querySelectorAll('button')];
    // The list waits for a later piece, and the first account in it has gone.
    const markup = filler('4 games') + items(names.slice(1));
    let rest = patch(box, markup, 4);
    expect(box.querySelectorAll('button')).toHaveLength(12);
    while (rest.length) rest = more(rest, 4);
    expect(box.innerHTML).toBe(fresh(markup));
    sameElements([...box.querySelectorAll('button')], buttons.slice(1));
  });

  it('writes a chart’s drawing away when its markup has none, as a fresh write would', () => {
    const box = part('<div id="rchart"><svg role="img" aria-label="blitz rating by month"></svg></div>');
    const svg = box.querySelector('svg')!;
    svg.setAttribute('viewBox', '0 0 600 220');
    svg.innerHTML = '<path d="M0 0L10 10"></path>';
    const markup = '<div id="rchart"><svg role="img" aria-label="rapid rating by month"></svg></div>';
    over(box, markup);
    expect(box.querySelector('svg')).toBe(svg);
    expect(box.innerHTML).toBe(fresh(markup));
  });

  it('ends as the markup written afresh would, from any part to any other (2,000 pairs from a seed)', () => {
    const rng = makeRng('patch');
    for (let i = 0; i < 2000; i++) {
      const before = tree(rng, 3);
      const after = rng.chance(0.3) ? mutate(rng, before) : tree(rng, 3);
      const box = part(before);
      // Room for a few elements now, and the rest in pieces, as the page puts a large part in place.
      let rest: Rest = patch(box, after, rng.int(8));
      for (let n = 0; rest.length; n++) {
        expect(n).toBeLessThan(1000);
        rest = more(rest, 1 + rng.int(8));
      }
      expect(box.innerHTML, `${before}\n->\n${after}`).toBe(fresh(after));
    }
  });
});

describe('a part written from nothing', () => {
  /** A report body: a lead, and a grid of eight cards of 20 elements each. */
  const card = (i: number): string =>
    `<div class="card" id="c-${i}"><h3>Card ${i}</h3><table>${'<tr><td>a</td><td class="num">1</td></tr>'.repeat(6)}</table></div>`;
  const body = `<div class="lead"><h2 id="headline">Findings</h2></div><div class="grid">${[1, 2, 3, 4, 5, 6, 7, 8].map(card).join('')}</div>`;

  it('puts in the elements that fit now, the rest a piece at a time in order, and ends whole', () => {
    const box = part('');
    let rest = patch(box, body, 50);
    const counts = [box.getElementsByTagName('*').length];
    for (; rest.length;) {
      rest = more(rest, 50);
      counts.push(box.getElementsByTagName('*').length);
    }
    // A lead of 2 elements, the grid, and 8 cards of 22 (the browser puts a tbody in each table):
    // 179 elements, in four pieces of no more than 50. A card that does not fit in what is left of
    // a piece waits whole for the next.
    expect(counts).toEqual([47, 91, 135, 179]);
    expect(box.innerHTML).toBe(fresh(body));
  });

  it('splits only what is larger than a piece, and splits it at the top', () => {
    const big = `<div class="card" id="c-open"><h3>Openings</h3><table>${'<tr><td>a</td><td class="num">1</td></tr>'.repeat(30)}</table></div>`;
    const box = part('');
    let rest = patch(box, big, 50);
    // The card and its heading go in, and its table with as many rows as there is room for.
    expect(box.querySelectorAll('tr').length).toBe(15);
    for (; rest.length;) rest = more(rest, 50);
    expect(box.innerHTML).toBe(fresh(big));
  });

  it('puts the first cards in before the later ones, so the top of the report comes first', () => {
    const box = part('');
    patch(box, body, 50);
    expect([...box.querySelectorAll('.card')].map((c) => c.id)).toEqual(['c-1', 'c-2']);
    expect(box.querySelector('#headline')).not.toBeNull();
  });

  it('never puts a list in without all its options, even one larger than a piece', () => {
    const box = part('');
    const list = `<select id="f-per">${Array.from({ length: 30 }, (_, i) => `<option value="${i}">${i}</option>`).join('')}</select>`;
    const rest = patch(box, `<p>a</p><p>b</p>${list}`, 2);
    expect(box.innerHTML).toBe('<p>a</p><p>b</p>');
    expect(more(rest, 1)).toEqual([]);
    expect(box.querySelectorAll('option')).toHaveLength(30);
  });

  it('brings a list in the page up to date whole, its options with its choice, even when the piece is full', () => {
    const box = part(
      '<ol><li>a</li></ol><select id="f-tc"><option value="all">All</option><option value="300" selected="">5 min</option></select>',
    );
    const list = box.querySelector('select')!;
    const markup = `<ol>${'<li>a</li>'.repeat(10)}</ol><select id="f-tc"><option value="all">All</option><option value="300">5 min</option><option value="600" selected="">10 min</option></select>`;
    // Each piece leaves the list with the options and the choice of one markup or the other.
    const seen = (): string => `${list.options.length} ${list.value}`;
    let rest = patch(box, markup, 3);
    const states = [seen()];
    while (rest.length) {
      rest = more(rest, 3);
      states.push(seen());
    }
    expect(states.length).toBeGreaterThan(2);
    for (const s of states) expect(['2 300', '3 600']).toContain(s);
    expect(states[states.length - 1]).toBe('3 600');
    expect(box.querySelector('select')).toBe(list);
    expect(box.innerHTML).toBe(fresh(markup));
  });
});

describe('the name of an element', () => {
  it('is its id, or what it filters by, the account it removes, the address it links to', () => {
    const box = part(
      '<button id="copy">Copy</button><button data-cls="blitz">Blitz</button><button class="drop" data-drop="lichess:ben">Remove</button><a href="https://lichess.org/abc">Open game</a><p>no name</p>',
    );
    const names = [...box.children].map(nameOf);
    expect(names).toEqual([
      ['id', 'copy'],
      ['data-cls', 'blitz'],
      ['data-drop', 'lichess:ben'],
      ['href', 'https://lichess.org/abc'],
      null,
    ]);
    for (const [i, n] of names.entries()) if (n) expect(named(box, n)).toBe(box.children[i]);
    expect(named(box, ['data-drop', 'lichess:anna'])).toBeNull();
  });
});

// ---------- parts made from a seed ----------

const TAGS = ['div', 'p', 'span', 'button', 'ul', 'li', 'h2', 'b'];
const CLASSES = ['card', 'lead', 'grid', 'num', ''];

function attrs(rng: Rng, tag: string): string {
  const out: string[] = [];
  if (rng.chance(0.3)) out.push(`id="x${rng.int(4)}"`);
  if (rng.chance(0.4)) {
    const c = rng.pick(CLASSES);
    if (c) out.push(`class="${c}"`);
  }
  if (tag === 'button' && rng.chance(0.5))
    out.push(`data-drop="chess.com:${rng.pick(['anna', 'ben', 'cleo'])}"`);
  if (tag === 'button' && rng.chance(0.3)) out.push(`data-cls="${rng.pick(['all', 'blitz'])}"`);
  if (rng.chance(0.2)) out.push(`style="width:${rng.int(100)}%"`);
  if (rng.chance(0.2)) out.push(`aria-label="${rng.pick(['a', 'b'])}"`);
  // The markup's own order, which a part laid over must end with.
  return out.length ? ' ' + (rng.chance(0.5) ? out : out.reverse()).join(' ') : '';
}

function tree(rng: Rng, depth: number): string {
  let s = '';
  const n = rng.int(5);
  for (let i = 0; i < n; i++) {
    if (depth === 0 || rng.chance(0.3)) s += rng.pick(['3 games', ' ', 'Remove', '52%', '\n      ']);
    else {
      const tag = rng.pick(TAGS);
      s += `<${tag}${attrs(rng, tag)}>${tree(rng, depth - 1)}</${tag}>`;
    }
  }
  return s;
}

/** A part a little changed from `markup`: a few of its numbers, a word, an element more or less. */
function mutate(rng: Rng, markup: string): string {
  let s = markup.replace(/\d+/g, (d) => (rng.chance(0.3) ? String(Number(d) + 1) : d));
  if (rng.chance(0.3)) s = s.replace('Remove', 'Take out');
  if (rng.chance(0.3)) s = `<p class="warn">note</p>${s}`;
  if (rng.chance(0.3)) s = s.replace(/<p[^>]*>.*?<\/p>/, '');
  return s;
}
