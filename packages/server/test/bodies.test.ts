import { expect, it } from 'vitest';
import { canPlace } from '@vtt/shared/table/footprint.ts';
import { applyGroup, groupCollision } from '@vtt/shared/table/groups.ts';
import type { Cell } from '@vtt/shared/table/protocol.ts';
import { battle, token } from './battle-fixture.ts';
import { ack } from './table-fixture.ts';

// Решение владельца, around-combat.md, «Тела»: по телу убитого нельзя ни пройти, ни встать на него. Рой делит клетку, пока жив: SRD 5.1, с. 389.
const kill = { kind: 'damage', amount: 999 } as const;
async function table(kind: string) {
  const game = await battle({ kind }), { gm, hero } = game;
  const at = (id = hero): Cell => { const { x, y } = token(gm, id); return { x, y }; };
  return { ...game, at,
    push: (to: Cell) => gm.send({ type: 'push', id: hero, at: to, context: gm.view.locationId! }),
    relocate: (id: string, to: Cell) => gm.send({ type: 'move', id, turn: gm.view.turn, relocate: true, from: at(id), at: to }) };
}

it.each(['goblin', 'swarm-of-rats'])('на тело не встать ни толчком, ни рукой ГМа, и само оно ни на кого не ложится: %s', async kind => {
  const { gm, hero, friend, foe, health, push, relocate, at } = await table(kind), cell = at(foe);
  expect(canPlace(gm.view.tokens, token(gm, hero), cell)).toBe(kind !== 'goblin');
  ack(await health(foe, kill));
  expect(canPlace(gm.view.tokens, token(gm, hero), cell)).toBe(false);
  expect(await push(cell)).toMatchObject({ type: 'reject', reason: 'blocked' });
  expect(await relocate(hero, cell)).toMatchObject({ type: 'reject' });
  expect(await relocate(foe, at(friend))).toMatchObject({ type: 'reject' });
  expect([at(), at(foe)]).toEqual([{ x: 2, y: 4 }, cell]);
});

it('живой рой не встаёт на чужое тело', async () => {
  const { gm, hero, foe, health, relocate, at } = await table('swarm-of-rats');
  ack(await health(hero, kill));
  expect(token(gm, hero).defeated).toBe(true);
  expect(await relocate(foe, at())).toMatchObject({ type: 'reject' });
});

it('рой погиб в клетке героя: герой поворачивается, сходит, отмена возвращает его, а сам он обратно не встаёт', async () => {
  const { gm, hero, foe, health, put, relocate, step, at } = await table('swarm-of-rats'), cell = at();
  await put(foe, cell.x, cell.y);
  ack(await health(foe, kill));
  ack(await gm.send({ type: 'figure', id: hero, revision: token(gm, hero).figureRevision ?? 0, figure: { size: 'medium', side: 'party', facing: 90 } }));
  ack(await step());
  expect(at()).toEqual({ x: cell.x - 1, y: cell.y });
  expect(await relocate(hero, cell)).toMatchObject({ type: 'reject' });
  ack(await gm.send({ type: 'undo', id: gm.view.log!.at(-1)!.id, context: gm.view.locationId! }));
  expect(at()).toEqual(cell);
});

it('группу не открыть поверх тела роя, а тело под живым другим группам не мешает', async () => {
  const { gm, hero, foe, health, put, at } = await table('swarm-of-rats'), cell = at();
  await put(foe, cell.x, cell.y);
  ack(await health(foe, kill));
  const mob = (id: string, to: Cell) => ({ ...token(gm, foe), id, ...to, defeated: undefined, stats: undefined, hidden: true });
  const [near, over] = [mob('near', { x: 8, y: 8 }), mob('over', cell)];
  const own = [token(gm, hero), token(gm, foe)];
  expect(groupCollision(own, new Set(), false)).toBeUndefined();
  expect(groupCollision([...own, near], new Set([near.id]), false)).toBeUndefined();
  const body = [token(gm, foe), over];
  expect(groupCollision(body, new Set([over.id]), false)).toEqual(cell);
  expect(applyGroup(body, { type: 'group', previous: null, name: 'Засада', hidden: false, expected: [], members: [over.id] })).toBe('occupied');
});
