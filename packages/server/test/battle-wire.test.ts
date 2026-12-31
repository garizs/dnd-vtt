import { expect, it } from 'vitest';
import { battle, profile, token, type Client } from './battle-fixture.ts';
import { ack, connect, database, lastSave, setup } from './table-fixture.ts';

function selection(gm: Client, id: string, target: string) {
  const row = gm.view.battle?.find(r => r.id === id);
  expect(row).toBeDefined();
  const card = row!.cards.find(c => !c.reason && c.aim.range === 5 && c.aim.targets?.includes(target) && /скимитар/i.test(c.name));
  expect(card, JSON.stringify(row!.cards.map(c => [c.name,c.aim,c.reason]))).toBeDefined();
  return { id, context: gm.view.locationId, revision: row!.revision, initiativeRevision: row!.initiativeRevision,
    card: card!.id, pick: { targets: [target] } };
}

// Скимитар гоблина +4 (SRD 5.1, с. 315), «Щит» +5 (PHB 2014, с. 288).
it('отдаёт решение о Щите только его владельцу и мастеру, восстанавливает вопрос и отменяет весь удар', async () => {
  const path = database();
  const g = await battle({ path, more: { spells: [{ ...profile.spells[0]!, id: 'shield', classId: 'wizard', level: 1,
    economy: 'reaction', save: null }] } });
  const { foe, hero, player, gm, guest, tv } = g;
  ack(await gm.send({ type: 'mobDice', dice: 'hand' }));
  await g.turn(foe);
  const chosen = selection(gm, foe, hero);
  expect(player.view.battle?.some(r => r.id === foe)).toBeFalsy();
  expect(tv.view.battle).toBeUndefined();
  expect((await player.send({ ...chosen, type: 'battle' }))).toMatchObject({ type: 'reject', reason: 'access' });
  expect((await gm.send({ ...chosen, type: 'battlePreview', query: 'strike' }))).toMatchObject({
    type: 'ack', forecast: { query: 'strike', legal: true } });
  ack(await gm.send({ ...chosen, type: 'battle' }));
  const die = gm.view.prompts![0]!;
  expect(die.to).toBe(foe);
  for (const c of [player, guest, tv]) expect(c.view.prompts).toBeUndefined();
  const roll = (face: number) => gm.send({ type: 'answerPrompt', context: chosen.context, prompt: die.id,
    id: foe, choice: 'roll', roll: { by: 'hand', faces: [face] } });
  expect(await roll(23)).toMatchObject({ type: 'reject', reason: 'roll' });
  ack(await roll(10));
  const q = player.view.prompts![0]!;
  expect(q.to).toBe(hero);
  expect(gm.view.prompts![0]!.id).toBe(q.id);
  for (const c of [guest, tv]) expect(c.view.prompts).toBeUndefined();
  expect(q.label).toContain('Щит');
  const answer = { type: 'answerPrompt' as const, context: chosen.context, prompt: q.id, id: hero,
    choice: q.choices.find(c => c.reaction && c.slot === 1)!.id };
  expect(await guest.send(answer)).toMatchObject({ type: 'reject', reason: 'access' });
  expect(token(player).slots!.levels[0]!.current).toBe(4);
  await g.app.close();
  const next = await setup(path);
  ack(await next.player.send({ type: 'login', key: g.login.key! }));
  const other = await connect(next.app);
  ack(await other.send({ type: 'login', key: g.guestLogin.key! }));
  expect(next.player.view.prompts![0]).toEqual(q);
  ack(await next.player.send(answer));
  expect(await next.player.send(answer)).toMatchObject({ type: 'reject', reason: 'stale' });
  expect(token(next.player).slots!.levels[0]!.current).toBe(3);
  expect(token(next.player).health?.current).toBe(profile.hp.current);
  expect(token(next.player).actions?.reaction).toBe(true);
  expect(next.gm.view.outcome?.results[0]).toMatchObject({ hit: false, attack: { natural: 10, total: 14 } });
  for (const c of [other, next.tv, next.player]) {
    expect(c.view.outcome?.results[0]?.attack).toBeUndefined();
    expect(JSON.stringify(c.view.outcome)).not.toContain('Щит');
  }
  expect(lastSave(path).scenes.find(s => s.id === chosen.context)!.waiting).toBeUndefined();
  ack(await next.gm.send({ type: 'undo', id: next.gm.view.undo!.id }));
  expect(token(next.player).slots!.levels[0]!.current).toBe(4);
  expect(token(next.player).actions?.reaction).toBeFalsy();
  expect(selection(next.gm, foe, hero).card).not.toEqual(chosen.card);
});

