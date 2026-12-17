import type { ActCard } from '@sheet/rules/acts';
import type { TableActRequest } from '@sheet/table/bridge';
import type { abilityAim } from '@sheet/table/abilityAim';
import type { ActRequest } from '@vtt/shared/table/abilities.ts';
import { canPlace, clearPath } from '@vtt/shared/table/effect-path.ts';
import type { AbilityAim, Token, View } from '@vtt/shared/table/protocol.ts';
import type { SpellSelection } from './TableMap.tsx';
import { originDistance, targetDistance, visibleSpellTokens } from './spellTargets.ts';

export type AbilityChoice = { card: ActCard; spec: NonNullable<ReturnType<typeof abilityAim>> };

// "pick" is an instruction to open a local draft, never a spending field.
export function wireRequest(request: TableActRequest): ActRequest {
  return request.kind === 'abilities' ? { kind: request.kind, cards: request.cards } : request;
}

export function abilityTarget(view: View, actor: Token, choice: AbilityChoice, selection: SpellSelection) {
  const { card, spec } = choice;
  const { area, targets } = selection;
  const { range } = spec;
  const visible = visibleSpellTokens(view);
  const selected = visible.filter(token => targets.includes(token.id));
  const distant = area ? originDistance(actor, area.origin, range, view.alternating).distant
    : selected.some(target => targetDistance(actor, target, range, view.alternating).distant);
  const blocked = area ? !canPlace(view, actor, area) : selected.some(target => !clearPath(view, actor, target));
  // The GM, not the player, determines the effect. Send only a template or
  // explicit visible IDs. Never snapshot the contents of the template.
  const valid = visible.some(t => t.id === actor.id) && !view.paused && (area
    ? !blocked && !targets.length && area.kind === spec.aoe?.type && area.size === spec.aoe.size
    : !!targets.length && targets.length <= 128 && targets.length === selected.length);
  const aim: AbilityAim | undefined = valid
    ? { label: card.name.trim().slice(0, 120), range, targets, ...(area ? { area } : {}) } : undefined;
  return { selected, aim, blocked, distant };
}
