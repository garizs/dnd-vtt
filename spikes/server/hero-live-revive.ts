/** Телефон в бою: «Возрождение» над погибшим товарищем, шаг 4.20 большой игры. Без алмаза карточка гаснет и говорит почему,
 * с алмазом товарищ встаёт с одним хитом, а алмаз тратится. */
import { curtain, makeCampaign, makeLocation } from './hero-live.ts';
import { amount, beginFight, bringHeroes, deed, heroOf, refused, rollInitiative, takePlaces, tokenOf, turnTo } from './battle-table.ts';
import { mara, raven } from './sim-heroes.ts';
import { play } from './sim-steps.ts';

const spells = ['toll-the-dead', 'healing-word', 'revivify'], gear = ['mace', 'chain-shirt', 'shield'];
const diamond = { baseId: null, custom: { name: 'Алмаз' }, stats: { component: 'spell:revivify', gold: 300 }, equipped: false };
const heroes = [mara(5, { spells }), heroOf('gem', 'Сольвейг', [['cleric', 'grave', 5]], { base: { str: 10, dex: 13, con: 14, int: 8, wis: 15, cha: 12 }, asi: { wis: 2 }, spells, items: [...gear, diamond] }), raven(5)];
await play({ name: 'Проба: возрождение', trial: true, heroes,
  async build(s) {
    await makeCampaign(s.stand, 'Проба возрождения');
    await makeLocation(s.stand, { name: 'Привал', cols: 10, rows: 7 }, true);
    await makeLocation(s.stand, { name: 'Ход', cols: 12, rows: 8, entry: [{ x: 1, y: 2 }, { x: 4, y: 6 }], enemies: [['bugbear', { x: 9, y: 4 }]] });
    await curtain(s.stand, false);
    await bringHeroes(s, heroes);
  },
  steps: [
    { n: '1.1', who: 'Мастер', does: 'Начинает бой, Ворон погибает', async run(s) {
      await takePlaces(s, 'Ход', [['Мара', { x: 3, y: 4 }], ['Сольвейг', { x: 4, y: 6 }], ['Ворон', { x: 4, y: 5 }]]);
      for (const { name } of heroes) await rollInitiative(s, name);
      await beginFight(s);
      await amount(s, 'Ворон', 'damage', 99);
    } },
    { n: '1.2', who: 'Мара', does: 'Алмаза нет: отказ с причиной', run: async s => { await turnTo(s, 'Мара'); await refused(s, { use: 'revivify' }, 'Нет компонента за 300 зм'); } },
    { n: '1.3', who: 'Сольвейг', does: 'С алмазом возвращает Ворона к жизни', run: async s => { await turnTo(s, 'Сольвейг'); await deed(s, { use: 'revivify', to: 'friend' }); },
      gm: { 'Ворон жив, один хит': (_, s) => !tokenOf(s, 'Ворон').defeated && tokenOf(s, 'Ворон').health?.current === 1 } },
  ] });
