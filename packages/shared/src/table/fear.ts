import { fleeing, leashes } from '@garizs/dnd-core/movement';
import { gap, type Space } from '@garizs/dnd-core/geometry/grid';
import { fearSources } from './effects.ts';
import { spaceOf } from './footprint.ts';
import type { Cell, Token } from './protocol.ts';

// PHB 2014 pp. 191–192, 290 / SRD 5.1 p. 358. Compare the nearest
// squares on every voluntary step. Under DMG 2014 pp. 251–252 measure
// each gap afresh, independently of the mover's movement-cost parity.
export function fearLimit(actor: Token, visible: readonly Token[], alternating = false) {
  const feared = fearSources(actor);
  const flee = fleeing(actor.effects).flatMap(({ from, feet }) =>
    visible.filter(t => t.id === from && !t.hidden).map(t => ({ threat: spaceOf(t), feet })));
  const held = leashes(actor.effects).flatMap(({ from, feet }) =>
    visible.filter(t => t.id === from && !t.hidden).map(t => ({ keeper: spaceOf(t), feet })));
  if (!feared.length && !flee.length && !held.length) return;
  // The table handles fear of an undisclosed source privately (spec §7).
  const threats = visible.filter(t => feared.includes(t.id) && !t.hidden && t.id !== actor.id).map(t => spaceOf(t));
  if (!threats.length && !flee.length && !held.length) return;
  const away = (at: Cell, threat: Space) => gap(spaceOf(actor, at), threat, alternating);
  return (from: Cell, to: Cell) => threats.every(threat => away(to, threat) >= away(from, threat))
    && flee.every(({ threat, feet }) => away(to, threat) > feet || away(to, threat) >= away(from, threat))
    && held.every(({ keeper, feet }) => away(to, keeper) <= feet || away(to, keeper) <= away(from, keeper));
}
