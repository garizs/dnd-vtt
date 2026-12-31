import { expect, it } from 'vitest';
import { colors } from '@vtt/shared/table/protocol.ts';
import { ack, connect, database, mapClosed, setup } from './table-fixture.ts';

type Client = Awaited<ReturnType<typeof connect>>;
const hero = { name: 'Лия', speed: 30, color: colors[0] };
const firstMusic = { videoId: 'abcdefghijk', start: 12 };
const secondMusic = { videoId: 'lmnopqrstuv', start: 83 };
const mapImage = 'data:image/jpeg;base64,/9j/bG9jYXRpb24=';
const portrait = 'data:image/jpeg;base64,/9j/cG9ydHJhaXQ=';
const mob = {
  type: 'add', name: 'Хранитель склепа', speed: 30, color: colors[1],
  hp: 37, ac: 15, note: 'Не показывать игрокам', hidden: false, at: { x: 0, y: 0 },
} as const;

function token(client: Client, id: string) {
  const found = client.view.tokens.find(item => item.id === id);
  if (!found) throw Error(`Token ${id} missing from client view`);
  return found;
}

async function create(gm: Client, name: string, music: typeof firstMusic | null = null) {
  const id = ack(await gm.send({ type: 'createScene', name, music })).id;
  expect(id).toEqual(expect.any(String));
  expect(gm.view.locationId).toBe(id);
  expect(gm.view.locations).toContainEqual({ id, name, music });
  return id!;
}

it('rejects delayed actions from the previous location even when positions and turns match', async () => {
  const { gm, player, code } = await setup();
  const id = ack(await player.send({ type: 'join', code, ...hero })).id!;
  const context = player.view.locationId!;
  const second = await create(gm, 'Лес');
  expect(await gm.send({ ...mob, context })).toMatchObject({ type: 'reject', reason: 'sceneChanged' });
  ack(await gm.send({ type: 'showScene', id: second }));
  const move = { type: 'move', id, turn: null, from: { x: 2, y: 4 }, at: { x: 3, y: 4 } } as const;
  expect(await player.send({ ...move, context })).toMatchObject({ type: 'reject', reason: 'sceneChanged' });
  expect(token(player, id)).toMatchObject(move.from);
  ack(await player.send({ ...move, context: second }));
  expect(token(player, id)).toMatchObject(move.at);
});

it('rejects duplicate location names, invalid media and deletion of the active scene', async () => {
  const { gm } = await setup();
  const active = gm.view.activeId!;
  const id = await create(gm, 'Подземелье', firstMusic);
  const before = gm.view;
  expect(await gm.send({ type: 'createScene', name: '  ПОДЗЕМЕЛЬЕ  ', music: null }))
    .toMatchObject({ type: 'reject', reason: 'duplicateScene' });
  expect(await gm.send({ type: 'updateScene', id, name: 'Лес', music: { videoId: 'https://example.org/', start: 0 } }))
    .toMatchObject({ type: 'reject', reason: 'invalid' });
  expect(await gm.send({ type: 'deleteScene', id: active })).toMatchObject({ type: 'reject', reason: 'access' });
  expect(gm.view).toEqual(before);
});

it('allows only the GM to create, edit, select, show and delete locations', async () => {
  const { app, gm, tv, player, code } = await setup();
  ack(await player.send({ type: 'join', code, ...hero }));
  const guest = await connect(app);
  const active = gm.view.activeId!;
  const id = await create(gm, 'Приватная библиотека', firstMusic);
  expect(gm.view.activeId).toBe(active);
  for (const client of [guest, player, tv]) {
    for (const command of [
      { type: 'createScene', name: 'Чужая сцена', music: null },
      { type: 'updateScene', id, name: 'Подмена', music: secondMusic },
      { type: 'selectScene', id: active },
      { type: 'showScene', id },
      { type: 'deleteScene', id },
    ] as const) {
      expect(await client.send(command)).toMatchObject({ type: 'reject', reason: 'access' });
    }
  }
  expect(gm.view.locationId).toBe(id);
  expect(gm.view.activeId).toBe(active);
  expect(gm.view.locations).toContainEqual({ id, name: 'Приватная библиотека', music: firstMusic });
  ack(await gm.send({ type: 'updateScene', id, name: 'Архив', music: secondMusic }));
  expect(gm.view.locations).toContainEqual({ id, name: 'Архив', music: secondMusic });
  for (const client of [player, tv]) {
    expect(client.view.locations).toBeUndefined();
    expect(client.view.activeId).toBeUndefined();
    expect(client.view.soundtrack).toBeUndefined();
    expect(JSON.stringify(client.traffic)).not.toContain('Приватная библиотека');
    expect(JSON.stringify(client.traffic)).not.toContain(firstMusic.videoId);
  }
});

