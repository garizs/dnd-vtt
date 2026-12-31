/** Проба стенда: вернуться к сохранению и передумать, отдельная кампания, один герой из сохранения, вторая папка. К7, 7.15–7.18 и 7.26, К8, 8.3–8.4. */
import { globSync } from 'node:fs';
import { join } from 'node:path';
import { curtain, makeCampaign, makeLocation, openSheet, shot, until, writeDiary } from './hero-live.ts';
import { amount, beginFight, bringHeroes, rollInitiative, say, takePlaces, tokenOf, viewOf } from './battle-table.ts';
import { keepBeside } from './prep-shelf.ts';
import { backTo, heroBack, openOther, playApart, saveNow, savesList } from './sim-camp.ts';
import { mara, severin, torvald, whisper } from './sim-heroes.ts';
import { diaryField } from './sheet-page.ts';
import { play, type Sim } from './sim-steps.ts';

const heroes = [torvald(5), mara(5), whisper(5), severin(5)], own = 'Проба сохранений', named = 'Перед големом';
const hp = (s: Sim, name: string) => tokenOf(s, name).health!.current;
const full: Record<string, number> = {};
const everyone = (s: Sim, wounds: Record<string, number>) => heroes.every(({ name }) => hp(s, name) === full[name]! - (wounds[name] ?? 0));
let apart = '';

await play({ name: 'Проба: сохранения', trial: true, heroes,
  async build(s) {
    await makeCampaign(s.stand, own);
    await makeLocation(s.stand, { name: 'Привал', cols: 10, rows: 7 }, true);
    await makeLocation(s.stand, { name: 'Зал', cols: 12, rows: 8, entry: [{ x: 1, y: 1 }, { x: 4, y: 6 }], enemies: [['ogre', { x: 9, y: 4 }]] });
    await curtain(s.stand, false);
    await bringHeroes(s, heroes);
    await takePlaces(s, 'Зал', heroes.map(({ name }, i) => [name, { x: 2, y: 1 + i }] as const));
    for (const { name } of heroes) await rollInitiative(s, name);
    await beginFight(s);
    for (const { name } of heroes) full[name] = hp(s, name);
  },
  steps: [
    { n: '7.14', who: 'Мастер', does: 'Сохраняет посреди боя с названием, потом всем достаётся', run: async s => {
      await saveNow(s, named);
      await amount(s, 'Торвальд', 'damage', 11);
      await amount(s, 'Мара', 'damage', 6);
    }, gm: { 'двое ранены': (_, s) => everyone(s, { 'Торвальд': 11, 'Мара': 6 }) } },
    { n: '7.15', who: 'Мастер', does: '«Вернуться сюда»', run: async s => {
      const { page } = s.phones.get('Шёпот')!;
      await openSheet(s.phones.get('Шёпот')!);
      await writeDiary(page, 'Запись до возврата');
      const told = await backTo(s, { kind: 'own', text: named }, () => everyone(s, {}));
      say(s, told);
      if (!/Торвальд: \d+ → \d+/.test(told)) s.wrong('До нажатия не сказано, как изменятся хиты: ' + told);
    }, others: { 'раны ушли': v => v.tokens.find(t => t.id === v.self)?.health?.current === full[heroes.find(h => v.tokens.find(t => t.id === v.self)?.name === h.name)!.name] } },
    { n: '7.16', who: 'Шёпот', does: 'Дневник после возврата', run: async s => {
      const { page } = s.phones.get('Шёпот')!;
      await until('запись осталась', async () => (await diaryField(page).inputValue()).includes('Запись до возврата'));
    } },
    { n: '7.17', who: 'Мастер', does: 'Передумал: «Перед возвратом», потом снова назад', run: async s => {
      await backTo(s, { kind: 'return', text: 'Перед возвратом' }, () => everyone(s, { 'Торвальд': 11, 'Мара': 6 }));
      await backTo(s, { kind: 'own', text: named }, () => everyone(s, {}));
      say(s, await savesList(s));
    }, gm: { 'бой тот же, все целы': (v, s) => v.initiative && everyone(s, {}) } },
    { n: '7.18', who: 'Мастер', does: 'Возвращает из сохранения одного Северина', run: async s => {
      await amount(s, 'Северин', 'damage', 5);
      await amount(s, 'Мара', 'damage', 4);
      say(s, await heroBack(s, { kind: 'own', text: named }, 'Северин'));
      await shot(s.stand, s.phones.get('Северин')!, 'герой возвращён');
    }, gm: { 'в бою хиты остались нынешними, как и сказано в окне': (_, s) => everyone(s, { 'Северин': 5, 'Мара': 4 }) } },
    { n: '7.19', who: 'Мастер', does: 'Открывает тот же момент отдельной кампанией, играет в ней и возвращается', run: async s => {
      apart = await playApart(s, { kind: 'own', text: named });
      await amount(s, 'Шёпот', 'damage', 8);
      await shot(s.stand, s.phones.get('Шёпот')!, 'в отдельной кампании');
      await openOther(s, own);
    }, gm: { 'прежняя не тронута': (_, s) => everyone(s, { 'Северин': 5, 'Мара': 4 }), 'отдельная в списке': v => v.campaigns?.some(c => c.name === apart) },
      others: { 'телефон вернулся сам': v => !!v.self && !!v.initiative } },
    { n: '7.26', who: 'Мастер', does: 'Хранит копии во второй папке', run: async s => {
      const folder = join(s.stand.folder, 'Вторая папка');
      await keepBeside(s.stand, folder);
      const games = viewOf(s).campaigns!.length;
      await until('во второй папке все кампании', () => new Set(globSync(join(folder, '**', '*.point')).map(path => path.split(/[\\/]/).at(-2))).size >= games - 1, 40_000);
      say(s, await savesList(s));
    } },
  ] });
