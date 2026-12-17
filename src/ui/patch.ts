// Writing a part of the report again, keeping what is still there.
//
// The worker writes each part of the report as markup, and writes it again every two seconds
// while games arrive. Written over the old with innerHTML, every element would be new each time:
// the browser would work out the style and the layout of the whole part again, which on a phone
// is a tenth of a second for a large report, and a control the visitor is using would be replaced
// under them. An open list would close, and a choice made in it would be made on an element that
// is no longer in the page, so nothing would hear it.
//
// So the new markup is laid over the part as it is. An element that is still there is kept, and
// only what changed in it is changed. An element is the same element when it has the same tag and
// the same name: its id, the kind of game it filters by, the account it removes, the address it
// links to, the value it offers. One whose name has changed is replaced, never changed into the
// other, so that a button cannot come to do another button's job under the keyboard. An element
// with no name, such as an item of a list, is known by the named elements it holds: the item that
// holds one account's "Remove" is never made into the item of another account.
//
// A large part is written in pieces: `budget` elements now, and the rest handed back, in order,
// for `more` to write later. A part written from nothing, such as the first report of a lookup,
// is put in place a piece at a time, and so is one written again: an element that is still there
// is brought up to date in its turn. The browser then lays out one piece at a time.

/**
 * What is still to be written, in order: a node to put at the end of an element (`to`), or an
 * element in the page to bring up to date with a node of the new markup (`like`).
 */
export type Rest = ({ node: Node; to: Node } | { node: Node; like: Node })[];

/** The attributes that name an element. Two elements that differ in one are two elements. */
const NAMES = ['id', 'data-cls', 'data-drop', 'href', 'value'];

/** The names that say what an element with no name of its own holds: a control, or a part of the report. */
const KEYS = ['id', 'data-cls', 'data-drop'];

/** What the page itself gives an element after it is written: a tabindex, so that a heading can take the keyboard. */
const OWN = 'tabindex';

interface Work {
  /** How many more elements may be put in the page now. */
  budget: number;
  /** How many a piece holds. An element that fits in one waits for one, so that it goes in whole. */
  piece: number;
  rest: Rest;
  /** For each element, old or new, that holds named elements, their names. */
  holds: Map<Node, Set<string>>;
}

/** Note in `holds` the names of the elements in `root`, against every element that holds them. */
function holdings(root: Element, holds: Map<Node, Set<string>>): void {
  for (const el of root.querySelectorAll('[id],[data-cls],[data-drop]'))
    for (const k of KEYS) {
      const v = el.getAttribute(k);
      if (v === null) continue;
      for (let up = el.parentNode; up && up !== root; up = up.parentNode) {
        let names = holds.get(up);
        if (!names) holds.set(up, (names = new Set()));
        names.add(`${k}=${v}`);
      }
    }
}

/** Whether two elements hold a named element in common, or neither holds one. */
function overlap(a: Set<string> | undefined, b: Set<string> | undefined): boolean {
  if (!a || !b) return !a && !b;
  for (const v of a) if (b.has(v)) return true;
  return false;
}

/** How many elements a node is: itself, and every element in it. */
const size = (n: Node): number =>
  n.nodeType === 1 ? 1 + (n as Element).getElementsByTagName('*').length : 0;

/**
 * Whether two nodes are the same thing: of one kind, with one tag and one name, or, with no name,
 * holding the same named elements.
 */
function same(a: Node, b: Node, work: Work): boolean {
  if (a.nodeType !== b.nodeType || a.nodeName !== b.nodeName) return false;
  if (a.nodeType !== 1) return true;
  let named = false;
  for (const n of NAMES) {
    const v = (a as Element).getAttribute(n);
    if (v !== (b as Element).getAttribute(n)) return false;
    if (v !== null) named = true;
  }
  return named || overlap(work.holds.get(a), work.holds.get(b));
}

/** The same thing in the same role: `same`, and of the same class. For telling an insertion from a change. */
const twin = (a: Node, b: Node, work: Work): boolean =>
  same(a, b, work) &&
  (a.nodeType !== 1 || (a as Element).getAttribute('class') === (b as Element).getAttribute('class'));

