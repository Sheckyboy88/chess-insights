// A seeded random number generator. The fixtures never call Math.random and never read the
// clock, so the same seed always gives the same games, on any machine.

/** Hash a string to a 32-bit seed (FNV-1a, with an avalanche step). */
export function hashSeed(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

export interface Rng {
  /** A number from 0 up to, but not including, 1. */
  next(): number;
  /** A whole number from 0 up to, but not including, n. */
  int(n: number): number;
  /** A whole number from lo to hi, both included. */
  between(lo: number, hi: number): number;
  /** True with probability p. */
  chance(p: number): boolean;
  /** A draw from the standard normal distribution. */
  normal(): number;
  pick<T>(items: readonly T[]): T;
  /** An index drawn in proportion to the weights. */
  weighted(weights: readonly number[]): number;
  /** An independent generator for one part of the work, so a change there does not shift the rest. */
  fork(label: string): Rng;
}

/** sfc32: small, fast, and good enough to pass the usual statistical tests. */
export function makeRng(seed: string | number): Rng {
  const s = typeof seed === 'number' ? seed >>> 0 : hashSeed(seed);
  let a = 0x9e3779b9;
  let b = 0x243f6a88;
  let c = 0xb7e15162;
  let d = s ^ 0xdeadbeef;
  const step = (): number => {
    a |= 0;
    b |= 0;
    c |= 0;
    d |= 0;
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return t >>> 0;
  };
  for (let i = 0; i < 15; i++) step();
  let spare: number | null = null;
  const rng: Rng = {
    next: () => step() / 4294967296,
    int: (n) => Math.floor(rng.next() * n),
    between: (lo, hi) => lo + rng.int(hi - lo + 1),
    chance: (p) => rng.next() < p,
    normal: () => {
      if (spare !== null) {
        const v = spare;
        spare = null;
        return v;
      }
      let u = 0;
      while (u === 0) u = rng.next();
      const r = Math.sqrt(-2 * Math.log(u));
      const th = 2 * Math.PI * rng.next();
      spare = r * Math.sin(th);
      return r * Math.cos(th);
    },
    pick: (items) => items[rng.int(items.length)],
    weighted: (weights) => {
      let total = 0;
      for (const w of weights) total += w;
      let x = rng.next() * total;
      for (let i = 0; i < weights.length; i++) {
        x -= weights[i];
        if (x < 0) return i;
      }
      return weights.length - 1;
    },
    fork: (label) => makeRng(hashSeed(`${s}:${label}`)),
  };
  return rng;
}
