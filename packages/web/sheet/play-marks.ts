import { actionsOf } from '../../shared/src/table/actions.ts';
import type { Command, Token, View } from '../../shared/src/table/protocol.ts';
import { msg } from '../src/table/i18n.ts';
import { idle, ru } from '../src/table/ru.ts';
import { holds } from '../src/table/prompt-words.ts';
import { deathOf } from './play-events.ts';

export interface HeroMark { key: string; label: string; hint?: string; command: Command }

/** What the player tells the table himself, without a tile: what the turn has gone for, the star of the GM.
 * PHB 2014 pp. 48, 125, 189–190. */
export function marksOf(view: View, me: Token): HeroMark[] {
  const { initiative } = view, spent = actionsOf(me), able = !deathOf(view) && !idle(me);
  const mine = view.turn === me.id && !view.prompts?.some(holds);
  const mark = (kind: 'interact' | 'bonus' | 'reaction', label: string): HeroMark => ({ key: kind, label,
    command: { type: 'action', id: me.id, revision: spent.revision, initiativeRevision: initiative!.revision, change: { kind } } });
  return [
    ...(able && initiative ? [
      ...(mine && !spent.interaction ? [mark('interact', msg('Взаимодействие с предметом'))] : []),
      ...(mine && !spent.bonus ? [mark('bonus', msg('Отметить бонусное действие'))] : []),
      ...(!spent.reaction ? [mark('reaction', msg('Отметить реакцию'))] : []),
    ] : []),
    ...(me.inspiration ? [{ key: 'inspiration', label: ru.spendInspiration, hint: ru.inspirationHint,
      command: { type: 'inspiration', id: me.id, active: false, revision: me.inspirationRevision ?? 0 } } satisfies HeroMark] : []),
  ];
}
