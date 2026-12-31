import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { heroNow as validNow, type HeroProfile } from '@vtt/shared/table/profile.ts';
import { colors } from '@vtt/shared/table/protocol.ts';
import { applyChanges } from '@garizs/dnd-core/engine/changes';
import { resolve } from '@garizs/dnd-core/engine/battle';
import { cards } from '@garizs/dnd-core/engine/forecast';
import { currentScene, loadCampaign } from '../src/locations.ts';
import { addPlayer } from '../src/hero-file.ts';
import { battleSeat, battleView } from '../src/battle-cards.ts';
import { battleState } from '../src/battle-state.ts';
import { putWorld, tableWorld } from '../src/battle-world.ts';
import { heroFile, refreshActor } from '../src/session-results.ts';
import { profile } from './battle-fixture.ts';

function hero() {
  const campaign = loadCampaign(), scene = currentScene(campaign);
  scene.tokens = [];
  const id = randomUUID();
  const sent: HeroProfile = { ...structuredClone(profile), name: 'Мира', characterId: randomUUID(),
    hp: { current: 28, max: 28, temp: 3 }, xp: 0, inventory: [], money: { cp: 0, sp: 0, ep: 0, gp: 2, pp: 0 },
    abilities: [], attacks: [], spells: [{ ...profile.spells[0]!, id: 'detect-magic', classId: 'wizard', level: 1,
      concentration: true, save: null }], resources: [{ id: 'arcane-recovery', max: 1, used: 0, reset: 'long', unlimited: false }] };
  const text = JSON.stringify({ v: 1, id: sent.characterId, name: sent.name, classes: [{ classId: 'wizard', level: 5 }],
    base: { str: 10, dex: 12, con: 12, int: 16, wis: 10, cha: 10 }, hitDiceUsed: { 6: 1 } });
  const request = { profile: sent, source: { nickname: 'Игрок', exportedAt: 100, character: text },
    name: sent.name, speed: 30, color: colors[0] };
  expect(addPlayer(campaign, scene, request, id, null)).toBeUndefined();
  return { campaign, scene, id, request };
}

it('сохранение активного героя содержит хиты, кости и расход, личный ход и закрытые эффекты остаются на столе', () => {
  const { campaign, scene, id } = hero();
  const cast = (art: string) => {
    const world = tableWorld(campaign, scene);
    const entry = cards(world, id, true).find(v => v.art === art && !v.reason)!;
    const result = resolve(world, entry.command);
    if (result.kind !== 'done') throw new Error(JSON.stringify(result));
    putWorld(campaign, scene, world.state, applyChanges(world.state, result.changes));
  };
  cast('detect-magic');
  cast('arcane-recovery');
  const engine = scene.engine!, u = engine.actors[id]!;
  u.turn.reaction = 0;
  u.stock['hitDice:6']!.used++;
  u.diceLeft--;
  engine.active.push({ ...engine.active[0]!, key: 'secret', ref: 'effect:secret', hidden: true });
  refreshActor(campaign, scene, id);
  const data = heroFile(campaign, id, { books: () => undefined, portrait: () => undefined, rests: undefined })!;
  expect(validNow.safeParse(data.live).success).toBe(true);
  expect(data.live.hitDiceUsed).toEqual({ 6: 2 });
  expect(data.live.slotsUsed[0]).toBe(1);
  expect(data.live.resources[0]?.used).toBe(1);
  expect(data.live.concentration).toEqual({ id: 'detect-magic', slot: 1 });
  expect(JSON.stringify(data)).not.toContain('secret');
  const stored = battleState.parse(JSON.parse(JSON.stringify(scene.engine)));
  expect(stored.actors[id]!.turn.reaction).toBe(0);
  expect(stored.actors[id]!.stock['hitDice:6']!.used).toBe(2);
  expect(stored.active.some(a => a.hidden)).toBe(true);
});

it('старший уровень и седьмой круг не занимают места у стола', () => {
  const { campaign, scene, request } = hero();
  const before = structuredClone(campaign);
  for (const p of [{ ...request.profile, level: 13 }, { ...request.profile, spells: [{ ...request.profile.spells[0]!, level: 7 }] }]) {
    expect(addPlayer(campaign, scene, { ...request, profile: p }, randomUUID(), null)).toBe('level');
    expect(campaign).toEqual(before);
  }
});

it('после каждого удара из трёх у игрока новый номер хода: прежняя карточка второй раз не бьёт', () => {
  const { campaign, scene, id } = hero();
  const look = () => {
    const world = tableWorld(campaign, scene), seat = battleSeat(campaign, scene, world, { role: 'play', id }, new Set([id]));
    return battleView(scene, world, seat)!.battle!.find(t => t.id === id)!;
  };
  const world = tableWorld(campaign, scene);
  putWorld(campaign, scene, world.state, applyChanges(world.state, []));
  // Счёт ударов меняет номер только в бою: вне его ходов нет.
  scene.initiative = { order: [id], round: 1, revision: 1, scores: {} } as unknown as NonNullable<typeof scene.initiative>;
  const turn = scene.engine!.actors[id]!.turn;
  turn.action = 0;
  const seen = [2, 1, 0].map(left => { turn.attacks = left; return look().revision; });
  expect(new Set(seen).size).toBe(3);
});
