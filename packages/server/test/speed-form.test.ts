import { expect, it } from 'vitest';
import { fearSources } from '@vtt/shared/table/effects.ts';
import { effectiveSpeed, type MovementConditions } from '@vtt/shared/table/movement-speed.ts';
import type { Command } from '@vtt/shared/table/protocol.ts';
import { monsterDetails } from '../src/srd/catalog.ts';
import { battle, token, type Client } from './battle-fixture.ts';
import { ack } from './table-fixture.ts';

const mark = async (gm: Client, id: string, conditions: MovementConditions, fearSource: string | null = null) =>
  ack(await gm.send({ type: 'action', id, revision: token(gm, id).actions?.revision ?? 0,
    initiativeRevision: gm.view.initiative!.revision, change: { kind: 'conditions', conditions, fearSource } }));

// SRD 5.1, строка Condition Immunities: Water Elemental не опутать, с. 307. Скелет не отравлен, но опутать его можно, с. 346.
// Animated Armor не испугать и не парализовать, с. 263.
it.each<[string, MovementConditions, boolean, number, number]>([
  ['wolf', { restrained: true }, false, 0, 0],
  ['skeleton', { restrained: true }, false, 0, 0],
  ['water-elemental', { restrained: true }, false, 30, 1],
  ['water-elemental', { restrained: true, stunned: true }, false, 0, 1],
  ['animated-armor', { paralyzed: true }, true, 25, 2],
])('отмеченное мастером меняет скорость, а невосприимчивое названо в журнале: %s %o', async (kind, conditions, fear, speed, refused) => {
  const { gm, player, tv, hero, foe, turn } = await battle();
  const id = ack(await gm.send({ ...monsterDetails(kind)!.mob, type: 'add', name: 'Зверь', hidden: false, at: { x: 8, y: 4 } } as Extract<Command, { type: 'add' }>)).id!;
  await turn(foe);
  await mark(gm, id, conditions, fear ? hero : null);
  const after = token(gm, id);
  expect([effectiveSpeed(after), fearSources(after)]).toEqual([speed, []]);
  expect(gm.view.log!.at(-1)!.notes?.filter(note => note.includes('не действует')) ?? []).toHaveLength(refused);
  // Чему невосприимчив враг, знает только мастер.
  expect(JSON.stringify([player.traffic, tv.traffic])).not.toMatch(/wards|conditionImmune|невосприимчивость/i);
});

