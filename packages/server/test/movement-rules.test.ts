import sharp from 'sharp';
import { expect, it } from 'vitest';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import { compileWalls } from '@vtt/shared/table/barriers.ts';
import { clearLine } from '@vtt/shared/table/distance.ts';
import { planMove } from '@vtt/shared/table/movement.ts';
import { colors, defaultGrid, type Token } from '@vtt/shared/table/protocol.ts';
import { drawWalls } from '@vtt/shared/table/terrain.ts';
import { parseUvtt } from '@vtt/shared/table/uvtt.ts';
import { ack, setup } from './table-fixture.ts';

// PHB 2014 p. 192. The imported wall blocks the diagonal. The two
// remaining steps cost five feet each regardless of raster resolution.
it.each([8, 32])('measures an imported wall detour at %i pixels per square', async cellPx => {
  const image = await sharp({ create: {
    width: 3 * cellPx, height: 2 * cellPx, channels: 3, background: '#889999',
  } }).png().toBuffer();
  const map = parseUvtt(JSON.stringify({
    format: 0.3, image: image.toString('base64'),
    resolution: { pixels_per_grid: cellPx, map_origin: { x: 0, y: 0 }, map_size: { x: 3, y: 2 } },
    line_of_sight: [[{ x: 1, y: 0 }, { x: 1, y: 1 }]],
  }));
  expect(map.grid.feetPerCell).toBe(5);
  const actor: Token = {
    name: 'Лия', id: 'a', kind: 'hero', color: colors[0], portrait: null,
    x: 0, y: 0, movement: { speed: 30, spent: 0 },
  };
  const ground = { blocked: compileWalls(map.walls, map.grid) };
  const plan = planMove([actor], actor, actor.id, { x: 1, y: 1 }, false, map.grid, undefined, { ground });
  expect(plan.path?.cells).toEqual([{ x: 0, y: 0 }, { x: 0, y: 1 }, { x: 1, y: 1 }]);
  expect(plan.path?.cost).toBe(10);
});

// PHB 2014 pp. 192, 290 / DMG 2014 pp. 251–252. The server must
// remeasure the gap when the GM changes the diagonal rule mid-turn.
it('applies the current fear distance to both player and GM moves', async () => {
  const { gm, player, code } = await setup();
  const id = ack(await player.send({ type: 'join', code, name: 'Мира', speed: 30, color: colors[0] })).id!;
  const source = ack(await gm.send({
    type: 'add', name: 'Призрак', at: { x: 0, y: 2 }, speed: 30, color: colors[2],
    hp: 10, ac: null, note: '', hidden: false, reach: 5,
  })).id!;
  ack(await gm.send({ type: 'turn', id }));
  ack(await gm.send({
    type: 'action', id, revision: actionsOf(gm.view.tokens.find(t => t.id === id)!).revision,
    initiativeRevision: gm.view.initiative!.revision, change: { kind: 'conditions', conditions: {}, fearSource: source },
  }));
  const rules = (alternating: boolean) => gm.send({
    type: 'terrain', context: gm.view.locationId, revision: gm.view.terrainRevision!, mapRevision: gm.view.mapRevision!,
    change: { kind: 'rules', strictness: 'block', alternating },
  });
  const move = { type: 'move', id, turn: id, from: { x: 2, y: 4 }, at: { x: 2, y: 3 } } as const;
  ack(await rules(true));
  for (const client of [player, gm]) expect(await client.send(move)).toMatchObject({ reason: 'blocked' });
  ack(await rules(false));
  ack(await player.send(move));
  expect(gm.view.tokens.find(t => t.id === id)).toMatchObject({ ...move.at, movement: { spent: 5 } });
});

// Limits of the VTT editor, independent of PHB distances and ranges.
it('accepts a 24-point ruler and refuses a 25th point on the same board', () => {
  const points = Array.from({ length: 24 }, (_, i) => ({ x: i % 12, y: Math.floor(i / 12) }));
  expect(clearLine(points, defaultGrid)).toBe(true);
  expect(clearLine([...points, { x: 12, y: 1 }], defaultGrid)).toBe(false);
});

it('allows the last wall segment and rejects an overflowing stroke without a partial edit', () => {
  const wall = { kind: 'wall', from: { x: 0, y: 0 }, to: { x: 0, y: 1 } } as const;
  const walls = Array(59_999).fill(wall);
  const command = { kind: 'draw' as const, material: 'wall' as const, points: [wall.to, { x: 1, y: 1 }] };
  expect(drawWalls(walls, command)).toHaveLength(60_000);
  expect(drawWalls(walls, { ...command, points: [...command.points, { x: 1, y: 2 }] })).toBeUndefined();
  expect(walls).toHaveLength(59_999);
});
