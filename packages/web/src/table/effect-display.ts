import { roundsLeft } from '@garizs/dnd-core/active';
import { isExhaustion } from '@garizs/dnd-core/data/states';
import type { ActiveEffect } from '@garizs/dnd-core/mechanic';
import type { EffectChange, View } from '../../../shared/src/table/protocol.ts';
import { msg } from './i18n.ts';

const plural = new Intl.PluralRules('ru');
function count(n: number, one: string, few: string, many: string) {
  const form = plural.select(n);
  return n + ' ' + (form === 'one' ? one : form === 'few' ? few : many);
}
/** A round is six seconds, so ten of them make a minute (PHB 2014 p. 189). */
export function duration(rounds: number) {
  if (rounds <= 0) return msg('меньше раунда');
  if (rounds < 10) return count(rounds, msg('раунд'), msg('раунда'), msg('раундов'));
  const total = Math.ceil(rounds / 10), hours = Math.floor(total / 60), minutes = total % 60;
  return [hours && count(hours, msg('час'), msg('часа'), msg('часов')),
    minutes && count(minutes, msg('минута'), msg('минуты'), msg('минут'))].filter(Boolean).join(' ');
}

export type Table = Pick<View, 'clock' | 'turn' | 'tokens'>;
export const nameIn = ({ tokens }: Table, id?: string) => tokens.find(t => t.id === id)?.name;

/** How long it will last, counted by the clock of the table. */
export function termOf(effect: ActiveEffect, view: Table): string {
  const { until, on, from, since } = effect, { clock = 0, turn } = view;
  const [boundary] = until.flatMap(u => 'skip' in u ? [u] : []);
  if (boundary) {
    const { edge: { of, at }, skip } = boundary, who = of === 'target' ? on : from, start = at === 'turnStart';
    // In the turn it is tied to, the start is over, and an end that skips this turn is still ahead.
    const next = turn === who && (start || (!!skip && since.turn === who && since.round === clock));
    const when = start ? next ? msg('до начала следующего хода') : msg('до начала хода')
      : next ? msg('до конца следующего хода') : msg('до конца хода');
    return when + ': ' + (nameIn(view, who) ?? msg('источник'));
  }
  const left = Math.round(roundsLeft(effect, { round: clock, turn: '', n: 0 }));
  if (Number.isFinite(left)) return duration(left);
  const rests = until.flatMap(u => 'rest' in u ? [u.rest] : []);
  return !rests.length ? msg('до снятия') : rests.includes('short') ? msg('до короткого отдыха') : msg('до долгого отдыха');
}

/**
 * One application on one bearer, including a caster's own benefit and focus.
 * Never join two casts just because the names are the same. Each has a source,
 * a clock and a separate command to remove it.
 */
export function applications(effects: readonly ActiveEffect[]) {
  const grouped = new Map<string, ActiveEffect[]>();
  for (const e of effects) {
    const key = e.concentration ?? e.uid;
    const group = grouped.get(key);
    if (group) group.push(e);
    else grouped.set(key, [e]);
  }
  return [...grouped.values()].map(parts => {
    const focus = parts.find(e => e.concentration === e.uid);
    return { main: focus ?? parts[0]!, focus, parts };
  });
}

/** Conditions have their own signs. Keep the cause too when it comes from a spell. */
export const hasOwnSign = (e: ActiveEffect) => !isExhaustion(e) && !(e.conditions.length === 1 && e.key === e.conditions[0]);

export function effectDetail(view: Table, e: ActiveEffect) {
  return [e.from && e.from !== e.on && nameIn(view, e.from), termOf(e, view),
    e.hide === 'gm' && msg('скрыто от игроков')].filter(Boolean).join(' · ');
}

type Term = NonNullable<Extract<EffectChange, { kind: 'add' }>['until']>;
// The end of the next turn passes over the turn that is going on. The next start is always ahead.
const start = (of: 'target' | 'source'): Term => [{ edge: { of, at: 'turnStart' }, skip: 0 }];
const end = (of: 'target' | 'source'): Term => [{ edge: { of, at: 'turnEnd' }, skip: 1 }];
/** For how long the GM lays a state by hand. */
export const terms: [id: string, label: string, until: Term][] = [
  ['manual', msg('До снятия'), [{ manual: true }]],
  ['round', msg('1 раунд'), [{ minutes: 0.1 }]],
  ['targetEnd', msg('До конца следующего хода цели'), end('target')],
  ['targetStart', msg('До начала следующего хода цели'), start('target')],
  ['sourceEnd', msg('До конца следующего хода источника'), end('source')],
  ['sourceStart', msg('До начала следующего хода источника'), start('source')],
  ['minute', msg('1 минута'), [{ minutes: 1 }]],
  ['minutes', msg('10 минут'), [{ minutes: 10 }]],
  ['hour', msg('1 час'), [{ minutes: 60 }]],
];
