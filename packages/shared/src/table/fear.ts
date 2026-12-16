import { span } from './footprint.ts';
import { distance } from './distance.ts';
import type { Cell, Token } from './protocol.ts';

// PHB 2014 pp. 191–192, 290 / SRD 5.1 p. 358. Compare the nearest
// squares on every voluntary step. Under DMG 2014 pp. 251–252 measure
// each gap afresh, independently of the mover's movement-cost parity.
export function fearLimit(actor: Token, visible: readonly Token[], alternating = false) {
  if (!actor.fearSource) return;
  // The table handles fear of an undisclosed source privately (spec §7).
  const source = visible.find(t => t.id === actor.fearSource && !t.hidden);
  if (!source || source.id === actor.id) return;
  const extent = span(actor) - 1;
  const { x, y } = source;
  const right = x + span(source) - 1;
  const bottom = y + span(source) - 1;
  const origin = { x: 0, y: 0 };
  function gap(at: Cell) {
    const dx = Math.max(0, at.x - right, x - at.x - extent);
    const dy = Math.max(0, at.y - bottom, y - at.y - extent);
    return distance([origin, { x: dx, y: dy }], alternating);
  }
  return (from: Cell, to: Cell) => gap(to) >= gap(from);
}
