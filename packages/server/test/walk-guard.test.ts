import { expect, it } from 'vitest';
import { battle, profile, token } from './battle-fixture.ts';
import { ack } from './table-fixture.ts';
import { answer, play } from './battle-play.ts';
import { restored, safe } from './battle-audit.ts';

it('защищает каждое место стола и восстанавливает участников и очередь при отмене', async () => {
  const g = await battle();
  await g.turn(g.hero);
  const original = structuredClone(g.bench.campaign());
  ack(await g.shoot());
  await g.settle();
  ack(await g.gm.send({ type: 'undo', id: g.gm.view.combatUndo! }));
  restored(original, g.bench.campaign(), new Set([g.hero]));
  const wrong = structuredClone(original);
  wrong.scenes[0]!.tokens.find(t => t.id === g.friend)!.x++;
  expect(() => restored(original, wrong)).toThrow(/Отмена.+\.x/);
  for (const role of ['player', 'guest', 'tv'] as const) {
    const view = structuredClone(g[role].view);
    const mob = view.tokens.find(t => t.id === g.foe)!;
    safe(g[role].traffic, role, view.sheet?.characterId);
    mob.health = token(g.gm, g.foe).health;
    expect(() => safe([{ type: 'view', view }], role, view.sheet?.characterId)).toThrow(/Закрытые данные.+health/);
  }
});

// PHB 2014, с. 275. «Щит» останавливает удар, отказ оставляет его в силе.
it.each([false, true])('точная цена ответа, восстановление и полный откат · Щит %s', async take => {
  const g = await battle({ more: { spells: [{ ...profile.spells[0]!, classId: 'wizard', id: 'shield', level: 1, save: null, economy: 'reaction' }] } });
  const { gm, player, foe, hero } = g;
  ack(await gm.send({ type: 'mobDice', dice: 'hand' }));
  await g.turn(foe);
  const before = structuredClone(g.bench.campaign());
  const hit = async () => {
    ack(await play(gm, foe, /скимитар/i, { targets: [hero] }));
    ack(await answer(gm, 'roll', { roll: { by: 'hand', faces: [10] } }));
    const q = player.view.prompts![0]!;
    expect(q.choices.some(c => c.slot === 1 && c.reaction)).toBe(true);
    return q;
  };
  const old = await hit();
  ack(await gm.send({ type: 'undo', id: gm.view.combatUndo! }));
  restored(before, g.bench.campaign());
  const q = await hit();
  expect(q.id).not.toBe(old.id);
  const choice = q.choices.find(c => take ? c.slot === 1 : c.pass)!.id;
  expect(await player.send({ type: 'answerPrompt', id: hero, prompt: old.id, choice, context: player.view.locationId }))
    .toEqual({ type: 'reject', reason: 'stale' });
  ack(await g.answer(choice));
  if (!take) ack(await answer(gm, 'roll', { roll: { by: 'hand', faces: [3] } }));
  const actor = g.bench.campaign().scenes[0]!.engine!.actors[hero]!;
  expect([actor.slots[1], actor.turn.reaction, actor.hp]).toEqual(take ? [3, 0, 60] : [4, 1, 55]);
  expect(token(gm, hero).slots!.levels[0]!.current).toBe(take ? 3 : 4);
  ack(await gm.send({ type: 'undo', id: gm.view.combatUndo! }));
  restored(before, g.bench.campaign(), new Set([hero]));
});
