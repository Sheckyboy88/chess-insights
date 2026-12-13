// Writing a value out in full, so that two results can be compared and a result can be kept
// in a file. JSON loses what matters here: NaN, Infinity, -0, undefined, holes in arrays,
// Maps and the order of an object's keys. This keeps all of them.

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

/**
 * A copy of the value made only of things JSON can hold, with every value it cannot hold
 * written as a tagged object. Key order is kept as it is: the site's code depends on it
 * in places (ties fall in the order keys were added).
 */
export function canon(v: unknown): Json {
  if (v === null) return null;
  if (v === undefined) return { $: 'undefined' };
  if (typeof v === 'number') {
    if (Number.isNaN(v)) return { $: 'NaN' };
    if (v === Infinity) return { $: 'Infinity' };
    if (v === -Infinity) return { $: '-Infinity' };
    if (Object.is(v, -0)) return { $: '-0' };
    return v;
  }
  if (typeof v === 'string' || typeof v === 'boolean') return v;
  if (typeof v === 'function') return { $: 'function' };
  if (Array.isArray(v)) {
    const out: Json[] = [];
    for (let i = 0; i < v.length; i++) out.push(i in v ? canon(v[i]) : { $: 'hole' });
    return out;
  }
  if (v instanceof Map || Object.prototype.toString.call(v) === '[object Map]')
    return { $: 'Map', entries: [...(v as Map<unknown, unknown>)].map(([k, x]) => [canon(k), canon(x)]) };
  if (v instanceof Set || Object.prototype.toString.call(v) === '[object Set]')
    return { $: 'Set', values: [...(v as Set<unknown>)].map(canon) };
  const out: Record<string, Json> = {};
  for (const k of Object.keys(v)) out[k] = canon((v as Record<string, unknown>)[k]);
  return out;
}

/** The value as one line of text. Two values are the same exactly when their lines are. */
export const line = (v: unknown): string => JSON.stringify(canon(v));

/** The value as text a person can read and a diff can show. */
export const pretty = (v: unknown): string => JSON.stringify(canon(v), null, 1) + '\n';
