// What the page does when its size changes (src/ui/resize.ts): done in the frame after the change,
// never in the observer's own callback, and once a frame however many changes it had.

import { describe, expect, it } from 'vitest';
import { onResize, type ResizeWindow } from '../../../src/ui/resize.ts';

/** A window whose observer and frames the test runs by hand. */
function fakeWindow() {
  const observed: Element[] = [];
  const callbacks: (() => void)[] = [];
  let frames: (() => void)[] = [];
  const body = { tagName: 'BODY' } as unknown as Element;
  const win: ResizeWindow = {
    document: { body },
    ResizeObserver: class {
      constructor(cb: () => void) {
        callbacks.push(cb);
      }
      observe(el: Element) {
        observed.push(el);
      }
    },
    requestAnimationFrame: (cb) => frames.push(cb),
  };
  return {
    win,
    body,
    observed,
    /** The body changed size: the observer's callback runs. */
    change: () => callbacks.forEach((cb) => cb()),
    /** The next frame. */
    frame: () => {
      const run = frames;
      frames = [];
      run.forEach((cb) => cb());
    },
    waiting: () => frames.length,
  };
}

describe('what the page does when its size changes', () => {
  it('watches the body, and does nothing in the observer’s own callback', () => {
    const w = fakeWindow();
    let calls = 0;
    onResize(w.win, () => calls++);
    expect(w.observed).toEqual([w.body]);
    w.change();
    expect(calls).toBe(0);
    w.frame();
    expect(calls).toBe(1);
  });

  it('does it once a frame, however many changes the frame had, and again after the next', () => {
    const w = fakeWindow();
    let calls = 0;
    onResize(w.win, () => calls++);
    w.change();
    w.change();
    w.change();
    expect(w.waiting()).toBe(1);
    w.frame();
    expect(calls).toBe(1);
    w.frame();
    expect(calls).toBe(1);
    w.change();
    w.frame();
    expect(calls).toBe(2);
  });

  it('asks for the next frame again when the work itself changes the size', () => {
    const w = fakeWindow();
    let calls = 0;
    onResize(w.win, () => {
      calls++;
      // Drawing a chart at the new width can change the page's height.
      if (calls === 1) w.change();
    });
    w.change();
    w.frame();
    expect(calls).toBe(1);
    expect(w.waiting()).toBe(1);
    w.frame();
    expect(calls).toBe(2);
  });
});
