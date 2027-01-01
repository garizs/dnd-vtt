const pause = 3000;
let asked = -Infinity;

/** The line with the table has broken. Finds out whether the program shows the page of the repair instead of the table. */
export function checkRepair(): void {
  const now = performance.now();
  // The line tries again every few seconds, and so does this.
  if (now - asked < pause) return;
  asked = now;
  void look();
}

/** Only the repair page is worth a reload: after a usual restart the page goes on with everything that has been typed. */
async function look() {
  try {
    const answer = await fetch('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(pause) });
    if (answer.status === 503 && (await answer.json() as { repair?: unknown }).repair === true) location.reload();
  } catch { /* Nobody has answered yet. */ }
}
