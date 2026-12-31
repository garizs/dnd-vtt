/** Проба стенда: неделя тишины и другой компьютер, всё без интернета. К3, 3.12–3.18, К8, 8.1–8.6. */
import { globSync } from 'node:fs';
import { join } from 'node:path';
import { dayOf } from '@vtt/shared/table/saves.ts';
import { bringByFile, curtain, daysLater, makeCampaign, makeLocation, otherComputer, shot, until, writeDiary } from './hero-live.ts';
import { amount, bringHeroes, say, tokenOf, viewOf } from './battle-table.ts';
import { keepBeside } from './prep-shelf.ts';
import { grantLevel, growLevel, homeWithout, openCopies, putOffLevel, saveNow, savesList, seatAgain } from './sim-camp.ts';
import { mara, raven, torvald, whisper } from './sim-heroes.ts';
import { diaryField } from './sheet-page.ts';
import { play, type Sim } from './sim-steps.ts';

const heroes = [torvald(4), mara(4), whisper(4), raven(4)], own = 'Проба переезда';
const folder = (s: Sim) => join(s.stand.folder, 'Флешка');
const hits = (s: Sim) => heroes.map(({ name }) => { const { current, max } = tokenOf(s, name).health!; return `${name} ${current}/${max}`; }).join();
let was = '', diary = '';

await play({ name: 'Проба: переезд', trial: true, offline: true, heroes,
  async build(s) {
    await makeCampaign(s.stand, own);
    await makeLocation(s.stand, { name: 'Привал', cols: 12, rows: 8 }, true);
    await curtain(s.stand, false);
    await bringHeroes(s, heroes);
    await amount(s, 'Торвальд', 'damage', 7);
    await amount(s, 'Ворон', 'damage', 3);
  },
  steps: [
    { n: '8.1', who: 'Мара', does: 'Мастер дал уровень, Мара отложила его, программу закрыли на неделю', run: async s => {
      await grantLevel(s, 'Мара');
      await putOffLevel(s, 'Мара');
      await saveNow(s, 'Перед перерывом');
      was = hits(s);
      await daysLater(s.stand, 7);
      const list = await savesList(s);
      say(s, list);
      // Игра за полночь стоит под вечером, с которого началась: так считает дни и сам стол.
      const before = new Date(dayOf(Date.now()) + 'T12:00').toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
      if (!list.includes(before)) s.wrong('Недельной давности сохранение стоит не под своим днём: ' + list);
      await shot(s.stand, s.stand.gm, 'через неделю');
    }, gm: { 'та же сцена, те же хиты': (v, s) => v.locationName === 'Привал' && hits(s) === was, 'все на связи': v => v.online?.length === 4 },
      own: { 'уровень Мары ждал неделю': v => v.sheet?.grow === 5 } },
    { n: '8.2', who: 'Ворон', does: 'Дома без сети ведёт дневник и приносит файл', run: async s => {
      const file = await homeWithout(s, 'Ворон', async page => { diary = await writeDiary(page, 'Неделя дома'); });
      await bringByFile(s.stand, s.phones.get('Ворон')!, file, 'replace');
      const { page } = s.phones.get('Ворон')!;
      await writeDiary(page, 'Снова за столом');
      await until('дневник из дома за столом', async () => (await diaryField(page).inputValue()).includes(diary.trim()));
    }, gm: { 'хиты стола остались': (_, s) => hits(s) === was } },
    { n: '8.3', who: 'Мастер', does: 'Копии на флешке, другой компьютер с пустой программой открывает кампанию из них', run: async s => {
      await keepBeside(s.stand, folder(s));
      await saveNow(s, 'Перед переездом');
      await until('копия на флешке', () => globSync(join(folder(s), '**', '*.point')).length > 1, 40_000);
      await until('скопировано всё', async () => /Всё скопировано/.test(await savesList(s)) || !viewOf(s).saved?.busy, 40_000);
      const before = s.stand.origin;
      await otherComputer(s.stand);
      if (s.stand.origin === before) s.wrong('У другого компьютера прежний адрес');
      say(s, await openCopies(s, folder(s), own));
      await shot(s.stand, s.stand.gm, 'кампания на другом компьютере');
    }, gm: { 'та же сцена, те же хиты': (v, s) => v.locationName === 'Привал' && hits(s) === was } },
    { n: '8.4', who: 'Мастер', does: 'Четыре телефона по новому адресу, каждый под своим ником', run: async s => {
      await curtain(s.stand, false);
      for (const { name } of heroes) await seatAgain(s, name);
    }, gm: { 'четверо на связи': v => v.online?.length === 4 }, others: { 'свой герой и карта': v => !v.curtain && v.locationId && v.tokens.some(t => t.id === v.self) } },
    { n: '8.5', who: 'Мара', does: 'Доделывает уровень, данный на прежнем компьютере', run: s => growLevel(s, 'Мара'), own: { 'Мара 5 уровня': v => v.sheet?.level === 5 } },
  ] });
