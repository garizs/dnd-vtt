/** Проба стенда: скакун, дух огня, зверь и защитник. Каждым ходит хозяин со своего телефона, а мастер может сходить за него сам.
 * К12 симуляции. Скакуна и зверя призывают до боя, защитника собирают на долгом отдыхе. Дело в сцене одно, поэтому шаги играют по одному. */
import { curtain, makeCampaign, makeLocation, shot, until } from './hero-live.ts';
import { beginFight, bringHeroes, calmDeed, cornerOf, deed, endTurn, orderOf, rollInitiative, settle, takePlaces, tokenOf, turnTo, viewOf, walk } from './battle-table.ts';
import { beginRest, callRest, doneRest, joinRest, readRest } from './sim-camp.ts';
import { ash, aurelia, bolt, les } from './sim-heroes.ts';
import { play, type Sim } from './sim-steps.ts';

const heroes = [aurelia(9), ash(9), les(9), bolt(9)];
const masters = heroes.map(({ name }) => name);
/** Спутник героя, каким его видит мастер. */
const petOf = (s: Sim, name: string) => viewOf(s).tokens.find(t => t.master?.id === tokenOf(s, name).id);
const called = (name: string) => (_: unknown, s: Sim) => !!petOf(s, name);
/** Ход спутника: на телефоне хозяина в углу его портрет, у остальных нет. */
const corner = async (s: Sim, master: string) => {
  const pet = petOf(s, master)!, phone = s.phones.get(master)!;
  await until(master + ' ведёт: ' + pet.name, async () => await cornerOf(phone) === pet.name, 6000);
  for (const [name, other] of s.phones) if (name !== master && await cornerOf(other) === pet.name) s.wrong(`${name} ведёт чужого: ${pet.name}`);
  await shot(s.stand, phone, 'ведёт спутника');
};
const steed = (s: Sim) => calmDeed(s, 'Аврелия', { use: 'find-steed', to: { x: 3, y: 1 } });
const beast = (s: Sim) => {
  // Волк поспевает за хозяином: у первого в списке, кровопийцы, шаг десять футов.
  s.answer = q => q.choices.find(c => c.label === 'Волк')?.id;
  return calmDeed(s, 'Лесь', { use: 'beast-master-rangers-companion' });
};
const rest = async (s: Sim) => {
  await callRest(s, 'long');
  for (const name of masters) await joinRest(s, name);
  if (viewOf(s).rest?.phase === 'gather') await beginRest(s);
  for (const name of masters) await doneRest(s, name);
  await readRest(s);
};
const fight = async (s: Sim) => {
  // Спутников призвали здесь же: за хозяевами на другую сцену они пока не идут.
  await takePlaces(s, 'Поляна', masters.map(name => [name] as const));
  for (const name of masters) await rollInitiative(s, name);
  await beginFight(s);
  // Болт подсказывает в чужой проверке инициативы: пока он не ответил, очередь ещё не та.
  await settle(s);
};
// Конь подходит к огру и в коротком пути: иначе шаги дальше играют на другой расстановке, чем весь кусок.
const mount = async (s: Sim) => { await turnTo(s, petOf(s, 'Аврелия')!.name); await walk(s, { x: 6, y: 3 }); };
// Дух встаёт на свободное место у огра: конь уже подошёл и занял там четыре клетки.
const spirit = async (s: Sim) => { await turnTo(s, 'Зольник'); await deed(s, { use: 'wildfire-summon-wildfire-spirit', to: 'foe', shot: 'куда духа' }); };

