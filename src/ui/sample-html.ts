// What the sample report says about itself. The sample is the one thing on the site
// that is not a real account, so every place it appears says so.

import { N } from '../core/format.ts';

export const sampleLookupHtml = (): string =>
  `<h2>Building the sample report…</h2><div class="prog"><i></i></div><p>&nbsp;</p><button class="btn" id="cancel" type="button">Cancel</button>`;

/** The note above a sample report. */
export const sampleBannerHtml = (games: number): string =>
  `<p class="warn sample-note" id="sample-note"><b>This is a sample report.</b> Its ${N(games)} games are synthetic: a generator wrote them, and there is no real player or opponent behind any of them. They are analyzed exactly as a real account's games would be. Enter a chess.com or Lichess username above to see your own.</p>`;
