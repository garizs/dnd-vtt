/* Which of its keys a device shows to the table next. Pure: connection.ts sends them and hears the answers.
 * A key is shown for the first time only after all the newer ones: when two of them are of one campaign, the
 * server knows by this order which hero has been played last, see shown in table.ts. */

/** left: not shown yet in this round, absent between the rounds. foreign: one of them has turned out to be the
 * key of another campaign, the device waits for that one. others: those of the keys that are of the other heroes of
 * this phone. */
export type Tries = { keys: readonly string[]; left?: readonly string[]; foreign?: true; others?: readonly string[] };
export type Next = { tries: Tries; send?: string; rest?: 'guest' | 'elsewhere' };

function next(keys: readonly string[], left: readonly string[], foreign?: true, others?: readonly string[]): Next {
  // Another hero comes only instead of the one who waits for his campaign, and never instead of a closed place.
  const send = left.find(key => foreign || !others?.includes(key));
  if (send) return { tries: { keys, left: left.filter(key => key !== send), foreign, others }, send };
  return { tries: { keys, others }, rest: foreign ? 'elsewhere' : 'guest' };
}

export const firstTry = (keys: readonly string[], others?: readonly string[]): Next => next(keys, keys, undefined, others);

/** The keys of one round. own: of the hero the phone shows, the newest first. all: of all its heroes, the last played
 * first. When two heroes have a place in one campaign, the last played one is to be opened, whoever is shown now. */
export function inOrder(own: readonly string[], all: readonly string[]): string[] {
  const keys: string[] = [], rest = [...all];
  for (const key of own) keys.push(...rest.splice(0, rest.indexOf(key) + 1), key);
  return [...new Set([...keys, ...rest])];
}

/** login: the key is dead. campaign: it is good, but not for the campaign that is open now. Either of them may
 * also come by itself, between the rounds: the GM has closed the place or has changed the campaign. */
export function nextTry({ keys, left, foreign, others }: Tries, key: string, reason: 'login' | 'campaign'): Next {
  const rest = keys.filter(k => k !== key);
  if (reason === 'login') return next(rest, left ?? rest, foreign, others);
  // The key of this push goes last: the socket waits under the last one shown, and most often it is the campaign
  // of this key that the GM comes back to. The only key has just been answered, and so has one that is not of this round.
  return next(keys, left ?? (rest.length && keys.includes(key) ? [...rest, key] : rest), true, others);
}
