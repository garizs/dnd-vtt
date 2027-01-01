import { useSyncExternalStore } from 'react';

/* What this phone remembers about the screen of a rest: which moment has been put aside, and which rests have
 * been read to the end. Putting aside is no answer and is forgotten with the page. */

const key = 'sheet.rest.seen.v1', kept = 24;
const listeners = new Set<() => void>();
let folded = '', seen: readonly string[] | undefined;
const changed = () => { for (const listener of listeners) listener(); };

function read(): readonly string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(saved) ? saved.filter(id => typeof id === 'string') : [];
  } catch { return []; }
}
export const restSeen = (id: string): boolean => (seen ??= read()).includes(id);
export function seeRest(id: string) {
  if (restSeen(id)) return;
  seen = [...new Set([...read(), ...seen ?? [], id])].slice(-kept);
  try { localStorage.setItem(key, JSON.stringify(seen)); } catch { /* A private window remembers it as long as the page. */ }
  changed();
}

/** at: the moment that has been put aside. Any other moment opens the screen again. Nothing: open it now. */
export function foldRest(at = '') {
  folded = at;
  changed();
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
const foldedNow = () => folded;
export const useFolded = (): string => useSyncExternalStore(subscribe, foldedNow, foldedNow);
export function useSeen(id: string): boolean {
  const now = () => restSeen(id);
  return useSyncExternalStore(subscribe, now, now);
}
