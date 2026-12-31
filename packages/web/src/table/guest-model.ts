import { no } from '@garizs/dnd-core/refusals';
import { timeLeft } from '@garizs/dnd-core/engine/price';
import type { TurnCost } from '@garizs/dnd-ui/model';
import type { ActionPage, ActionTile } from '@garizs/dnd-ui/play';
import { actionsOf, canStandUp, standPrice, type ActionChange } from '@vtt/shared/table/actions.ts';
import { isProne } from '@vtt/shared/table/effects.ts';
import { effectiveSpeed } from '@vtt/shared/table/movement-speed.ts';
import type { Command, View } from '@vtt/shared/table/protocol.ts';
import { heroOf } from './hero-walk.ts';
import { msg } from './i18n.ts';
import { idle, ru } from './ru.ts';
import { cardArt, cardTile, deedsOf, titleOf } from './battle.ts';

/* A hero without a sheet. The table knows its place, movement and what the turn still has, the player tells
 * the GM the rest in words and marks what it has cost. */

/** hint: one sentence for a hold. ask: a number or two words for the plate before the press that cannot be taken back. */
export type GuestAct = ActionTile & { hint: string; ask?: string; battle?: true; change: Exclude<ActionChange['kind'], 'movement' | 'mode' | 'conditions'> };
/** The part of PlayPages which such a hero has. */
export type GuestPages = {
  pages: ActionPage[]; acts: Readonly<Record<string, readonly GuestAct[]>>; main: GuestAct; reactions: GuestAct[];
  spent: Record<TurnCost, boolean>; find(key: string): GuestAct | undefined;
};

const spentWords: Record<TurnCost, string> = { action: msg(no.action), bonus: msg(no.bonus), reaction: msg(no.reaction) };

export function guestModel(view: View): GuestPages {
  const me = heroOf(view)!, state = actionsOf(me), stopped = idle(me), speed = effectiveSpeed(me), outsideTurn = view.turn !== me.id;
  const available = { action: Number(!state.action), bonus: Number(!state.bonus), reaction: Number(!state.reaction) };
  const use = (cost: TurnCost) => timeLeft(cost, available[cost], outsideTurn);
  function why(cost: ActionTile['cost']): string | null {
    if (stopped) return stopped;
    const left = cost === 'free' ? outsideTurn ? 'outside' : 'free' : use(cost);
    return left === 'outside' ? msg(no.turn) : left === 'spent' && cost !== 'free' ? spentWords[cost] : null;
  }
  const act = (change: GuestAct['change'], art: string, cost: GuestAct['cost'], name: string, hint: string, reason?: string | false | null, ask?: string): GuestAct =>
    ({ key: change, change, art, cost, name, hint, reason: why(cost) ?? (reason || null), ...(ask && { ask }) });

  const main = act('action', 'die:D20', 'action', msg('Действие'), msg('Атака, заклинание или другое действие. Скажите мастеру какое'), null, msg('Скажите мастеру'));
  const reaction = act('reaction', 'feature:base:opportunity-attack', 'reaction', msg('Реакция'), msg('Например, удар вслед уходящему врагу'), null, msg('Скажите мастеру'));
  const posture = isProne(me)
    ? act('stand', 'condition:prone', 'free', msg('Встать'), msg`Стоит ${standPrice(me)} фт движения`, !canStandUp(me) && (speed ? ru.range : msg('Скорость 0')), msg`−${standPrice(me)} фт`)
    : act('prone', 'condition:prone', 'free', msg('Лечь'), msg('Встать: половина скорости'));
  const ready = state.ready
    ? act('release', 'feature:base:ready', 'reaction', ru.releaseAction, ru.releaseHint, state.ready === 'released' && ru.released)
    : act('ready', 'feature:base:ready', 'action', ru.readyAction, msg('Скажите мастеру, что и когда. Исполнить можно реакцией'), null, ru.readyHint);
  const choices = view.battle?.find(t => t.id === me.id)?.cards;
  const actions = choices ? deedsOf(choices).map((card): GuestAct => {
    const tile = cardTile(card);
    return { key: card.id, art: cardArt(card), name: titleOf(choices, card), hint: card.reason ?? '', reason: card.reason ?? null,
      cost: tile.cost, change: 'action', battle: true };
  }) : [
    act('dash', 'feature:base:dash', 'action', msg('Рывок'), msg`Ещё ${speed} фт движения`, null, msg`+${speed} фт`),
    act('disengage', 'feature:base:disengage', 'action', msg('Отход'), msg('Без ударов вслед'), null, msg('Без ударов вслед')),
  ];
  const common = [
    ...actions,
    posture,
    act('bonus', 'feature:cunning-action', 'bonus', msg('Бонусное'), msg('Только если его даёт умение или заклинание'), null, msg('Скажите мастеру')),
    ...(!choices || state.ready ? [ready] : []), reaction,
    act('interact', 'feature:base:use-object', 'free', ru.object, ru.interact, state.interaction && msg('Предмет уже был')),
  ];
  return {
    pages: [{ key: 'com', name: msg('Общие'), symbol: 'system:walk', empty: common.every(tile => !!tile.reason) }], acts: { com: common }, main,
    reactions: [reaction, ...(state.ready ? [ready] : []), ...actions.filter(a => a.cost === 'reaction')],
    spent: { action: use('action') === 'spent', bonus: use('bonus') === 'spent', reaction: use('reaction') === 'spent' },
    find: key => [main, ...common].find(tile => tile.key === key),
  };
}

export const guestCommand = (view: View, { change }: Pick<GuestAct, 'change'>): Command | undefined => {
  const me = heroOf(view)!;
  if (!view.initiative) return;
  const turn = { id: me.id, revision: actionsOf(me).revision, initiativeRevision: view.initiative.revision };
  return { type: 'action', ...turn, change: { kind: change } };
};