it('keeps selection private and plays the active location music until a location is shown', async () => {
  const { gm, player, tv, code } = await setup();
  ack(await player.send({ type: 'join', code, ...hero }));
  const first = gm.view.locationId!;
  ack(await gm.send({ type: 'updateScene', id: first, name: 'Площадь', music: firstMusic }));
  expect(gm.view.soundtrack).toEqual(firstMusic);
  const publicCounts = [player, tv].map(client => client.traffic.length);
  const second = await create(gm, 'Забытый храм', secondMusic);
  ack(await gm.send({ type: 'map', image: mapImage }));
  expect(gm.view.activeId).toBe(first);
  expect(gm.view.soundtrack).toEqual(firstMusic);
  expect([player, tv].map(client => client.traffic.length)).toEqual(publicCounts);
  ack(await gm.send({ type: 'selectScene', id: first }));
  expect(gm.view.locationId).toBe(first);
  expect(gm.view.map).toBeNull();
  ack(await gm.send({ type: 'showScene', id: second }));
  expect(gm.view).toMatchObject({ locationId: second, activeId: second, soundtrack: secondMusic });
  for (const client of [player, tv]) {
    // The name is for the TV alone: the owner's decision of 25 December.
    expect(client.view).toMatchObject({ locationId: second, map: gm.view.map });
    expect(client.view.locationName).toBe(client === tv ? 'Забытый храм' : undefined);
    expect(client.traffic).toContainEqual({ type: 'image', hash: gm.view.map, data: mapImage });
    expect(client.view.soundtrack).toBeUndefined();
  }
  ack(await gm.send({ type: 'selectScene', id: first }));
  expect(gm.view.soundtrack).toEqual(secondMusic);
  ack(await gm.send({ type: 'updateScene', id: first, name: 'Площадь ночью', music: null }));
  expect(gm.view.soundtrack).toEqual(secondMusic);
  ack(await gm.send({ type: 'updateScene', id: second, name: 'Храм', music: null }));
  expect(gm.view.soundtrack).toBeNull();
  ack(await gm.send({ type: 'showScene', id: first }));
  expect(gm.view).toMatchObject({ locationId: first, activeId: first, soundtrack: null });
  expect(tv.view.map).toBeNull();
});

it('withholds a prepared location and its artwork from every public connection until the curtain opens', async () => {
  const { app, gm, player, tv, code } = await setup();
  const login = ack(await player.send({ type: 'join', code, ...hero }));
  const first = gm.view.activeId!;
  ack(await gm.send({ type: 'updateScene', id: first, name: 'Ворота', music: firstMusic }));
  ack(await gm.send({ type: 'curtain', closed: true }));
  const counts = [player, tv].map(client => client.traffic.length);
  const second = await create(gm, 'Секретная гробница', secondMusic);
  ack(await gm.send({ type: 'map', image: mapImage }));
  const mobId = ack(await gm.send({ ...mob, portrait })).id!;
  const mapHash = gm.view.map!;
  const portraitHash = token(gm, mobId).portrait!;
  expect([player, tv].map(client => client.traffic.length)).toEqual(counts);
  ack(await gm.send({ type: 'showScene', id: second }));
  expect(gm.view).toMatchObject({ locationId: second, activeId: second, curtain: true, soundtrack: firstMusic });
  // The commands of the sheet name their scene, so the phone learns the number of the new one and nothing else.
  expect([player, tv].map(client => client.traffic.length)).toEqual([counts[0]! + 1, counts[1]]);
  expect(player.view.locationId).toBe(second);
  const reconnect = await connect(app);
  ack(await reconnect.send({ type: 'login', key: login.key! }));
  const newDisplay = await connect(app);
  ack(await newDisplay.send({ type: 'login', key: gm.view.displayKey! }));
  for (const client of [player, tv, reconnect, newDisplay]) {
    if (client.view.self) mapClosed(client, { curtain: true });
    else expect(client.view).toMatchObject({ curtain: true, paused: true, tokens: [], map: null, turn: null });
    const traffic = JSON.stringify(client.traffic);
    for (const secret of [...client.view.self ? [] : [second], 'Секретная гробница', secondMusic.videoId, mobId, mob.name, mapImage, mapHash, portrait, portraitHash]) {
      expect(traffic).not.toContain(secret);
    }
  }
  ack(await gm.send({ type: 'curtain', closed: false }));
  expect(gm.view.soundtrack).toEqual(secondMusic);
  for (const client of [player, tv, reconnect, newDisplay]) {
    expect(client.view).toMatchObject({ locationId: second, map: mapHash });
    expect(client.view.locationName).toBe(client.view.self ? undefined : 'Секретная гробница');
    expect(token(client, mobId)).toMatchObject({ name: mob.name, portrait: portraitHash });
    expect(client.traffic).toContainEqual({ type: 'image', hash: mapHash, data: mapImage });
    expect(client.traffic).toContainEqual({ type: 'image', hash: portraitHash, data: portrait });
    expect(JSON.stringify(client.traffic)).not.toContain(mob.note);
    expect(JSON.stringify(client.traffic)).not.toContain(secondMusic.videoId);
  }
});

