/** Проба стенда, руки мастера: всё из вечера подготовки, чего нет в первой пробе. Боя здесь нет, ТВ всё время под заставкой. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { differences, drawnMap, drawnPicture, makeCampaign, restart, simFile } from './hero-live.ts';
import { tokenOf } from './battle-table.ts';
import { addWave, closePrep, editMob, makeMob, newScene, openPrep, openScene, paint, putMob, wall } from './prep-hand.ts';
import { bringSceneBack, copyMob, copyScene, difficulty, dropMob, dropScene, fitGrid, keepBeside, lineGrid, loadMobs, mark, mobWords, openMob, saveMobs, seeBook, shelf, showTv, tryMob, undoMob } from './prep-shelf.ts';
import { golem, saltHound, swarm, witch } from './sim-mobs.ts';
import { play, type Sim } from './sim-steps.ts';

const unseen = [golem, saltHound, swarm, witch].map(({ name }) => name).concat('Белый Брод', 'Соляной ход');
const has = (s: Sim, what: string, words: string, ...need: string[]) => { for (const word of need) if (!words.toLowerCase().includes(word.toLowerCase())) s.wrong(`${what}: нет «${word}»`); };
const mobs = simFile('Проба рук.мобы.json');

await play({ name: 'Проба рук мастера', trial: true, steps: [
  { n: '0.1', who: 'Мастер', does: 'Пустая программа, кампания «Соль»', run: s => makeCampaign(s.stand, 'Соль'), quick: s => makeCampaign(s.stand, 'Соль') },
  { n: '0.2', who: 'Мастер', does: '«Показ», «Открыть ТВ»', run: async s => { if (!(await showTv(s.stand)).trim()) s.wrong('Новое окно ТВ пустое'); }, unseen },
  { n: '0.3', who: 'Мастер', does: 'Бестиарий, карточка волка', run: async s => has(s, 'Карточка волка', await seeBook(s.stand, 'wolf'), 'Укус', 'Тактика стаи'), unseen },
  { n: '0.4', who: 'Мастер', does: 'Голем с нуля: защиты, луч с перезарядкой, легендарные действия', run: s => makeMob(s.stand, golem), unseen },
  { n: '0.5', who: 'Мастер', does: '«Испытать» голема и обратно «К мобу»', run: s => tryMob(s.stand, async table => { if (await table.locator('[data-token]').count() < 2) s.wrong('В пробе нет противника'); }), gm: { 'кампания не изменилась': v => v.campaign?.name === 'Соль' && !v.initiative }, unseen },
  { n: '0.6', who: 'Мастер', does: 'Ведьма: заклинания, ячейки, «Против магии»', run: s => makeMob(s.stand, witch), unseen },
  { n: '0.7', who: 'Мастер', does: 'Мудрость ведьмы 18, портрет файлом', run: async s => editMob(s.stand, { name: witch.name, scores: { wis: 18 }, photo: { name: 'ведьма.webp', mimeType: 'image/webp', buffer: await drawnPicture({ cols: 4, rows: 4 }) } }), unseen },
  { n: '0.8', who: 'Мастер', does: 'Три отмены в мобе: правки уходят по одной', run: s => undoMob(s.stand, 3), unseen },
  { n: '0.9', who: 'Мастер', does: 'Рой: крошечный, летает, режет без броска', run: s => makeMob(s.stand, swarm), unseen },
  { n: '0.10', who: 'Мастер', does: 'Дублирует рой, удаляет копию', run: async s => {
    const copy = await copyMob(s.stand, swarm.name);
    has(s, 'Вопрос перед удалением', await dropMob(s.stand, copy), 'не стоит');
  }, unseen },
  { n: '0.11', who: 'Мастер', does: 'Всех в файл, удаляет голема, берёт из файла: голем тот же до числа, двойников нет', run: async s => {
    const before = (await shelf(s.stand)).sort(), was = await mobWords(s.stand, golem.name);
    await saveMobs(s.stand, mobs);
    const filed = () => JSON.parse(readFileSync(mobs, 'utf8')).mobs as { name: string }[], golemOf = () => filed().find(({ name }) => name === golem.name), numbers = golemOf();
    if (!numbers) s.wrong('Голема в файле нет');
    await dropMob(s.stand, golem.name);
    await loadMobs(s.stand, mobs);
    const after = (await shelf(s.stand)).sort();
    if (after.join() !== before.join()) s.wrong(`После загрузки файла на полке ${after.join(', ')}, а было ${before.join(', ')}`);
    if (await mobWords(s.stand, golem.name) !== was) s.wrong('Карточка голема после загрузки другая');
    // Файл полки после загрузки тот же до последнего поля: в нём все числа рецепта.
    await saveMobs(s.stand, mobs);
    for (const one of differences(numbers, golemOf())) s.wrong('Голем из файла другой: ' + one);
    await openMob(s.stand, golem.name);
  }, unseen },
  { n: '0.12', who: 'Мастер', does: 'Белый Брод: свой рисунок, сетка рамкой', run: async s => {
    await newScene(s.stand, 'Белый Брод', { name: 'Брод.webp', mimeType: 'image/webp', buffer: await drawnPicture({ cols: 20, rows: 12 }) });
    await fitGrid(s.stand, { x: 30, y: 30 });
    await paint(s.stand, 'cover', [{ x: 1, y: 1 }, { x: 2, y: 1 }]);
  }, gm: { 'у сцены есть рисунок': v => v.picture }, unseen },
  { n: '0.13', who: 'Мастер', does: 'Соляной ход из файла: стена, потайная дверь, окно, туман, метка', run: async s => {
    await newScene(s.stand, 'Соляной ход', { name: 'Ход.dd2vtt', mimeType: 'application/json', buffer: await drawnMap({ cols: 14, rows: 9, walls: [[{ x: 3, y: 0 }, { x: 3, y: 9 }]] }) });
    await wall(s.stand, [{ x: 8, y: 1 }, { x: 8, y: 7 }]);
    await wall(s.stand, [{ x: 8, y: 3 }, { x: 8, y: 4 }], 'door', true);
    await wall(s.stand, [{ x: 8, y: 5 }, { x: 8, y: 6 }], 'window');
    await mark(s.stand, { x: 6, y: 6 }, 'exit', 'Лаз наверх');
    await paint(s.stand, 'fog', 'all', false);
  }, gm: { 'туман на всей карте': v => v.fog, 'метка стоит': v => v.marks?.length === 1 }, unseen: [...unseen, 'Лаз наверх'] },
  { n: '0.14', who: 'Мастер', does: 'Голем и два волка сразу, рой волной на втором круге, сложность для четверых 4 уровня', run: async s => {
    await addWave(s.stand, 2);
    await putMob(s.stand, golem.name, { x: 10, y: 3 }, { size: 2 });
    await putMob(s.stand, 'wolf', { x: 5, y: 2 }, { count: 2 });
    await putMob(s.stand, swarm.name, { x: 5, y: 7 }, { wave: 1 });
    has(s, 'Сложность', await difficulty(s.stand, 4, 4), 'Волна', 'Уровень');
  }, gm: { 'голем и два волка': v => v.tokens.filter(({ name }) => name === 'Волк').length === 2 && v.tokens.length === 3 }, unseen },
  { n: '0.15', who: 'Мастер', does: 'Белый Брод: клетка числом, стоящий не сдвинулся с клетки', run: async s => {
    await openScene(s.stand, 'Белый Брод');
    await putMob(s.stand, 'wolf', { x: 2, y: 2 });
    await lineGrid(s.stand, 64);
  }, gm: { 'волк на своей клетке': (_, s) => { const { x, y } = tokenOf(s, 'Волк'); return x === 2 && y === 2; }, 'клетка 64': v => v.grid?.cellPx === 64 }, unseen },
  { n: '0.16', who: 'Мастер', does: 'Копия Соляного хода, удаляет её и возвращает', run: async s => {
    const copy = await copyScene(s.stand, 'Соляной ход');
    await dropScene(s.stand, copy);
    await bringSceneBack(s.stand, copy);
    await openScene(s.stand, copy);
  }, gm: { 'вернулась с фигурами': v => v.tokens.length === 3, 'и с волной': v => v.waves?.[0]?.tokens.length === 1 }, unseen },
  { n: '0.17', who: 'Мастер', does: 'Вторая папка, программу закрыли и открыли', run: async s => {
    await closePrep(s.stand);
    await keepBeside(s.stand, join(s.stand.folder, 'вторая папка'));
    await restart(s.stand, 'close');
    await openPrep(s.stand, 'mobs');
    has(s, 'Полка после перезапуска', (await shelf(s.stand)).join(), golem.name, witch.name, swarm.name);
    await openScene(s.stand, 'Белый Брод');
  }, gm: { 'сцена та же': v => v.locationName === 'Белый Брод' }, unseen },
] });
