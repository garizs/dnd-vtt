import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { initiativeInput, initiativeResult } from '@vtt/shared/table/collection.ts';
import { collect } from '../src/collection.ts';
import { currentScene, loadCampaign, type Scene } from '../src/locations.ts';

const begin = (scene: Scene): NonNullable<Scene['initiativeCall']> => scene.initiativeCall = { id: randomUUID(), revision: 0, entries: {}, muster: { from: scene.id, stay: true } };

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
  const call = begin(scene);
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

// PHB 2014 pp. 173, 189. The table caps the modifier and the resulting check separately.
it('accepts a digital initiative of 999 and rejects an overflow without recording a roll', () => {
  const campaign = loadCampaign();
  const scene = currentScene(campaign);
  const id = scene.tokens[0]!.id;
  const check = { id, kind: 'digital', mode: 'normal', faces: [20] };
  expect(initiativeResult.safeParse({ ...check, bonus: 979, total: 999 }).success).toBe(true);
  expect(initiativeResult.safeParse({ ...check, bonus: 980, total: 1000 }).success).toBe(false);

  const send = (cmd: Parameters<typeof collect>[3]) => collect(campaign, scene, { role: 'gm' }, cmd);
  const context = scene.id;
  const call = begin(scene);
  // A legal +999 modifier overflows with every possible face.
  const roll = initiativeInput.parse({ kind: 'digital', mode: 'normal', bonus: 999 });
  expect(send({ type: 'initiativeRoll', context, id, call: call.id, previous: null, roll })).toBe('invalid');
  expect(call.entries).toEqual({});
  expect(call.revision).toBe(0);
});