it('routes GM commands to the selected scene and player commands to the active scene, preserving both combats', async () => {
  const { gm, player, tv, code } = await setup();
  const id = ack(await player.send({ type: 'join', code, ...hero })).id!;
  const first = gm.view.activeId!;
  ack(await gm.send({ type: 'turn', id }));
  ack(await player.send({ type: 'move', id, turn: id, from: { x: 2, y: 4 }, at: { x: 4, y: 4 } }));
  const order = [...gm.view.initiative!.order].reverse();
  ack(await gm.send({ type: 'initiative', order, scores: { [id]: 19 }, revision: gm.view.initiative!.revision }));
  const firstQueue = structuredClone(gm.view.initiative);
  const second = await create(gm, 'Подземелье');
  expect(token(gm, id)).toMatchObject({ name: hero.name, movement: { speed: 30, spent: 0 } });
  const secondSpawn = { x: token(gm, id).x, y: token(gm, id).y };
  const mobId = ack(await gm.send(mob)).id!;
  ack(await gm.send({ type: 'turn', id: mobId }));
  ack(await gm.send({ type: 'move', id: mobId, turn: mobId, from: mob.at, at: { x: 1, y: 0 } }));
  const secondQueue = structuredClone(gm.view.initiative);
  const secondHero = structuredClone(token(gm, id));
  // The phone still acts on the first scene while the GM prepares the second.
  ack(await player.send({ type: 'move', id, turn: id, from: { x: 4, y: 4 }, at: { x: 5, y: 4 } }));
  expect(token(player, id)).toMatchObject({ x: 5, y: 4, movement: { spent: 15 } });
  expect(token(gm, id)).toEqual(secondHero);
  expect(tv.view.tokens.some(item => item.id === mobId)).toBe(false);
  ack(await gm.send({ type: 'showScene', id: second }));
  expect(player.view.turn).toBe(mobId);
  expect(token(player, id)).toMatchObject(secondSpawn);
  ack(await gm.send({ type: 'showScene', id: first }));
  expect(gm.view.turn).toBe(id);
  expect(gm.view.initiative).toEqual(firstQueue);
  expect(token(gm, id)).toMatchObject({ x: 5, y: 4, movement: { speed: 30, spent: 15 } });
  expect(gm.view.tokens.some(item => item.id === mobId)).toBe(false);
  ack(await gm.send({ type: 'showScene', id: second }));
  expect(gm.view.turn).toBe(mobId);
  expect(gm.view.initiative).toEqual(secondQueue);
  expect(token(gm, id)).toEqual(secondHero);
  expect(token(gm, mobId)).toMatchObject({ x: 1, y: 0, movement: { spent: 5 } });
});

it('shares hero identity and appearance across prepared scenes, including heroes who join during preparation', async () => {
  const { app, gm, player, tv, code } = await setup();
  const first = gm.view.activeId!;
  const id = ack(await player.send({ type: 'join', code, ...hero })).id!;
  const second = await create(gm, 'Лес');
  const newcomer = await connect(app);
  const newcomerId = ack(await newcomer.send({ type: 'join', code, ...hero, name: 'Кай', color: colors[2] })).id!;
  ack(await gm.send({ type: 'selectScene', id: first }));
  const gmHero = ack(await gm.send({ type: 'addHero', ...hero, name: 'Арно', at: { x: 0, y: 0 } })).id!;
  ack(await gm.send({ type: 'edit', id, ...hero, name: 'Лия Следопыт', color: colors[3], speed: 35, portrait }));
  for (const scene of [first, second]) {
    ack(await gm.send({ type: 'selectScene', id: scene }));
    expect(token(gm, id)).toMatchObject({ name: 'Лия Следопыт', color: colors[3], movement: { speed: 35 } });
    expect(token(gm, newcomerId)).toMatchObject({ kind: 'hero', name: 'Кай' });
    expect(token(gm, gmHero)).toMatchObject({ kind: 'hero', name: 'Арно' });
    expect(gm.view.tokens.filter(item => item.id === newcomerId)).toHaveLength(1);
    expect(gm.view.tokens.filter(item => item.id === gmHero)).toHaveLength(1);
    expect(gm.view.gmHeroes).toContain(gmHero);
  }
  ack(await gm.send({ type: 'showScene', id: second }));
  expect(newcomer.view.self).toBe(newcomerId);
  for (const client of [newcomer, player, tv]) {
    expect(token(client, id)).toMatchObject({ name: 'Лия Следопыт', color: colors[3] });
    expect(token(client, newcomerId)).toMatchObject({ name: 'Кай' });
    expect(token(client, gmHero)).toMatchObject({ name: 'Арно' });
  }
});

