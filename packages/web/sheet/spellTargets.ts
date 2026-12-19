import type { SpellRange } from '../../shared/src/table/casting.ts';
import { fullyVisible } from '../../shared/src/table/footprint.ts';
import { revealedCells } from '../../shared/src/table/fog.ts';
import { defaultGrid, defaultReach, type Token, type View } from '../../shared/src/table/protocol.ts';
import { distanceToOrigin, distanceToTarget } from '../../shared/src/table/spell-distance.ts';
import type { Cell } from '../../shared/src/table/protocol.ts';

// Work only with the current player projection. Check the whole footprint,
// also when a previously selected figure drops out of sight.
export function visibleSpellTokens({ tokens, fog, grid = defaultGrid }: View) {
  const open = revealedCells(fog, grid);
  return tokens.filter(t => !t.hidden && fullyVisible(t, grid, open));
}

// As in SpellDistance, range is a hint for the table, not an authorization
// rule. PHB 2014 pp. 192, 202, 204–205. Areas are measured to their origin.
function compare(feet: number, range?: SpellRange) {
  const limit = typeof range === 'number' ? range : range === 'self' ? 0 : range === 'touch' ? defaultReach : undefined;
  return { feet, distant: limit !== undefined && feet > limit };
}

export function targetDistance(actor: Token, token: Token, range?: SpellRange, alternating?: boolean) {
  return compare(distanceToTarget(actor, token, alternating), range);
}

export function originDistance(actor: Token, origin: Cell, range?: SpellRange, alternating?: boolean) {
  return compare(distanceToOrigin(actor, origin, alternating), range);
}
