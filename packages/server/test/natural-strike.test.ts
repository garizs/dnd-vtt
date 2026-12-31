import { play } from './battle-play.ts';
import { expect, it } from 'vitest';
import { battle, profile, token } from './battle-fixture.ts';
import { ack } from './table-fixture.ts';

const id = 'trait:hungry-jaws#0', res = 'hungry-jaws';
it.each([1, 18])('Н-15. Голодная пасть — одна атака, временные хиты за попадание (к20 = %i)', async face => {
  const { hero, foe, gm, player, put, turn } = await battle({ more: {
    mods: { ...profile.checks, str: 3, con: 2 },
    resources: [{ id: res, max: 1, used: 0, reset: 'short', unlimited: false }],
    abilities: [{ id, name: 'Голодная пасть', economy: 'bonus', addsAction: false, perTurn: null, cost: { res, n: 1 } }],
  } });
  ack(await player.send({ type: 'habit', id: hero, dice: 'hand' }));
  await turn(hero);
  const bite = (targets: string[]) => play(player, hero, /Голодная пасть/, { targets });
  const roll = (value: number) => player.send({ type: 'answerPrompt', id: hero, prompt: player.view.prompts![0]!.id,
    choice: 'roll', context: player.view.locationId, roll: { by: 'hand', faces: [value] } });
  const used = () => player.view.sheet!.resources[0]!.used;
  expect(await bite([hero, foe])).toMatchObject({ type: 'reject' });
  await put(foe, 6, 4);
  expect(await bite([foe])).toMatchObject({ type: 'reject', reason: 'range' });
  expect(used()).toBe(0);
  await put(foe, 3, 4);
  ack(await bite([foe]));
  ack(await roll(face));
  if (face !== 1) {
    expect(player.view.prompts![0]!.plan).toMatchObject({ kind: 'damage', groups: [{ type: 'piercing', flat: 3, dice: [{ d: 6 }] }] });
    ack(await roll(1));
  }
  expect(used()).toBe(1);
  expect(token(player).actions).toMatchObject({ action: null, bonus: true });
  expect(token(player).health?.temp).toBe(face === 1 ? 0 : 2);
  expect(gm.view.outcome).toMatchObject({ label: 'Голодная пасть', results: [{ hit: face !== 1 }] });
  expect(await bite([foe])).toMatchObject({ type: 'reject' });
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect([used(), token(player).health?.temp]).toEqual([0, 0]);
});