/**
 * Put `node` at the end of `parent`: now if it fits in the room left; later, whole, if it fits in
 * a piece of its own; else in pieces, the element empty first and then what it holds.
 */
function add(parent: Node, node: Node, work: Work): void {
  const n = size(node);
  // A list goes in whole: one without all its options would show the wrong choice.
  const whole = node.nodeName === 'SELECT' || !node.firstChild;
  const fits = n <= work.budget;
  const later =
    // Something before it is waiting, so it waits too, in its turn.
    work.rest.length > 0 ||
    (n > 0 && work.budget <= 0) ||
    // A piece of its own will hold it, or it has to go in whole and this piece has begun.
    (!fits && (n <= work.piece || (whole && work.budget < work.piece)));
  if (later) {
    work.rest.push({ node, to: parent });
    return;
  }
  if (fits || whole) {
    parent.appendChild(node);
    work.budget -= n;
    return;
  }
  const kids: Node[] = [];
  for (let k: ChildNode | null = node.firstChild; k; k = k.nextSibling) kids.push(k);
  for (const k of kids) node.removeChild(k);
  parent.appendChild(node);
  work.budget -= 1;
  for (const k of kids) add(node, k, work);
}

/**
 * Put `node` into `parent` in front of `before`, where it belongs, now: whole if it fits in the
 * room left, else empty, with what it holds to follow it as `add` puts things at the end.
 */
function put(parent: Node, node: Node, before: Node | null, work: Work): void {
  const n = size(node);
  if (n <= work.budget || node.nodeName === 'SELECT' || !node.firstChild) {
    parent.insertBefore(node, before);
    work.budget -= n;
    return;
  }
  const kids: Node[] = [];
  for (let k: ChildNode | null = node.firstChild; k; k = k.nextSibling) kids.push(k);
  for (const k of kids) node.removeChild(k);
  parent.insertBefore(node, before);
  work.budget -= 1;
  for (const k of kids) add(node, k, work);
}

/** Make the attributes of `o` those of `n`, in the same order. */
function attributes(o: Element, n: Element): void {
  // By name, which is quicker than reading them as nodes, while they are the same names in order.
  const mine = o.getAttributeNames();
  const own = mine.indexOf(OWN);
  if (own >= 0) mine.splice(own, 1);
  const theirs = n.getAttributeNames();
  let inOrder = mine.length === theirs.length;
  for (let i = 0; inOrder && i < theirs.length; i++) inOrder = mine[i] === theirs[i];
  if (inOrder) {
    for (const k of theirs) {
      const v = n.getAttribute(k)!;
      if (o.getAttribute(k) !== v) o.setAttribute(k, v);
    }
    return;
  }
  for (const a of [...o.attributes]) if (a.name !== OWN) o.removeAttributeNode(a);
  for (const a of n.attributes) {
    if (a.namespaceURI) o.setAttributeNS(a.namespaceURI, a.name, a.value);
    else o.setAttribute(a.name, a.value);
  }
}

/** Which option a list shows, as markup chooses it: the last marked as chosen, or else the first. */
function chosen(select: Element): number {
  const options = select.getElementsByTagName('option');
  let at = 0;
  for (let i = 0; i < options.length; i++) if (options[i].hasAttribute('selected')) at = i;
  return at;
}

/**
 * Bring `o`, which is `same` as `n`, up to date with it: whole if it fits in the room left, else
 * a child at a time, until the room is used up. What comes after waits, in order, for a later
 * piece. A list is brought up to date whole, its options with its choice.
 */
function bring(o: Node, n: Node, work: Work): void {
  const k = size(n);
  if (!k) {
    update(o, n, work);
    return;
  }
  if (work.rest.length > 0 || work.budget <= 0) {
    work.rest.push({ node: o, like: n });
    return;
  }
  if (k <= work.budget || n.nodeName === 'SELECT' || !n.firstChild) {
    // Whole: nothing in it waits.
    const left = work.budget - k;
    work.budget = Infinity;
    update(o, n, work);
    work.budget = left;
    return;
  }
  work.budget -= 1;
  update(o, n, work);
}

