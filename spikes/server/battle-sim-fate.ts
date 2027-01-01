/** Проба стенда: герой погиб, тот же игрок приводит нового, ещё один сегодня не с нами. К5 симуляции, 5.1–5.3, и 3.19. */
import { curtain, makeCampaign, makeLocation, shot, turnPhone, until } from './hero-live.ts';
import { amount, beginFight, bringHeroes, orderOf, rollInitiative, say, takePlaces, tokenOf, viewOf } from './battle-table.ts';
import { asideHero, lobbyRow, newHero } from './sim-camp.ts';
import { mara, raven, severin, torvald, whisper } from './sim-heroes.ts';
import { play } from './sim-steps.ts';

const heroes = [torvald(5), mara(5), whisper(5), raven(5)];

await play({ name: 'Проба: смерть и новый герой', trial: true, heroes,
  async build(s) {
    await makeCampaign(s.stand, 'Проба судьбы');
    await makeLocation(s.stand, { name: 'Ход', cols: 12, rows: 8 }, true);
    await makeLocation(s.stand, { name: 'Берег', cols: 12, rows: 8, entry: [{ x: 1, y: 1 }, { x: 4, y: 5 }], enemies: [['wolf', { x: 9, y: 4 }]] });
    await curtain(s.stand, false);
    await bringHeroes(s, heroes);
  },
  steps: [
    { n: '5.1', who: 'Мастер', does: 'Обвал убивает Ворона на месте', run: async s => {
      await amount(s, 'Ворон', 'damage', 120);
      const phone = s.phones.get('Ворон')!;
      for (const side of [true, false]) {
        await turnPhone(phone, side);
        await phone.page.getByRole('button', { name: 'Открыть лист', exact: true }).filter({ visible: true }).first().waitFor();
        await shot(s.stand, phone, side ? 'погиб, лёжа' : 'погиб, стоя');
      }
    },
      gm: { 'Ворон погиб': (_, s) => tokenOf(s, 'Ворон').died || tokenOf(s, 'Ворон').defeated } },
    { n: '5.2', who: 'Мастер', does: 'Игрок Ворона с того же телефона приводит Северина', run: async s => {
      const phone = await newHero(s, 'Ворон', severin(5));
      await shot(s.stand, phone, 'новый герой');
    }, gm: { 'Северин жив и за столом': (v, s) => !tokenOf(s, 'Северин').defeated && v.online?.includes(tokenOf(s, 'Северин').id),
      'Ворон в кампании погибшим': (_, s) => tokenOf(s, 'Ворон').defeated } },
    { n: '5.3', who: 'Мастер', does: 'Смотрит, кто за столом', run: async s => {
      for (const { name } of [...heroes, severin(5)]) say(s, name + ': ' + await lobbyRow(s, name));
    } },
    { n: '5.4', who: 'Мастер', does: 'Шёпот сегодня не с нами', run: s => asideHero(s, 'Шёпот'), gm: { 'Шёпота нет на карте': (_, s) => tokenOf(s, 'Шёпот').away } },
    { n: '5.5', who: 'Северин', does: 'Бой без погибшего и без Шёпота: ждут троих', dice: [[20, 15, 'Северин: Инициатива'], [20, 12, 'Торвальд: Инициатива'], [20, 9, 'Мара: Инициатива']], run: async s => {
      await takePlaces(s, 'Берег', [['Северин', { x: 2, y: 2 }], ['Торвальд', { x: 3, y: 3 }], ['Мара', { x: 2, y: 4 }]]);
      const called = viewOf(s).muster?.heroes.map(({ name }) => name).sort().join();
      if (called !== 'Мара,Северин,Торвальд') s.wrong('На бой зовут не тех: ' + called);
      for (const name of ['Северин', 'Торвальд', 'Мара']) await rollInitiative(s, name);
      await beginFight(s);
    }, gm: { 'в очереди трое и волк': (_, s) => orderOf(s).filter(name => name !== 'Волк').join() === 'Северин,Торвальд,Мара' && orderOf(s).length === 4 } },
    { n: '5.6', who: 'Мастер', does: 'Шёпот пришла посреди боя', dice: [[20, 18, 'Шёпот: Инициатива']], run: async s => {
      await asideHero(s, 'Шёпот', false);
      const { page } = s.phones.get('Шёпот')!, roll = page.getByRole('button', { name: 'Бросить инициативу', exact: true });
      await until('Шёпот снова в бою', async () => orderOf(s).includes('Шёпот') || await roll.isVisible(), 8000);
      if (!orderOf(s).includes('Шёпот')) await rollInitiative(s, 'Шёпот');
      await shot(s.stand, s.phones.get('Шёпот')!, 'пришла посреди боя');
    }, gm: { 'Шёпот в очереди и на карте': (_, s) => orderOf(s).includes('Шёпот') && !tokenOf(s, 'Шёпот').away, 'погибшего в бою нет': (_, s) => !orderOf(s).includes('Ворон') } },
  ] });
