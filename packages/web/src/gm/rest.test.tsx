import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { colors, command, type Token, type View } from '@vtt/shared/table/protocol.ts';
import type { RestHero } from '@vtt/shared/table/rest.ts';
import { GmUi } from '../table/Ui.tsx';
import { GmParty } from './GmParty.tsx';
import { GmRest, RestWord, StopForm } from './GmRest.tsx';
import { callCommand, restCommand, restNote, restRows } from './rest.ts';

vi.mock('../table/connection.ts', () => ({ confirmDesktop() {}, tileSession() {}, libraryFetch() {}, masterFetch() {}, logPage() {} }));

const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const [mira, ivar, lev, ada, rest] = [1, 2, 3, 4, 9].map(uuid) as [string, string, string, string, string];
const hero = (id: string, name: string, state: RestHero['state'], more: Partial<RestHero> = {}): RestHero => ({ id, name, color: colors[0], portrait: null, state, ...more });
const token = (id: string, name: string): Token => ({ id, name, kind: 'hero', portrait: null, color: colors[0], x: 1, y: 1 });
const view = (more: Partial<View> = {}, about: Partial<NonNullable<View['rest']>> = {}): View => ({
  tokens: [token(mira, 'Мира'), token(ivar, 'Ивар')], map: null, turn: null, fogRevision: 0, online: [mira, lev], gmHeroes: [ada],
  rest: { id: rest, kind: 'long', phase: 'gather', by: 'Мира', heroes: [hero(mira, 'Мира', 'ready'), hero(ivar, 'Ивар', 'wait')], ...about }, ...more,
});
const none = new Map<string, string>(), part = { images: none, send: () => {}, disabled: false };
const shown = (scene: View) => restRows(scene, none).map(({ face, note, acts }) => [face.name, note, ...acts.map(act => act.key + ' ' + act.label)]);

it('tells what each hero is busy with and what the GM can do', () => {
  expect(shown(view({}, { heroes: [
    hero(mira, 'Мира', 'ready'), hero(ivar, 'Ивар', 'wait'), hero(lev, 'Лев', 'wait'), hero(ada, 'Ада', 'ready', { byGm: true }),
    hero(uuid(5), 'Бран', 'out', { why: 'soon', wait: 960 }), hero(uuid(6), 'Гил', 'out', { why: 'down' }), hero(uuid(7), 'Дор', 'out', { why: 'dead' }),
  ] }))).toEqual([
    ['Мира', 'Готов', 'out Без него'], ['Ивар', 'Нет связи', 'ready Отдыхает', 'out Без него'], ['Лев', 'Ждём ответа', 'ready Отдыхает', 'out Без него'],
    ['Ада', 'Ведёте вы', 'out Без него'], ['Бран', 'Долгий был, ждать 16 ч', 'ready Всё равно отдыхает'], ['Гил', 'Ноль хитов'], ['Дор', 'Погиб'],
  ]);
  // Everybody rests by an own press: to a player who is here the GM only gives the leave, and the button says so.
  const tired = [hero(lev, 'Лев', 'out', { why: 'soon', wait: 960 }), hero(ivar, 'Ивар', 'out', { why: 'soon', wait: 960 })];
  for (const phase of ['gather', 'rest'] as const) expect(shown(view({}, { phase, heroes: tired })).map(row => row[2])).toEqual(['ready Разрешить', 'ready Всё равно отдыхает']);
  expect(shown(view({ aside: [lev] }, { heroes: tired }))[0]![2]).toBe('ready Всё равно отдыхает');
  // A mark of the GM on a player who is here can be taken back.
  expect(shown(view({}, { heroes: [hero(mira, 'Мира', 'ready', { byGm: true }), hero(lev, 'Лев', 'out', { byGm: true }), hero(ivar, 'Ивар', 'ready', { byGm: true })] }))).toEqual([
    ['Мира', 'Отметили вы', 'out Без него', 'wait Ждать ответа'], ['Лев', 'Без отдыха', 'ready Отдыхает', 'wait Ждать ответа'], ['Ивар', 'Нет связи, отдыхает', 'out Без него'],
  ]);
  expect(shown(view({}, { kind: 'short', phase: 'rest', heroes: [
    hero(lev, 'Лев', 'ready', { dice: 2 }), hero(ivar, 'Ивар', 'ready'), hero(mira, 'Мира', 'done'), hero(uuid(5), 'Бран', 'out')] }))).toEqual([
    ['Лев', 'Выбирает, костей: 2', 'done Закончить за него'], ['Ивар', 'Нет связи', 'done Закончить за него'], ['Мира', 'Готово'], ['Бран', 'Без отдыха', 'ready Отдыхает']]);
  expect(shown(view({}, { heroes: [hero(mira, 'Мира', 'out', { why: 'soon', wait: 25 })] }))[0]![1]).toBe('Долгий был, ждать 25 мин');
});

