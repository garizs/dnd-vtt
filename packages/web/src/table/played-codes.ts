const codesKey = 'vtt.played-codes.v1';
function playedCodes(): string[] {
  try { return JSON.parse(localStorage.getItem(codesKey) ?? '[]'); } catch { return []; }
}
/** This phone has sat at the table by the code in its address. The browser may open the page anew at any time, and then
 * only this tells a code that has been used from a fresh one of the campaign that is on. */
export const isPlayed = (code: string) => playedCodes().includes(code);
export function rememberCode(code: string) {
  if (!code || isPlayed(code)) return;
  try { localStorage.setItem(codesKey, JSON.stringify([code, ...playedCodes()].slice(0, 8))); } catch { /* This page remembers it itself. */ }
}
