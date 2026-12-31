import { MusterPanel } from '@garizs/dnd-ui/table/GmPanels';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { fillFog, paintFog } from '@vtt/shared/table/fog.ts';
import { command, defaultGrid, colors, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { MusterSeat } from '../table/MusterSeat.tsx';
import { seatsOf } from '../table/battle-model.ts';
import { musterSeats, placeAt } from '../table/muster.ts';
import { TableUi } from '../table/Ui.tsx';
import { recruitsOf, rollCommand, startOf, surpriseCommand, totalCommand, totalProblem, zoneCommand } from './muster.ts';

vi.mock('../table/connection.ts', () => ({ confirmDesktop() {}, tileSession() {}, libraryFetch() {}, masterFetch() {}, logPage() {} }));

const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const [call, mira, ivar, goblin, lev] = [1, 2, 3, 4, 5].map(uuid) as [string, string, string, string, string];
const token = (id: string, name: string, kind: Token['kind'], x: number, more: Partial<Token> = {}): Token => ({
  id, name, kind, portrait: null, color: colors[0], x, y: 2, movement: { speed: 30, spent: 0 }, health: { current: 9, max: 9, temp: 0 }, ...more,
});
const rect = (...points: { x: number; y: number }[]) => ({ kind: 'rect', points, radius: 0 } as const);
/** Three by three cells without the one where Мира stands already. */
const zone = paintFog(paintFog(fillFog(defaultGrid, false), defaultGrid, rect({ x: 1, y: 1 }, { x: 3, y: 3 }), true), defaultGrid, rect({ x: 2, y: 2 }, { x: 2, y: 2 }), false);
const seat = (id: string, name: string, state: 'place' | 'roll' | 'ready', total?: number) => ({ id, name, color: colors[0], portrait: null, state, total });
const view = (more: Partial<View> = {}): View => ({
  tokens: [token(mira, 'Мира', 'hero', 2), token(ivar, 'Ивар', 'hero', 0, { y: 0, away: true }), token(lev, 'Лев', 'hero', 3), token(goblin, 'Гоблин 1', 'mob', 6)],
  map: null, turn: null, fogRevision: 0, mapRevision: 2, locationId: 'run', activeId: 'run', template: 'draft', online: [mira, ivar], gmHeroes: [lev],
  initiativeCall: { id: call, revision: 3, bonuses: {}, surprised: [goblin], entries: {
    [mira]: { id: uuid(6), kind: 'digital', mode: 'disadvantage', faces: [17, 12], bonus: 3, total: 15 }, [goblin]: { id: uuid(7), kind: 'physical', total: 14 } } },
  muster: { call, zone, heroes: [seat(mira, 'Мира', 'ready', 15), seat(ivar, 'Ивар', 'place'), seat(lev, 'Лев', 'roll')] }, ...more,
});
const none = new Map<string, string>();

it('shows how far each hero is and who leads it', () => {
  const recruits = recruitsOf(view({ online: [mira] }), none);
  expect(recruits.map(({ id, state, d20, total, seat }) => ({ id, state, d20, total, seat }))).toEqual([
    { id: mira, state: 'ready', d20: 12, total: 15, seat: undefined },
    { id: ivar, state: 'place', d20: undefined, total: undefined, seat: 'нет связи' },
    { id: lev, state: 'roll', d20: undefined, total: undefined, seat: 'ведёте вы' },
  ]);
  const page = renderToStaticMarkup(<TableUi><MusterPanel heroes={recruits} onPlace={() => {}} onRoll={() => {}} onTotal={() => {}} onCancel={() => {}} onStart={() => {}} /></TableUi>);
  expect(page).toContain('Ждём: 2');
  // The GM corrects any result, also of a mob, and sees who is caught off guard.
  expect(seatsOf(view(), none).map(s => [s.id, s.initiative, s.surprised])).toEqual([[mira, 15, undefined], [goblin, 14, true], [ivar, null, undefined], [lev, null, undefined]]);
});

it('sends what the server understands', () => {
  const scene = view(), sent = [
    rollCommand(scene, lev), totalCommand(scene, goblin, -2), surpriseCommand(scene, mira), surpriseCommand(scene, goblin),
    // The rectangle is pulled from any corner, and beyond the edge it ends at the edge.
    zoneCommand(scene, { from: { x: 4, y: 3 }, to: { x: 2, y: -1 }, on: false })!, placeAt({ ...scene, self: ivar }, { x: 1, y: 3 }) as object,
  ];
  // The mode is not named here: only the server knows the advantages of the sheet.
  expect((sent[0] as { roll: object }).roll).toEqual({ kind: 'digital' });
  expect(sent).toMatchObject([
    { id: lev, previous: null, roll: { kind: 'digital' } }, { id: goblin, previous: uuid(7), roll: { kind: 'physical', total: -2 } },
    { ids: [goblin, mira] }, { ids: [] }, { on: false, mapRevision: 2, shape: { points: [{ x: 2, y: 0 }, { x: 4, y: 3 }] } }, { id: ivar, at: { x: 1, y: 3 }, call },
  ]);
  for (const cmd of sent) expect(command.safeParse({ ...cmd, context: uuid(8) }).error).toBeUndefined();
  expect(totalProblem(scene, ivar, 12)).toBe('Сначала место на карте');
  expect([totalProblem(scene, lev, 12), totalProblem(scene, lev, 1000)]).toEqual([null, 'Нужно целое число']);
});

it('leads the phone from a place to the roll and to the others', () => {
  const show = (scene: View) => renderToStaticMarkup(<TableUi><MusterSeat view={scene} send={() => {}} disabled={false} /></TableUi>);
  const own = (self: string, more: Partial<View> = {}) => view({ self, fogRevision: undefined, ...more });
  expect(show(own(ivar))).toContain('Где встанете?');
  expect(placeAt(own(ivar), { x: 2, y: 2 })).toBe('Клетка занята');
  expect(placeAt(own(ivar), { x: 6, y: 5 })).toBe('Выберите зелёную клетку');
  // The own cell again, and a map where everybody stays.
  expect(placeAt(own(lev), { x: 3, y: 2 })).toBeUndefined();
  expect(placeAt(own(ivar, { muster: { ...view().muster!, zone: undefined } }), { x: 1, y: 3 })).toBeUndefined();

  const guest = show(own(lev));
  for (const part of ['Бросить инициативу', 'aria-label="Бонус"']) expect(guest).toContain(part);
  const known = show(own(lev, { initiativeCall: { id: call, revision: 0, entries: {}, bonuses: { [lev]: 4 } } }));
  expect(known).toContain('+4');
  expect(known).not.toContain('aria-label="Бонус"');
  const done = show(own(mira));
  for (const part of ['к20: 12', '15', 'Ждём остальных']) expect(done).toContain(part);
  expect(done).not.toContain('Бросить инициативу');
  // Everybody has rolled: nobody but the GM is waited for.
  const last = show(own(mira, { muster: { ...view().muster!, heroes: [seat(mira, 'Мира', 'ready', 15), seat(lev, 'Лев', 'ready', 9)] } }));
  expect(last).toContain('Бой начинает мастер');
  expect(last).not.toContain('Ждём остальных');

  // The queue of the phone knows the heroes only.
  expect(musterSeats(own(ivar), none).map(s => [s.name, s.initiative, s.waiting])).toEqual([
    ['Мира', 15, undefined], ['Ивар', null, 'Выбирает место'], ['Лев', null, 'Бросает инициативу']]);
});

it('starts a draft, and again the draft of a finished copy', () => {
  const scene = view({ muster: undefined, initiativeCall: undefined, activeId: 'home' });
  expect(startOf(scene)).toEqual({ id: 'draft', then: 'Герои выберут места' });
  expect(startOf({ ...scene, template: undefined, activeId: 'run' })).toEqual({ id: 'run', then: 'Герои уже на карте' });
  expect(startOf({ ...scene, tokens: scene.tokens.filter(t => t.kind === 'hero') })?.blocked).toBeTruthy();
  const locations = [{ id: 'other', name: 'Склеп', template: 'draft', status: 'live' }] as unknown as View['locations'];
  expect(startOf({ ...scene, locations })?.blocked).toBe('Бой этой сцены уже идёт');
  expect(startOf(view())).toBeUndefined();
});

it('goes on with the map of a finished fight while the group stands on it', () => {
  const scene = view({ muster: undefined, initiativeCall: undefined, sceneStatus: 'done' });
  expect(startOf(scene)).toEqual({ id: 'run', then: 'Герои уже на карте' });
  // Elsewhere the same copy gives way to a new one.
  expect(startOf({ ...scene, activeId: 'home' })).toEqual({ id: 'draft', then: 'Герои выберут места' });
  const dead = scene.tokens.map(t => t.kind === 'mob' ? { ...t, defeated: true } : t);
  expect(startOf({ ...scene, tokens: dead })?.blocked).toBe('Мобы повержены');
  expect(startOf({ ...scene, tokens: [...dead, token(uuid(8), 'Страж', 'mob', 9)] })?.blocked).toBeUndefined();

  // In that fight the queue has no body from the former one, but whoever falls now stays in it.
  const fight = { round: 1, revision: 1, order: [mira, goblin, uuid(8)], scores: { [mira]: 15, [uuid(8)]: 9 } };
  const queue = (more: Partial<View>) => seatsOf({ ...scene, turn: mira, initiative: fight, tokens: [...dead, token(uuid(8), 'Страж', 'mob', 9, { defeated: true })], ...more }, none).map(s => s.id);
  expect(queue({})).toEqual([mira, uuid(8)]);
  expect(queue({ initiative: { ...fight, scores: undefined } })).toEqual([mira, goblin, uuid(8)]);
});
