/** Проба стенда: герой, собранный с нуля прямо за столом, открыт на втором телефоне. Шаги 1.3 и 1.19 симуляции без вечера между ними.
 * Номер такого героя знает только телефон, где его собрали: проверка секретов должна узнать своего и на другом. */
import { curtain, makeCampaign, makeLocation, openPhone, returnHero, shot } from './hero-live.ts';
import { say, tokenOf } from './battle-table.ts';
import { find } from './find.ts';
import { bringBetter, makeHere } from './sim-calm.ts';
import { torvald } from './sim-heroes.ts';
import { ford } from './sim-scenes.ts';
import { play } from './sim-steps.ts';

const cat = torvald(4);

await play({ name: 'Проба: второй телефон', trial: true, later: true, heroes: [cat],
  async build(s) {
    await makeCampaign(s.stand, 'Проба второго телефона');
    await makeLocation(s.stand, ford, true);
    await curtain(s.stand, false);
  },
  steps: [
    { n: '1.1', who: 'Мастер', does: 'Кот создаёт героя с нуля и дособирает его дома', run: async s => {
      const phone = await openPhone(s.stand, cat);
      await makeHere(s, phone, { level: 4, kind: 'Воин', race: 'Человек', nickname: cat.key });
      s.phones.set(cat.name, phone);
      await bringBetter(s, cat);
    } },
    { n: '1.2', who: cat.name, does: 'Со второго телефона входит по нику', run: async s => {
      const old = s.phones.get(cat.name)!, made = old.ear.view!.sheet!.characterId, home = JSON.parse(cat.text).id, phone = await returnHero(s.stand, cat);
      s.phones.set(cat.name, phone);
      await find(old.page, 'sheet-away', { place: 'taken' }).waitFor();
      const seen = phone.ear.view!.sheet!.characterId;
      say(s, `Герой с нуля ${made}, домашний лист ${home}, на втором телефоне ${seen}`);
      if (seen !== made) s.wrong('На втором телефоне другой герой');
      await shot(s.stand, phone, 'второй телефон');
    }, own: { 'тот же герой': (v, s) => v.self === tokenOf(s, cat.name).id } },
  ] });
