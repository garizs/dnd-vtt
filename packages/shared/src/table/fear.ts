import { span } from './footprint.ts';
import type { Cell, Token } from './protocol.ts';

// PHB 2014 p. 290, pp. 191–192. Each voluntary step must keep or
// increase the gap between the nearest occupied squares. A cause outside
// the actor's projection must not be discoverable by probing a route.
export function fearLimit(actor: Token, visible: readonly Token[]) {
  if (!actor.fearSource) return;
  const source = visible.find(t => t.id === actor.fearSource && !t.hidden);
  if (!source || source.id === actor.id) return;
  const extent = span(actor) - 1;
  const { x, y } = source;
  const right = x + span(source) - 1;
  const bottom = y + span(source) - 1;
  function distance(at: Cell) {
    return Math.max(0, at.x - right, at.y - bottom, x - at.x - extent, y - at.y - extent);
  }
  return (from: Cell, to: Cell) => distance(to) >= distance(from);
}
