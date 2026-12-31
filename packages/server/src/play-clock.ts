/** Sleep of the computer and a phone forgotten for the night are not play. */
const longest = 10 * 60_000;

/** How long the campaign has been played. It runs while somebody is told to be there. */
export function createPlayClock(from: number, now = () => Date.now()) {
  let played = from, on = false, read = now();
  function time() {
    const at = now();
    if (on) played += Math.min(longest, Math.max(0, at - read));
    read = at;
    return played;
  }
  return {
    set(next: boolean) {
      if (next === on) return;
      time();
      on = next;
    },
    now: time,
  };
}
