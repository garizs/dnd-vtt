import { randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { fillFog, paintFog } from '@vtt/shared/table/fog.ts';
import { defaultGrid, colors, type Cell, type Command } from '@vtt/shared/table/protocol.ts';
import type { SceneBoard } from '@vtt/shared/table/scenes.ts';
import { monsterDetails } from '../src/srd/catalog.ts';
import { battle } from './battle-fixture.ts';
import { ack, connect, gather, setup } from './table-fixture.ts';

type Client = Awaited<ReturnType<typeof connect>>;
const at = (x: number, y: number) => ({ x, y });
const join = { type: 'join', name: 'Мира', color: colors[0], speed: 30 } as const;
const wolf = { type: 'add', name: 'Волк', speed: 40, color: colors[1], hp: 11, ac: 13, hidden: false, note: '' } as const;
const picture = 'data:image/jpeg;base64,/9j/YWJj';
const token = (client: Client, id: string) => client.view.tokens.find(t => t.id === id)!;
const create = async (gm: Client, name: string, more: object = {}) => ack(await gm.send({ type: 'createScene', name, music: null, prep: true, ...more } as Command)).id!;
/** Выгрузка ZIP: код ответа. */
const exported = async ({ app, gm, key }: Awaited<ReturnType<typeof setup>>) => (await app.inject({ method: 'POST', url: '/api/table/campaigns/export', payload: { kind: 'export' },
  headers: { authorization: 'Bearer ' + key, 'if-match': String(gm.view.campaign!.version) } })).statusCode;

it('рождает сцену заготовкой и копирует её из списка, не уводя ГМа с его сцены', async () => {
  const { gm, player, tv, code } = await setup();
  const mira = ack(await player.send({ ...join, code })).id!, home = gm.view.activeId!;
  const quiet = [player, tv].map(c => c.traffic.length);
  const crypt = await create(gm, 'Склеп');
  expect(gm.view).toMatchObject({ locationId: crypt, activeId: home, prep: true, blank: true });
  expect(token(gm, mira).away).toBe(true);
  // The cell where the party usually comes in is free.
  ack(await gm.send({ ...wolf, at: at(2, 4) }));
  ack(await gm.send({ type: 'selectScene', id: home }));
  const copy = ack(await gm.send({ type: 'copyScene', id: crypt, prep: true })).id!;
  expect(gm.view.locationId).toBe(home);
  expect(gm.view.locations!.map(s => s.name)).toEqual(['Каменная переправа', 'Склеп', 'Склеп (копия)']);
  // The shown scene has heroes on it, its copy has none.
  const second = ack(await gm.send({ type: 'copyScene', id: home, prep: true })).id!;
  ack(await gm.send({ type: 'selectScene', id: second }));
  expect([gm.view.prep, token(gm, mira).away]).toEqual([true, true]);
  ack(await gm.send({ type: 'selectScene', id: copy }));
  expect(gm.view.tokens.filter(t => t.kind === 'mob')).toMatchObject([{ name: 'Волк', ...at(2, 4) }]);
  expect(token(player, mira).away).toBeUndefined();
  expect([player, tv].map(c => c.traffic.length)).toEqual(quiet);
  const run = ack(await gm.send({ type: 'startScene', id: crypt })).id!;
  expect(await gm.send({ type: 'copyScene', id: run, prep: true })).toMatchObject({ reason: 'access' });
});

it('готовит сцену под картинкой на экранах, а показанную не трогает', async () => {
  const { gm, player, tv, code } = await setup();
  ack(await player.send({ ...join, code }));
  const home = gm.view.activeId!, crypt = await create(gm, 'Склеп');
  ack(await gm.send({ type: 'selectScene', id: home }));
  ack(await gm.send({ type: 'present', image: picture, caption: 'Страж' }));
  const quiet = [player, tv].map(c => c.traffic.length);
  for (const cmd of [{ ...wolf, at: at(4, 4) }, { type: 'terrain', revision: 0, mapRevision: 0, change: { kind: 'rules', alternating: true, strictness: 'off' } }] as Command[]) {
    expect(await gm.send({ context: home, ...cmd } as Command)).toMatchObject({ reason: 'paused' });
  }
  ack(await gm.send({ type: 'selectScene', id: crypt, prep: true }));
  const id = ack(await gm.send({ ...wolf, at: at(4, 4) })).id!;
  ack(await gm.send({ type: 'move', id, turn: null, from: at(4, 4), at: at(6, 4), relocate: true } as Command));
  // «Глазами игроков» shows the scene and not the picture that covers the screens.
  expect([gm.view.preview!.presentation, gm.view.uncovered!.presentation, gm.view.uncovered!.tokens.map(t => t.name)]).toEqual([expect.anything(), undefined, ['Волк']]);
  ack(await gm.send({ type: 'hide', id, hidden: true }));
  expect(gm.view.uncovered!.tokens).toEqual([]);
  ack(await gm.send({ type: 'cloneMob', mob: id }));
  ack(await gm.send({ type: 'updateScene', id: crypt, name: 'Гробница', music: null }));
  ack(await gm.send({ type: 'undo', id: gm.view.sceneUndo!.id }));
  expect(gm.view.locations!.at(-1)!.name).toBe('Склеп');
  const other = await create(gm, 'Мост');
  ack(await gm.send({ type: 'reorderScene', before: crypt, after: other }));
  ack(await gm.send({ type: 'copyScene', id: crypt, prep: true }));
  ack(await gm.send({ type: 'deleteScene', id: other }));
  for (const type of ['showScene', 'startScene'] as const) expect(await gm.send({ type, id: crypt })).toMatchObject({ reason: 'paused' });
  expect([player, tv].map(c => c.traffic.length)).toEqual(quiet);
  expect(gm.view.presentation).toBeTruthy();
});

it('отменяет правку открытой сцены и списка, а удар в идущем бою не трогает', async () => {
  const { gm, player, tv, code } = await setup();
  ack(await player.send({ ...join, code }));
  const camp = await create(gm, 'Лагерь');
  const guard = ack(await gm.send({ ...wolf, name: 'Страж', at: at(8, 4) })).id!;
  const crypt = await create(gm, 'Склеп');
  expect(gm.view.sceneUndo).toBeUndefined();
  const first = ack(await gm.send({ ...wolf, at: at(4, 4) })).id!;
  const second = ack(await gm.send({ ...wolf, at: at(5, 4) })).id!;
  // The fight goes on elsewhere, and the last thing in the journal is a blow.
  const run = ack(await gm.send({ type: 'startScene', id: camp })).id!;
  ack(await gm.send({ type: 'finishInitiative', context: run, call: gm.view.initiativeCall!.id, revision: gm.view.initiativeCall!.revision, start: true, force: true }));
  const foe = gm.view.tokens.find(t => t.kind === 'mob')!;
  ack(await gm.send({ type: 'health', id: foe.id, revision: foe.healthRevision ?? 0, change: { kind: 'damage', amount: 3 } }));
  expect(gm.view.sceneUndo).toBeUndefined();
  ack(await gm.send({ type: 'selectScene', id: crypt, prep: true }));
  const quiet = [player, tv].map(c => c.traffic.length), mobs = () => gm.view.tokens.filter(t => t.kind === 'mob').map(t => t.id);
  const undo = async () => ack(await gm.send({ type: 'undo', id: gm.view.sceneUndo!.id })), redo = async () => ack(await gm.send({ type: 'undo', id: gm.view.sceneRedo!.id }));
  expect(gm.view.sceneRedo).toBeUndefined();
  await undo();
  expect(mobs()).toEqual([first]);
  await undo();
  expect([mobs(), gm.view.sceneUndo]).toEqual([[], undefined]);
  await redo();
  expect(mobs()).toEqual([first]);
  await redo();
  expect([mobs(), gm.view.sceneRedo]).toEqual([[first, second], undefined]);
  await undo();
  ack(await gm.send({ type: 'hide', id: first, hidden: true }));
  // Something new has been done since: nothing to bring back.
  expect(gm.view.sceneRedo).toBeUndefined();
  await undo();
  expect([token(gm, first).hidden, gm.view.sceneRedo?.label]).toEqual([false, 'видимость']);
  expect([player, tv].map(c => c.traffic.length)).toEqual(quiet);
  ack(await gm.send({ type: 'deleteScene', id: crypt }));
  expect([gm.view.locationId, gm.view.listUndo?.cause]).toEqual([run, 'deleteScene']);
  expect(gm.view.tokens.find(t => t.id === foe.id)!.health).toMatchObject({ current: 8 });
  const { turn, initiative } = gm.view;
  expect(turn).toBeTruthy();
  ack(await gm.send({ type: 'undo', id: gm.view.listUndo!.id }));
  expect(gm.view.locations!.map(s => s.name)).toEqual(['Каменная переправа', 'Лагерь', 'Склеп', 'Лагерь']);
  // «Продолжить» leads into the same turn, not to the choice of places.
  ack(await gm.send({ type: 'showScene', id: gm.view.locations![0]!.id }));
  expect(gm.view.locations!.find(s => s.id === run)).toMatchObject({ status: 'live', fight: true });
  ack(await gm.send({ type: 'showScene', id: run }));
  expect(gm.view).toMatchObject({ turn, initiative, locationId: run });
  expect([gm.view.muster, token(gm, guard)]).toEqual([undefined, undefined]);
});

it('ставит ещё одного такого же рядом: целого, под тем же именем и туда, где он поместится', async () => {
  const { gm, player, code } = await setup();
  ack(await player.send({ ...join, code }));
  await create(gm, 'Склеп');
  const ogre = { ...wolf, name: 'Огр 2', figure: { size: 'large', side: 'enemy', facing: 90 }, origin: { id: randomUUID(), version: 4 }, portrait: picture, reach: 10, note: 'Спит' } as const;
  const id = ack(await gm.send({ ...ogre, at: at(0, 0) })).id!;
  ack(await gm.send({ type: 'health', id, revision: 0, change: { kind: 'damage', amount: 5 } }));
  const other = ack(await gm.send({ type: 'cloneMob', mob: id })).id!, copy = token(gm, other), source = token(gm, id);
  expect(copy).toMatchObject({ name: 'Огр', figure: ogre.figure, origin: ogre.origin, reach: 10, stats: { note: 'Спит', ac: 13 }, health: { current: 11, max: 11 }, portrait: source.portrait });
  expect(source.health!.current).toBe(6);
  // PHB RU, с. 191: Большой занимает 2 × 2.
  expect(Math.max(Math.abs(copy.x - source.x), Math.abs(copy.y - source.y))).toBe(2);
  ack(await gm.send({ type: 'undo', id: gm.view.sceneUndo!.id }));
  expect(token(gm, other)).toBeUndefined();
  expect(await gm.send({ type: 'cloneMob', mob: gm.view.tokens.find(t => t.kind === 'hero')!.id })).toMatchObject({ reason: 'access' });
  expect(await player.send({ type: 'cloneMob', mob: id })).toMatchObject({ reason: 'access' });
  const wave = ack(await gm.send({ type: 'wave', context: gm.view.locationId, wave: null, round: 2 })).id!;
  const late = ack(await gm.send({ ...wolf, at: at(8, 4), wave })).id!;
  ack(await gm.send({ type: 'cloneMob', mob: late }));
  expect([gm.view.waves![0]!.tokens.length, gm.view.tokens.filter(t => t.kind === 'mob').length]).toEqual([2, 1]);
  // Nowhere to stand: the field is full.
  for (let i = 0; i < 12; i++) await gm.send({ ...ogre, name: 'Огр', at: at(2, 0), count: 12 });
  while ((await gm.send({ type: 'cloneMob', mob: id })).type === 'ack');
  expect(await gm.send({ type: 'cloneMob', mob: id })).toMatchObject({ reason: 'fit' });
});

it('ставит копию в очередь боя, который уже идёт в сцене, с броском и номером, и кампания выгружается', async () => {
  const table = await setup(), { gm, player, code } = table;
  ack(await player.send({ ...join, code }));
  const clone = async (mob: string) => ack(await gm.send({ type: 'cloneMob', mob })).id!;
  // The fight began on the map of a former location.
  const old = ack(await gm.send({ type: 'createScene', name: 'Мост', music: null })).id!;
  const first = ack(await gm.send({ ...wolf, at: at(8, 7), start: true })).id!;
  ack(await gm.send({ type: 'selectScene', id: old, prep: true }));
  const second = await clone(first), third = await clone(second);
  expect([second, third].map(id => token(gm, id).name)).toEqual(['Волк 2', 'Волк 3']);
  expect(gm.view.turn).toBe(first);
  expect(gm.view.initiative!.order.filter(id => [first, second, third].includes(id)).toSorted()).toEqual([first, second, third].toSorted());
  expect(gm.view.initiative!.scores).toMatchObject({ [second]: expect.any(Number), [third]: expect.any(Number) });
  expect(await exported(table)).toBe(200);
  // A wave is not in the queue, but its names are given already.
  const wave = ack(await gm.send({ type: 'wave', context: old, wave: null, round: 5 })).id!;
  const late = ack(await gm.send({ ...wolf, name: 'Огр', at: at(3, 3), wave })).id!, later = await clone(late);
  expect(gm.view.waves![0]!.tokens.map(t => t.name)).toEqual(['Огр', 'Огр 2']);
  expect(gm.view.initiative!.order).not.toContain(later);
  expect(await exported(table)).toBe(200);
  ack(await gm.send({ type: 'callWave', context: old, wave }));
  expect(gm.view.initiative!.scores![later]).toEqual(expect.any(Number));
  expect(gm.view.initiative!.order).toContain(later);
  expect(await exported(table)).toBe(200);
});

it('ставит копию в запущенный бой и до него, пока стол собирает инициативу', async () => {
  const table = await setup(), { gm, player, code } = table;
  ack(await player.send({ ...join, code }));
  const crypt = await create(gm, 'Склеп');
  ack(await gm.send({ ...wolf, at: at(8, 4) }));
  const run = ack(await gm.send({ type: 'startScene', id: crypt })).id!, foe = gm.view.tokens.find(t => t.kind === 'mob')!.id;
  const early = ack(await gm.send({ type: 'cloneMob', mob: foe })).id!, call = gm.view.initiativeCall!;
  expect([token(gm, early).name, call.entries[early]?.total]).toEqual(['Волк 2', expect.any(Number)]);
  ack(await gm.send({ type: 'finishInitiative', context: run, call: call.id, revision: call.revision, start: true, force: true }));
  expect(gm.view.initiative!.scores![early]).toBe(call.entries[early]!.total);
  const late = ack(await gm.send({ type: 'cloneMob', mob: foe })).id!;
  expect(token(gm, late).name).toBe('Волк 3');
  expect(gm.view.initiative!.order).toEqual(expect.arrayContaining([foe, early, late]));
  expect(gm.view.initiative!.scores![late]).toEqual(expect.any(Number));
  expect(await exported(table)).toBe(200);
});

it('в показанной сцене мобы с номерами, как «Глазами игроков», а спрятанный себя номером не выдаёт', async () => {
  const { gm, player, tv, code } = await setup();
  ack(await player.send({ ...join, code }));
  const home = gm.view.activeId!, crypt = await create(gm, 'Склеп'), names = (client: Client) => client.view.tokens.filter(t => t.kind === 'mob').map(t => t.name);
  const ids: string[] = [];
  // The hidden one stands first in the list.
  for (const [x, hidden] of [[7, true], [8, false], [9, false]] as const) ids.push(ack(await gm.send({ ...wolf, hidden, at: at(x, 4) })).id!);
  const [secret, first, second] = ids as [string, string, string];
  expect(names(gm)).toEqual(['Волк', 'Волк', 'Волк']);
  ack(await gm.send({ type: 'showScene', id: crypt }));
  for (const client of [tv, player]) expect(names(client)).toEqual(['Волк 1', 'Волк 2']);
  // Neither a copy nor a new one tells that somebody hides.
  const copy = ack(await gm.send({ type: 'cloneMob', mob: first })).id!, added = ack(await gm.send({ ...wolf, at: at(12, 4) })).id!;
  expect([copy, added].map(id => token(tv, id).name)).toEqual(['Волк 3', 'Волк 4']);
  ack(await gm.send({ type: 'hide', id: secret, hidden: false }));
  expect([first, second, copy, added, secret].map(id => token(player, id).name)).toEqual(['Волк 1', 'Волк 2', 'Волк 3', 'Волк 4', 'Волк 5']);
  // «Отменить» in the editor goes back step by step, through «Показать» as well.
  for (const left of [4, 3, 2]) {
    ack(await gm.send({ type: 'undo', id: gm.view.sceneUndo!.id }));
    expect(names(tv)).toEqual(['Волк 1', 'Волк 2', 'Волк 3', 'Волк 4'].slice(0, left));
  }
  ack(await gm.send({ type: 'undo', id: gm.view.sceneUndo!.id }));
  expect(gm.view.tokens.some(t => t.id === second)).toBe(false);
  ack(await gm.send({ type: 'undo', id: gm.view.sceneRedo!.id }));
  expect(names(tv)).toEqual(['Волк 1', 'Волк 2']);
  ack(await gm.send({ type: 'showScene', id: home }));
  expect(names(tv)).not.toContain('Волк 1');
});

it.each([['на показанной карте', true], ['на карте, которую покажут потом', false]])('по нескольку за раз номера не двоятся, и спрятанные себя не выдают: %s', async (_, first) => {
  const { gm, player, tv, code } = await setup();
  ack(await player.send({ ...join, code }));
  const crypt = ack(await gm.send({ type: 'createScene', name: 'Склеп', music: null })).id!, show = async () => { ack(await gm.send({ type: 'showScene', id: crypt })); };
  if (first) await show();
  else ack(await gm.send({ type: 'selectScene', id: crypt }));
  const pack = async (x: number, more: object = {}) => ack(await gm.send({ ...wolf, count: 3, at: at(x, 7), ...more })).id!;
  const names = (client: Client) => client.view.tokens.filter(t => t.kind === 'mob' && t.name.startsWith('Волк')).map(t => t.name).toSorted();
  const secret = await pack(1, { hidden: true });
  await pack(5);
  if (first) for (const client of [tv, player]) expect(names(client)).toEqual(['Волк 1', 'Волк 2', 'Волк 3']);
  await pack(9);
  if (!first) await show();
  for (const client of [tv, player]) expect(names(client)).toEqual(['Волк 1', 'Волк 2', 'Волк 3', 'Волк 4', 'Волк 5', 'Волк 6']);
  ack(await gm.send({ type: 'hide', id: secret, hidden: false }));
  expect(token(tv, secret).name).toBe('Волк 7');
  // A long name is cut by its number, and a name of the GM's own may end with one.
  for (const name of ['Старый волк из северного ущелья', 'Страж 7']) {
    for (const x of [1, 6]) ack(await gm.send({ ...wolf, name, count: 3, at: at(x, name === 'Страж 7' ? 1 : 3) }));
    const like = tv.view.tokens.filter(t => t.name.startsWith(name.slice(0, 7))).map(t => t.name);
    expect([like.length, new Set(like).size]).toEqual([6, 6]);
  }
});

it('кого игроки уже видели, остаётся первым, а бой с показанной карты нумерует и спрятанных, и волну', async () => {
  const { gm, tv } = await setup();
  const crypt = await create(gm, 'Склеп');
  const [hidden, seen] = [ack(await gm.send({ ...wolf, hidden: true, at: at(7, 4) })).id!, ack(await gm.send({ ...wolf, at: at(8, 4) })).id!];
  ack(await gm.send({ type: 'showScene', id: crypt }));
  expect(token(tv, seen).name).toBe('Волк');
  ack(await gm.send({ type: 'hide', id: hidden, hidden: false }));
  expect([seen, hidden].map(id => token(tv, id).name)).toEqual(['Волк 1', 'Волк 2']);
  const lurks = ack(await gm.send({ ...wolf, hidden: true, at: at(9, 4) })).id!, wave = ack(await gm.send({ type: 'wave', context: crypt, wave: null, round: 2 })).id!;
  ack(await gm.send({ ...wolf, wave, at: at(10, 4) }));
  expect([token(gm, lurks).name, gm.view.waves![0]!.tokens[0]!.name]).toEqual(['Волк', 'Волк']);
  await gather(gm);
  expect([seen, hidden, lurks].map(id => token(gm, id).name)).toEqual(['Волк 1', 'Волк 2', 'Волк 3']);
  expect(gm.view.waves![0]!.tokens[0]!.name).toBe('Волк 4');
});

it('в идущем бою номер новичка не выдаёт ни спрятанного, ни волну, а знакомый игрокам номер ни к кому не переходит', async () => {
  const { gm, player, tv, code } = await setup();
  ack(await player.send({ ...join, code }));
  const crypt = await create(gm, 'Склеп');
  for (const [x, hidden] of [[7, false], [8, true]] as const) ack(await gm.send({ ...wolf, hidden, at: at(x, 4) }));
  const planned = ack(await gm.send({ type: 'wave', context: crypt, wave: null, round: null })).id!;
  ack(await gm.send({ ...wolf, wave: planned, at: at(10, 4) }));
  const context = ack(await gm.send({ type: 'startScene', id: crypt })).id!, call = gm.view.initiativeCall!;
  ack(await gm.send({ type: 'finishInitiative', context, call: call.id, revision: call.revision, start: true, force: true }));
  const all = () => [...gm.view.tokens.filter(t => t.kind === 'mob'), ...(gm.view.waves ?? []).flatMap(w => w.tokens)], names = (client: Client) => client.view.tokens.filter(t => t.kind === 'mob').map(t => t.name).sort();
  const [first, lurks, late] = all().map(t => t.id) as [string, string, string];
  expect(all().map(t => t.name)).toEqual(['Волк', 'Волк 2', 'Волк 3']);
  const added = ack(await gm.send({ ...wolf, roll: true, at: at(12, 4) })).id!;
  for (const client of [tv, player]) expect(names(client)).toEqual(['Волк', 'Волк 2']);
  expect(new Set(all().map(t => t.name)).size).toBe(4);
  const wave = gm.view.waves![0]!.id;
  ack(await gm.send({ type: 'callWave', context, wave }));
  expect([added, late].map(id => token(tv, id).name)).toEqual(['Волк 2', 'Волк 3']);
  // Seen once and hidden again: the number stays with it.
  ack(await gm.send({ type: 'hide', id: late, hidden: true }));
  const copy = ack(await gm.send({ type: 'cloneMob', mob: first })).id!;
  expect(token(tv, copy).name).toBe('Волк 4');
  ack(await gm.send({ type: 'hide', id: lurks, hidden: false }));
  ack(await gm.send({ type: 'hide', id: late, hidden: false }));
  expect(names(player)).toEqual(['Волк', 'Волк 2', 'Волк 3', 'Волк 4', 'Волк 5']);
  expect(token(tv, late).name).toBe('Волк 3');
  // A name with digits of its own is no number.
  const post = ack(await gm.send({ ...wolf, name: 'Страж 7', hidden: true, at: at(13, 6) })).id!;
  ack(await gm.send({ type: 'hide', id: post, hidden: false }));
  expect(token(tv, post).name).toBe('Страж 7');
  expect(JSON.stringify([tv, player].map(c => c.traffic))).not.toContain('"named"');
});

/** «Волк» is seen, «Волк 2» and «Волк 3» are hidden, and the fight is on. */
async function pack(cover: 'hidden' | 'fog', own: object = {}) {
  const { gm, player, tv, code } = await setup();
  const hero = ack(await player.send({ ...join, code })).id!, crypt = await create(gm, 'Склеп'), grid = gm.view.grid ?? defaultGrid;
  const fog = async (...points: Cell[]) => ack(await gm.send({ type: 'fog', context: gm.view.locationId, revision: gm.view.fogRevision!, mapRevision: gm.view.mapRevision!,
    mask: points.reduce((mask, point) => paintFog(mask, grid, { kind: 'brush', points: [point], radius: 0 }, false), fillFog(grid, true)) } as Command));
  for (const x of [7, 8, 9]) ack(await gm.send({ ...wolf, ...own, hidden: x > 7 && cover === 'hidden', at: at(x, 4) }));
  if (cover === 'fog') await fog(at(8, 4), at(9, 4));
  const context = ack(await gm.send({ type: 'startScene', id: crypt })).id!, call = gm.view.initiativeCall!;
  ack(await gm.send({ type: 'finishInitiative', context, call: call.id, revision: call.revision, start: true, force: true }));
  const [first, second, third] = gm.view.tokens.filter(t => t.kind === 'mob').map(t => t.id) as [string, string, string];
  expect([first, second, third].map(id => token(gm, id).name)).toEqual(['Волк', 'Волк 2', 'Волк 3']);
  const names = (client: Client) => client.view.tokens.filter(t => t.kind === 'mob').map(t => t.name).sort();
  const undo = async () => ack(await gm.send({ type: 'undo', id: gm.view.log!.at(-1)!.id }));
  const hide = async (id: string, hidden: boolean) => ack(await gm.send({ type: 'hide', id, hidden }));
  return { gm, player, tv, hero, context, second, third, fog, names, undo, hide };
}

it('показал, отменил, показал снова: прочитанный номер остался за мобом, другому он не достаётся', async () => {
  const { gm, player, tv, second, third, names, undo, hide } = await pack('hidden');
  await hide(third, false);
  for (const client of [tv, player]) expect(names(client)).toEqual(['Волк', 'Волк 2']);
  await undo();
  expect(names(tv)).toEqual(['Волк']);
  expect(token(gm, third).name).toBe('Волк 2');
  // The undo of the undo shows the same one under the same number, and nothing has to stay.
  expect((await undo()).kept).toBeUndefined();
  expect(token(tv, third).name).toBe('Волк 2');
  await undo();
  await hide(third, false);
  for (const client of [tv, player]) expect(names(client)).toEqual(['Волк', 'Волк 2']);
  // The first showing is undone after somebody else has come out: nobody changes the number.
  const shown = gm.view.log!.at(-1)!.id;
  await hide(second, false);
  expect(token(tv, second).name).toBe('Волк 3');
  ack(await gm.send({ type: 'undo', id: shown }));
  for (const client of [tv, player]) expect(names(client)).toEqual(['Волк', 'Волк 3']);
  await hide(third, false);
  expect([second, third].map(id => token(tv, id).name)).toEqual(['Волк 3', 'Волк 2']);
});

it('открыл туман, отменил, открыл снова: номер тот же', async () => {
  const { player, tv, fog, names, undo } = await pack('fog');
  expect(names(tv)).toEqual(['Волк']);
  await fog(at(8, 4));
  for (const client of [tv, player]) expect(names(client)).toEqual(['Волк', 'Волк 2']);
  await undo();
  expect(names(tv)).toEqual(['Волк']);
  await fog(at(8, 4));
  for (const client of [tv, player]) expect(names(client)).toEqual(['Волк', 'Волк 2']);
});

it('герой шагнул и увидел моба, шаг отменили, шагнул снова: номер тот же', async () => {
  const { gm, player, tv, hero, context, second, third, names, undo, hide } = await pack('hidden');
  const go = async (client: Client, x: number, relocate?: true) => {
    const { x: was, y, actions } = token(client, hero);
    ack(await client.send({ type: 'move', id: hero, turn: client.view.turn, context: client.view.locationId, revision: actions?.revision ?? 0,
      initiativeRevision: client.view.initiative?.revision, from: at(was, y), at: at(x, 4), relocate } as Command));
  };
  await go(gm, 11, true);
  // The light reaches only the first one, and the hero sees one cell around in the dark.
  ack(await gm.send({ type: 'lighting', context, revision: gm.view.lightingRevision!, lighting: { ambient: 'dark', sources: [{ at: at(5, 4), bright: 10, dim: 10 }], darkvision: { [hero]: 5 } } }));
  for (const id of [second, third]) await hide(id, false);
  ack(await gm.send({ type: 'turn', id: hero }));
  for (const client of [tv, player]) expect(names(client)).toEqual(['Волк']);
  await go(player, 10);
  for (const client of [tv, player]) expect(names(client)).toEqual(['Волк', 'Волк 2']);
  await undo();
  expect(token(gm, hero).x).toBe(11);
  expect(names(tv)).toEqual(['Волк']);
  await go(player, 10);
  for (const client of [tv, player]) expect(names(client)).toEqual(['Волк', 'Волк 2']);
  expect(token(tv, third).name).toBe('Волк 2');
});

it('отмена возвращает имя, данное ГМом, а прочитанный номер оставляет и говорит об этом', async () => {
  const { gm, third, tv, hide } = await pack('hidden'), last = () => gm.view.log!.at(-1)!.id;
  const rename = async (name: string) => { const { color, movement, stats } = token(gm, third); ack(await gm.send({ type: 'edit', id: third, name, color, speed: movement!.speed, stats } as Command)); return last(); };
  const own = await rename('Волк 7');
  await hide(third, false);
  expect(token(tv, third).name).toBe('Волк 2');
  const seen = await rename('Вожак');
  ack(await gm.send({ type: 'undo', id: seen }));
  expect(token(tv, third).name).toBe('Волк 2');
  expect(await gm.send({ type: 'undo', id: own })).toEqual({ type: 'reject', reason: 'stale', kept: ['Волк 2: номер остался, игроки его уже прочли'] });
  expect(token(tv, third).name).toBe('Волк 2');
});

it('показал и отменил до боя: в бою моб выходит под тем же номером', async () => {
  const { gm, player, tv, code } = await setup();
  ack(await player.send({ ...join, code }));
  const crypt = await create(gm, 'Склеп'), names = () => tv.view.tokens.filter(t => t.kind === 'mob').map(t => t.name).sort();
  const [, , third] = [ack(await gm.send({ ...wolf, at: at(7, 4) })).id!, ack(await gm.send({ ...wolf, hidden: true, at: at(8, 4) })).id!, ack(await gm.send({ ...wolf, hidden: true, at: at(9, 4) })).id!];
  ack(await gm.send({ type: 'showScene', id: crypt }));
  ack(await gm.send({ type: 'hide', id: third, hidden: false }));
  expect(names()).toEqual(['Волк 1', 'Волк 2']);
  ack(await gm.send({ type: 'undo', id: gm.view.log!.at(-1)!.id }));
  expect(names()).toEqual(['Волк']);
  await gather(gm);
  const call = gm.view.initiativeCall!;
  ack(await gm.send({ type: 'finishInitiative', context: crypt, call: call.id, revision: call.revision, start: true, force: true }));
  ack(await gm.send({ type: 'hide', id: third, hidden: false }));
  expect(names()).toEqual(['Волк', 'Волк 2']);
});

/** The fight is over, and its map stays on the screens. */
async function after(table: Awaited<ReturnType<typeof pack>>) {
  const { gm } = table;
  ack(await gm.send({ type: 'turn', id: null, revision: gm.view.initiative!.revision } as Command));
  return table;
}

it('бой закончен, спрятанного показали: номера без пропуска', async () => {
  const { gm, player, tv, second, third, names, hide } = await after(await pack('hidden'));
  await hide(third, false);
  for (const client of [tv, player]) expect(names(client)).toEqual(['Волк 1', 'Волк 2']);
  // Neither a new one nor the next to come out goes on from a number nobody has read.
  const added = ack(await gm.send({ ...wolf, at: at(12, 4) })).id!;
  expect(token(tv, added).name).toBe('Волк 3');
  await hide(second, false);
  expect(token(tv, second).name).toBe('Волк 4');
});

it('бой закончен: номер, данный ГМом, и имя с цифрами остаются, тайный номер волны уходит', async () => {
  const table = await pack('hidden'), { gm, player, tv, context, second, third, hide } = table;
  const rename = async (id: string, name: string) => { const { color, movement, stats } = token(gm, id); ack(await gm.send({ type: 'edit', id, name, color, speed: movement!.speed, stats } as Command)); };
  const wave = ack(await gm.send({ type: 'wave', context, wave: null, round: null })).id!;
  ack(await gm.send({ ...wolf, wave, at: at(10, 6) }));
  const post = ack(await gm.send({ ...wolf, name: 'Страж 7', hidden: true, at: at(13, 6) })).id!;
  expect(gm.view.waves![0]!.tokens[0]!.name).toBe('Волк 4');
  await rename(second, 'Волк 7');
  await after(table);
  // The very number the table had given: now it is the GM's own.
  await rename(third, 'Вожак');
  await rename(third, 'Волк 3');
  for (const id of [second, third, post]) await hide(id, false);
  expect([second, third, post].map(id => token(tv, id).name)).toEqual(['Волк 7', 'Волк 3', 'Страж 7']);
  expect(gm.view.waves![0]!.tokens[0]!.name).toBe('Волк');
  expect(JSON.stringify([gm, tv, player].map(c => c.traffic))).not.toContain('"dealt"');
});

it('конец боя отменили: тайные номера на месте, прочитанный после боя остался', async () => {
  const { gm, player, tv, second, third, names, undo, hide } = await after(await pack('hidden')), end = gm.view.log!.at(-1)!.id;
  await undo();
  expect(gm.view.initiative).toBeTruthy();
  expect([second, third].map(id => token(gm, id).name)).toEqual(['Волк 2', 'Волк 3']);
  await undo();
  await hide(third, false);
  for (const client of [tv, player]) expect(names(client)).toEqual(['Волк 1', 'Волк 2']);
  ack(await gm.send({ type: 'undo', id: end }));
  expect(gm.view.initiative).toBeTruthy();
  for (const client of [tv, player]) expect(names(client)).toEqual(['Волк 1', 'Волк 2']);
  expect(token(gm, second).name).not.toBe('Волк 2');
  await hide(second, false);
  for (const client of [tv, player]) expect(names(client)).toEqual(['Волк 1', 'Волк 2', 'Волк 3']);
});

it('моба видели, спрятали между боями: в новом бою он не выходит с номером, который выдаёт остальных', async () => {
  const table = await pack('hidden'), { gm, player, tv, context, second, third, names, hide } = table;
  const first = gm.view.tokens.find(t => t.kind === 'mob')!.id;
  const fight = async () => {
    await gather(gm);
    const call = gm.view.initiativeCall!;
    ack(await gm.send({ type: 'finishInitiative', context, call: call.id, revision: call.revision, start: true, force: true }));
  };
  await hide(third, false);
  await after(table);
  await hide(first, true);
  expect(names(tv)).toEqual(['Волк 2']);
  await fight();
  // Its plain name is free, so it stays. «Волк 4» would tell of the third.
  await hide(first, false);
  for (const client of [tv, player]) expect(names(client)).toEqual(['Волк', 'Волк 2']);
  // Between the fights the players meet another plain «Волк»: the new number of the first one is a secret again.
  ack(await gm.send({ type: 'turn', id: null, revision: gm.view.initiative!.revision } as Command));
  for (const id of [first, third]) await hide(id, true);
  await hide(second, false);
  expect(names(tv)).toEqual(['Волк']);
  await fight();
  await hide(first, false);
  expect([second, third, first].map(id => token(gm, id).name)).toEqual(['Волк', 'Волк 2', 'Волк 3']);
  await hide(third, false);
  for (const client of [tv, player]) expect(names(client)).toEqual(['Волк', 'Волк 2', 'Волк 3']);
});

it('моба вернули отменой, а его номер уже у другого: двух одинаковых на экране нет', async () => {
  const { gm, player, tv, second, names, undo, hide } = await pack('hidden');
  const added = ack(await gm.send({ ...wolf, at: at(12, 4) })).id!;
  expect(token(tv, added).name).toBe('Волк 2');
  await undo();
  const back = gm.view.log!.at(-1)!.id;
  await hide(second, false);
  expect(token(tv, second).name).toBe('Волк 2');
  ack(await gm.send({ type: 'undo', id: back }));
  for (const client of [tv, player]) expect(names(client)).toEqual(['Волк', 'Волк 2', 'Волк 3']);
  expect([second, added].map(id => token(tv, id).name)).toEqual(['Волк 2', 'Волк 3']);
});

it('бой закончен под туманом: открыл туман, номера без пропуска', async () => {
  const { gm, tv, third, fog, names } = await after(await pack('fog'));
  await fog(at(8, 4));
  expect(names(tv)).toEqual(['Волк 1', 'Волк 2']);
  expect(token(gm, third).name).toBe('Волк 2');
});

it('после боя спрятанный с длинным именем получает имя целиком, а копия сцены с идущим боем тайных номеров не несёт', async () => {
  const { gm, tv } = await setup(), name = 'Старый облезлый волк из чащобы', cut = name.slice(0, 29).trimEnd();
  const crypt = await create(gm, 'Склеп'), mobs = () => gm.view.tokens.filter(t => t.kind === 'mob');
  for (const x of [7, 8, 9]) ack(await gm.send({ ...wolf, name, hidden: x > 7, at: at(x, 4) }));
  const context = ack(await gm.send({ type: 'startScene', id: crypt })).id!, call = gm.view.initiativeCall!;
  ack(await gm.send({ type: 'finishInitiative', context, call: call.id, revision: call.revision, start: true, force: true }));
  expect(mobs().map(t => t.name)).toEqual([name, cut + ' 2', cut + ' 3']);
  ack(await gm.send({ type: 'copyScene', id: context }));
  expect(gm.view.locationId).not.toBe(context);
  expect(mobs().map(t => t.name)).toEqual([name, name, name]);
  ack(await gm.send({ type: 'selectScene', id: context }));
  ack(await gm.send({ type: 'turn', id: null, revision: gm.view.initiative!.revision } as Command));
  ack(await gm.send({ type: 'hide', id: mobs()[2]!.id, hidden: false }));
  expect(tv.view.tokens.filter(t => t.kind === 'mob').map(t => t.name)).toEqual([cut + ' 1', cut + ' 2']);
  expect(mobs()[1]!.name).toBe(name);
});

it('моб под туманом не выдаёт себя номером ни на показанной карте, ни в бою', async () => {
  const { gm, player, tv, code } = await setup();
  ack(await player.send({ ...join, code }));
  const crypt = await create(gm, 'Склеп'), grid = gm.view.grid ?? defaultGrid, names = (client: Client) => client.view.tokens.filter(t => t.kind === 'mob').map(t => t.name).sort();
  const fog = async (...points: Cell[]) => ack(await gm.send({ type: 'fog', context: gm.view.locationId, revision: gm.view.fogRevision!, mapRevision: gm.view.mapRevision!,
    mask: points.reduce((mask, point) => paintFog(mask, grid, { kind: 'brush', points: [point], radius: 0 }, false), fillFog(grid, true)) } as Command));
  const put = async (x: number, more = {}) => ack(await gm.send({ ...wolf, at: at(x, 4), ...more })).id!;
  const lurks = await put(7), first = await put(9);
  await fog(at(7, 4));
  ack(await gm.send({ type: 'showScene', id: crypt }));
  for (const client of [tv, player]) expect(names(client)).toEqual(['Волк']);
  const second = await put(11);
  for (const client of [tv, player]) expect(names(client)).toEqual(['Волк 1', 'Волк 2']);
  await fog();
  expect([first, second, lurks].map(id => token(tv, id).name)).toEqual(['Волк 1', 'Волк 2', 'Волк 3']);
  // The fight is on: the fog is back, and one more stands in it.
  await fog(at(7, 4), at(13, 4));
  await gather(gm);
  const call = gm.view.initiativeCall!;
  ack(await gm.send({ type: 'finishInitiative', context: crypt, call: call.id, revision: call.revision, start: true, force: true }));
  const deep = await put(13, { roll: true }), late = await put(15, { roll: true });
  // «Волк 3» has been seen, so its number is no secret.
  for (const client of [tv, player]) expect(names(client)).toEqual(['Волк 1', 'Волк 2', 'Волк 4']);
  expect(new Set(gm.view.tokens.filter(t => t.kind === 'mob').map(t => t.name)).size).toBe(5);
  await fog();
  expect([lurks, late, deep].map(id => token(player, id).name)).toEqual(['Волк 3', 'Волк 4', 'Волк 5']);
});

it('даёт ГМу всё для сложности: опасность фигур, уровни группы и «Не считать», а игрокам и ТВ ничего', async () => {
  const table = await battle(), { gm, tv, player, app, key } = table, foe = gm.view.tokens.find(t => t.kind === 'mob')!.id;
  expect(gm.view.party).toEqual([{ name: 'Лия', level: 5 }, { name: 'Ивар' }]);
  expect(gm.view.dangers).toEqual({ [foe]: '1/4' });
  const crypt = await create(gm, 'Склеп');
  expect(gm.view.party).toHaveLength(2);
  const { mob } = monsterDetails('wolf')!, put = async (x: number, more: object = {}) => ack(await gm.send({ ...mob, type: 'add', at: at(x, 4), hidden: false, ...more } as Command)).id!;
  const first = await put(6), plain = ack(await gm.send({ ...wolf, name: 'Статуя', at: at(8, 6) })).id!, wave = ack(await gm.send({ type: 'wave', context: crypt, wave: null, round: 2 })).id!, late = await put(9, { wave });
  expect(gm.view.dangers).toEqual({ [first]: '1/4', [late]: '1/4' });
  // «Глазами игроков» и волны: у ГМа карточка моба волны есть, в кадре игроков о нём ни слова.
  expect(gm.view.studies![late]).toBeDefined();
  expect(JSON.stringify([gm.view.preview, gm.view.uncovered])).not.toContain(late);
  const quiet = [player, tv].map(c => c.traffic.length), minor = (id: string) => [...gm.view.tokens, ...gm.view.waves![0]!.tokens].find(t => t.id === id)!.minor;
  ack(await gm.send({ type: 'minorMobs', ids: [first], on: true }));
  // One more of the same is not counted either, in the wave everything is as before.
  const second = await put(11), later = await put(12, { wave }), copy = ack(await gm.send({ type: 'cloneMob', mob: first })).id!;
  expect([first, second, copy, late, later, plain].map(minor)).toEqual([true, true, true, undefined, undefined, undefined]);
  const board = (await app.inject({ url: '/api/table/scenes', headers: { authorization: 'Bearer ' + key } })).json<SceneBoard[]>().find(b => b.id === crypt)!;
  expect(board.pieces.map(({ id, cr, minor, wave }) => ({ id, cr, minor, wave }))).toEqual(expect.arrayContaining([{ id: first, cr: '1/4', minor: true }, { id: late, cr: '1/4', wave }, { id: plain }]));
  ack(await gm.send({ type: 'minorMobs', ids: [first, second, copy], on: false }));
  expect(minor(second)).toBeUndefined();
  ack(await gm.send({ type: 'undo', id: gm.view.sceneUndo!.id }));
  expect(minor(second)).toBe(true);
  expect(await gm.send({ type: 'minorMobs', ids: [first, gm.view.tokens.find(t => t.kind === 'hero')!.id], on: true })).toMatchObject({ reason: 'stale' });
  expect([player, tv].map(c => c.traffic.length)).toEqual(quiet);
  ack(await gm.send({ type: 'showScene', id: crypt }));
  for (const client of [player, tv]) for (const word of ['"minor"', '"dangers"', '"party":[', '"stale"', '"waves"']) expect(JSON.stringify(client.traffic), word).not.toContain(word);
  expect(await exported(table)).toBe(200);
});

it('открывает старую локацию сценой: карта, сетка, стены, фигуры и музыка на месте', async () => {
  const { app, gm, player, tv, key, code } = await setup();
  ack(await player.send({ ...join, code }));
  const file = await sharp({ create: { width: 1650, height: 950, channels: 3, background: '#345' } }).png().toBuffer();
  const map = (await app.inject({ method: 'POST', url: '/api/table/maps', payload: file, headers: { authorization: 'Bearer ' + key, 'content-type': 'application/octet-stream' } })).json<{ id: string }>();
  const home = gm.view.activeId!, music = { videoId: 'abcdefg0123', start: 40 }, grid = { ...defaultGrid, offsetX: 50, offsetY: 50 };
  // The way the former screen makes a location: nothing marks it as a preparation.
  const old = ack(await gm.send({ type: 'createScene', name: 'Мельница', music, calibration: { asset: map.id, grid, revision: 0 } })).id!;
  ack(await gm.send({ ...wolf, at: at(6, 4) }));
  ack(await gm.send({ type: 'terrain', context: old, revision: gm.view.terrainRevision ?? 0, mapRevision: gm.view.mapRevision ?? 0, change: { kind: 'draw', material: 'wall', points: [at(3, 1), at(3, 5)] } } as Command));
  const pick = () => ({ grid: gm.view.grid, art: gm.view.art, walls: gm.view.terrain?.walls, mobs: gm.view.tokens.filter(t => t.kind === 'mob'), music: gm.view.locations!.find(s => s.id === old)!.music });
  const before = pick();
  expect(before).toMatchObject({ grid, walls: [{ from: at(3, 1), to: at(3, 5) }], mobs: [{ name: 'Волк', ...at(6, 4) }], music });
  ack(await gm.send({ type: 'selectScene', id: home }));
  const quiet = [player, tv].map(c => c.traffic.length);
  ack(await gm.send({ type: 'selectScene', id: old, prep: true }));
  expect([gm.view.locationId, gm.view.prep, pick()]).toEqual([old, true, before]);
  expect([player, tv].map(c => c.traffic.length)).toEqual(quiet);
  // Its fight is a copy like any other.
  const run = ack(await gm.send({ type: 'startScene', id: old })).id!;
  expect(gm.view.locations!.find(s => s.id === run)).toMatchObject({ template: old, name: 'Мельница', music });
  expect(gm.view).toMatchObject({ locationId: run, grid, terrain: { walls: before.walls } });
});

it('отдаёт ГМу всё для плиток: карту, фигуры, портреты. Остальным ничего', async () => {
  const { app, gm, tv, key } = await setup();
  const headers = { authorization: 'Bearer ' + key }, home = gm.view.activeId!;
  const file = await sharp({ create: { width: 1650, height: 950, channels: 3, background: '#345' } }).png().toBuffer();
  const map = (await app.inject({ method: 'POST', url: '/api/table/maps', headers: { ...headers, 'content-type': 'application/octet-stream' }, payload: file })).json<{ id: string }>();
  const grid = { ...defaultGrid, offsetX: 50, offsetY: 50 };
  const crypt = await create(gm, 'Склеп', { calibration: { asset: map.id, grid, revision: 0 } });
  const id = ack(await gm.send({ ...wolf, portrait: picture, at: at(2, 4) })).id!;
  const old = await create(gm, 'Старая', { map: 'data:image/jpeg;base64,/9j/bWFw' }), empty = await create(gm, 'Пустая');
  const boards = (await app.inject({ url: '/api/table/scenes', headers })).json<SceneBoard[]>(), board = (which: string) => boards.find(s => s.id === which)!;
  expect(board(crypt)).toMatchObject({ ground: 'map', cols: 16, rows: 9, image: { key: map.id, x: -.5, y: -.5, w: 16.5, h: 9.5 },
    pieces: [{ id, name: 'Волк', portrait: token(gm, id)?.portrait ?? expect.any(String) }] });
  expect([board(home).ground, board(old).ground, board(empty).ground]).toEqual(['drawn', 'map', 'bare']);
  const load = (name: string, who: object = headers) => app.inject({ url: '/api/table/scenes/pictures/' + name, headers: who as typeof headers });
  const small = await load(map.id);
  expect(await sharp(small.rawPayload).metadata()).toMatchObject({ format: 'webp', width: 720 });
  expect((await load(board(crypt).pieces[0]!.portrait!)).rawPayload).toEqual(Buffer.from('/9j/YWJj', 'base64'));
  expect((await load(board(old).image!.key)).headers['content-type']).toContain('image/jpeg');
  expect((await load('a'.repeat(64))).statusCode).toBe(404);
  for (const who of [{}, { authorization: 'Bearer ' + gm.view.displayKey }]) expect((await load(map.id, who)).statusCode).toBe(403);
  expect(JSON.stringify(tv.traffic)).not.toContain('Склеп');
});

it('начинает новый бой без наложений прошлого: короткое осталось там, долгое и раны пришли с героем', async () => {
  const { gm, player, code } = await setup();
  const mira = ack(await player.send({ ...join, code })).id!;
  ack(await gm.send({ type: 'health', id: mira, revision: 0, change: { kind: 'set', current: 9, max: 20, temp: 0 } }));
  const start = async (id: string) => {
    const run = ack(await gm.send({ type: 'startScene', id })).id!, call = gm.view.initiativeCall!;
    ack(await gm.send({ type: 'finishInitiative', context: run, call: call.id, revision: call.revision, start: true, force: true }));
    return run;
  };
  const [camp, crypt] = [await create(gm, 'Лагерь'), await create(gm, 'Склеп')];
  for (const id of [camp, crypt]) {
    ack(await gm.send({ type: 'selectScene', id }));
    ack(await gm.send({ ...wolf, at: at(8, 4) }));
  }
  await start(camp);
  for (const [condition, until] of [['prone', { edge: { of: 'target', at: 'turnEnd' }, skip: 0 }], ['frightened', { minutes: 1 }], ['poisoned', { minutes: 60 }]] as const) {
    ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [mira], what: { condition }, until: [until] } } as Command));
  }
  const names = () => (token(gm, mira).effects ?? []).map(e => e.name);
  expect(names()).toHaveLength(3);
  // Straight out of the first fight, which has not ended.
  await start(crypt);
  expect([names(), token(gm, mira).health!.current]).toEqual([['Отравлен'], 9]);
  // The same scene once more after its fight: the mobs stand as they were prepared.
  const foe = gm.view.tokens.find(t => t.kind === 'mob')!;
  ack(await gm.send({ type: 'health', id: foe.id, revision: foe.healthRevision ?? 0, change: { kind: 'damage', amount: 11 } }));
  ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [mira], what: { condition: 'frightened' }, until: [{ minutes: 1 }] } } as Command));
  ack(await gm.send({ type: 'turn', id: null }));
  await start(crypt);
  expect(gm.view.tokens.filter(t => t.kind === 'mob')).toMatchObject([{ ...at(8, 4), health: { current: 11 } }]);
  expect(names()).toEqual(['Отравлен']);
});

