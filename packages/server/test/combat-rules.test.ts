import { expect, it } from 'vitest';
import { collect } from '../src/collection.ts';
import { currentScene, loadCampaign } from '../src/locations.ts';

// PHB 2014 p. 189. The GM can apply one check to identical creatures
// while preserving separate turns and reactions for each of them.
it('uses an unmodified initiative check once and accepts the same total for its twin', () => {
  const campaign = loadCampaign();
  const scene = currentScene(campaign);
  const first = scene.tokens[0]!;
  const second = { ...structuredClone(first), id: scene.tokens[1]!.id, x: first.x + 1 };
  first.group = second.group = 'Дозор';
  scene.tokens = [first, second];
  const send = (cmd: Parameters<typeof collect>[3]) => collect(campaign, scene, { role: 'gm' }, cmd);
  const context = scene.id;
  expect(send({ type: 'collectInitiative', context, revision: scene.revision })).toBeUndefined();
  const call = scene.initiativeCall!;
  const base = { type: 'initiativeRoll', context, previous: null, call: call.id } as const;
  expect(send({ ...base, id: first.id, roll: { kind: 'digital', mode: 'normal' } })).toBeUndefined();
  const check = call.entries[first.id]!;
  expect(check).toMatchObject({ bonus: 0, faces: [check.total] });
  expect(check.total).toBeGreaterThanOrEqual(1);
  expect(check.total).toBeLessThanOrEqual(20);
  expect(call.entries[second.id]).toBeUndefined();
  expect(send({ ...base, id: second.id, roll: { kind: 'physical', total: check.total } })).toBeUndefined();
  expect(send({ type: 'finishInitiative', context, call: call.id, revision: call.revision, start: true })).toBeUndefined();
  expect(scene.initiative).toEqual({
    round: 1, order: [first.id, second.id], scores: { [first.id]: check.total, [second.id]: check.total },
  });
  expect(scene.turn).toBe(first.id);
});
