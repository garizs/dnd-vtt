import type { ActiveEffect } from '@garizs/dnd-core/mechanic';
import { pickFor, rowOf as spellRow, type Cast } from './spell-fixture.ts';
import { play } from './battle-play.ts';
import { randomInt } from 'node:crypto';
import { expect, type Mock } from 'vitest';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { battle, profile, token } from './battle-fixture.ts';
import { ack } from './table-fixture.ts';

/** Стол для заклинаний: Лия в 2,4, рядом враг в 3,4 и Ивар в 2,6. Бонус заклинаний +9, сложность 15, модификатор +4.
 * Кости подменены, если файл примера подменил randomInt: vi.mock действует только там, где написан. */
const random = randomInt as unknown as Mock<() => number>;
export const sword = { id: 'sword', name: 'Длинный меч', toHit: 7, critFrom: 20, offHand: false, damageType: 'slashing', reach: 5, damage: '1d8+4', magical: false, extraDamage: [] } as unknown as HeroProfile['attacks'][number];

export function rowOf(id: string) {
  return spellRow(id, 9, 'wizard');
}
export async function table(ids: string[], given: Parameters<typeof battle>[0] = {}) {
  const game = await battle({ ...given, more: { slots: { max: [4, 4, 4, 4, 4, 0, 0, 0, 0], used: Array(9).fill(0) as number[] }, attacks: [...profile.attacks, sword], spells: ids.map(rowOf), ...given.more } });
  // Кости упавшего примера не достаются следующему.
  random.mockReset?.();
  const { gm, player, hero, foe, turn } = game;
  await turn(hero);
  /** Кости по порядку, и ни одной лишней. */
  const rolls = async <T>(faces: number[], run: () => Promise<T>): Promise<T> => {
    const before = random.mock.calls.length;
    for (const face of faces) random.mockReturnValueOnce(face);
    const done = await run();
    expect(random.mock.calls.length - before).toBe(faces.length);
    return done;
  };
  const cast = (id: string, faces: number[], { level = rowOf(id).level, ...extra }: Cast & { level?: number } = {}, by = player) =>
    rolls(faces, () => play(by, hero, id, { ...pickFor(extra), ...(level && { slot: level }) }));
  const hit = (attackId: string, faces: number[], target = foe) => rolls(faces, () => play(player, hero, attackId, { targets: [target] }));
  const on = (id: string, key: string): ActiveEffect | undefined => token(gm, id).effects?.find(e => e.key === key);
  const hp = (id: string) => token(gm, id).health!;
  /** Ходы идут по кругу до начала нового хода героя. */
  const to = async (id: string) => { do ack(await gm.send({ type: 'advance', id: gm.view.turn!, revision: gm.view.initiative!.revision })); while (gm.view.turn !== id); };
  const round = () => to(hero);
  const end = async (id: string, key: string) => ack(await gm.send({ type: 'effect', change: { kind: 'end', uids: [on(id, key)!.uid] } }));
  const offered = (by = player, id = hero) => by.view.battle?.find(row => row.id === id)?.cards.filter(c => c.category === 'effect') ?? [];
  const order = (name: string, faces: number[], target?: string, { by = player, id = hero, ...extra }: Cast & { by?: typeof player; id?: string } = {}) =>
    rolls(faces, () => play(by, id, c => c.name === name || c.part === name, pickFor({ ...extra, target })));
  return { ...game, rolls, cast, hit, on, hp, round, to, end, offered, order };
}
