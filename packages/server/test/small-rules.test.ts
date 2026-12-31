import { expect, it } from 'vitest';
import { spendLair } from '@garizs/dnd-core/creatureTurn';
import type { Cell, Token } from '@vtt/shared/table/protocol.ts';
import { handlers } from '../src/battle-lair.ts';
import type { Ctx } from '../src/modules.ts';
import { battle, token } from './battle-fixture.ts';
import { ack } from './table-fixture.ts';

async function table(options: Parameters<typeof battle>[0] = {}) {
  const game = await battle(options), { gm, player, hero, settle } = game;
  return { ...game,
    hide: async (what: object, at: Cell) => ack(await gm.send({ type: 'place', context: gm.view.locationId, revision: gm.view.fieldRevision!,
      change: { kind: 'put', what: { custom: what } as never, cells: [at], secret: true } })),
    walk: async (x: number, y: number) => {
      const t = token(gm, hero);
      ack(await player.send({ type: 'move', id: hero, turn: gm.view.turn, from: { x: t.x, y: t.y }, at: { x, y }, revision: t.actions?.revision ?? 0,
        initiativeRevision: gm.view.initiative!.revision }));
      await settle();
    } };
}

it('герой, которого толкнули в скрытую стену, останавливается, и стена открыта', async () => {
  const { gm, hero, player, turn, settle, hide } = await table();
  await hide({ name: 'Стена', art: 'damage:force', closed: true }, { x: 2, y: 2 });
  await turn(hero);
  await settle();
  expect(player.view.field).toBeUndefined();
  ack(await gm.send({ type: 'push', id: hero, at: { x: 2, y: 1 } }));
  expect([token(gm, hero).y, player.view.field?.map(one => one.name)]).toEqual([3, ['Стена']]);
});

it('ловушка, которую герой прошёл, после отмены того шага остаётся открытой', async () => {
  const { gm, hero, player, turn, settle, hide, walk } = await table();
  await hide({ name: 'Яма', art: 'damage:force', trap: true, damage: { dice: '1d4', type: 'fire' } }, { x: 1, y: 4 });
  await turn(hero);
  await settle();
  await walk(1, 4);
  const sprung = gm.view.undo!.id;
  await walk(0, 4);
  ack(await gm.send({ type: 'undo', id: sprung }));
  expect([token(gm, hero).x, player.view.field?.map(one => one.name)]).toEqual([0, ['Яма']]);
});

it('моб бьёт гостя без листа: попадание и урон сразу, мастера ни о чём не спрашивают', async () => {
  const { gm, foe, friend, put, turn, settle, strike } = await table();
  await put(friend, 3, 5);
  await turn(foe);
  await settle();
  ack(await strike(0, friend));
  expect(gm.view.prompts).toBeUndefined();
  expect(gm.view.log!.at(-1)!.outcome!.results).toMatchObject([{ id: friend, hit: expect.any(Boolean) }]);
});

// SRD, тролль: 10 хитов в начале хода. Костей нет, но это лечение, а не урон.
it('регенерация уходит на экраны лечением, мастеру видно, сколько хитов вернулось', async () => {
  const { gm, tv, foe, health, turn, settle } = await table({ kind: 'troll' }), { max } = token(gm, foe).health!;
  ack(await health(foe, { kind: 'set', current: max - 4, max, temp: 0 }));
  await turn(foe);
  await settle();
  expect(token(gm, foe).health!.current).toBe(max);
  expect(gm.view.log!.at(-1)!.outcome!.results).toMatchObject([{ id: foe, amount: 10, applied: 4, healing: { total: 10 } }]);
  expect(JSON.stringify(tv.traffic)).not.toContain('"applied"');
});

it('новое действие логова не получает номер удалённого, которое только что было', () => {
  const token = { kind: 'mob', lair: [{ id: 'lair:1', text: 'Туман' }], spent: spendLair(undefined, 1, 'lair:1') } as unknown as Token;
  const write = (...acts: string[]) => { handlers.lair!({ type: 'lair', id: 'x', acts } as never, { token } as unknown as Ctx); return token.lair; };
  expect(write('Град')).toEqual([{ id: 'lair:2', text: 'Град' }]);
  expect(write('Град', 'Лёд')).toEqual([{ id: 'lair:2', text: 'Град' }, { id: 'lair:3', text: 'Лёд' }]);
});
