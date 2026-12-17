import type { SpellRange } from '@vtt/shared/table/casting.ts';
import { fullyVisible } from '@vtt/shared/table/footprint.ts';
import { revealedCells } from '@vtt/shared/table/fog.ts';
import { defaultGrid, defaultReach, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { distanceToTarget } from '@vtt/shared/table/spell-distance.ts';

// Work only with the current player projection. Check the whole footprint,
// also when a previously selected figure drops out of sight.
export function visibleSpellTokens({ tokens, fog, grid = defaultGrid }: View) {
  const open = revealedCells(fog, grid);
  return tokens.filter(t => !t.hidden && fullyVisible(t, grid, open));
}

// As in SpellDistance, range is a hint for the table, not an authorization
// rule. PHB 2014 pp. 192, 202, 204–205. Areas are measured to their origin.
export function targetDistance(actor: Token, token: Token, range?: SpellRange, alternating?: boolean) {
  const feet = distanceToTarget(actor, token, alternating);
  const limit = typeof range === 'number' ? range : range === 'self' ? 0 : range === 'touch' ? defaultReach : undefined;
  return { feet, distant: limit !== undefined && feet > limit };
}
