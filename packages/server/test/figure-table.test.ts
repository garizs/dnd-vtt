import { expect, it } from 'vitest';
import { ack, database, setup } from './table-fixture.ts';
import { currentScene, loadCampaign } from '../src/locations.ts';
import { parseCampaign } from '../src/validate-campaign.ts';
import { changeTerrain } from '../src/terrain.ts';
import type { MapTiles } from '../src/map-tiles.ts';
import { deployment } from '../src/figures.ts';
import { fillFog, paintFog } from '@vtt/shared/table/fog.ts';
import { footprint, overlaps, type Figure } from '@vtt/shared/table/footprint.ts';
import { groupCollision } from '@vtt/shared/table/groups.ts';
import { colors, command, defaultGrid, type Token, type Command } from '@vtt/shared/table/protocol.ts';

const large: Figure = { size: 'large', facing: 135, side: 'party' };
const mob = {
  type: 'add', speed: 20, color: colors[2], name: 'Иллюзия', note: 'Тайна', hp: 18, ac: 13,
  hidden: false, at: { x: 6, y: 0 }, creature: {
    size: 'large', initiative: 2, darkvision: 0, type: 'Дух', speeds: {}, attacks: [],
  },
} satisfies Extract<Command, { type: 'add' }>;

it('deploys distinct template copies and keeps individual turns, sizes and facing after restart', async () => {
  const path = database();
  const { app, gm, tv } = await setup(path);
  const id = ack(await gm.send({ ...mob, count: 4 })).id!;
  const tokens = gm.view.tokens.filter(t => t.name.startsWith(mob.name));
  expect(tokens).toHaveLength(4);
  for (const t of tokens) {
    expect(t.figure).toEqual({ size: 'large', side: 'enemy', facing: 0 });
    expect(tokens.filter(other => overlaps(t, other))).toEqual([t]);
  }
  expect(JSON.stringify(tv.traffic)).not.toMatch(/Тайна|Дух|figureRevision/);
  const figure = { ...large, size: 'tiny', emblem: 'wizard' } as const;
  const change = { type: 'figure', id, revision: 0, figure } as const;
  ack(await gm.send(change));
  expect(gm.view.tokens.find(t => t.id === id)?.stats?.creature?.size).toBe('tiny');
  for (const other of tokens.slice(1)) {
    expect(gm.view.tokens.find(t => t.id === other.id)?.stats?.creature?.size).toBe('large');
  }
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect(await gm.send(change)).toMatchObject({ reason: 'stale' });
  ack(await gm.send({ ...change, revision: 2 }));
  await app.close();
  const restored = await setup(path);
  expect(restored.gm.view.tokens.find(t => t.id === id)).toMatchObject({ figure, figureRevision: 3 });
  expect(restored.tv.view.tokens.find(t => t.id === id)).toMatchObject({ figure });
});

it('keeps class emblems cosmetic and withholds them with an undisclosed identity', async () => {
  const { gm, tv } = await setup();
  const figure = { ...large, emblem: 'cleric' } as const;
  const id = ack(await gm.send({ ...mob, figure, reveal: { name: false } })).id!;
  expect(gm.view.tokens.find(t => t.id === id)?.figure?.emblem).toBe('cleric');
  expect(tv.view.tokens.find(t => t.id === id)?.figure?.emblem).toBeUndefined();
  expect(command.safeParse({ ...mob, figure: { ...figure, emblem: 'unknown' } }).success).toBe(false);
});

