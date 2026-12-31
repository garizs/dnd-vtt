import { it, expect } from 'vitest';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { battle, profile, token, type Client } from './battle-fixture.ts';
import { commandFor, play } from './battle-play.ts';
import { ack, database, setup } from './table-fixture.ts';
import type { BattleCard } from '@vtt/shared/table/protocol.ts';

type Spell = HeroProfile['spells'][number];
const spell = (id: string, level: number, more: Partial<Spell> = {}): Spell => ({ ...profile.spells[0]!, id, level, save: null, name: id, ...more });
async function road(path = database()) {
  const game = await battle({ path, more: { level: 11, spells: [spell('disguise-self', 1), spell('detect-magic', 1, { ritual: true, concentration: true }),
    spell('water-breathing', 3, { ritual: true, ritualOnly: true }), spell('major-image', 3, { concentration: true })],
    slots: { max: [4, 3, 3, 3, 2, 1, 0, 0, 0], used: Array(9).fill(0) } } });
  const { gm, hero, player } = game;
  const rite = (id: string) => (c: BattleCard) => c.art === id && c.part === 'Ритуал';
  return { ...game, path, rite, slots: () => token(gm, hero).slots!.levels.map(l => l.current), effects: (id = hero) => token(gm, id).effects ?? [],
    cards: (id: string) => player.view.battle?.find(r => r.id === hero)?.cards.filter(c => c.art === id).map(c => [c.part, c.level]) ?? [] };
}

// PHB 2014, с. 201: ритуал не тратит ячейку и идёт на десять минут дольше, в бою его не творят.
it('ритуал предлагают только вне боя: ячейка цела, круг не поднять, отмена и перезапуск его помнят', async () => {
  const { app, gm, hero, player, turn, cards, rite, slots, effects, path, login } = await road();
  // Заклинание из книги без подготовки творят только ритуалом.
  expect(cards('water-breathing')).toEqual([['Ритуал', 3]]);
  expect(cards('detect-magic').filter(([part]) => part)).toEqual([['Ритуал', 1]]);
  expect(cards('disguise-self').some(([part]) => part)).toBe(false);
  const held = (gm: Client) => token(gm, hero).effects?.filter(e => e.key === 'concentration').map(e => e.name) ?? [];
  const before = slots(), late = commandFor(player, hero, rite('detect-magic'));

  await turn(hero);
  for (const id of ['detect-magic', 'water-breathing']) expect(cards(id)).toEqual([]);
  expect(await player.send(late)).toMatchObject({ type: 'reject', reason: 'stale' });
  expect([slots(), effects()]).toEqual([before, []]);
  await turn(null);

  ack(await play(player, hero, rite('detect-magic')));
  expect(slots()).toEqual(before);
  expect(held(gm)).toEqual(['Обнаружение магии']);
  // Второй ритуал с концентрацией не спорит: дыхание её не требует.
  ack(await play(player, hero, rite('water-breathing')));
  expect(held(gm)).toEqual(['Обнаружение магии']);
  ack(await play(player, hero, 'disguise-self', { slot: 2 }));
  expect(slots()).toEqual(before.with(1, before[1]! - 1));

  await app.close();
  const next = await setup(path);
  ack(await next.player.send({ type: 'login', key: login.key! }));
  ack(await next.gm.send({ type: 'undo', id: next.gm.view.undo!.id }));
  expect(token(next.gm, hero).slots!.levels.map(l => l.current)).toEqual(before);
  expect(held(next.gm)).toEqual(['Обнаружение магии']);
});
