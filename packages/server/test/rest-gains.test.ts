import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { colors } from '@vtt/shared/table/protocol.ts';
import { resolve } from '@garizs/dnd-core/engine/battle';
import { applyChanges } from '@garizs/dnd-core/engine/changes';
import { cards } from '@garizs/dnd-core/engine/forecast';
import { putWorld, tableWorld } from '../src/battle-world.ts';
import { addPlayer } from '../src/hero-file.ts';
import { currentScene, loadCampaign } from '../src/locations.ts';
import { conclude } from '../src/rest.ts';
import { profile } from './battle-fixture.ts';

/* PHB RU, с. 186: долгий отдых возвращает половину костей хитов, у пятого уровня две. С. 277: «Смена обличья» и её
 * оружие держатся одним заклинанием, игрок знает его, а не выбранную часть. */
it('итог отдыха называет вернувшиеся кости хитов и заклинание, а не его часть', () => {
  const campaign = loadCampaign(), scene = currentScene(campaign), id = randomUUID();
  scene.tokens = [];
  const sent: HeroProfile = { ...structuredClone(profile), name: 'Мира', characterId: randomUUID(), hp: { current: 28, max: 28, temp: 0 }, xp: 0, inventory: [],
    money: { cp: 0, sp: 0, ep: 0, gp: 2, pp: 0 }, abilities: [], attacks: [], resources: [], slots: { max: [4, 3, 0, 0, 0, 0, 0, 0, 0], used: Array(9).fill(0) },
    spells: [{ ...profile.spells[0]!, id: 'alter-self', classId: 'wizard', level: 2, concentration: true, save: null }] };
  expect(addPlayer(campaign, scene, { profile: sent, name: sent.name, speed: 30, color: colors[0], source: { nickname: 'Игрок', exportedAt: 100,
    character: JSON.stringify({ v: 1, id: sent.characterId, name: sent.name, classes: [{ classId: 'wizard', level: 5 }],
      base: { str: 10, dex: 12, con: 12, int: 16, wis: 10, cha: 10 }, hitDiceUsed: { 6: 4 } }) } }, id, null)).toBeUndefined();
  const world = tableWorld(campaign, scene), card = cards(world, id).find(v => v.art === 'alter-self' && !v.reason)!;
  let cast = resolve(world, card.command);
  if (cast.kind === 'ask') cast = resolve(world, card.command, { [cast.questions[0]!.key]: ['effect:alter-self-slashing'] });
  if (cast.kind !== 'done') throw new Error(JSON.stringify(cast));
  putWorld(campaign, scene, world.state, applyChanges(world.state, cast.changes));
  expect(scene.engine!.active.filter(e => e.bearer === id).map(e => e.ref)).toHaveLength(2);

  const rest = { id: randomUUID(), kind: 'long' as const, phase: 'rest' as const, heroes: [{ id, state: 'done' as const }] } as Parameters<typeof conclude>[1], notes: string[] = [];
  expect(conclude(campaign, rest, notes)).toBeUndefined();
  const gains = rest.heroes[0]!.gains!;
  expect(gains).toContainEqual({ what: 'dice', die: 6, n: 2 });
  expect(gains.filter(g => g.what === 'ended')).toEqual([{ what: 'ended', name: 'Смена обличья' }]);
  expect(notes.join()).toContain('кости хитов к6 +2');
});
