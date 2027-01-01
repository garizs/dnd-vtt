import { expect, it } from 'vitest';
import { library, monster } from '@garizs/dnd-core/engine/library';
import { actor, initial, type Actor, type Command } from '@garizs/dnd-core/engine/world';
import type { Lighting } from '@vtt/shared/table/lighting.ts';
import type { Command as Order } from '@vtt/shared/table/protocol.ts';
import { battleMap } from '../src/battle-map.ts';
import { playBattle, resumeBattle } from '../src/battle-run.ts';
import type { Scene } from '../src/locations.ts';
import { battle, token } from './battle-fixture.ts';
import { ack } from './table-fixture.ts';

const book = library(), at = (x: number, y = 0) => ({ x, y });
const night = (...sources: Lighting['sources']): Lighting => ({ ambient: 'dark', sources, darkvision: {} });
const lamp = (x: number, sun?: true) => ({ at: at(x), bright: 10, dim: 20, ...(sun && { sun }) });
const room = (lighting: Lighting, walls?: { from: { x: number; y: number }; to: { x: number; y: number }; kind: 'wall' }[]): Scene =>
  ({ id: 'room', name: 'Склеп', tokens: [], map: null, music: null, blank: true, initiative: null, turn: null, revision: 0, lighting, ...(walls && { terrain: { walls } }) });
const target = () => actor('b', { name: 'b', level: 3, position: at(1), ac: 5, hp: 200, maxHp: 200, side: 'one' });
const blade: NonNullable<Actor['items']>[number] = { id: 'w', kind: 'weapon', name: 'Меч', count: 1, held: true, weapon: {
  id: 'w', name: 'Меч', mode: 'melee', tags: ['meleeWeapon'], props: [], proficient: true, ability: 'str', damage: 'slashing', range: 5, dice: [1, 8] } };
const vampire = () => ({ ...monster(book.creatures.get('creature:vampire')!, 'a', 'two', at(0)), hp: 100, items: [blade] });
const drow = (known: string[] = ['skill:sunlight-sensitivity']) => actor('a', { name: 'a', level: 3, position: at(0), side: 'two', hp: 100, maxHp: 100, known, items: [blade],
  scores: { str: 14, dex: 10, con: 10, int: 10, wis: 10, cha: 10 } });
function world(scene: Scene, ...actors: Actor[]) {
  const state = initial(actors);
  return { state, book, map: battleMap(scene, state) };
}
const seat = (by: string) => ({ by, controls: () => true, digital: () => false });
/** The first die of the blow: with a disadvantage or without. */
function blow(scene: Scene, who: Actor) {
  const out = playBattle(world(scene, who, target()), { type: 'attack', actor: 'a', weapon: 'w', targets: ['b'] } as Command, seat('a'));
  if (out.kind !== 'ask') throw Error(JSON.stringify(out).slice(0, 300));
  const q = out.pending.asked[0]!.question;
  return 'plan' in q ? q.plan?.mode ?? 'normal' : q;
}
/** How many hits the turn has begun with. */
function dawn(scene: Scene, who: Actor) {
  const w = world(scene, who, target());
  Object.assign(w.state.clock, { order: ['b', 'a'], current: 'b', round: 1 });
  let out = playBattle(w, { type: 'next', actor: 'b' }, seat('gm'));
  for (let i = 0; out.kind === 'ask' && i < 5; i++) { const { id, question } = out.pending.asked[0]!; out = resumeBattle(w, out.pending, seat(question.who), id, question.who, []); }
  if (out.kind !== 'done') throw Error(JSON.stringify(out).slice(0, 300));
  return out.state.actors.a!.hp;
}

// SRD 5.1, с. 352 и 354. PHB RU, с. 24.
it('солнце карты жжёт вампира и мешает дроу: открытый день и лучи источника, яркие и тусклые', () => {
  const day: Lighting = { ambient: 'sun', sources: [], darkvision: {} };
  for (const lighting of [day, night(lamp(2, true)), night(lamp(4, true))]) {
    const scene = room(lighting);
    expect([dawn(scene, vampire()), blow(scene, vampire()), blow(scene, drow()), blow(scene, drow([]))]).toEqual([80, 'disadvantage', 'disadvantage', 'normal']);
  }
});

it('без солнца этого нет: ясный день, факел, за краем лучей и в тени стены', () => {
  const wall = { from: at(1, -1), to: at(1, 2), kind: 'wall' as const };
  for (const scene of [room({ ambient: 'bright', sources: [], darkvision: {} }), room(night(lamp(2))), room({ ...night(lamp(7, true)), ambient: 'bright' }), room({ ...night(lamp(3, true)), ambient: 'bright' }, [wall])]) {
    expect(battleMap(scene, initial([])).lighting!(at(0))).toBe('bright');
    expect(dawn(scene, vampire())).toBe(120);
  }
});

it('мастер включает солнце на столе: вампир в начале хода теряет 20 хитов, в тени снова лечится', async () => {
  const game = await battle({ kind: 'vampire' });
  const shine = async (lighting: Lighting) => ack(await game.gm.send({ type: 'lighting', lighting, context: game.gm.view.locationId!, revision: game.gm.view.lightingRevision! } as Order));
  const hp = () => token(game.gm, game.foe).health!.current, full = hp();
  await shine({ ambient: 'sun', sources: [], darkvision: {} });
  await game.turn(game.foe);
  await game.settle();
  expect(hp()).toBe(full - 20);
  await shine({ ...night({ at: at(12, 4), bright: 10, dim: 20, sun: true }) });
  await game.turn(game.foe);
  await game.settle();
  await game.turn(game.foe);
  await game.settle();
  expect(hp()).toBe(full);
  expect(game.gm.view.lighting!.sources[0]).toMatchObject({ sun: true });
  expect(game.player.view.lighting).toBeUndefined();
});
