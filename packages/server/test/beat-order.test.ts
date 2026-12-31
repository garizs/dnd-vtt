import { expect, it } from 'vitest';
import type { Command } from '@vtt/shared/table/protocol.ts';
import { battle, token } from './battle-fixture.ts';
import { ack, database, setup } from './table-fixture.ts';

it('6.9. Ходящий меняет порядок спасбросков до броска, без скрытых причин. Отмена и возврат', async () => {
  const path = database();
  const { gm, player, hero, guest, friend, tv, turn, app, login } = await battle({ path });
  await turn(hero);
  ack(await player.send({ type: 'habit', id: hero, dice: 'hand' }));
  const impose = async (condition: 'poisoned' | 'blinded' | 'deafened', hidden = false) => {
    ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [hero], what: { condition },
      save: { ability: 'con', dc: 14, at: 'turnEnd' }, ...(hidden && { hidden: true }) } }));
    return token(gm, hero).effects!.find(e => e.conditions.includes(condition))!;
  };
  const a = await impose('poisoned'), hidden = await impose('deafened', true), b = await impose('blinded');
  const before = token(player).effectOrder![0]!;
  expect(before).toEqual({ act: 'retry', at: 'turnEnd', uids: [a.uid, b.uid] });
  const cmd: Command = { type: 'effectOrder', id: hero, before, earlier: b.uid, context: player.view.locationId };
  expect(await guest.send(cmd)).toMatchObject({ type: 'reject' });
  expect(await player.send({ ...cmd, earlier: hidden.uid })).toMatchObject({ type: 'reject' });
  ack(await player.send(cmd));
  expect(token(player).effectOrder![0]!.uids).toEqual([b.uid, a.uid]);
  expect(token(gm, hero).effectOrder![0]!.uids).toEqual([b.uid, hidden.uid, a.uid]);
  for (const by of [tv, guest]) expect(token(by, hero).effectOrder).toBeUndefined();
  expect(JSON.stringify(player.view)).not.toContain(hidden.uid);
  expect(await player.send(cmd)).toMatchObject({ type: 'reject', reason: 'stale' });
  const record = gm.view.log!.at(-1)!;
  expect(record).toMatchObject({ cause: 'effectOrder', by: hero });
  ack(await gm.send({ type: 'undo', id: record.id }));
  expect(token(player).effectOrder![0]).toEqual(before);
  ack(await player.send(cmd));
  await app.close();
  const next = await setup(path);
  ack(await next.player.send({ type: 'login', key: login.key! }));
  expect(token(next.player).effectOrder![0]!.uids).toEqual([b.uid, a.uid]);
  ack(await next.gm.send({ type: 'turn', id: friend }));
  expect(next.player.view.prompts?.map(p => p.label)).toEqual([b.name]);
  const prompt = next.player.view.prompts![0]!;
  await next.app.close();
  const again = await setup(path);
  ack(await again.player.send({ type: 'login', key: login.key! }));
  const answer: Command = { type: 'answerPrompt', id: hero, prompt: prompt.id, choice: 'roll',
    context: again.player.view.locationId, roll: { by: 'hand', faces: [20] } };
  expect(again.player.view.prompts).toEqual([prompt]);
  ack(await again.player.send(answer));
  // На паузе хранится операция целиком. Скрытая проверка принадлежит ведущему.
  expect(again.player.view.prompts ?? []).toEqual([]);
  expect(JSON.stringify(again.player.view)).not.toContain(hidden.uid);
  expect(again.gm.view.prompts?.map(p => p.label)).toEqual([hidden.name]);
  expect(await again.player.send(answer)).toMatchObject({ type: 'reject' });
  const first = again.gm.view.undo!;
  expect(first.id).toBeTruthy();
  expect(again.gm.view.combatUndo).toBeTruthy();
  ack(await again.gm.send({ type: 'undo', id: first.id }));
  const beforeAgain = again.player.view.prompts![0]!;
  expect(beforeAgain.id).not.toBe(prompt.id);
  expect(beforeAgain.at).toBeGreaterThanOrEqual(prompt.at);
  expect(beforeAgain).toEqual({ ...prompt, id: beforeAgain.id, at: beforeAgain.at });
  expect(await again.player.send(answer)).toMatchObject({ type: 'reject' });
  ack(await again.player.send({ ...answer, prompt: beforeAgain.id }));
  const secret = again.gm.view.prompts!.find(q => q.label === hidden.name)!;
  expect(again.player.view.prompts ?? []).toEqual([]);
  ack(await again.gm.send({ ...answer, prompt: secret.id }));
  expect(again.player.view.prompts?.map(p => p.label)).toEqual([a.name]);
  ack(await again.player.send({ ...answer, prompt: again.player.view.prompts![0]!.id }));
  expect(again.player.view.prompts).toBeUndefined();
  for (const row of [a, b, hidden]) expect(token(again.gm, hero).effects?.some(e => e.uid === row.uid) ?? false).toBe(false);
  // Завершённый ход откатывается целиком, с прежним скрытым местом в очереди.
  ack(await again.gm.send({ type: 'undo', id: again.gm.view.undo!.id }));
  expect(token(again.player).effectOrder![0]!.uids).toEqual([b.uid, a.uid]);
  expect(token(again.gm, hero).effectOrder![0]!.uids).toEqual([b.uid, hidden.uid, a.uid]);
});

it('6.5. Герой без листа прекращает свою концентрацию в чужой ход и не может снять новую старым запросом', async () => {
  const { gm, player, guest, friend, hero, turn } = await battle();
  await turn(hero);
  const add = () => gm.send({ type: 'effect', change: { kind: 'add', targets: [hero], from: friend, what: { known: 'bless' } } });
  ack(await add());
  const uid = token(guest).effects!.find(e => e.uid === e.concentration)!.uid;
  const cmd: Command = { type: 'releaseFocus', id: friend, context: guest.view.locationId, uid };
  expect(await player.send(cmd)).toMatchObject({ type: 'reject' });
  ack(await guest.send(cmd));
  expect(token(gm, hero).effects ?? []).toEqual([]);
  ack(await add());
  expect(await guest.send(cmd)).toMatchObject({ reason: 'stale' });
  expect(token(gm, hero).effects).toHaveLength(1);
});

it('6.5. Скрытая концентрация не уходит в лист и не снимается старой или новой командой', async () => {
  const { player, gm, hero, foe } = await battle();
  ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [foe], from: hero, what: { known: 'bless' } } }));
  const uid = token(gm, hero).effects!.find(e => e.uid === e.concentration)!.uid;
  expect(player.view.sheet!.concentration?.id).toBe('bless');
  ack(await gm.send({ type: 'effect', change: { kind: 'hide', uid, hidden: true } }));
  expect(player.view.sheet).toMatchObject({ concentration: null, focus: null });
  expect(JSON.stringify(player.view)).not.toContain(uid);
  const context = player.view.locationId;
  expect(await player.send({ type: 'releaseFocus', id: hero, context, uid })).toMatchObject({ type: 'reject' });
  expect(await player.send({ type: 'adjust', id: hero, context, revision: player.view.sheet!.revision,
    change: { kind: 'endConcentration' } })).toMatchObject({ type: 'reject' });
  expect(token(gm, hero).effects?.some(e => e.uid === uid)).toBe(true);
});