await play({ name: 'Проба: спутники', trial: true, heroes,
  async build(s) {
    await makeCampaign(s.stand, 'Проба спутников');
    await makeLocation(s.stand, { name: 'Поляна', cols: 14, rows: 9, entry: [{ x: 1, y: 0 }, { x: 5, y: 8 }], enemies: [['ogre', { x: 8, y: 4 }]] }, true);
    await curtain(s.stand, false);
    await bringHeroes(s, heroes);
  },
  steps: [
    { n: '11.1', who: 'Аврелия', does: 'За десять минут призывает скакуна', quick: steed, run: steed, gm: { 'скакун рядом': called('Аврелия') } },
    { n: '11.2', who: 'Лесь', does: 'За восемь часов заводит зверя', quick: beast, run: beast, gm: { 'зверь рядом': called('Лесь') } },
    { n: '11.3', who: 'Болт', does: 'На долгом отдыхе собирает защитника', quick: rest, run: rest, gm: { 'защитник рядом': called('Болт') } },
    { n: '11.4', who: 'Мастер', does: 'Начинает бой: спутники пришли с хозяевами', quick: fight, run: fight,
      gm: { 'скакун ходит сам, зверь и защитник сразу за хозяевами': (_, s) => {
        const order = orderOf(s), [mount, wolf, iron] = ['Аврелия', 'Лесь', 'Болт'].map(name => petOf(s, name)!.name);
        return order.includes(mount!) && order.indexOf(wolf!) === order.indexOf('Лесь') + 1 && order.indexOf(iron!) === order.indexOf('Болт') + 1;
      } } },
    { n: '11.5', who: 'Аврелия', does: 'Ход скакуна со своего телефона: шаг и удар', quick: mount, run: async s => {
      const { name } = petOf(s, 'Аврелия')!;
      await turnTo(s, name);
      await corner(s, 'Аврелия');
      await walk(s, { x: 6, y: 3 });
      await deed(s, { use: /Копыт|Рога|Таран|Укус/i });
    } },
    { n: '11.6', who: 'Зольник', does: 'Призывает духа огня', quick: spirit, run: spirit, gm: { 'дух в очереди сразу за Зольником': (_, s) => orderOf(s)[orderOf(s).indexOf('Зольник') + 1] === petOf(s, 'Зольник')?.name } },
    { n: '11.7', who: 'Зольник', does: 'Приказывает духу бонусным действием, в ход духа он готов слушаться', run: async s => {
      await turnTo(s, 'Зольник');
      await deed(s, { use: 'wildfire-summon-wildfire-spirit' });
      await turnTo(s, petOf(s, 'Зольник')!.name);
      await corner(s, 'Зольник');
      const shots = s.phones.get('Зольник')!.ear.view!.battle!.find(({ id }) => id === petOf(s, 'Зольник')!.id)!.cards.filter(c => c.part === 'Огненное семя');
      if (!shots.some(c => !c.reason)) s.wrong('После приказа дух не может стрелять: ' + (shots[0]?.reason ?? 'карточки нет'));
    } },
    { n: '11.8', who: 'Лесь', does: 'Ведёт зверя в его ход, сразу за своим, а в свой велит ему бить', run: async s => {
      const { name } = petOf(s, 'Лесь')!;
      await turnTo(s, name);
      await corner(s, 'Лесь');
      await walk(s, { x: 7, y: 5 });
      await turnTo(s, 'Лесь');
      await deed(s, { use: /Приказ: Атака/, shot: 'приказ зверю' });
    }, gm: { 'зверь подошёл к огру': (_, s) => petOf(s, 'Лесь')!.x === 7 } },
    { n: '11.9', who: 'Болт', does: 'Защитник ходит за хозяином, на этот раз его ведёт мастер', run: async s => {
      const { name } = petOf(s, 'Болт')!;
      await turnTo(s, name);
      await corner(s, 'Болт');
      const { page } = s.stand.gm;
      await page.locator('[data-part=bench] [data-id]').first().waitFor();
      await shot(s.stand, s.stand.gm, 'мастер может сходить за спутника');
      await endTurn(s);
    }, gm: { 'ход ушёл дальше': (v, s) => v.turn !== petOf(s, 'Болт')!.id } },
  ] });
