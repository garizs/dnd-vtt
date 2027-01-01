import { expect, it } from 'vitest';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import type { Campaign } from '../src/locations.ts';
import { monsterDetails } from '../src/srd/catalog.ts';
import { battle, profile, token, type Client } from './battle-fixture.ts';
import { answer, play } from './battle-play.ts';
import { rowOf } from './spell-fixture.ts';
import { ack, database, lastSave, setup } from './table-fixture.ts';

const mates = (gm: Client, hero: string) => gm.view.tokens.filter(t => t.master?.id === hero);
const everywhere = (campaign: Campaign, id: string) => campaign.scenes.filter(s => s.tokens.some(t => t.id === id)).map(s => s.id);
const near = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

/** Герой с призванным и раненым спутником на первой карте и волк на второй. */
async function called(id: string) {
  const path = database();
  const table = await battle({ path, more: { slots: { max: [4, 3, 3, 0, 0, 0, 0, 0, 0], used: Array(9).fill(0) }, spells: [...profile.spells, rowOf(id)] } });
  const { gm, player, hero, health } = table, home = gm.view.activeId!;
  ack(await play(player, hero, id, { point: { x: 3, y: 6 } }));
  for (let n = 0; n < 9 && player.view.prompts?.length; n++) ack(await answer(player, player.view.prompts[0]!.choices[0]!.id));
  const [pet] = mates(gm, hero);
  ack(await health(pet!.id, { kind: 'damage', amount: 3 }));
  const cave = ack(await gm.send({ type: 'createScene', name: 'Пещера', music: null })).id!;
  const wolf = ack(await gm.send({ ...monsterDetails('wolf')!.mob, type: 'add', hidden: false, at: { x: 9, y: 4 } })).id!;
  ack(await gm.send({ type: 'selectScene', id: home }));
  const show = async (scene: string, by: Client = gm) => ack(await by.send({ type: 'showScene', id: scene }));
  const calling = (scene: string) => lastSave(path).scenes.find(s => s.id === scene)!.engine?.active.find(a => a.kind === 'being' && a.bearer === pet!.id);
  return { ...table, path, home, cave, wolf, pet: pet!.id, show, calling };
}

// PHB RU, с. 260 (скакун ходит сам), TCE RU, с. 109 (дух зверя ходит сразу после хозяина).
it.each([['find-steed', 'own'], ['summon-beast', 'afterMe']] as const)('%s идёт за хозяином на другую карту, в бой и обратно', async (id, turn) => {
  const { app, gm, tv, hero, friend, pet, wolf, path, home, cave, show, calling } = await called(id);
  const { current, max } = token(gm, pet).health!, before = calling(home)!;
  expect(before).toMatchObject({ order: turn });
  expect(current).toBe(max - 3);
  await show(cave);
  expect(token(gm, pet).away).toBeUndefined();
  expect(near(token(gm, pet), token(gm, hero))).toBeLessThanOrEqual(2);
  expect(tv.view.tokens.map(t => t.id)).toContain(pet);
  expect(token(gm, pet).health).toMatchObject({ current, max });
  expect(everywhere(lastSave(path), pet)).toEqual([cave]);
  expect(calling(cave)).toEqual(before);

  ack(await gm.send({ type: 'turn', id: hero }));
  const { order } = gm.view.initiative!;
  expect([...order].sort()).toEqual([hero, friend, pet, wolf].sort());
  if (turn === 'afterMe') expect(order[order.indexOf(hero) + 1]).toBe(pet);

  await app.close();
  const again = await setup(path);
  expect(mates(again.gm, hero)).toMatchObject([{ id: pet, health: { current, max } }]);
  await show(home, again.gm);
  expect(mates(again.gm, hero)).toMatchObject([{ id: pet, health: { current, max } }]);
  expect(everywhere(lastSave(path), pet)).toEqual([home]);
  // Прошло одно начало хода хозяина, больше ничего в сроке не сдвинулось.
  expect(calling(home)).toEqual({ ...before, expiry: before.expiry.map(e => e.rounds ? { ...e, rounds: e.rounds - 1 } : e) });
});

