/** Проба стенда: герой, которым владеет другой. К7 симуляции, 7.6–7.7, 7.13 и 7.19. Дело в сцене одно, поэтому шаги играют по одному. */
import { curtain, makeCampaign, makeLocation, openSheet, shot, turnPhone, enterMap, writeDiary } from './hero-live.ts';
import { beginFight, bringHeroes, deed, rollInitiative, takePlaces, tokenOf, turnTo, viewOf } from './battle-table.ts';
import { battle } from './hud.ts';
import { part } from './prep-hand.ts';
import { mara, severin, torvald, whisper } from './sim-heroes.ts';
import { play, type Sim } from './sim-steps.ts';

const heroes = [torvald(5), mara(5), whisper(5), severin(5)];
const rules = (s: Sim) => viewOf(s).ruled?.includes(tokenOf(s, 'Шёпот').id);
const seize = async (s: Sim) => { await turnTo(s, 'Привидение'); await deed(s, { use: 'Одержимость', to: () => tokenOf(s, 'Шёпот') }); };

await play({ name: 'Проба: владеет другой', trial: true, heroes,
  async build(s) {
    await makeCampaign(s.stand, 'Проба одержимости');
    await makeLocation(s.stand, { name: 'Привал', cols: 10, rows: 7 }, true);
    await makeLocation(s.stand, { name: 'Склеп', cols: 12, rows: 8, entry: [{ x: 1, y: 1 }, { x: 5, y: 6 }], enemies: [['ghost', { x: 6, y: 3 }]] });
    await curtain(s.stand, false);
    await bringHeroes(s, heroes);
    await takePlaces(s, 'Склеп', [['Шёпот', { x: 5, y: 3 }], ['Торвальд', { x: 4, y: 3 }], ['Мара', { x: 2, y: 2 }], ['Северин', { x: 2, y: 5 }]]);
    for (const { name } of heroes) await rollInitiative(s, name);
    await beginFight(s);
  },
  steps: [
    { n: '7.5', who: 'Привидение', does: '«Одержимость» на Шёпот', dice: [[20, 2]], quick: seize, run: seize, gm: { 'Шёпот ведёт мастер': (_, s) => rules(s) },
      others: { 'сказано только тому, кем владеют': (v, s) => (v.self === tokenOf(s, 'Шёпот').id) === !!v.ruled?.length } },
    { n: '7.6', who: 'Шёпот', does: 'Её ход: карточки у мастера, на телефоне «Вами владеет другой», мастер бьёт её мечом Торвальда', dice: [[20, 15]], run: async s => {
      await turnTo(s, 'Шёпот');
      const phone = s.phones.get('Шёпот')!, { page } = phone;
      await turnPhone(phone, true);
      await enterMap(phone);
      await part(battle(page), 'wait').filter({ hasText: 'Вами владеет другой' }).waitFor();
      for (const name of ['Конец хода', 'Реакция']) if (await page.getByRole('button', { name, exact: true }).count()) s.wrong(`Телефон одержимой: осталась кнопка «${name}»`);
      if (await battle(page).locator('[data-key]:visible').count()) s.wrong('Телефон одержимой: остались карточки');
      await part(s.stand.gm.page, 'as-player').filter({ hasText: 'Героем владеет другой' }).waitFor();
      await shot(s.stand, phone, 'владеет другой');
      await shot(s.stand, s.stand.gm, 'ведёт мастер');
      await deed(s, { use: 'Короткий меч', to: () => tokenOf(s, 'Торвальд'), from: { x: 5, y: 4 } });
    }, own: { 'в чужих руках': v => v.ruled?.length === 1 } },
    { n: '7.13', who: 'Шёпот', does: 'Пишет в дневник, пока ею владеют', run: async s => {
      const phone = s.phones.get('Шёпот')!;
      await openSheet(phone);
      await writeDiary(phone.page, 'Я не своя');
    } },
    { n: '7.19', who: 'Привидение', does: 'Выходит: Шёпот снова ходит сама', run: async s => {
      await turnTo(s, 'Привидение');
      await deed(s, { use: /Выйти/ });
      await turnTo(s, 'Шёпот');
      const phone = s.phones.get('Шёпот')!;
      await turnPhone(phone, true);
      await enterMap(phone);
      await phone.page.getByRole('button', { name: 'Конец хода', exact: true }).waitFor();
      await shot(s.stand, phone, 'снова своя');
    }, gm: { 'никем не владеют': v => !v.ruled } },
  ] });
