import type { FaceView } from '@garizs/dnd-ui/table/model';
import type { View } from '../../../shared/src/table/protocol.ts';
import type { RestGain, RestHero, RestKind, RestView } from '../../../shared/src/table/rest.ts';
import { faceOf, type Pictures } from './battle-model.ts';
import { msg } from './i18n.ts';

export type RestFace = FaceView & Pick<RestHero, 'state' | 'byGm' | 'why' | 'wait' | 'dice'>;

/** The heroes of a rest for any screen. The figures need not be on this screen: the GM may prepare another
 * scene, and a player may not see a hero behind a wall. */
export const restFaces = (rest: NonNullable<View['rest']>, images: Pictures): RestFace[] =>
  rest.heroes.map(({ state, byGm, why, wait, dice, ...hero }) => ({
    ...faceOf({ ...hero, kind: 'hero', x: 0, y: 0 } as Parameters<typeof faceOf>[0], images), state,
    ...((why === 'dead' || why === 'down') && { fate: why }), ...(byGm && { byGm }), ...(why && { why }),
    ...(wait !== undefined && { wait }), ...(dice !== undefined && { dice }),
  }));

const titles: Record<RestKind, string> = { short: msg('Короткий отдых'), long: msg('Долгий отдых') };
export const restTitle = (kind: RestKind): string => titles[kind];
export const restSymbol = { short: 'system:coffee', long: 'system:moon' } as const satisfies Record<RestKind, string>;

/** Whoever stays without a rest is not counted. First everybody agrees, then everybody chooses. */
export function restCount({ phase, heroes }: Pick<RestView, 'phase' | 'heroes'>): { ready: number; all: number; left: RestHero[] } {
  const all = heroes.filter(hero => hero.state !== 'out'), left = all.filter(hero => hero.state === (phase === 'gather' ? 'wait' : 'ready'));
  return { ready: all.length - left.length, all: all.length, left };
}
export function restProgress(rest: Pick<RestView, 'phase' | 'heroes'>): string {
  const { ready, all } = restCount(rest);
  return msg`Готовы ${ready} из ${all}`;
}
/** Names of those who are still awaited, without the reader. */
export const waitingFor = (rest: Pick<RestView, 'phase' | 'heroes'>, self?: string): string =>
  restCount(rest).left.filter(hero => hero.id !== self).map(hero => hero.name).join(', ');

/** «16 ч», «1 ч 30 мин», «45 мин». */
export function hoursText(minutes: number): string {
  const hours = Math.floor(minutes / 60), rest = Math.ceil(minutes % 60);
  return !hours ? msg`${rest} мин` : rest ? msg`${hours} ч ${rest} мин` : msg`${hours} ч`;
}

/** resource: the name of a pool on the sheet. The table keeps only its id. */
export function gainText(gain: RestGain, resource: (id: string) => string | undefined = () => undefined): string {
  switch (gain.what) {
    case 'hp': return msg`Хиты ${gain.from} → ${gain.to}`;
    case 'slot': return msg`Ячейки ${gain.level} уровня +${gain.n}`;
    case 'dice': return msg`Кости хитов к${gain.die} +${gain.n}`;
    case 'pact': return msg`Ячейки договора +${gain.n}`;
    case 'resource': return msg`${resource(gain.id) ?? msg('Запас умения')} +${gain.n}`;
    case 'exhaustion': return !gain.to ? msg('Истощение прошло') : gain.from ? msg`Истощение ${gain.from} → ${gain.to}` : msg`Истощение ${gain.to}`;
    case 'spells': return msg('Новая подготовка заклинаний');
    case 'ended': return msg`Закончилось: ${gain.name}`;
  }
}

/** Why a hero stays without a rest. The reason comes only to the owner and to the GM. */
export function outText({ why, wait = 0 }: Pick<RestHero, 'why' | 'wait'>): string | undefined {
  switch (why) {
    case 'dead': return msg('Герой погиб.');
    case 'down': return msg('Сначала лечение');
    case 'soon': return msg`Долгий отдых уже был, ждать ${hoursText(wait)}.`;
    default: return;
  }
}

/** One word about a rest that has not taken place. */
export function stopText({ stopped, text }: Pick<RestView, 'stopped' | 'text'>): string {
  if (stopped === 'fight') return msg('Отдых прерван: начался бой');
  if (stopped === 'empty') return msg('Отдыха не будет: все передумали');
  if (stopped === 'broken') return text ? msg`Мастер прервал отдых. ${text}` : msg('Мастер прервал отдых');
  return text ? msg`Мастер отклонил отдых. ${text}` : msg('Мастер отклонил отдых');
}
