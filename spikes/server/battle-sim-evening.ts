/** Симуляция вехи 5, кусок К1 «Первый вечер». Кот (Торвальд), Сыч (Мара), Рысь (Шёпот) и Лис (Ворон) садятся за стол, ходят по Белому Броду, осматриваются.
 * Кот пришёл без готового героя. Таблица: run/plans/веха-5-симуляция.md. */
import { find } from './find.ts';
import { curtain, joinByFile, makeCampaign, makeHero, makeLocation, openHome, openPhone, openSheet, returnHero, shot, takeToGame, until, writeDiary, type SavedFile } from './hero-live.ts';
import { amount, bringHeroes, calmDeed, ownDice, say, settle, tokenOf, undoLast, viewOf } from './battle-table.ts';
import { closePrep, leadTo, part } from './prep-hand.ts';
import { askSkill, bringBetter, closeStudy, giveGold, makeHere, mapBack, mapSpot, pocket, sayMood, showPicture, stroll, study, takeItem, together, wear } from './sim-calm.ts';
import { lobbyRow, saveNow } from './sim-camp.ts';
import { mara, raven, torvald, whisper } from './sim-heroes.ts';
import { bush, ford } from './sim-scenes.ts';
import { diaryField, sheetTab } from './sheet-page.ts';
import { play, type Sim } from './sim-steps.ts';

// Щит и зелье Кот купит в Белом Броде сам, на шаге 1.17.
const cat = torvald(4, { items: ['longsword', 'chain-mail'] }), owl = mara(4), lynx = whisper(4), fox = raven(4), heroes = [cat, owl, lynx, fox];
const secret = ['Служит Хозяину'], files = new Map<string, SavedFile>();
const seated = (s: Sim) => viewOf(s).tokens.filter(t => t.kind === 'hero').map(t => t.name);
const board = (s: Sim) => s.stand.tv.page.locator('body').innerText();
/** «За столом · 3» на ТВ. */
const onBoard = (s: Sim, count: number) => until(`на ТВ «За столом · ${count}»`, async () => new RegExp(`За столом\\s*·\\s*${count}`, 'i').test(await board(s)), 5000);
const hp = (s: Sim, name: string) => tokenOf(s, name).health!.current;
const ac = (s: Sim, name: string) => viewOf(s).heroCards?.[tokenOf(s, name).id]?.ac;
const diary = 'Веда улыбается, но в глаза не смотрит';
/** «Показать» и убрать заставку. */
const show = async (s: Sim) => { await leadTo(s.stand, ford.name, 'show'); await curtain(s.stand, false); };
let kept: string | null = null, armour: number | undefined, whole = 0;

