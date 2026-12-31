import { legendary } from '@vtt/shared/table/prompts.ts';
import type { MoveView } from '@garizs/dnd-ui/table/TurnPanel';
import { canStandUp, movementBudget, standPrice } from '@vtt/shared/table/actions.ts';
import { fallen, isProne } from '@vtt/shared/table/effects.ts';
import { effectiveSpeed, modeOf, type MovementMode } from '@vtt/shared/table/movement-speed.ts';
import type { Command, Token, View } from '@vtt/shared/table/protocol.ts';
import { msg } from '../table/i18n.ts';
import { holds } from '../table/prompt-words.ts';
import { offStage } from './tool.ts';

const modes: Partial<Record<MovementMode, string>> = { fly: msg('Полёт'), swim: msg('Плавание'), climb: msg('Лазание'), burrow: msg('Копание') };

export function moveView(actor: Token): MoveView {
  const max = movementBudget(actor), speed = effectiveSpeed(actor), prone = isProne(actor), mode = prone ? msg('Ползком') : modes[modeOf(actor)];
  return {
    left: Math.max(0, max - (actor.movement?.spent ?? 0)), max, ...(mode && { mode }),
    ...(prone && { prone, standCost: msg`${standPrice(actor)} фт` }),
    ...(prone && !canStandUp(actor) && { standReason: speed ? msg('Не хватает движения') : msg('Скорость 0') }),
  };
}

/** Whoever is off the map by an effect keeps the turn: a ghost comes out of the body in its own one, and a banished creature has at least the end of it. */
export const actingToken = (view: View): Token | undefined =>
  view.initiative ? view.tokens.find(t => t.id === view.turn && (!t.away || t.exiled)) : undefined;

/** Вне боя прицел открывает только выбранная фигура с доступными на карте действиями. */
export function travelerOf(view: View, picked: readonly string[]): Token | undefined {
  if (view.initiative || view.initiativeCall || picked.length !== 1) return;
  const actor = view.tokens.find(t => t.id === picked[0] && !t.away);
  if (actor && view.battle?.some(t => t.id === actor.id && t.cards.length)) return actor;
}

/** The GM may act for a player whose hero is on his feet. At zero hit points there is only the saving throw. */
export const canLead = (actor: Token) => actor.kind === 'hero' && !actor.defeated && !fallen(actor);

/** The table waits for somebody's answer, whether the players see the map or not. */
export function awaited(view: View): string | undefined {
  if (view.prompts?.some(holds)) return msg('Ждём ответа');
}
/** Why the turn cannot be passed now. The server would refuse it too. */
export const turnBlocked = (view: View): string | undefined => offStage(view) ?? awaited(view);
export const passCommand = (view: View): Command | undefined =>
  view.turn && view.initiative && !turnBlocked(view) ? { type: 'advance', id: view.turn, revision: view.initiative.revision } : undefined;
/** Легендарное действие в конце чужого хода: та же клавиша ведёт бой дальше без него. */
export function skipLegend({ prompts }: View): Command | undefined {
  const [one, ...rest] = prompts?.filter(q => q.battle) ?? [];
  if (!one || rest.length || !one.choices.some(c => c.pay?.id === legendary)) return;
  return { type: 'answerPrompt', id: one.to, prompt: one.id, choice: 'pass' };
}
/** The queue with one of them moved before another, null puts them last. */
export function orderCommand({ order, scores = {}, revision }: NonNullable<View['initiative']>, id: string, before: string | null): Command {
  const rest = order.filter(other => other !== id), at = before === null ? -1 : rest.indexOf(before);
  return { type: 'initiative', order: rest.toSpliced(at < 0 ? rest.length : at, 0, id), scores, revision };
}