it('отмена перехода возвращает спутника на прежнее место, даже если его успели ранить, и не оставляет второго', async () => {
  const { gm, hero, pet, path, home, cave, show, health } = await called('find-steed');
  const { x, y } = token(gm, pet);
  const undo = async (cause: string) => ack(await gm.send({ type: 'undo', id: gm.view.log!.findLast(e => e.cause === cause && !e.undone)!.id }));
  await show(cave);
  await undo('showScene');
  expect(gm.view.activeId).toBe(home);
  expect(token(gm, pet)).toMatchObject({ x, y });
  expect(everywhere(lastSave(path), pet)).toEqual([home]);

  await show(cave);
  const { current } = token(gm, pet).health!;
  ack(await health(pet, { kind: 'damage', amount: 2 }));
  await undo('showScene');
  expect(everywhere(lastSave(path), pet)).toEqual([home]);
  expect(token(gm, pet).away).toBeUndefined();
  expect(token(gm, pet).health!.current).toBe(current - 2);
  expect(near(token(gm, pet), token(gm, hero))).toBeLessThanOrEqual(3);
});

it('заготовку спутник не пачкает: приходит с расстановкой, при отказе от боя возвращается', async () => {
  const { gm, player, hero, friend, pet, path, home, cave } = await called('summon-beast');
  ack(await gm.send({ type: 'selectScene', id: cave, prep: true }));
  const start = async () => ack(await gm.send({ type: 'startScene', id: cave })).id!;
  const finish = async (go: boolean) => ack(await gm.send({ type: 'finishInitiative', context: gm.view.locationId!, start: go, ...(go && { force: true }),
    call: gm.view.initiativeCall!.id, revision: gm.view.initiativeCall!.revision }));
  let run = await start();
  expect(everywhere(lastSave(path), pet)).toEqual([run]);
  await finish(false);
  expect(gm.view.activeId).toBe(home);
  expect(everywhere(lastSave(path), pet)).toEqual([home]);
  expect(token(gm, pet).away).toBeUndefined();

  run = await start();
  await finish(true);
  expect(everywhere(lastSave(path), pet)).toEqual([run]);
  const { order } = gm.view.initiative!;
  expect(order).toHaveLength(4);
  expect(order[order.indexOf(hero) + 1]).toBe(pet);
  expect(near(token(gm, pet), token(gm, hero))).toBeLessThanOrEqual(2);
  expect(player.view.tokens.map(t => t.id)).toEqual(expect.arrayContaining([hero, friend, pet]));
});

// TCE RU, с. 109, 19: без приказа дух и защитник не действуют, но двигаются сами. Ведёт их хозяин, со своего телефона.
it('ход спутника без приказа остаётся у хозяина: он его двигает и заканчивает ход', async () => {
  const { gm, player, guest, hero, pet, turn } = await called('summon-beast');
  await turn(hero);
  ack(await player.send({ type: 'advance', id: hero, revision: player.view.initiative!.revision }));
  expect(gm.view.turn).toBe(pet);
  expect(player.view.battle?.find(row => row.id === pet)).toMatchObject({ cards: [] });
  expect(guest.view.battle?.some(row => row.id === pet)).toBeFalsy();
  const figure = token(player, pet), { x, y } = figure, { revision } = player.view.initiative!;
  ack(await player.send({ type: 'move', id: pet, from: { x, y }, at: { x, y: y + 1 }, turn: pet, revision: actionsOf(figure).revision, initiativeRevision: revision,
    preview: { path: [{ x, y }, { x, y: y + 1 }], cost: 5, risk: false } }));
  expect(token(gm, pet)).toMatchObject({ x, y: y + 1 });
  ack(await player.send({ type: 'advance', id: pet, revision: player.view.initiative!.revision }));
  expect(gm.view.turn).not.toBe(pet);
});