it('refuses off-grid or occupied footprints, including a hidden group or only a far corner', async () => {
  const { gm, tv } = await setup();
  expect(await gm.send({ ...mob, at: { x: 15, y: 0 } })).toMatchObject({ reason: 'fit' });
  const at = { x: 9, y: 3 };
  expect(await gm.send({ ...mob, at })).toMatchObject({ reason: 'occupied' });
  const id = ack(await gm.send({ ...mob, hidden: true, at })).id!;
  expect(await gm.send({ type: 'hide', id, hidden: false })).toMatchObject({ reason: 'occupied' });
  expect(JSON.stringify(tv.traffic)).not.toContain(id);
  const before = gm.view.tokens.length;
  expect(await gm.send({ ...mob, at: { x: 0, y: 0 }, count: 4, figure: { ...large, size: 'gargantuan', space: 8 },
    creature: { ...mob.creature, size: 'gargantuan' } })).toMatchObject({ reason: 'full' });
  expect(gm.view.tokens).toHaveLength(before);
  const hero = ack(await gm.send({ type: 'addHero', name: 'Луч', at: { x: 0, y: 0 }, color: colors[3], speed: 20 })).id!;
  ack(await gm.send({ type: 'figure', id: hero, revision: 0, figure: large }));
  expect(await gm.send({ type: 'move', id: hero, turn: null, from: { x: 0, y: 0 }, at, relocate: true }))
    .toMatchObject({ type: 'reject' });
});

it('redacts a figure, its target and the active turn as soon as a distant square disappears', async () => {
  const { gm, tv, player, code } = await setup();
  ack(await player.send({ type: 'join', name: 'Лучи', code, color: colors[0], speed: 25 }));
  const id = ack(await gm.send({ ...mob, reveal: { ac: true, health: 'exact' } })).id!;
  ack(await gm.send({ type: 'turn', id }));
  const mask = paintFog(fillFog(defaultGrid, true), defaultGrid,
    { kind: 'rect', points: [{ x: 7, y: 1 }, { x: 7, y: 1 }], radius: 0 }, false);
  ack(await gm.send({ type: 'fog', mask, revision: 0, mapRevision: 0, context: gm.view.locationId }));
  for (const c of [player, tv]) {
    expect(JSON.stringify(c.view)).not.toContain(id);
    expect(c.view.turn).toBeNull();
  }
  expect(await player.send({ type: 'roll', visibility: 'public', targetId: id, roll: { kind: 'physical', total: 10 } }))
    .toMatchObject({ reason: 'access' });
  expect(await gm.send({ type: 'signal', context: gm.view.locationId, points: [mob.at] })).toMatchObject({ reason: 'access' });
});

it('refuses invalid dimensions in commands or a restored campaign, and finds overlaps in the interior', () => {
  const campaign = loadCampaign();
  const scene = currentScene(campaign);
  const token = scene.tokens[0]!;
  for (const figure of [{ ...large, space: 8 }, { ...large, size: 'gargantuan', space: 9 }, { ...large, facing: 360 }]) {
    expect(command.safeParse({ type: 'figure', id: token.id, revision: 0, figure }).success).toBe(false);
  }
  const saved = () => parseCampaign(JSON.parse(JSON.stringify({ ...campaign, owners: undefined })));
  token.figure = large;
  expect(footprint(token)).toHaveLength(4);
  expect(saved).not.toThrow();
  token.figure = { ...large, size: 'huge' };
  // Groups still see the overlap inside of the square. A save takes it: the table itself may stop a figure in the space of another.
  expect(groupCollision(scene.tokens, new Set(), false)).toBeDefined();
  expect(saved).not.toThrow();
  token.x = 15;
  expect(saved).toThrow(/вне карты/);
});

it('rejects a wall inside the new figure without relying on anchor occupancy', () => {
  const campaign = loadCampaign();
  const scene = currentScene(campaign);
  const t: Token = { ...scene.tokens[0]!, figure: large, x: 1, y: 2 };
  const change = { kind: 'draw', material: 'wall', points: [{ x: 2, y: 1 }, { x: 2, y: 6 }] } as const;
  const cmd = command.parse({ type: 'terrain', revision: 0, mapRevision: 0, context: scene.id, change });
  if (cmd.type !== 'terrain') throw Error();
  expect(changeTerrain(campaign, scene, {} as MapTiles, cmd)).toBeUndefined();
  expect(deployment(scene, t, 1, true)).toBe('blocked');
  expect(deployment(scene, t, 1, false)).toEqual([{ x: t.x, y: t.y }]);
});
