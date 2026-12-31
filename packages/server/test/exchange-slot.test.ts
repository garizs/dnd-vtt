import { expect, it } from 'vitest';
import { commandFor } from './battle-play.ts';
import { unpack } from '../src/saved-hero.ts';
import { battle, token } from './battle-fixture.ts';
import { ack, database, fileFor, lastSave } from './table-fixture.ts';

async function sorcerer() {
  const path = database(), game = await battle({ path, nickname: 'Сова', more: {
    inventory: [], money: { cp: 0, sp: 0, ep: 0, gp: 5, pp: 0 }, xp: 10, spells: [], abilities:['flexible-casting-creating-spell-slots','flexible-casting-converting-spell-slot'].map(key=>({
      key, id:key+'#0', economy:'bonus', cost:null, addsAction:false, perTurn:null,
    })),
    pact: { level: 2, max: 1, used: 0 }, resources: [{ id: 'sorcery-points', max: 5, used: 1, reset: 'long', unlimited: false }],
  } });
  const { gm, hero, player } = game;
  await game.turn(hero);
  const me = () => token(gm, hero);
  const create = (level:number) => commandFor(gm,hero,c => c.art==='flexible-casting-creating-spell-slots' &&
    [c.name,c.part].some(n=>n?.includes('Ячейка '+level+' круга')));
  const convert = (level:number) => commandFor(gm,hero,'flexible-casting-converting-spell-slot',{slot:level});
  const paidSlots = () => gm.view.battle?.find(b=>b.id===hero)?.cards
    .filter(c => c.art==='flexible-casting-converting-spell-slot' && !c.reason) ?? [];
  const ask = (pick:string) => pick.startsWith('create:') ? create(+pick.slice(7)) : convert(+pick.slice(5));
  const paid = () => player.view.sheet!.resources.find(r => r.id === 'sorcery-points')!.used;
  return { ...game, path, me, ask, paid, paidSlots };
}

it('Н-24. Новая ячейка в копии, запрет привилегий игроку, одна цена и полная отмена', async () => {
  const game = await sorcerer(), { gm, guest, hero, me, ask, paid, path, paidSlots } = game;
  const cmd = ask('create:2');
  expect(await guest.send(cmd)).toMatchObject({ type: 'reject', reason: 'access' });
  expect(await gm.send(ask('create:3'))).toMatchObject({ type:'reject' });
  // I круг только обычный, II круг пока только из договора. Принудительная
  // подмена круга готовой карточки и любая устаревшая версия запрещены.
  expect(paidSlots().map(c=>c.level)).toEqual([1,2]);
  expect(await gm.send({ ...ask('take:1'),pick:{slot:2} })).toMatchObject({ type:'reject' });
  expect(await gm.send({ ...ask('pact:2'),pick:{slot:1} })).toMatchObject({ type:'reject' });
  for (const k of ['revision','initiativeRevision'] as const)
    expect(await gm.send({ ...cmd, [k]: cmd[k]! + 1 })).toMatchObject({ type: 'reject', reason: 'stale' });
  expect(paid()).toBe(1);
  ack(await gm.send(cmd));
  const copy = () => JSON.parse(unpack(lastSave(path).sheets![hero]!.saved!.character));
  expect(copy().resourceEffects.createdSlots[1]).toBe(1);
  const home = await fileFor(game, hero);
  expect(home.statusCode).toBe(200);
  expect(home.json()).toMatchObject({ character: { resourceEffects: { createdSlots: [0, 1, 0, 0, 0, 0, 0, 0, 0] } },
    live: { resources: [{ id: 'sorcery-points', used: 4 }] } });
  expect(me().slots!.levels).toContainEqual({ level: 2, max: 1, current: 1 });
  expect(me().actions?.bonus).toBe(true);
  expect(paid()).toBe(4);
  expect(await gm.send(cmd)).toMatchObject({ type: 'reject', reason: 'stale' });
  expect(paidSlots()).toHaveLength(0);
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect(paid()).toBe(1);
  expect(copy().resourceEffects?.createdSlots?.[1]).toBeFalsy();
  expect(me().slots!.levels.some(s => s.level === 2)).toBe(false);
  expect(me().actions?.bonus).toBeFalsy();
});

it.each(['take:1', 'pact:2'])('Н-24. Только указанный запас и ни единицы сверх предела (%s)', async pick => {
  const { gm, player, hero, foe, me, ask, paid, turn, paidSlots } = await sorcerer();
  const stale = ask(pick);
  await turn(foe);
  expect(await gm.send(stale)).toMatchObject({ type: 'reject' });
  expect(paidSlots()).toHaveLength(0);
  await turn(hero);
  ack(await gm.send(ask(pick)));
  expect(paid()).toBe(0);
  expect(player.view.sheet!.pact!.used).toBe(pick === 'pact:2' ? 1 : 0);
  expect(me().slots!.levels[0]!.current).toBe(pick === 'take:1' ? 3 : 4);
  await turn(hero);
  expect(paidSlots()).toHaveLength(0);
});