/** Две заготовки с волком и герой за столом. short: «Испуганный» на минуту, чьё-то короткое наложение. */
async function twoFights() {
  const table = await setup(), { gm, player, code } = table;
  const mira = ack(await player.send({ ...join, code })).id!, home = gm.view.activeId!;
  const [camp, crypt] = [await create(gm, 'Лагерь'), await create(gm, 'Склеп')];
  for (const id of [camp, crypt]) {
    ack(await gm.send({ type: 'selectScene', id }));
    ack(await gm.send({ ...wolf, at: at(8, 4) }));
  }
  ack(await gm.send({ type: 'selectScene', id: home }));
  const finish = async (begin: boolean) => {
    const call = gm.view.initiativeCall!;
    ack(await gm.send({ type: 'finishInitiative', context: gm.view.locationId, call: call.id, revision: call.revision, start: begin, force: begin || undefined } as Command));
  };
  const muster = async (id: string) => ack(await gm.send({ type: 'startScene', id })).id!;
  return { ...table, mira, home, camp, crypt, finish, muster, start: async (id: string) => { const run = await muster(id); await finish(true); return run; },
    show: async (id: string) => ack(await gm.send({ type: 'showScene', id })),
    short: async (condition = 'frightened', more: object = {}) => ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [mira], what: { condition }, until: [{ minutes: 1 }], ...more } } as Command)),
    names: (client: Client = gm) => (token(client, mira).effects ?? []).map(e => e.name) };
}

