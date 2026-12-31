import { randomInt } from 'node:crypto';
import { afterEach, expect, it, vi, type Mock } from 'vitest';
import { resolve } from '@garizs/dnd-core/engine/battle';
import { arena } from '@garizs/dnd-core/engine/arena';
import { actor, type Command } from '@garizs/dnd-core/engine/world';
import { battleBook } from '../src/battle-world.ts';
import { playBattle } from '../src/battle-run.ts';
import { battle, profile, token } from './battle-fixture.ts';
import { answer, commandFor } from './battle-play.ts';
import { ack, connect, database, setup } from './table-fixture.ts';

vi.mock('@garizs/dnd-core/engine/battle', { spy: true });
vi.mock('node:crypto', async original => {
  const crypto = await original<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const roll = randomInt as unknown as Mock<() => number>;
afterEach(() => { vi.resetAllMocks(); });

it('ошибка и незавершающиеся цифровые кости не запирают стол и не меняют исходный мир', () => {
  const world = arena(battleBook, [actor('a', { hp: 12, maxHp: 12 })]);
  const request: Command = { type: 'manual', actor: 'a', change: { op: 'damage', n: 5 } };
  const gm = { by: 'gm', controls: () => true, digital: () => true };
  const run = () => playBattle(world, request, gm);
  const step = vi.mocked(resolve);
  step.mockReturnValueOnce({ kind: 'invalid', reason: 'ошибка' });
  expect(run()).toMatchObject({ kind: 'reject', reason: 'invalid' });
  let n = 0;
  step.mockImplementation(() => ({ kind: 'ask', notices: [], snapshot: world.state, questions: [{
    key: 'die-' + ++n, kind: 'roll', purpose: 'damage', count: 1, sides: 6, who: 'a', title: 'Урон',
    plan: { kind: 'damage', label: 'Урон', mode: 'normal', critFrom: 20, groups: [{ label: 'Урон', flat: 0, dice: [{ d: 6 }] }] },
  }] }));
  expect(run()).toMatchObject({ kind: 'reject', reason: 'invalid' });
  expect(n).toBe(512);
  expect(world.state.actors.a!.hp).toBe(12);
  step.mockReset();
  expect(run()).toMatchObject({ kind: 'done', state: { actors: { a: { hp: 7 } } } });
});

it('перемещение ждёт удара героя вслед: перезапуск, старая квитанция не повторяет удар, отмена возвращает всё', async () => {
  const path = database(), game = await battle({ kind: 'veteran', path, foe: { ac: 10 } }), { gm, player, hero, foe } = game;
  ack(await gm.send({ type: 'opportunities', enabled: true, by: 'table' }));
  ack(await player.send({ type: 'habit', id: hero, chase: 'ask' }));
  await game.turn(foe);
  const before = token(gm, foe);
  ack(await gm.send({ type: 'move', id: foe, turn: foe, from: { x: before.x, y: before.y }, at: { x: before.x + 1, y: before.y },
    revision: before.actions?.revision ?? 0, initiativeRevision: gm.view.initiative!.revision }));
  const question = player.view.prompts![0]!;
  expect(question).toMatchObject({ to: hero, kind: 'reaction', by: foe });
  expect(token(gm, foe)).toMatchObject({ x: before.x, health: before.health });
  await game.app.close();

  const next = await setup(path), phone = await connect(next.app);
  ack(await phone.send({ type: 'login', key: game.login.key! }));
  expect(phone.view.prompts).toEqual([question]);
  roll.mockReturnValueOnce(17).mockReturnValueOnce(4);
  const receipt = { type: 'answerPrompt', id: hero, prompt: question.id, choice: question.choices.find(c => !c.pass)!.id,
    requestId: crypto.randomUUID(), context: next.gm.view.locationId } as const;
  ack(await phone.send(receipt));
  expect(next.gm.view.prompts).toBeUndefined();
  const after = token(next.gm, foe);
  expect(after.x).toBe(before.x + 1);
  expect(after.health!.current).toBeLessThan(before.health!.current);
  expect(token(next.gm, hero).actions?.reaction).toBe(true);
  const entry = next.gm.view.log!.at(-1)!;
  ack(await phone.send(receipt));
  expect(token(next.gm, foe)).toEqual(after);
  expect(next.gm.view.log!.at(-1)!.id).toBe(entry.id);
  // Шаг и удар — свои строки журнала, отменяют их по одной.
  ack(await next.gm.send({ type: 'undo', id: next.gm.view.undo!.id }));
  expect(token(next.gm, foe)).toMatchObject({ x: before.x, health: after.health });
  ack(await next.gm.send({ type: 'undo', id: next.gm.view.undo!.id }));
  expect(token(next.gm, foe)).toMatchObject({ x: before.x, health: before.health });
  expect(token(next.gm, hero).actions?.reaction).toBe(false);
  expect(next.gm.view.prompts).toBeUndefined();
});

// SRD 5.1, с. 398. Фанатик, Сл 11 и +3 к атаке. У героя +8 и Мудрость 20.
it('место заклинания использует числа наложившего, проверяя их на броске', async () => {
  const slots = { max: [4, 3, 0, 0, 0, 0, 0, 0, 0], used: Array(9).fill(0) };
  const weapon = { ...profile.spells[0]!, id: 'spiritual-weapon', level: 2, economy: 'bonus' as const, attack: 8, mod: 5, save: null };
  const { gm, player, foe, hero, turn, put } = await battle({ kind: 'cult-fanatic', more: { slots,
    checks: { ...profile.checks, wis: 5 }, spells: [...profile.spells, weapon] } });
  await put(foe, 6, 4);
  for (const [client, source, target, point, hit, bonus] of [
    [gm, foe, hero, { x: 2, y: 3 }, 3, 1], [player, hero, foe, { x: 6, y: 3 }, 8, 5],
  ] as const) {
    await turn(source);
    const select = source === foe ? /Божественное оружие/ : weapon.id;
    const cmd = commandFor(client, source, select, { point });
    roll.mockReturnValueOnce(16).mockReturnValueOnce(4);
    ack(await client.send(cmd));
    const q = client.view.prompts?.[0];
    if (q?.kind === 'target') ack(await answer(client, q.choices.find(c => c.at === target)!.id));
    expect(gm.view.outcome?.results).toMatchObject([{ id: target, attack: { total: 16 + hit }, hit: true, amount: 4 + bonus }]);
    expect(gm.view.field).toContainEqual(expect.objectContaining({ name: 'Божественное оружие', from: source, at: point }));
    expect(await client.send(cmd)).toMatchObject({ type: 'reject', reason: 'stale' });
  }
});
