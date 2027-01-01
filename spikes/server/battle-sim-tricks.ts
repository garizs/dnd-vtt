/** Проба стенда: дела между боями по одному. Засада, волшебная рука и замок на сундуке: шаг 1.15 симуляции.
 * Все четверо стоят там же, где их оставляет вечер к этому шагу. */
import { curtain, makeCampaign, makeLocation } from './hero-live.ts';
import { bringHeroes, calmDeed } from './battle-table.ts';
import { stroll } from './sim-calm.ts';
import { mara, raven, torvald, whisper } from './sim-heroes.ts';
import { bush, ford } from './sim-scenes.ts';
import { play, type Sim } from './sim-steps.ts';

const cat = torvald(4), owl = mara(4), lynx = whisper(4), fox = raven(4), heroes = [cat, owl, lynx, fox];
const hide = (s: Sim) => calmDeed(s, lynx.name, { use: 'hide', from: bush }), hand = (s: Sim) => calmDeed(s, lynx.name, { use: 'mage-hand', to: { x: 9, y: 7 } });

await play({ name: 'Проба: руки Шёпота', trial: true, heroes,
  async build(s) {
    await makeCampaign(s.stand, 'Проба рук');
    await makeLocation(s.stand, ford, true);
    await curtain(s.stand, false);
    await bringHeroes(s, heroes);
    await stroll(s, [[cat.name, { x: 8, y: 5 }], [owl.name, { x: 9, y: 4 }], [lynx.name, { x: 7, y: 6 }], [fox.name, { x: 6, y: 3 }]]);
  },
  steps: [
    { n: '1.1', who: lynx.name, does: '«Засада»', quick: hide, run: hide },
    { n: '1.2', who: lynx.name, does: 'Волшебная рука', quick: hand, run: hand },
    { n: '1.3', who: lynx.name, does: 'Рука вскрывает замок', dice: [[20, 15, 'Ловкость']], run: s => calmDeed(s, lynx.name, { use: /Рука вскрывает, быстро/, to: { x: 9, y: 7 }, shot: 'рука вскрывает: цена' }) },
  ] });
