// Writing a result out so that a person can read it and a diff can show what moved.

import { canon } from './canon.ts';

type Json = ReturnType<typeof canon>;

/** JSON, with anything longer than a line opened out one level at a time. */
export function show(value: unknown, indent = ''): string {
  const walk = (v: Json, pad: string): string => {
    const flat = JSON.stringify(v);
    if (flat.length <= 104 - pad.length || v === null || typeof v !== 'object') return flat;
    if (Array.isArray(v)) return `[\n${v.map((x) => `${pad}  ${walk(x, pad + '  ')}`).join(',\n')}\n${pad}]`;
    return `{\n${Object.entries(v)
      .map(([k, x]) => `${pad}  ${JSON.stringify(k)}: ${walk(x, pad + '  ')}`)
      .join(',\n')}\n${pad}}`;
  };
  return indent + walk(canon(value), indent);
}
