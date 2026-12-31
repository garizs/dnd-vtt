import { seatKeys } from './player-seat.ts';

/* Where the heroes of this phone sit, the last played first. One campaign is played with Mira, another one with Ivar,
 * and the phone shows one of them at a time: when the GM comes back to the other campaign, it opens that hero itself.
 * A place the player has left himself is not here. */
const index = 'sheet.heroes.v1';
const most = 16;
/** seat: the name the keys of the hero are kept under, see playerSeatKey. hero: his number at that table. */
export type HeroSeat = { seat: string; key: string; hero: string };

export function heroSeats(): HeroSeat[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(index) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(row => row && typeof row.seat === 'string' && typeof row.hero === 'string'
      && typeof row.key === 'string' && seatKeys(row.key).length === 1);
  } catch { return []; }
}

function write(rows: HeroSeat[]) {
  try { localStorage.setItem(index, JSON.stringify(rows.slice(0, most))); } catch { /* The hero is opened from the list. */ }
}

/** The table has let the hero in with this key. */
export function sitDown({ seat, key, hero }: HeroSeat) {
  const rows = heroSeats(), [last] = rows;
  if (last?.seat === seat && last.key === key && last.hero === hero) return;
  write([{ seat, key, hero }, ...rows.filter(row => row.key !== key)]);
}

/** The player leaves the table where he has been last with this hero. The other campaigns still wait for him. */
export function standUp(seat: string) {
  const rows = heroSeats(), last = rows.find(row => row.seat === seat);
  if (last) write(rows.filter(row => row.seat !== seat || row.hero !== last.hero));
}

/** The key opens nothing any more. */
export function forgetKey(key: string) {
  const rows = heroSeats(), left = rows.filter(row => row.key !== key);
  if (left.length < rows.length) write(left);
}
