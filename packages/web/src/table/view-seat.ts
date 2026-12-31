import type { View } from '../../../shared/src/table/protocol.ts';

// Bind each remote view to the socket that delivered it. A late tile request
// from a previous character must never carry the new table's credential.
// An opaque id for pending tile requests. Never expose a socket or credentials.
export const tileSessions = new WeakMap<View, object>();
export function tileSession(view: View) { return tileSessions.get(view); }
export const remoteTiles = new WeakMap<View, { origin: string; key: string }>();
/** A view told in other words belongs to the same connection: the map and the hero are still asked for with its key. */
export function reworded(view: View, next: View): View {
  const session = tileSessions.get(view), seat = remoteTiles.get(view);
  if (session) tileSessions.set(next, session);
  if (seat) remoteTiles.set(next, seat);
  return next;
}
