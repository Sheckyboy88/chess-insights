// Which API a page is built to talk to.

import { describe, expect, it } from 'vitest';
import { apiBase, MOCK_API } from '../../../tools/dev-api.ts';

describe('the API a page is built to ask', () => {
  it('is the stand-in on this machine, in development', () => {
    expect(apiBase('serve', undefined)).toBe(MOCK_API);
    expect(MOCK_API).toBe('/mock-api/pub');
  });

  it('is chess.com in development only when LIVE_API is exactly "1"', () => {
    expect(apiBase('serve', '1')).toBe('');
  });

  it.each([[''], ['0'], ['false'], ['true'], ['yes'], ['on'], ['2'], [' 1'], ['1 '], ['01']])(
    'stays the stand-in when LIVE_API is "%s"',
    (value) => {
      expect(apiBase('serve', value)).toBe(MOCK_API);
    },
  );

  it.each([[undefined], [''], ['0'], ['1']])('is chess.com in a build, whatever LIVE_API is: %s', (value) => {
    expect(apiBase('build', value)).toBe('');
  });
});
