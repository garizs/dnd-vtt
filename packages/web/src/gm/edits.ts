import { useSyncExternalStore } from 'react';

/** What the quick edits remember while their panel is closed. type: a blast is entered once for those who saved and once
 * for the rest. targets: of a decision, edited beside the queue. The choice on the map belongs to the screen. */
type Edits = { type: string | null; targets: readonly string[] | null };
let edits: Edits = { type: null, targets: null };
const readers = new Set<() => void>();
const read = () => edits;

export function keepEdits(change: Partial<Edits>) {
  edits = { ...edits, ...change };
  for (const reader of readers) reader();
}
export const useEdits = () => useSyncExternalStore(reader => {
  readers.add(reader);
  return () => { readers.delete(reader); };
}, read, read);