await play({ name: 'К1', from: 'К0', later: true, heroes,
  async build(s) {
    await makeCampaign(s.stand, 'Соляной тракт');
    await makeLocation(s.stand, ford);
  },
  steps: [
    { n: '1.1', who: 'Мастер', does: '«Показ» → «Заставка», открывает лобби: QR и код', run: async s => {
      const { page } = s.stand.gm;
      await part(page, 'show-menu').click();
      if (!viewOf(s).curtain) s.wrong('Новая кампания открылась без заставки');
      await page.keyboard.press('Escape');
      await find(page, 'invite-open').first().click();
      await find(page, 'invite-toggle').click();
      await until('код на ТВ', async () => (await board(s)).includes(viewOf(s).invite!.slice(-4)), 5000);
      await shot(s.stand, s.stand.tv, 'QR и код');
      await shot(s.stand, s.stand.gm, 'лобби мастера');
      await closePrep(s.stand);
    }, tv: { 'игра закрыта': v => v.paused } },
    { n: '1.2', who: 'Мастер', does: 'Сыч, Рысь и Лис дома собирают героев и сохраняют в файл', run: async s => {
      await Promise.all([owl, lynx, fox].map(async hero => {
        const home = await openHome(s.stand, hero);
        await makeHero(home);
        files.set(hero.name, await takeToGame(s.stand, home));
      }));
      await Promise.all(s.stand.homes.splice(0).map(home => home.page.close()));
    } },
    { n: '1.3', who: 'Мастер', does: 'Кот с телефона по QR создаёт Торвальда с нуля и садится', run: async s => {
      const phone = await openPhone(s.stand, cat);
      const steps = await makeHere(s, phone, { level: 4, kind: 'Воин', race: 'Человек', nickname: cat.key });
      s.phones.set(cat.name, phone);
      say(s, 'Шаги создания: ' + steps.join(' → '));
      await shot(s.stand, phone, 'создан с нуля и за столом');
      const words = await phone.page.locator('body').innerText();
      if (!/откроет карту|откроет игру|Мастер/i.test(words)) s.wrong('Телефон Кота не говорит, чего ждать: ' + words.replace(/\s+/g, ' ').slice(0, 200));
      await onBoard(s, 1);
      // За столом есть только SRD, а Торвальд — рыцарь рун из TCE. Кот дособирает его дома и приносит тем же героем.
      await bringBetter(s, cat);
      await Promise.all(s.stand.homes.splice(0).map(home => home.page.close()));
    }, gm: { 'Торвальд один и без спроса': (_, s) => seated(s).join() === cat.name } },
    { n: '1.4', who: 'Мастер', does: 'Рысь и Лис входят файлами в одну секунду', run: async s => {
      const pair = [lynx, fox] as const, phones = [await openPhone(s.stand, lynx), await openPhone(s.stand, fox)];
      await Promise.all(pair.map((hero, i) => joinByFile(s.stand, phones[i]!, files.get(hero.name)!, hero.key)));
      pair.forEach((hero, i) => s.phones.set(hero.name, phones[i]!));
      await onBoard(s, 3);
      for (const [i, { name }] of pair.entries()) await until(name + ' у себя', () => phones[i]!.ear.view?.self === tokenOf(s, name).id);
    }, gm: { 'трое, никто не потерян': (_, s) => seated(s).length === 3 } },
    { n: '1.5', who: 'Мастер', does: 'Сыч набирает код с ошибкой, потом верный', quick: s => bringHeroes(s, heroes), run: async s => {
      const phone = await openPhone(s.stand, owl, undefined, ''), { page } = phone, right = viewOf(s).invite!.slice(-4), wrong = right === '1111' ? '2222' : '1111';
      await find(page, 'game-file').setInputFiles(files.get(owl.name)!.path);
      const form = find(page, 'game-preview'), code = find(form, 'sheet-code'), nick = find(form, 'sheet-nickname'), refused = form.getByRole('alert');
      await nick.fill(owl.key);
      await code.fill(wrong);
      await find(form, 'sheet-join').tap();
      await refused.first().waitFor();
      say(s, 'Отказ на неверный код: ' + (await refused.first().innerText()).trim());
      await shot(s.stand, phone, 'неверный код');
      if (await nick.inputValue() !== owl.key || await code.inputValue() !== wrong) s.wrong('Набранное стёрто: ник «' + await nick.inputValue() + '», код «' + await code.inputValue() + '»');
      await code.fill(right);
      await find(form, 'sheet-join').tap();
      await until('Мара за столом', () => seated(s).includes(owl.name));
      s.phones.set(owl.name, phone);
      await onBoard(s, 4);
    }, gm: { 'четверо': (_, s) => seated(s).length === 4 } },
    { n: '1.6', who: 'Мастер', does: '«Проверка перед игрой»', run: async s => {
      const { page } = s.stand.gm, window = find(page, 'readiness');
      await part(page, 'table-menu').click();
      await page.getByRole('button', { name: 'Проверка перед игрой', exact: true }).click();
      const disk = part(window, 'disk');
      await disk.waitFor();
      if (!/Свободно|Не удалось измерить/.test(await disk.innerText())) s.wrong('Проверка перед игрой не сказала о месте на диске: ' + await disk.innerText());
      say(s, 'Проверка: ' + (await window.innerText()).replace(/\s+/g, ' ').slice(0, 300));
      if (await window.getByRole('alert').count()) s.wrong('Проверка перед игрой нашла беду: ' + await window.getByRole('alert').first().innerText());
      await shot(s.stand, s.stand.gm, 'проверка перед игрой');
      await page.keyboard.press('Escape');
      for (const { name } of heroes) { const row = await lobbyRow(s, name); if (!/На связи/i.test(row)) s.wrong(`В списке «${name}» не на связи: ${row}`); }
    } },
    { n: '1.8', who: 'Мастер', does: 'Белый Брод: «Показать». Кот кидает сам, Сыч считает сам', quick: show, run: async s => {
      await show(s);
      await until('карта у всех', () => [...s.phones.values()].every(({ ear }) => !ear.view?.paused) && !s.stand.tv.ear.view?.paused);
      // Садились под заставкой, и карта приходит к ним сама: в листе никто ничего не ищет.
      for (const [name, { page }] of s.phones) await find(page, 'next-phone').waitFor({ timeout: 5000 }).catch(() => s.wrong(name + ': мастер показал карту, а телефон остался в листе'));
      // 1.7: кости выбирают у значка героя на карте, под заставкой его нет.
      await ownDice(s, cat.name, 'hand');
      await ownDice(s, owl.name, 'self');
    }, gm: { 'боя и очереди нет': v => !v.initiative && !v.muster, 'значки у обоих': (_, s) => tokenOf(s, cat.name).dice === 'hand' && tokenOf(s, owl.name).dice === 'self' }, tv: { 'герои и Веда на карте': v => v.tokens.length === 5 }, unseen: secret },
    { n: '1.9', who: 'Мастер', does: 'Все четверо ходят одновременно', run: s => stroll(s, [[cat.name, { x: 8, y: 5 }], [owl.name, { x: 9, y: 4 }], [lynx.name, { x: 7, y: 8 }], [fox.name, { x: 6, y: 3 }]]), unseen: secret },
    { n: '1.10', who: 'Мастер', does: 'Рысь и Лис идут на одну клетку', run: async s => {
      const { stood, said } = await together(s, { x: 7, y: 6 }, lynx.name, fox.name);
      say(s, `Встал: ${stood.join(', ') || 'никто'}. Второму: ${said || 'ничего'}`);
      if (stood.length !== 1) s.wrong('На одной клетке стоят ' + stood.length);
      // Опоздал к столу: «Клетка занята». Опоздал на глаз: палец попал уже на товарища, и названо его имя.
      if (!/занят/i.test(said) && !said.includes(stood[0]!)) s.wrong('Второму не сказано, что занято: «' + said + '»');
    }, unseen: secret },
    { n: '1.11', who: 'Мастер', does: 'Портрет Веды на ТВ, потом письмо с подписью', run: async s => {
      kept = await mapSpot(s, lynx.name);
      await showPicture(s, { file: 'веда', caption: 'Веда' });
      await showPicture(s, { file: 'письмо', caption: 'Письмо без подписи' });
      await until('телефоны смотрят на общий экран', async () => (await Promise.all([...s.phones.values()].map(({ page }) => page.locator('body').innerText()))).every(text => /общий экран/i.test(text)), 6000);
      await shot(s.stand, s.phones.get(lynx.name)!, 'пока на ТВ письмо');
    }, tv: { 'письмо с подписью': v => v.presentation?.caption === 'Письмо без подписи' }, unseen: secret },
    { n: '1.12', who: 'Мастер', does: '«Вернуть карту»', run: async s => {
      await mapBack(s);
      await until('карта на телефоне Рыси', async () => await mapSpot(s, lynx.name) === kept, 5000).catch(async () => s.wrong(`Карта у Рыси сдвинулась: была ${kept}, стала ${await mapSpot(s, lynx.name)}`));
    }, unseen: secret },
    { n: '1.13', who: owl.name, does: 'Осматривает Веду: Проницательность, сумма 18', dice: [[20, 12, 'Проницательность']], run: async s => {
      const window = await study(s, owl.name, 'Веда', 'insight');
      await sayMood(s, 'Веда', 'Готов говорить');
      await part(window, 'mood').filter({ hasText: 'Готов говорить' }).waitFor();
      await shot(s.stand, s.phones.get(owl.name)!, 'Веда: готов говорить');
      const text = (await window.innerText()).replace(/\s+/g, ' ');
      say(s, 'Окно осмотра: ' + text.slice(0, 240));
      if (/КД\s*10|\b4\s*\/\s*4\b/.test(text)) s.wrong('Проницательность открыла КД или хиты: ' + text.slice(0, 200));
      await closeStudy(s, owl.name);
    }, others: { 'намерение знают все': v => JSON.stringify(v).includes('Готов говорить') }, unseen: secret },
    { n: '1.14', who: lynx.name, does: 'Мастер просит Внимательность, сложность 15', dice: [[20, 14, 'Внимательность']], run: async s => {
      await askSkill(s, [lynx.name], 'perception', { dc: 15 });
      await until('просьба дошла', () => s.phones.get(lynx.name)!.ear.view?.prompts?.length);
      await shot(s.stand, s.phones.get(lynx.name)!, 'просьба о проверке');
      await settle(s);
    }, unseen: ['Сл 15', 'Сложность 15', ...secret] },
    { n: '1.15', who: lynx.name, does: '«Засада», потом волшебная рука вскрывает сундук старосты', dice: [[20, 15, 'Ловкость']], run: async s => {
      await calmDeed(s, lynx.name, { use: 'hide', from: bush });
      await calmDeed(s, lynx.name, { use: 'mage-hand', to: { x: 9, y: 7 } });
      await calmDeed(s, lynx.name, { use: /Рука вскрывает, быстро/, to: { x: 9, y: 7 }, shot: 'рука вскрывает: цена' });
    }, unseen: secret },
    { n: '1.16', who: 'Мастер', does: 'Даёт Коту 50 зм', run: async s => {
      await giveGold(s, cat.name, 50);
      const phone = s.phones.get(cat.name)!;
      await openSheet(phone);
      await sheetTab(phone.page, 'Вещи').tap();
      await until('деньги в листе', async () => /Золото\s*50\s*зм/i.test(await phone.page.locator('body').innerText()), 6000);
    } },
    { n: '1.17', who: cat.name, does: 'Вписал зелье лечения и щит, надел щит', run: async s => {
      armour = ac(s, cat.name);
      await takeItem(s, cat.name, 'Зелье лечения');
      await takeItem(s, cat.name, 'Щит');
      await wear(s, cat.name, 'Щит');
      await until('КД у мастера', () => ac(s, cat.name) === (armour ?? 0) + 2, 6000);
      await shot(s.stand, s.phones.get(cat.name)!, 'щит надет');
    } },
    { n: '1.18', who: fox.name, does: 'Пишет в дневник, прячет телефон, достаёт', run: async s => {
      const phone = s.phones.get(fox.name)!;
      await openSheet(phone);
      await writeDiary(phone.page, diary);
      await phone.page.waitForTimeout(600);
      await pocket(s, fox.name);
      await openSheet(phone);
      await sheetTab(phone.page, 'Заметки').tap();
      await until('запись цела', async () => (await diaryField(phone.page).inputValue()).includes(diary), 6000);
    }, gm: { 'чужого дневника у мастера нет': v => !JSON.stringify(v).includes(diary) } },
    { n: '1.19', who: cat.name, does: 'Со второго телефона входит по нику', run: async s => {
      const old = s.phones.get(cat.name)!, at = JSON.stringify(s.stand.tv.ear.view!.tokens.map(({ id, x, y }) => [id, x, y])), phone = await returnHero(s.stand, cat);
      s.phones.set(cat.name, phone);
      await find(old.page, 'sheet-away', { place: 'taken' }).waitFor();
      say(s, 'Старый телефон: ' + (await find(old.page, 'sheet-away').innerText()).replace(/\s+/g, ' '));
      await shot(s.stand, old, 'герой открыт на другом телефоне');
      s.stand.phones.splice(s.stand.phones.indexOf(old), 1);
      await old.page.close();
      if (JSON.stringify(s.stand.tv.ear.view!.tokens.map(({ id, x, y }) => [id, x, y])) !== at) s.wrong('ТВ дёрнулся, когда Кот сменил телефон');
    }, own: { 'тот же герой': (v, s) => v.self === tokenOf(s, cat.name).id } },
    { n: '1.20', who: 'Мастер', does: 'Урон Коту 5 по ошибке, «Отменить действие»', run: async s => {
      whole = hp(s, cat.name);
      await amount(s, cat.name, 'damage', 5);
      if (hp(s, cat.name) !== whole - 5) s.wrong(`Урон не прошёл: ${hp(s, cat.name)}`);
      await undoLast(s);
    }, gm: { 'хиты вернулись': (_, s) => hp(s, cat.name) === whole } },
    { n: '1.21', who: 'Мастер', does: 'Сохраняет', run: s => saveNow(s, 'Первый вечер') },
  ], save: 'К1' });
