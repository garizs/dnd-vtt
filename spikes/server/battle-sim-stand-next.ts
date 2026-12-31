/** Проба стенда, второй кусок: кампания из файла первого, те же герои, свой моб из «Моих мобов», следующий бой.
 * Нет файла — та же расстановка собирается заново. */
import { curtain, makeCampaign, makeLocation } from './hero-live.ts';
import { beginFight, bringHeroes, deed, orderOf, ownDice, rollInitiative, takePlaces, tokenOf, viewOf } from './battle-table.ts';
import { editMob, makeMob, openScene } from './prep-hand.ts';
import { openMob } from './prep-shelf.ts';
import { mara, torvald } from './sim-heroes.ts';
import { saltHound } from './sim-mobs.ts';
import { play } from './sim-steps.ts';

const heroes = [torvald(4), mara(4)];

await play({ name: 'Проба стенда, дальше', trial: true, from: 'Проба стенда', heroes,
  async build(s) {
    await makeCampaign(s.stand, 'Соль');
    await makeMob(s.stand, saltHound);
    await makeLocation(s.stand, { name: 'У вышки', cols: 8, rows: 6, enemies: [[saltHound.name, { x: 5, y: 3 }]] });
    await makeLocation(s.stand, { name: 'Привал', cols: 10, rows: 7 }, true);
    await curtain(s.stand, false);
    await bringHeroes(s, heroes);
    await ownDice(s, 'Торвальд', 'hand');
  },
  steps: [
    { n: '1.1', who: 'Мастер', does: 'Правит пса на полке: в сцене прошлого куска он уже другой', run: async s => {
      await openMob(s.stand, saltHound.name);
      await editMob(s.stand, { name: saltHound.name, hp: 20 });
      await openScene(s.stand, 'У вышки');
    }, gm: { 'у пса в готовой сцене 20 хитов': (_, s) => viewOf(s).tokens.find(t => t.name.startsWith(saltHound.name))?.health?.max === 20 } },
    { n: '1.2', who: 'Мастер', does: 'Новая сцена с псом из своих мобов', run: s => makeLocation(s.stand, { name: 'Брод', cols: 12, rows: 8, entry: [{ x: 1, y: 2 }, { x: 3, y: 5 }], enemies: [[saltHound.name, { x: 5, y: 3 }]] }) },
    { n: '1.3', who: 'Мастер', does: 'Зовёт в бой', run: async s => { await curtain(s.stand, false); await takePlaces(s, 'Брод', [['Торвальд', { x: 3, y: 3 }], ['Мара', { x: 2, y: 4 }]]); },
      gm: { 'пёс из своих мобов на поле': (_, s) => tokenOf(s, 'Соляной пёс') } },
    { n: '1.4', who: 'Торвальд', does: 'Инициатива и начало боя', dice: [[20, 18, 'Торвальд: Инициатива'], [20, 5, 'Мара: Инициатива']], run: async s => { await rollInitiative(s, 'Торвальд'); await rollInitiative(s, 'Мара'); await beginFight(s); },
      gm: { 'первым Торвальд': (_, s) => orderOf(s)[0] === 'Торвальд' } },
    { n: '1.5', who: 'Торвальд', does: 'Бьёт пса мечом', dice: [[20, 16], [8, 7]], run: s => deed(s, { use: 'Длинный меч', from: { x: 4, y: 3 }, to: () => tokenOf(s, 'Соляной пёс') }), gm: { 'пёс ранен': (_, s) => { const hp = tokenOf(s, 'Соляной пёс')?.health; return hp && hp.current < hp.max; } } },
  ] });
