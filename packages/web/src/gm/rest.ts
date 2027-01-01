import type { FaceView } from '@garizs/dnd-ui/table/model';
import type { Command, View } from '@vtt/shared/table/protocol.ts';
import type { RestHero, RestKind } from '@vtt/shared/table/rest.ts';
import type { Pictures } from '../table/battle-model.ts';
import { msg } from '../table/i18n.ts';
import { restFaces } from '../table/rest-model.ts';
import { restOpen } from '../table/rest-show.ts';

/* A rest of the group as the GM leads it. Who may rest and what it gives is counted by the server. */

export type RestRow = {
  face: FaceView; state: RestHero['state']; note: string;
  acts: { key: 'ready' | 'wait' | 'out' | 'done'; label: string; hint: string }[];
};

const span = (minutes: number) => minutes < 60 ? msg`${minutes} мин` : msg`${Math.ceil(minutes / 60)} ч`;
const marked = msg('Отметить за игрока. Стол посчитает отдых по общим правилам, если игрок не выберет сам');
const actions = {
  ready: { key: 'ready', label: msg('Отдыхает'), hint: marked },
  wait: { key: 'wait', label: msg('Ждать ответа'), hint: msg('Снять отметку. Группа будет ждать ответа игрока') },
  out: { key: 'out', label: msg('Без него'), hint: msg('Отдых пройдёт без этого героя') },
  done: { key: 'done', label: msg('Закончить за него'), hint: msg('Стол посчитает отдых этого героя по общим правилам') },
  // Everybody rests by an own press. To whoever is here the GM only opens the way, and rests for the one who cannot answer.
  allow: { key: 'ready', label: msg('Разрешить'), hint: msg('Ещё один долгий отдых за сутки. Отдыхать ли, ответит игрок') },
  anyway: { key: 'ready', label: msg('Всё равно отдыхает'), hint: marked },
} as const satisfies Record<string, RestRow['acts'][number]>;

/** Everybody in the rest: what they are doing now and what the GM can do about it. */
export function restRows(view: View, images: Pictures): RestRow[] {
  const { rest, online = [], gmHeroes = [] } = view;
  if (!rest) return [];
  const gather = rest.phase === 'gather';
  return restFaces(rest, images).map(({ state, byGm, why, wait, dice, ...face }): RestRow => {
    // Whom the GM has put aside nobody waits for, with a phone on the line too.
    const aside = !!view.aside?.includes(face.id), here = online.includes(face.id) && !aside, row = (note: string, ...acts: (RestRow['acts'][number] | false)[]): RestRow =>
      ({ face, state, note, acts: acts.filter(act => act !== false) });
    // A mark is taken back only when there is somebody to answer instead of the GM.
    const ask = gather && here && actions.wait;
    const led = byGm && (aside ? msg('Не с нами') : gmHeroes.includes(face.id) ? msg('Ведёте вы') : here ? msg('Отметили вы') : msg('Нет связи, отдыхает'));
    switch (state) {
      case 'wait': return row(here ? msg('Ждём ответа') : msg('Нет связи'), actions.ready, actions.out);
      case 'done': return row(led || msg('Готово'));
      case 'ready': {
        if (gather) return row(led || msg('Готов'), actions.out, !!byGm && ask);
        const busy = here ? msg('Выбирает') : msg('Нет связи');
        return row(dice ? busy + ', ' + msg`костей: ${dice}` : busy, actions.done);
      }
      case 'out': switch (why) {
        case 'soon': return row(wait ? msg`Долгий был, ждать ${span(wait)}` : msg('Долгий отдых уже был'), here ? actions.allow : actions.anyway);
        case 'down': return row(msg('Ноль хитов'));
        case 'dead': return row(msg('Погиб'));
        default: return row(msg('Без отдыха'), actions.ready, ask);
      }
    }
  });
}

/** A command of the GM never has an id of its own: the hero is named inside. */
export const callCommand = (what: RestKind): Command => ({ type: 'rest', change: { kind: 'call', what } });
/** Nothing when the rest has gone past this step. */
export function restCommand(view: View, change: 'begin' | 'finish' | { stop: string } | { hero: string; as: RestRow['acts'][number]['key'] }): Command | undefined {
  const { rest: open } = view;
  if (!restOpen(open)) return;
  const { id: rest, phase, heroes } = open;
  if (change === 'begin') return phase === 'gather' && heroes.some(h => h.state === 'ready') ? { type: 'rest', change: { kind: 'begin', rest } } : undefined;
  if (change === 'finish') return phase === 'rest' && heroes.some(h => h.state !== 'out') ? { type: 'rest', change: { kind: 'finish', rest } } : undefined;
  if ('stop' in change) {
    const why = change.stop.trim();
    return { type: 'rest', change: { kind: 'stop', rest, ...(why && { why }) } };
  }
  return { type: 'rest', change: { kind: 'seat', rest, hero: change.hero, as: change.as } };
}

/** «Без ответа: Лада», beside the last press. */
export function restLate({ rest }: View): string | undefined {
  if (!restOpen(rest)) return;
  const late = rest.heroes.filter(h => h.state === (rest.phase === 'gather' ? 'wait' : 'ready')).map(h => h.name);
  return late.length ? msg`Без ответа: ${late.join(', ')}` : undefined;
}
/** What the last press does with those who have not finished: the common rules, see baseRest in Core. */
export function restNote({ rest }: View): string | undefined {
  if (!restOpen(rest)) return;
  if (rest.phase === 'gather') return rest.heroes.some(h => h.state === 'wait') ? msg('Кто не ответил, останется без отдыха.') : undefined;
  const late = rest.heroes.filter(h => h.state === 'ready').map(h => h.name);
  if (!late.length) return;
  const who = late.length > 2 ? msg('Кто не нажал «Готово»') : late.join(', ');
  return rest.kind === 'long' ? msg`${who}: хиты и запасы вернутся, подготовка заклинаний останется прежней.`
    : msg`${who}: запасы короткого отдыха вернутся, хиты дадут только уже брошенные кости.`;
}

/** The players look at something else. A picture stops the table, behind a curtain only the answers wait. */
export const restAside = (view: View): string | undefined => view.paused ? msg('Игроки видят картинку. Отдых ждёт, пока не вернётся карта.')
  : view.curtain ? msg('Игроки видят заставку. Ответить они смогут, когда вернётся карта.') : undefined;
