// What the page does when its size changes: the rating chart and the career section are drawn
// again at the width of their boxes.
//
// The work is done in the frame after the change, and never in the observer's own callback. Work
// done there that changes the page's height is a change the browser cannot tell the observer about
// in the same frame, and WebKit reports it as an error that nothing catches ("ResizeObserver loop
// completed with undelivered notifications"). It did so once in CI, on the page drawn by the new
// look of 21 December 2026.

/** What `onResize` needs of a window. */
export interface ResizeWindow {
  document: { body: Element };
  ResizeObserver: new (cb: () => void) => { observe: (el: Element) => void };
  requestAnimationFrame: (cb: () => void) => unknown;
}

/** Call `fn` in the frame after the page's body changes size: once a frame, however many changes it had. */
export function onResize(win: ResizeWindow, fn: () => void): void {
  let asked = false;
  new win.ResizeObserver(() => {
    if (asked) return;
    asked = true;
    win.requestAnimationFrame(() => {
      asked = false;
      fn();
    });
  }).observe(win.document.body);
}
