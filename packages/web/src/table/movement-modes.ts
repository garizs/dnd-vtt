import { actionsOf, movementBudget } from '../../../shared/src/table/actions.ts';
import { isProne } from '../../../shared/src/table/effects.ts';
import { canUseMode, effectiveSpeed, modeOf, movementMode, movementRate, type MovementMode } from '../../../shared/src/table/movement-speed.ts';
import type { Command, Token, View } from '../../../shared/src/table/protocol.ts';
import { msg } from './i18n.ts';

export const modeNames: Record<MovementMode, string> = { walk: msg('Ходьба'), fly: msg('Полёт'), swim: msg('Плавание'), climb: msg('Лазание'), burrow: msg('Копание') };

export interface MovementWay { mode: MovementMode; label: string; chosen: boolean; command: Command }
/** How the figure may move now and how far it goes that way. PHB 2014 pp. 182, 190. Between fights nobody counts feet, so nothing costs more. */
export function waysOf(view: View, actor: Token): MovementWay[] {
  const free = !view.initiative;
  return movementMode.options.filter(mode => canUseMode(actor, mode)).map(mode => {
    const rate = free ? 1 : movementRate(actor, mode);
    const feet = free ? effectiveSpeed(actor, mode) : Math.max(0, movementBudget(actor, mode) - actor.movement!.spent);
    return { mode, chosen: mode === modeOf(actor), label: `${modeNames[mode]}${rate > 1 ? ' ×' + rate : ''} · ${feet}${msg(' фт')}`,
      command: { type: 'action', id: actor.id, revision: actionsOf(actor).revision,
        initiativeRevision: view.initiative?.revision ?? view.initiativeRevision ?? 0, change: { kind: 'mode', mode } } };
  });
}
/** Only in one's own turn, and between fights at any moment. */
export const canChangeWay = (view: View, actor: Token) => !actor.defeated && !view.paused && !view.pendingMove && (!view.initiative || view.turn === actor.id);
/** The word at the bar of movement: what the feet are spent on, unless the hero simply walks. */
export const noteOf = (actor: Token): { note?: string } =>
  isProne(actor) ? { note: msg('Ползком') } : modeOf(actor) === 'walk' ? {} : { note: modeNames[modeOf(actor)] };
