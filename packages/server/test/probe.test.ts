// Прежний сервер пробы заменён тем же открытым столом, который видят три экрана.
import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { battle, token } from './battle-fixture.ts';
import { commandFor, answer } from './battle-play.ts';
import { ack, connect, database, setup } from './table-fixture.ts';
import { restored, safe } from './battle-audit.ts';

it('повтор начала, ответа и последней грани сохраняет квитанции, здоровье и единственную запись вплоть до перезапуска', async () => {
  const path = database(), g = await battle({ path, kind: 'veteran' });
  const { gm, hero, player, foe } = g;
  await g.put(foe, 7, 4);
  await g.turn(hero);
  ack(await player.send({ type: 'habit', id: hero, dice: 'hand' }));
  const frame = { ...commandFor(player, hero, 'bow', { targets: [foe] }), requestId: randomUUID() };
  const first = ack(await player.send(frame)), attack = player.view.prompts![0]!;
  expect(await player.send(frame)).toEqual(first);
  expect(player.view.prompts![0]).toEqual(attack);
  const roll = (prompt: string, face: number) => ({ type: 'answerPrompt' as const, id: hero, prompt,
    context: frame.context, choice: 'roll', roll: { by: 'hand' as const, faces: [face] }, requestId: randomUUID() });
  const hit = roll(attack.id, 15);
  const rolled = ack(await player.send(hit)), damage = player.view.prompts![0]!;
  expect(await player.send(hit)).toEqual(rolled);
  expect(player.view.prompts![0]).toEqual(damage);
  expect(await player.send({ ...hit, roll: { by: 'hand', faces: [20] } })).toMatchObject({ type: 'reject', reason: 'invalid' });
  const pay = roll(damage.id, 7), hp = token(gm, foe).health!.current;
  const last = ack(await player.send(pay)), n = gm.view.log!.length;
  expect(token(gm, foe).health!.current).toBe(hp - 11);
  expect(await player.send(pay)).toEqual(last);
  expect(gm.view.log).toHaveLength(n);
  await g.app.close();
  const saved = await setup(path);
  ack(await saved.player.send({ type: 'login', key: g.login.key! }));
  expect(await saved.player.send(pay)).toEqual(last);
  expect(saved.gm.view.log).toHaveLength(n);
  expect(token(saved.gm, foe).health!.current).toBe(hp - 11);
});

it('тайная проверка и уход постороннего сохраняются после ответа и отмены выстрела', async () => {
  const g = await battle({ kind: 'veteran' });
  const { gm, hero, player, foe, friend } = g;
  await g.put(foe, 7, 4);
  await g.turn(hero);
  ack(await player.send({ type: 'habit', id: hero, dice: 'hand' }));
  const hp = token(gm, foe).health;
  ack(await g.shoot());
  ack(await answer(player, 'roll', { roll: { by: 'hand', faces: [15] } }));
  const q = player.view.prompts![0]!;
  expect(q.kind).toBe('damage');
  const step = gm.view.undo!.id;
  expect(step).not.toBe(gm.view.combatUndo);
  expect(await player.send({ type: 'undo', id: step })).toMatchObject({ type: 'reject', reason: 'access' });
  expect(await gm.send({ type: 'aside', id: hero, on: true })).toMatchObject({ type: 'reject', reason: 'answer' });
  ack(await gm.send({ type: 'askCheck', ids: [friend], skill: 'perception', dc: 13, secret: true }));
  const secret = gm.view.log!.at(-1)!;
  expect(secret.outcome?.secret).toBe(true);
  ack(await gm.send({ type: 'aside', id: friend, on: true }));
  expect(player.view.prompts![0]).toEqual(q);
  ack(await gm.send({ type: 'undo', id: step }));
  expect(token(gm, foe).health).toEqual(hp);
  expect(player.view.prompts![0]!.kind).toBe('attack');
  expect(await player.send({ type: 'answerPrompt', id: hero, prompt: q.id, choice: 'roll', context: player.view.locationId }))
    .toMatchObject({ type: 'reject', reason: 'stale' });
  ack(await answer(player, 'roll', { roll: { by: 'hand', faces: [15] } }));
  expect(player.view.prompts![0]!.id).not.toBe(q.id);
  ack(await answer(player, 'roll', { roll: { by: 'hand', faces: [7] } }));
  expect(token(gm, foe).health!.current).toBe(hp!.current - 11);
  ack(await gm.send({ type: 'undo', id: gm.view.combatUndo! }));
  expect(gm.view.log!.find(e => e.id === secret.id)?.outcome).toEqual(secret.outcome);
  expect(gm.view.aside).toContain(friend);
  expect(token(gm, foe).health).toEqual(hp);
  expect(player.view.prompts).toBeUndefined();
  expect(player.view.outcome?.id).not.toEqual(secret.id);
});

it('при отказе от ввода грани можно доверить бросок столу, чужому телефону ответить нельзя', async () => {
  const g = await battle({ kind: 'veteran' });
  const { gm, hero, player, guest, tv, foe } = g;
  const outsider = await connect(g.app);
  expect(await outsider.send({ type: 'login', key: randomUUID() })).toMatchObject({ type: 'reject' });
  await g.put(foe, 7, 4);
  await g.turn(hero);
  ack(await player.send({ type: 'habit', id: hero, dice: 'self' }));
  const before = structuredClone(g.bench.campaign());
  ack(await g.shoot());
  const q = player.view.prompts![0]!;
  expect(q.plan).toBeDefined();
  for (const audience of [guest, tv]) expect(audience.view.prompts).toBeUndefined();
  expect(await g.answer('roll', guest)).toMatchObject({ type: 'reject', reason: 'access' });
  expect(await answer(player, 'roll', { roll: { by: 'self', totals: [999] } })).toMatchObject({
    type: 'reject', reason: 'roll', bad: expect.any(Object),
  });
  expect(player.view.prompts![0]).toEqual(q);
  ack(await gm.send({ type: 'undo', id: gm.view.combatUndo! }));
  restored(before, g.bench.campaign());
  ack(await g.shoot());
  expect(player.view.prompts![0]!.id).not.toBe(q.id);
  ack(await answer(gm, 'roll'));
  await g.settle();
  expect(gm.view.log!.at(-1)!.answers).toContainEqual(expect.objectContaining({ id: hero, byGm: true }));
  for (const role of ['player', 'guest', 'tv'] as const) safe(g[role].traffic, role, g[role].view.sheet?.characterId);
  expect((await g.app.inject('/api/probe')).statusCode).toBe(404);
});