it('начинает бой без наложений того, что уже не на экранах, а полученное у двери берёт с собой', async () => {
  const { gm, mira, home, camp, crypt, start, show, short, names } = await twoFights();
  await short('poisoned');
  const a = await start(camp);
  expect(names()).toEqual(['Отравлен']);
  await short();
  await show(home);
  // The same fight goes on with everything that was there.
  await show(a);
  expect(names()).toEqual(['Отравлен', 'Испуган']);
  await show(home);
  await short('invisible');
  await start(crypt);
  expect(names()).toEqual(['Невидим']);
  ack(await gm.send({ type: 'undo', id: gm.view.log!.at(-1)!.id }));
  ack(await gm.send({ type: 'undo', id: gm.view.log!.findLast(e => e.cause === 'startScene')!.id }));
  expect([gm.view.activeId, names().toSorted()]).toEqual([home, ['Испуган', 'Невидим', 'Отравлен']]);
  // A fight that begins right on the map is no exception.
  ack(await gm.send({ type: 'turn', id: mira }));
  expect(names()).toEqual(['Невидим']);
});

it('«Отменить» расстановку возвращает в прежний бой со всем, что на герое было, а до того оно не мешает', async () => {
  const { gm, player, mira, camp, crypt, start, muster, finish, short, names } = await twoFights();
  const a = await start(camp), foe = gm.view.tokens.find(t => t.kind === 'mob')!.id;
  // The hero concentrates on what holds the wolf of the first fight.
  ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [foe], from: mira, concentration: true, what: { condition: 'restrained' }, until: [{ minutes: 1 }] } } as Command));
  await short('poisoned');
  const { turn, initiative } = gm.view, before = [gm, player].map(client => names(client)), held = token(gm, foe).effects;
  expect([before[0]!.length, held]).toEqual([2, [expect.objectContaining({ name: 'Опутан' })]]);
  await muster(crypt);
  expect([gm, player].map(client => names(client))).toEqual([[], []]);
  // PHB RU, с. 291: отравленному проверки с помехой. Яд остался в «Лагере».
  ack(await gm.send({ type: 'placeHero', context: gm.view.locationId, call: gm.view.initiativeCall!.id, id: mira, at: at(2, 4) } as Command));
  ack(await gm.send({ type: 'initiativeRoll', context: gm.view.locationId, call: gm.view.initiativeCall!.id, id: mira, previous: null, roll: { kind: 'digital', bonus: 0 } } as Command));
  expect(gm.view.initiativeCall!.entries[mira]).toMatchObject({ mode: 'normal' });
  await finish(false);
  expect(gm.view).toMatchObject({ activeId: a, turn, initiative });
  expect([[gm, player].map(client => names(client)), token(gm, foe).effects]).toEqual([before, held]);
  // Now for real: the concentration is over, and so is what it held in the fight that waits.
  await start(crypt);
  expect(names()).toEqual([]);
  ack(await gm.send({ type: 'selectScene', id: a }));
  expect(token(gm, foe).effects ?? []).toEqual([]);
});

