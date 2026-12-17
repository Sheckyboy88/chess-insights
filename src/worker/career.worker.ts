/// <reference lib="webworker" />
// The career section's worker. The page fetches it with the section's script, and hands it every
// game of a career with the filters; it works out the records and writes the section, so that a
// long career is worked out without holding the page up (src/ui/career/protocol.ts).

import type { ToCareer } from '../ui/career/protocol.ts';
import { careerWork } from '../ui/career/work.ts';

declare const self: DedicatedWorkerGlobalScope;

// The visitor's own time zone: a worker keeps the page's.
const answer = careerWork((t) => -new Date(t * 1000).getTimezoneOffset());
self.onmessage = (e: MessageEvent<ToCareer>) => {
  const said = answer(e.data);
  // The picture's numbers are handed over, not copied.
  self.postMessage(
    said,
    said.type === 'shown' ? [said.data.months.buffer, said.data.results.buffer, said.data.noteAt.buffer] : [],
  );
};
self.postMessage({ type: 'ready' });
