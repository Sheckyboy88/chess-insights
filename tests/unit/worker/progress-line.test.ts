// The line above the report while games arrive (src/worker/host.ts, `countOf`): it counts the
// games as the report counts them, each game once, and counting them does not put the career's
// games together, which for a long career takes many times longer and is done only to draw the
// report. The module that numbers sittings is watched here, because putting the games together
// always ends with it.

import { describe, expect, it, vi } from 'vitest';
import { sessions } from '../../../src/core/sessions.ts';
import type * as Sessions from '../../../src/core/sessions.ts';
import { like300, onChessCom, open, reports, strips, world } from '../../support/worker-host.ts';

vi.mock('../../../src/core/sessions.ts', async (importOriginal) => {
  const real = await importOriginal<typeof Sessions>();
  return { ...real, sessions: vi.fn(real.sessions) };
});

describe('the line above the report while games arrive', () => {
  it('counts each game once, as the report does, when two accounts of a career hold the same games', async () => {
    // Two names for the same 300 games: every game is in both accounts.
    const w = world({ chessCom: [like300('anna'), like300('ben')], latency: 200 });
    const h = w.host();
    h.send(open(1, [onChessCom('anna'), onChessCom('ben')], w.clock.time));
    await w.clock.runAll();
    const drawn = reports(h.posted);
    const lines = strips(h.posted);
    expect(drawn.at(-1)!.games).toBe(300);
    // Said with the first report, and at the end, the count is the report's.
    expect(lines.filter((s) => s.say).map((s) => s.say)).toEqual([
      `First report: ${drawn[0].games} games so far.`,
      'Report ready: 300 games.',
    ]);
    // Each line counts the games in so far, each once: never more than the 300 there are, never fewer than before.
    const counts = lines.flatMap((s) => {
      const n = /([\d,]+) games?\b/.exec(s.line);
      return n ? [Number(n[1].replace(/,/g, ''))] : [];
    });
    expect(counts.length).toBeGreaterThan(3);
    for (let i = 1; i < counts.length; i++) expect(counts[i]).toBeGreaterThanOrEqual(counts[i - 1]);
    expect(Math.max(...counts)).toBe(300);
    expect(lines.at(-1)!.line).toBe('300 games from 2026.');
  });

  it('puts the career together only to draw the report, not again for each line', async () => {
    const w = world({ chessCom: [like300('anna')], latency: 50 });
    const h = w.host();
    vi.mocked(sessions).mockClear();
    h.send(open(1, [onChessCom('anna')], w.clock.time));
    await w.clock.runAll();
    const drawn = reports(h.posted).length;
    const lines = strips(h.posted).length;
    // Fourteen answers, one every 50 ms: more lines than drawings, and no more puttings together than drawings.
    expect(lines).toBeGreaterThan(drawn);
    expect(vi.mocked(sessions).mock.calls.length).toBeGreaterThan(0);
    expect(vi.mocked(sessions).mock.calls.length).toBeLessThanOrEqual(drawn);
  });
});