it('«Продолжить» возвращает в бой без коротких наложений того, из которого ушли', async () => {
  const table = await twoFights(), { gm, home, camp, crypt, start, show, short, names } = table;
  const a = await start(camp), b = await start(crypt);
  await short();
  await show(a);
  expect(names()).toEqual([]);
  await short('poisoned');
  // The way through a scene without a fight is the same.
  await show(home);
  expect(names()).toEqual(['Отравлен']);
  expect(await exported(table)).toBe(200);
  await show(b);
  expect(names()).toEqual([]);
  ack(await gm.send({ type: 'undo', id: gm.view.log!.at(-1)!.id }));
  expect([gm.view.activeId, names()]).toEqual([home, ['Отравлен']]);
  await show(a);
  expect(names()).toEqual(['Отравлен']);
});

it('принимает двадцать мобов подряд и ни одного лишнего на занятую клетку, крупному даёт все его клетки', async () => {
  const { gm } = await setup();
  await create(gm, 'Склеп');
  for (let i = 0; i < 20; i++) ack(await gm.send({ ...wolf, at: at(i % 10, 5 + Math.floor(i / 10)) }));
  const mobs = () => gm.view.tokens.filter(t => t.kind === 'mob');
  expect([mobs().length, new Set(mobs().map(t => t.x + ',' + t.y)).size]).toEqual([20, 20]);
  // PHB RU, с. 191: Большой занимает 2 × 2, Огромный 3 × 3.
  const big = (size: 'large' | 'huge') => ({ ...wolf, name: 'Огр', figure: { size, side: 'enemy', facing: 90 } }) as const;
  expect(await gm.send({ ...big('large'), at: at(0, 4) })).toMatchObject({ reason: 'occupied' });
  expect(await gm.send({ ...big('large'), at: at(15, 0) })).toMatchObject({ reason: 'fit' });
  const context = gm.view.locationId!;
  ack(await gm.send({ type: 'terrain', context, revision: gm.view.terrainRevision!, mapRevision: gm.view.mapRevision!, change: { kind: 'draw', material: 'wall', points: [at(4, 0), at(4, 3)] } } as Command));
  expect(await gm.send({ ...big('huge'), at: at(3, 0) })).toMatchObject({ reason: 'blocked' });
  ack(await gm.send({ ...big('large'), at: at(0, 0) }));
  expect(mobs()).toHaveLength(21);
});