it('restores selected and active scenes, queued music and independent state, then deletes an inactive scene', async () => {
  const path = database();
  const first = await setup(path);
  const login = ack(await first.player.send({ type: 'join', code: first.code, ...hero }));
  const heroId = login.id!;
  const active = first.gm.view.activeId!;
  ack(await first.gm.send({ type: 'updateScene', id: active, name: 'Трактир', music: firstMusic }));
  ack(await first.gm.send({ type: 'turn', id: heroId }));
  ack(await first.player.send({ type: 'move', id: heroId, turn: heroId, from: { x: 2, y: 4 }, at: { x: 3, y: 4 } }));
  const activeState = { turn: first.gm.view.turn, initiative: structuredClone(first.gm.view.initiative), hero: structuredClone(token(first.gm, heroId)) };
  const hidden = first.gm.view.tokens.find(t => t.hidden)!.id;
  expect(activeState.initiative!.order).toContain(hidden);
  const selected = await create(first.gm, 'Склеп', secondMusic);
  ack(await first.gm.send({ type: 'map', image: mapImage }));
  const mobId = ack(await first.gm.send(mob)).id!;
  ack(await first.gm.send({ type: 'turn', id: mobId }));
  const selectedState = { turn: first.gm.view.turn, initiative: structuredClone(first.gm.view.initiative), map: first.gm.view.map };
  ack(await first.gm.send({ type: 'curtain', closed: true }));
  await first.app.close();

  const restored = await setup(path);
  ack(await restored.player.send({ type: 'login', key: login.key! }));
  expect(restored.gm.view).toMatchObject({ locationId: selected, activeId: active, curtain: true, soundtrack: firstMusic, ...selectedState });
  expect(token(restored.gm, mobId)).toMatchObject({ name: mob.name });
  expect(restored.gm.view.locations).toEqual(expect.arrayContaining([
    { id: active, name: 'Трактир', music: firstMusic, fight: true },
    { id: selected, name: 'Склеп', music: secondMusic, fight: true },
  ]));
  expect(JSON.stringify(restored.player.traffic)).not.toContain(mapImage);
  expect(JSON.stringify(restored.tv.traffic)).not.toContain('Склеп');
  ack(await restored.gm.send({ type: 'curtain', closed: false }));
  expect(restored.player.view).toMatchObject({ locationId: active, turn: activeState.turn, initiative: {
    order: activeState.initiative!.order.filter(item => item !== hidden), round: activeState.initiative!.round, revision: activeState.initiative!.revision,
  } });
  expect(token(restored.player, heroId)).toMatchObject({ x: activeState.hero.x, y: activeState.hero.y, movement: activeState.hero.movement });
  ack(await restored.gm.send({ type: 'showScene', id: selected }));
  expect(restored.gm.view.soundtrack).toEqual(secondMusic);
  ack(await restored.gm.send({ type: 'deleteScene', id: active }));
  expect(restored.gm.view.activeId).toBe(selected);
  expect(restored.gm.view.locations?.some(location => location.id === active)).toBe(false);
  expect(token(restored.player, heroId)).toMatchObject({ kind: 'hero', name: hero.name });
  const survivor = structuredClone(restored.player.view);
  await restored.app.close();
  const final = await setup(path);
  ack(await final.player.send({ type: 'login', key: login.key! }));
  expect(final.gm.view.locations?.map(location => location.id)).toEqual([selected]);
  expect(final.gm.view).toMatchObject({ locationId: selected, activeId: selected, soundtrack: secondMusic });
  expect(final.player.view).toEqual(survivor);
});