it('sends what the server understands, and never an id of its own', () => {
  const gather = view(), choosing = view({}, { phase: 'rest', heroes: [hero(mira, 'Мира', 'done'), hero(lev, 'Лев', 'ready')] });
  const sent = [callCommand('long'), restCommand(gather, { hero: ivar, as: 'out' }), restCommand(gather, 'begin'), restCommand(choosing, 'finish'),
    restCommand(gather, { stop: ' Здесь опасно ' }), restCommand(choosing, { stop: '' })];
  expect(sent).toEqual([
    { type: 'rest', change: { kind: 'call', what: 'long' } }, { type: 'rest', change: { kind: 'seat', rest, hero: ivar, as: 'out' } },
    { type: 'rest', change: { kind: 'begin', rest } }, { type: 'rest', change: { kind: 'finish', rest } },
    { type: 'rest', change: { kind: 'stop', rest, why: 'Здесь опасно' } }, { type: 'rest', change: { kind: 'stop', rest } },
  ]);
  for (const cmd of sent) expect(command.safeParse({ ...cmd, context: uuid(8) }).error).toBeUndefined();
  // Too late, or nobody to begin with.
  expect([restCommand(gather, 'finish'), restCommand(choosing, 'begin'), restCommand(view({}, { phase: 'over' }), { stop: '' }), restCommand(view({ rest: undefined }), 'begin'),
    restCommand(view({}, { heroes: [hero(ivar, 'Ивар', 'wait')] }), 'begin')]).toEqual([undefined, undefined, undefined, undefined, undefined]);
  expect(restNote(choosing)).toBe('Лев: хиты и запасы вернутся, подготовка заклинаний останется прежней.');
});

it('offers a rest outside a fight and leaves the button out while there is one', () => {
  const show = (more: Partial<View>) => /<div data-part="rest-call">.*?<\/button>/.exec(renderToStaticMarkup(<GmUi><GmParty {...part} view={view({ rest: undefined, ...more })} /></GmUi>))?.[0] ?? '';
  for (const calm of [{}, { rest: view({}, { phase: 'over' }).rest }]) {
    expect(show(calm)).toContain('Отдых');
    expect(show(calm)).not.toContain('disabled');
  }
  const fight: Partial<View> = { initiative: { order: [mira], round: 1, revision: 1 } };
  for (const more of [{ rest: view().rest }, fight, { tokens: [] }]) expect(show(more)).toBe('');
  // The group fights in another scene.
  expect(show({ live: { ...view(), ...fight } })).toMatch(/aria-disabled="true"[^]*После боя/);
});

it('opens the panel for any rest, wherever the GM stands, and tells the end only to who has seen the rest', () => {
  const show = (scene: View) => renderToStaticMarkup(<GmRest {...part} view={scene} />);
  const page = show(view({ locationId: 'home', activeId: 'run' }));
  for (const word of ['Долгий отдых', 'Готовы 1 из 2', 'Предлагает Мира', 'Нет связи', 'Начать с готовыми', 'Отклонить', 'Кто не ответил, останется без отдыха.']) expect(page).toContain(word);
  for (const word of ['Закончить отдых', 'Прервать']) expect(show(view({}, { phase: 'rest', heroes: [hero(mira, 'Мира', 'ready')] }))).toContain(word);
  expect([show(view({}, { phase: 'over' })), show(view({}, { phase: 'off', stopped: 'empty' })), show(view({ rest: undefined }))]).toEqual(['', '', '']);
  const word = (about: Partial<NonNullable<View['rest']>>) => renderToStaticMarkup(<RestWord rest={view({}, about).rest!} />);
  expect(word({ phase: 'over' })).toContain('Отдых окончен, прошло 8 часов');
  expect(word({ phase: 'off', stopped: 'empty' })).toContain('Все передумали');
  expect(word({ phase: 'off', stopped: 'gm' })).toBe('');
  const stop = renderToStaticMarkup(<GmUi><StopForm word="Отклонить" disabled={false} onStop={() => {}} onClose={() => {}} /></GmUi>);
  for (const reason of ['Здесь опасно', 'Не сейчас', 'Вас прервали', 'type="submit"']) expect(stop).toContain(reason);
});
