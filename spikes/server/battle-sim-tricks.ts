/** Проба стенда: дела между боями по одному. Засада, волшебная рука и замок на сундуке: шаг 1.15 симуляции. */
import { curtain, makeCampaign, makeLocation } from './hero-live.ts';
import { bringHeroes, calmDeed } from './battle-table.ts';
import { whisper } from './sim-heroes.ts';
import { ford } from './sim-scenes.ts';
import { play, type Sim } from './sim-steps.ts';

const lynx = whisper(4);
const hide = (s: Sim) => calmDeed(s, lynx.name, { use: 'hide' }), hand = (s: Sim) => calmDeed(s, lynx.name, { use: 'mage-hand', to: { x: 5, y: 7 } });

await play({ name: 'Проба: руки Шёпота', trial: true, heroes: [lynx],
  async build(s) {
    await makeCampaign(s.stand, 'Проба рук');
    await makeLocation(s.stand, ford, true);
    await curtain(s.stand, false);
    await bringHeroes(s, [lynx]);
  },
  steps: [
    { n: '1.1', who: lynx.name, does: '«Засада»', quick: hide, run: hide },
    { n: '1.2', who: lynx.name, does: 'Волшебная рука', quick: hand, run: hand },
    { n: '1.3', who: lynx.name, does: 'Рука вскрывает замок', run: s => calmDeed(s, lynx.name, { use: 'Рука вскрывает', shot: 'рука вскрывает: цена' }) },
  ] });
