import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { colors, command, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { fromFlags } from '@vtt/shared/table/effects.ts';
import { guestCommand, guestModel } from './guest-model.ts';
import { useHealthPanel } from './HealthPanel.tsx';
import { PlayGuest } from './PlayGuest.tsx';

vi.mock('./connection.ts', () => ({ tileSession() {}, libraryFetch() {} }));

const id = '00000000-0000-4000-8000-000000000001', foe = '00000000-0000-4000-8000-000000000002';
const hero = (more: Partial<Token> = {}): Token => ({ id, name: 'Ивар', kind: 'hero', portrait: null, color: colors[0], x: 2, y: 2,
  movement: { speed: 30, spent: 0 }, actions: { action: null, bonus: false, reaction: false, revision: 4 }, ...more });
const goblin: Token = { id: foe, name: 'Гоблин', kind: 'mob', portrait: null, color: colors[4], x: 6, y: 2 };
const view = (me = hero(), more: Partial<View> = {}): View => ({ tokens: [me, goblin], map: null, self: id, turn: id, initiative: { order: [id, foe], round: 1, revision: 7 }, ...more });
const reasons = (scene: View) => { const { main, acts } = guestModel(scene); return Object.fromEntries([main, ...acts.com!].map(tile => [tile.key, tile.reason])); };

it('gives a hero without a sheet the common actions and marks what is spent', () => {
  const own = guestModel(view());
  expect([own.pages.map(p => p.key), own.main.key, own.acts.com!.map(tile => tile.key)]).toEqual([['com'], 'action', ['dash', 'disengage', 'prone', 'bonus', 'ready', 'reaction', 'interact']]);
  expect(Object.values(reasons(view())).every(reason => reason === null)).toBe(true);
  for (const tile of [own.main, ...own.acts.com!]) {
    const cmd = guestCommand(view(), tile)!;
    expect(cmd).toMatchObject({ type: 'action', id, revision: 4, initiativeRevision: 7, change: { kind: tile.key } });
    expect(command.safeParse({ ...cmd, context: foe }).error).toBeUndefined();
  }
  const spent = { action: 'dash', bonus: true, reaction: false, revision: 5 } as const;
  expect(reasons(view(hero({ actions: spent })))).toMatchObject({ action: 'Действие потрачено', dash: 'Действие потрачено', bonus: 'Бонусное действие потрачено', reaction: null, prone: null });
  // PHB 2014 p. 72. One more action of the same turn.
});

it('leaves only the reaction in the turn of another', () => {
  const scene = view(hero(), { turn: foe });
  expect(reasons(scene)).toMatchObject({ action: 'Не ваш ход', prone: 'Не ваш ход', reaction: null });
  expect(guestModel(scene).reactions.map(tile => tile.key)).toEqual(['reaction']);
  const waiting = view(hero({ actions: { action: 'used', bonus: false, reaction: false, ready: 'pending', revision: 1 } }), { turn: foe });
  expect(guestModel(waiting).reactions.map(tile => [tile.key, tile.reason])).toEqual([['reaction', null], ['release', null]]);
});

it('stands up for a half of the speed while the movement lasts', () => {
  const lying = (spent: number) => hero({ effects: fromFlags(id, { prone: true }), movement: { speed: 30, spent } });
  const { acts } = guestModel(view(lying(0)));
  expect(acts.com!.find(tile => tile.key === 'stand')).toMatchObject({ reason: null, hint: 'Стоит 15 фт движения' });
  expect(reasons(view(lying(20))).stand).toBe('Не хватает движения');
});

it('draws the gathering, the own turn and the turn of another', () => {
  const send = () => {};
  const Guest = ({ scene }: { scene: View }) => <PlayGuest view={scene} images={new Map()} send={send} disabled={false} error="" hp={useHealthPanel(scene, send, false, '')} tools={() => null} onRest={() => {}} />;
  const show = (scene: View) => renderToStaticMarkup(<Guest scene={scene} />);
  const place = show(view(hero({ x: 0, y: 0, away: true }), { turn: null, initiative: undefined, initiativeCall: { id: foe, revision: 0, entries: {}, bonuses: {} },
    muster: { call: foe, zone: 'f'.repeat(36), heroes: [{ id, name: 'Ивар', color: colors[0], portrait: null, state: 'place' }] } }));
  for (const part of ['Где встанете?', 'data-look="entry"', 'data-phase="place"', 'Выбирает место']) expect(place).toContain(part);
  const own = show(view());
  for (const part of ['data-mode="turn"', 'data-look="move"', 'aria-label="Рывок', 'Хиты']) expect(own).toContain(part);
  const calm = show(view(hero(), { turn: null, initiative: undefined }));
  for (const part of ['data-part="rest-ask"', 'data-upright', 'Отдых']) expect(calm).toContain(part);
  expect(own).not.toContain('rest-ask');
  const other = show(view(hero(), { turn: foe }));
  expect(other).toContain('data-mode="watch"');
  expect(other).not.toContain('data-look="move"');
});
