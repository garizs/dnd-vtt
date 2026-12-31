import { damage } from '@garizs/dnd-core/engine/damage';
import { seed } from '@garizs/dnd-core/engine/frame';
import { Run } from '@garizs/dnd-core/engine/runtime';
import { damages } from '@garizs/dnd-core/skills/kit/things';
import { tableWorld } from '../src/battle-world.ts';
import { currentScene, type Campaign } from '../src/locations.ts';

/** В копии состояния наносим фиксированный урон настоящим обработчиком.
 * При сопротивлении должны сохраниться два из четырёх хитов (PHB RU, с. 197). */
export function four(campaign: Campaign, id: string, type: keyof typeof damages, weapon = false, magical = false) {
  const world = tableWorld(campaign, currentScene(campaign)), r = new Run(world);
  const source = Object.keys(r.state.actors).find(key => key !== id)!;
  const f = seed(r, source, id);
  const target = r.actor(id);
  target.maxHp = target.hp = 20;
  target.temp = 0;
  delete target.noHp;
  if (weapon) f.blow = { mode: 'melee', tags: ['weapon', ...(magical ? ['magical'] : [])], props: [], range: 5 };
  damage(f, [{ do: 'damage', n: 4, type: damages[type], magic: magical }]);
  return 20 - target.hp;
}
