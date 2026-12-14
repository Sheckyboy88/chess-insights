// Time controls as chess.com writes them: "300", "180+2", "1/86400".

/** The starting time in seconds. 0 for daily controls and anything unreadable. */
export const base = (tc: string | number): number => +String(tc).split('+')[0] || 0;

/** "300" to "5|0", "180+2" to "3|2", "1/86400" to "1 day/move". */
export function tcLabel(tc: string): string {
  if (!tc) return 'unknown';
  if (tc.includes('/')) {
    const d = Math.round(+tc.split('/')[1] / 86400) || 1;
    return d === 1 ? '1 day/move' : `${d} days/move`;
  }
  const [b, inc] = tc.split('+');
  const m = +b / 60;
  return `${Number.isInteger(m) ? m : +m.toFixed(2)}|${inc || 0}`;
}
