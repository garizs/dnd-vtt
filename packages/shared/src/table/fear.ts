import { span } from './footprint.ts';
import { distanceToBounds } from './spell-distance.ts';
import type { Cell, Token } from './protocol.ts';

// PHB 2014 pp. 191–192, 290 / SRD 5.1 p. 358. Compare the nearest
// squares on every voluntary step. Under DMG 2014 pp. 251–252 measure
// each gap afresh, independently of the mover's movement-cost parity.
export function fearLimit(actor: Token, visible: readonly Token[], alternating = false) {
  if (!actor.fearSource) return;
  // The table handles fear of an undisclosed source privately (spec §7).
  const source = visible.find(t => t.id === actor.fearSource && !t.hidden);
  if (!source || source.id === actor.id) return;
  const extent = span(actor) - 1, other = span(source) - 1;
  const { x, y } = source;
  const first = { x, y }, last = { x: x + other, y: y + other };
  const gap = (at: Cell) => distanceToBounds(at, extent, first, last, alternating);
  return (from: Cell, to: Cell) => gap(to) >= gap(from);
}