it('сцена с нуля до «Начать»: стена, потайная дверь, тридцать мобов трёх видов, две волны и шесть героев', async () => {
  const { app, gm, tv, player, code } = await setup(), heroes = [player], home = gm.view.activeId!;
  while (heroes.length < 6) heroes.push(await connect(app));
  for (const [i, hero] of heroes.entries()) ack(await hero.send({ ...join, code, name: 'Герой ' + (i + 1), color: colors[i]! }));
  const cave = await create(gm, 'Логово'), shut = { closed: true, secret: true }, seats = [...heroes, tv], quiet = seats.map(c => c.traffic.length);
  const draw = async (change: object) => ack(await gm.send({ type: 'terrain', context: cave, revision: gm.view.terrainRevision ?? 0, mapRevision: gm.view.mapRevision ?? 0, change } as Command));
  await draw({ kind: 'draw', material: 'wall', points: [at(5, 0), at(5, 3)] });
  await draw({ kind: 'draw', material: 'door', points: [at(5, 3), at(5, 4)], ...shut });
  expect(gm.view.terrain!.walls).toMatchObject([{ kind: 'wall' }, { kind: 'door', ...shut }]);
  const put = async (kind: string, x: number, y: number, count: number, wave?: string) => { ack(await gm.send({ ...monsterDetails(kind)!.mob, type: 'add', at: at(x, y), hidden: false, count, ...(wave && { wave }) } as Command)); };
  const wave = async (round: number | null) => ack(await gm.send({ type: 'wave', context: cave, wave: null, round } as Command)).id!;
  const soon = await wave(2), later = await wave(null);
  await put('goblin', 8, 0, 10); await put('wolf', 8, 3, 8); await put('kobold', 8, 6, 4); await put('wolf', 12, 7, 6, soon); await put('goblin', 13, 1, 2, later);
  expect([Object.keys(gm.view.dangers!).length, gm.view.party!.length, gm.view.waves!.map(w => w.tokens.length)]).toEqual([30, 6, [6, 2]]);
  expect([gm.view.activeId, seats.map(c => c.traffic.length)]).toEqual([home, quiet]);
  const run = ack(await gm.send({ type: 'startScene', id: cave })).id!, waiting = gm.view.waves!.flatMap(w => w.tokens.map(t => t.id)), call = gm.view.initiativeCall!;
  ack(await gm.send({ type: 'finishInitiative', context: run, call: call.id, revision: call.revision, start: true, force: true }));
  expect(gm.view.tokens.filter(t => t.kind === 'mob')).toHaveLength(22);
  for (const client of seats) for (const secret of [...waiting, '"waves"', '"secret"', '"dangers"']) expect(JSON.stringify(client.traffic), secret).not.toContain(secret);
  while (gm.view.initiative!.round < 2) ack(await gm.send({ type: 'advance', id: gm.view.turn!, revision: gm.view.initiative!.revision } as Command));
  const { scores } = gm.view.initiative!, came = waiting.slice(0, 6);
  expect([gm.view.tokens.filter(t => t.kind === 'mob').length, new Set(came.map(id => scores![id])).size, gm.view.waves!.map(({ id }) => id).length]).toEqual([28, 1, 1]);
});

it('После отмены появления тёзки у скрытого моба нет ни номера, ни отметки о его выдаче', async () => {
  const { gm, hero, turn, bench } = await battle();
  await turn(hero);
  const hidden = ack(await gm.send({ ...wolf, hidden: true, at: at(8, 4) })).id!;
  const behind = () => bench.campaign().scenes[0]!.tokens.find(t => t.id === hidden)!;
  expect(behind().name).toBe('Волк');
  expect(behind().dealt).toBeUndefined();
  ack(await gm.send({ ...wolf, at: at(9, 4) }));
  expect(behind().dealt).toMatchObject({ of: 'Волк', n: 2 });
  ack(await gm.send({ type: 'undo', id: gm.view.log!.at(-1)!.id }));
  expect(behind().name).toBe('Волк');
  expect(behind().dealt).toBeUndefined();
});