/** Make `o`, which is `same` as `n`, hold what `n` holds. */
function update(o: Node, n: Node, work: Work): void {
  if (o.nodeType !== 1) {
    if (o.nodeValue !== n.nodeValue) o.nodeValue = n.nodeValue;
    return;
  }
  const oe = o as Element;
  const ne = n as Element;
  attributes(oe, ne);
  const pick = oe.nodeName === 'SELECT' ? chosen(ne) : -1;
  children(oe, ne, work);
  // What a control holds is not its markup. A list and a box written afresh hold what the markup
  // marks as chosen, and so does one kept.
  if (pick >= 0 && (oe as HTMLSelectElement).selectedIndex !== pick)
    (oe as HTMLSelectElement).selectedIndex = pick;
  if (oe.nodeName === 'INPUT') {
    const box = oe as HTMLInputElement;
    if (box.checked !== ne.hasAttribute('checked')) box.checked = ne.hasAttribute('checked');
  }
}

/** Make the children of `box` those of `from`, keeping each that is still there. `from` is emptied. */
function children(box: Node, from: Node, work: Work): void {
  let o = box.firstChild;
  let n = from.firstChild;
  while (n) {
    const next: ChildNode | null = n.nextSibling;
    if (!o) {
      add(box, n, work);
    } else if (twin(o, n, work)) {
      bring(o, n, work);
      o = o.nextSibling;
    } else if (o.nextSibling && twin(o.nextSibling, n, work)) {
      // `o` has gone from the markup: the next one is this one.
      const gone: ChildNode = o;
      o = o.nextSibling;
      box.removeChild(gone);
      continue;
    } else if (next && twin(o, next, work)) {
      // `n` is new here, and `o` comes after it.
      put(box, n, o, work);
    } else if (same(o, n, work)) {
      bring(o, n, work);
      o = o.nextSibling;
    } else {
      const gone: ChildNode = o;
      o = o.nextSibling;
      box.removeChild(gone);
      put(box, n, o, work);
    }
    n = next;
  }
  while (o) {
    const gone: ChildNode = o;
    o = o.nextSibling;
    box.removeChild(gone);
  }
}

/**
 * Make `box` hold what `markup` holds, keeping every node that is still there. At most `budget`
 * new elements are put at the end of an element now, or `first` when the markup holds more than
 * `budget` elements; what does not fit is given back, in order.
 */
export function patch(box: Element, markup: string, budget: number, first = budget): Rest {
  // Read as the part itself would read it, in a document of its own, where nothing it names is
  // fetched: the player's picture is asked for only if it goes into the page.
  const from = box.ownerDocument.implementation.createHTMLDocument('').createElement(box.localName);
  from.innerHTML = markup;
  const room = from.getElementsByTagName('*').length <= budget ? budget : first;
  const work: Work = { budget: room, piece: budget, rest: [], holds: new Map() };
  holdings(box, work.holds);
  holdings(from, work.holds);
  children(box, from, work);
  return work.rest;
}

/** Write what `patch` gave back: `budget` elements now, and give back what is left. */
export function more(rest: Rest, budget: number): Rest {
  const work: Work = { budget, piece: budget, rest: [], holds: new Map() };
  for (const step of rest) {
    if ('to' in step) add(step.to, step.node, work);
    else {
      holdings(step.node as Element, work.holds);
      holdings(step.like as Element, work.holds);
      bring(step.node, step.like, work);
    }
  }
  return work.rest;
}

/** What names an element, as an attribute and its value, or null when nothing does. */
export function nameOf(el: Element): [string, string] | null {
  for (const n of NAMES) {
    const v = el.getAttribute(n);
    if (v !== null) return [n, v];
  }
  return null;
}

/** The element in `box` that has the name `name`, or null. */
export function named(box: Element, [attr, value]: [string, string]): HTMLElement | null {
  for (const el of box.querySelectorAll<HTMLElement>(`[${attr}]`))
    if (el.getAttribute(attr) === value) return el;
  return null;
}