// PHB 2014, с. 244. Вне очереди ячейку и концентрацию занимают так же, как в бою.
it('сохраняет концентрацию после мирного заклинания и не принимает ту же карточку в бою', async () => {
  const path = database();
  const g = await battle({ path, more: { spells: [{ ...profile.spells[0]!, id: 'detect-magic', classId: 'wizard',
    level: 1, save: null, concentration: true, ritual: true }] } });
  const row = g.player.view.battle!.find(r => r.id === g.hero)!;
  const spell = row.cards.find(c => c.art === 'detect-magic' && c.level === 1)!;
  const cmd = { type: 'battle' as const, id: g.hero, context: g.player.view.locationId, card: spell.id,
    revision: row.revision, initiativeRevision: row.initiativeRevision, pick: {} };
  ack(await g.player.send(cmd));
  expect(token(g.player).slots!.levels[0]?.current).toBe(3);
  await g.app.close();
  const next = await setup(path);
  ack(await next.player.send({ type: 'login', key: g.login.key! }));
  expect(next.player.view.sheet!.concentration).toEqual({ id: 'detect-magic', slot: 1 });
  const scene = lastSave(path).scenes.find(s => s.id === cmd.context)!;
  expect(scene.engine!.active).toContainEqual(expect.objectContaining({ kind: 'spell', source: g.hero, ref: 'spell:detect-magic' }));
  expect(scene.engine!.actors[g.hero]!.focus).toBeTruthy();
  ack(await next.gm.send({ type: 'turn', id: g.hero }));
  const current = next.player.view.battle!.find(r => r.id === g.hero)!;
  expect(current.cards.some(c => c.art === 'detect-magic')).toBe(false);
  expect(await next.player.send({ ...cmd, revision: current.revision, initiativeRevision: current.initiativeRevision }))
    .toMatchObject({ type: 'reject', reason: 'stale' });
  expect(token(next.player).slots!.levels[0]?.current).toBe(3);
});

it('мастер исправляет действие, герой не возвращает себе расход и не подделывает источник', async () => {
  const g = await battle();
  await g.turn(g.hero);
  const { player, gm, hero, foe } = g;
  const command = () => ({ type: 'action' as const, id: hero, context: gm.view.locationId,
    revision: token(gm, hero).actions?.revision ?? 0, initiativeRevision: gm.view.initiative!.revision });
  const pay = { ...command(), change: { kind: 'action' as const } };
  ack(await player.send(pay));
  expect(token(player).actions?.action).toEqual('used');
  expect(await player.send(pay)).toMatchObject({ type: 'reject', reason: 'stale' });
  const give = { ...command(), change: { kind: 'restoreAction' as const } };
  expect(await player.send(give)).toMatchObject({ type: 'reject', reason: 'access' });
  ack(await gm.send(give));
  expect(token(player).actions?.action).toEqual(null);
  const health = { type: 'health' as const, id: hero, revision: token(gm, hero).healthRevision ?? 0, change: { kind: 'damage' as const, amount: 5 } };
  expect(await g.guest.send(health)).toMatchObject({ type: 'reject', reason: 'access' });
  ack(await gm.send(health));
  expect(token(player).health!.current).toBe(profile.hp.current - 5);
  expect(g.tv.view.outcome?.results[0]?.amount).toBeUndefined();
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect(token(player).health!.current).toBe(profile.hp.current);
  ack(await gm.send({ type: 'turn', id: hero }));
  ack(await gm.send({ type: 'turn', id: foe }));
  ack(await gm.send({ type: 'turn', id: null }));
  expect(gm.view.turn).toBeNull();
  expect(gm.view.initiative).toBeUndefined();
});
