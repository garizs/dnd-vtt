/** Симуляция вехи 5, кусок К0 «Мастер готовится». Телефонов ещё нет, ТВ весь вечер под заставкой: любое имя моба или сцены на нём ошибка.
 * Мобы и сцены общие с боями: sim-mobs.ts, sim-scenes.ts. Таблица: run/plans/веха-5-симуляция.md. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { differences, drawnMap, drawnPicture, layGround, makeCampaign, restart, simFile, type Place } from './hero-live.ts';
import { tokenOf } from './battle-table.ts';
import { saveNow } from './sim-camp.ts';
import { addWave, blankAct, called, closePrep, editMob, editor, look, makeMob, newScene, openPrep, openScene, paint, putMob, wall, wideOf, type OwnMob } from './prep-hand.ts';
import { bringSceneBack, copyMob, copyScene, dangerIn, difficulty, dropMob, dropScene, fitGrid, keepBeside, lineGrid, loadMobs, mark, mobWords, openMob, saveMobs, seeBook, shelf, showTv, strikeInTrial, tryMob, undoMob } from './prep-shelf.ts';
import { golem, pocked, saltCultist, saltHound, saltLord, saltMaid, saltTroll, swarm, talk, towerShot, twelve, veda, witch } from './sim-mobs.ts';
import { ambush, coming, crypt, flood, ford, halt, heart, lurking, openly, passage, stages, type Stage } from './sim-scenes.ts';
import { play, type Sim } from './sim-steps.ts';

const unseen = [...twelve, ...stages].map(({ name }) => name).concat('Мимик', 'Граф', 'Гарпия', 'Привидение');
const mobs = simFile('К0 мобы.json'), beside = (s: Sim) => join(s.stand.folder, 'вторая папка');
const has = (s: Sim, what: string, words: string, ...need: string[]) => { for (const word of need) if (!words.toLowerCase().includes(word.toLowerCase())) s.wrong(`${what}: нет «${word}», а есть ${words.replace(/\s+/g, ' ').slice(0, 260)}`); };
const card = async (s: Sim, mob: OwnMob, ...need: string[]) => has(s, 'Карточка «' + mob.name + '»', await mobWords(s.stand, mob.name), ...need);
const danger = async (s: Sim, mob: OwnMob) => { const found = dangerIn(await mobWords(s.stand, mob.name)); if (found === undefined) s.wrong('Опасности «' + mob.name + '» на карточке нет'); return found ?? 0; };
/** Открыть своего моба с полки и поправить. */
const fix = async (s: Sim, mob: OwnMob) => { await openMob(s.stand, mob.name); await editMob(s.stand, mob); };
/** Тело Рябого собрано раньше, теперь его действия вместо обычного удара. */
const arm = (s: Sim) => fix(s, { name: pocked.name, drop: [blankAct], acts: pocked.acts! });
const picture = async (name: string, size: Pick<Place, 'cols' | 'rows'>) => ({ name: name + '.webp', mimeType: 'image/webp', buffer: await drawnPicture(size) });
const file = async (scene: Stage) => ({ name: scene.name + '.dd2vtt', mimeType: 'application/json', buffer: await drawnMap(scene) });
const stand = async (s: Sim, scene: Stage, who: Stage['enemies']) => { for (const [kind, at, how] of who) await putMob(s.stand, kind, at, { size: wideOf(kind, twelve), ...how }); };
/** «Сложность»: своя группа, слово, причина, волна отдельно. */
const hard = async (s: Sim, scene: Stage, level: number, ...need: string[]) => has(s, 'Сложность «' + scene.name + '»', await difficulty(s.stand, 4, level), ...need);
/** Сцена из рисунка: клетка числом, потом земля, вход, волны. */
const drawn = async (s: Sim, scene: Stage) => {
  await newScene(s.stand, scene.name, await picture(scene.name, scene));
  await lineGrid(s.stand, 64);
  await ground(s, scene);
};
const ground = async (s: Sim, scene: Stage) => { await layGround(s.stand, scene); await paint(s.stand, 'entry', scene.entry); };
const brod = async (s: Sim) => {
  await newScene(s.stand, ford.name, await picture(ford.name, ford));
  await fitGrid(s.stand, { x: 30, y: 30 });
  await ground(s, ford);
  await stand(s, ford, openly(ford));
};
const tunnel = async (s: Sim) => { await newScene(s.stand, passage.name, await file(passage)); await ground(s, passage); };
const waves = async (s: Sim, scene: Stage) => { for (const round of scene.waves ?? []) await addWave(s.stand, round); await stand(s, scene, coming(scene)); };
const count = (v: { tokens: { name: string }[] }, name: string) => v.tokens.filter(t => t.name === name || t.name.startsWith(name + ' ')).length;

await play({ name: 'К0', steps: [
  { n: '0.1', who: 'Мастер', does: 'Открывает программу впервые, создаёт кампанию «Соль»', run: s => makeCampaign(s.stand, 'Соль'), quick: s => makeCampaign(s.stand, 'Соль'),
    gm: { 'стол пустой': v => v.campaign?.name === 'Соль' && !v.tokens.length } },
  { n: '0.2', who: 'Мастер', does: '«Показ», «Открыть ТВ»', run: async s => has(s, 'Окно ТВ', await showTv(s.stand), 'пауза'), unseen },
  { n: '0.3', who: 'Мастер', does: '«Бестиарий», пишет «волк», открывает карточку', run: async s => has(s, 'Карточка волка', await seeBook(s.stand, 'wolf'), 'Укус', 'Тактика стаи', 'SRD 5.1, с.'), unseen },
  { n: '0.4', who: 'Мастер', does: 'Соляной пёс на основе волка: к укусу 1к4 некротического', quick: s => makeMob(s.stand, saltHound), run: async s => { await makeMob(s.stand, saltHound); await card(s, saltHound, 'Волк', 'Укус', '1к4'); }, unseen },
  { n: '0.5', who: 'Мастер', does: 'Рябой с нуля: тело, КД 15, хиты 52, характеристики, спасброски', quick: s => makeMob(s.stand, { ...pocked, acts: [] }), run: async s => {
    await makeMob(s.stand, { ...pocked, acts: [] });
    await card(s, pocked, '15', '52');
  }, unseen },
  { n: '0.6', who: 'Мастер', does: 'Рябому: «Сабля», «Нож», мультиатака 2 + 1, «Подсечка» бонусным', quick: arm, run: async s => {
    await arm(s);
    await card(s, pocked, 'Сабля', 'Нож', 'Подсечка', 'Мультиатака');
  }, unseen },
  { n: '0.7', who: 'Мастер', does: '«Испытать» Рябого: ударил двойника, «К мобу»', run: async s => {
    await openMob(s.stand, pocked.name);
    await tryMob(s.stand, async (table, page) => { const told = await strikeInTrial(table, page, 'Сабля'); if (!told) s.wrong('В пробе удар ничего не сделал'); });
  }, gm: { 'кампания не изменилась': v => v.campaign?.name === 'Соль' && !v.initiative && !v.tokens.length }, unseen },
  { n: '0.8', who: 'Мастер', does: 'Стрелок с нуля: лук 80/320, «Соляной заряд» 2 в день, слепота до конца хода', quick: s => makeMob(s.stand, towerShot), run: async s => { await makeMob(s.stand, towerShot); await card(s, towerShot, 'Длинный лук', 'Соляной заряд', '80', '320'); }, unseen },
  { n: '0.9', who: 'Мастер', does: 'Голем с нуля: защиты, «Луч» линией с перезарядкой, легендарные «Шаг» за 1 и «Обвал» за 2', quick: s => makeMob(s.stand, golem), run: async s => {
    await makeMob(s.stand, golem);
    await card(s, golem, 'Луч', 'Шаг', 'Обвал', '105');
    const now = await danger(s, golem);
    if (now > 7) s.wrong(`Опасность голема ${now}, а должна держаться около 7`);
  }, unseen },
  { n: '0.10', who: 'Мастер', does: 'Ведьма с нуля: Мудрость, четыре заклинания, ячейки, «Против магии», «Жажда»', quick: s => makeMob(s.stand, witch), run: async s => {
    await makeMob(s.stand, witch);
    // Бонус мастерства 2, Мудрость 16: сложность 13, бонус +5.
    await card(s, witch, 'Удержание личности', 'Контрзаклинание', 'Невидимость', 'Направленный снаряд', 'Жажда', '13');
    const now = await danger(s, witch);
    if (now > 4) s.wrong(`Опасность ведьмы ${now}, а должна быть не выше 4`);
  }, unseen },
  { n: '0.11', who: 'Мастер', does: 'Меняет ведьме Мудрость на 18, сложность «Жажды» ставит сам, возвращает 16', run: async s => {
    await fix(s, { name: witch.name, acts: [{ name: 'Жажда', check: { number: 15 } }] });
    await editMob(s.stand, { name: witch.name, scores: { wis: 18 } });
    await card(s, witch, '14', '15');
    await fix(s, { name: witch.name, scores: { wis: 16 } });
    await card(s, witch, '13', '15');
  }, unseen },
  { n: '0.12', who: 'Мастер', does: 'Тролль-солевар: регенерация 15, слабость к холоду, лишнюю особенность убирает', quick: s => makeMob(s.stand, saltTroll), run: async s => {
    await makeMob(s.stand, { ...saltTroll, traits: { regeneration: 15, pack: true } });
    await editMob(s.stand, { name: saltTroll.name, traits: { pack: false } });
    await card(s, saltTroll, 'Регенерация', '15', 'Тонкий нюх', 'Коготь', 'Укус');
    if ((await mobWords(s.stand, saltTroll.name)).includes('Тактика стаи')) s.wrong('Убранная особенность осталась на карточке тролля');
  }, unseen },
  { n: '0.13', who: 'Мастер', does: 'Соляная дева на основе Медузы: имя, портрет файлом, хиты', quick: s => makeMob(s.stand, saltMaid), run: async s => {
    await makeMob(s.stand, { ...saltMaid, photo: await picture('дева', { cols: 4, rows: 4 }) });
    await card(s, saltMaid, 'Окаменяющий взгляд', '136');
  }, unseen },
  { n: '0.14', who: 'Мастер', does: 'Кристальный рой с нуля: крошечный, полёт, «Порез» без броска', quick: s => makeMob(s.stand, swarm), run: async s => { await makeMob(s.stand, swarm); await card(s, swarm, 'Порез', '40'); }, unseen },
  { n: '0.15', who: 'Мастер', does: 'Солепоклонник: «Соляная пыль» конусом 15 футов, отравлен', quick: s => makeMob(s.stand, saltCultist), run: async s => { await makeMob(s.stand, saltCultist); await card(s, saltCultist, 'Соляная пыль', 'Тёмная преданность'); }, unseen },
  { n: '0.16', who: 'Мастер', does: 'Хозяин Соли на основе Аболета: хиты 180, своё легендарное действие с ценой 2', quick: s => makeMob(s.stand, saltLord), run: async s => { await makeMob(s.stand, saltLord); await card(s, saltLord, '180', 'Соляной столп', 'Порабощение', 'Хвост', 'Щупальце'); }, unseen },
  { n: '0.17', who: 'Мастер', does: 'Веда и Тальк: заметка мастера, портреты', quick: async s => { for (const mob of [veda, talk]) await makeMob(s.stand, mob); }, run: async s => {
    for (const mob of [veda, talk]) await makeMob(s.stand, { ...mob, photo: await picture(mob.name, { cols: 3, rows: 3 }) });
  }, unseen: [...unseen, 'Служит Хозяину'] },
  { n: '0.18', who: 'Мастер', does: 'Три отмены по одной, «Дублировать», удаляет копию', run: async s => {
    const was = await mobWords(s.stand, veda.name);
    await openMob(s.stand, veda.name);
    for (const ac of [11, 12, 13]) await editMob(s.stand, { name: veda.name, ac });
    await undoMob(s.stand, 3);
    if (await mobWords(s.stand, veda.name) !== was) s.wrong('После трёх отмен карточка Веды другая');
    const copy = await copyMob(s.stand, veda.name);
    has(s, 'Вопрос перед удалением', await dropMob(s.stand, copy), 'не стоит');
  }, unseen },
  { n: '0.19', who: 'Мастер', does: '«Всех в файл», удаляет Рябого, «Из файла»: он тот же до числа, двойников нет', run: async s => {
    const before = (await shelf(s.stand)).sort(), was = await mobWords(s.stand, pocked.name);
    await saveMobs(s.stand, mobs);
    const numbers = () => (JSON.parse(readFileSync(mobs, 'utf8')).mobs as { name: string }[]).find(({ name }) => name === pocked.name), first = numbers();
    if (!first) s.wrong('Рябого в файле нет');
    await dropMob(s.stand, pocked.name);
    await loadMobs(s.stand, mobs);
    const after = (await shelf(s.stand)).sort();
    if (after.join() !== before.join()) s.wrong(`На полке после файла ${after.join(', ')}, а было ${before.join(', ')}`);
    if (await mobWords(s.stand, pocked.name) !== was) s.wrong('Карточка Рябого после файла другая');
    await saveMobs(s.stand, mobs);
    for (const one of differences(first, numbers())) s.wrong('Рябой из файла другой: ' + one);
  }, unseen },
  { n: '0.20', who: 'Мастер', does: '«Новая сцена»: Белый Брод, свой рисунок, сетка рамкой 3×3, староста', quick: brod, run: brod, gm: { 'рисунок и сетка': v => v.picture && v.grid, 'Веда нейтральна': (_, s) => tokenOf(s, 'Веда').figure?.side === 'neutral' }, unseen },
  { n: '0.21', who: 'Мастер', does: 'Засада: рисунок, вышка 20 футов, кусты, стволы укрытием, зона входа', quick: s => drawn(s, ambush), run: s => drawn(s, ambush), gm: { 'поле 20×12': v => v.grid?.cols === 20 && v.grid.rows === 12, 'вышка поднята': v => v.terrain?.relief } , unseen },
  { n: '0.22', who: 'Мастер', does: 'Ставит Рябого, псов «за раз 2», Талька союзником', quick: s => stand(s, ambush, [...openly(ambush), ...lurking(ambush)]), run: async s => {
    await stand(s, ambush, openly(ambush).filter(([kind]) => kind !== saltHound.name));
    const hounds = openly(ambush).filter(([kind]) => kind === saltHound.name);
    await putMob(s.stand, saltHound.name, hounds[0]![1], { count: hounds.length });
    // До показа сцены номера рисует редактор, в имена стол впишет их, когда игроки увидят псов.
    const names = await called(editor(s.stand));
    for (const n of [1, 2]) if (!names.some(name => name.startsWith(`${saltHound.name} ${n}`))) s.wrong(`У пса нет номера ${n}: ${names.join(' | ')}`);
  }, gm: { 'псов двое': v => count(v, saltHound.name) === 2, 'Тальк союзник': (_, s) => tokenOf(s, talk.name).figure?.side === 'party' }, unseen },
  { n: '0.23', who: 'Мастер', does: '«Ставить скрытыми»: стрелок на вышку, медвежатник в кусты', run: s => stand(s, ambush, lurking(ambush)), gm: { 'оба скрыты': (_, s) => [towerShot.name, 'Медвежатник'].every(name => tokenOf(s, name).hidden) }, unseen },
  { n: '0.24', who: 'Мастер', does: 'Волна: два пса', quick: s => waves(s, ambush), run: s => waves(s, ambush), gm: { 'волна ждёт своего круга': v => v.waves?.[0]?.tokens.length === 2 && v.waves[0].round === ambush.waves![0] }, unseen },
  { n: '0.25', who: 'Мастер', does: '«Сложность»: своя группа, четверо 4 уровня', run: s => hard(s, ambush, 4, 'Волна', 'Тальк'), unseen },
  { n: '0.26', who: 'Мастер', does: 'G, «Глазами игроков»', run: s => look(s.stand, async eyes => {
    const words = await eyes.innerText(), names = (await called(eyes)).join(' | ');
    if (!names.includes(pocked.name)) s.wrong('Глазами игроков не видно Рябого: ' + names);
    for (const name of [towerShot.name, 'Медвежатник']) if ((words + names).includes(name)) s.wrong('Глазами игроков видно: ' + name);
    if (await eyes.locator('[data-token]').count() !== openly(ambush).length) s.wrong('Глазами игроков фигур ' + await eyes.locator('[data-token]').count() + ', а открыто стоят ' + openly(ambush).length);
  }), unseen },
  { n: '0.27', who: 'Мастер', does: 'Соляной ход: файл карты, стены и двери, одна дверь потайная, одна закрыта, туман на всё', quick: tunnel, run: tunnel,
    gm: { 'стены из файла и две двери': v => (v.terrain?.walls.length ?? 0) >= 6 && v.terrain!.walls.filter(({ kind }) => kind === 'door').length === 2, 'одна потайная': v => v.terrain!.walls.some(({ secret }) => secret), 'туман на всей карте': v => v.fog }, unseen },
  { n: '0.28', who: 'Мастер', does: 'Мимик с отметкой «Неопознанными», ржавник и желе', run: async s => {
    await stand(s, passage, openly(passage));
    await hard(s, passage, 5, 'Уровень');
    await look(s.stand, async eyes => { const names = await called(eyes); if (names.length) s.wrong('Сквозь туман видно: ' + names.join(' | ')); }, true);
    // Туман над мимиком открывают, смотрят и закрывают обратно.
    const over = passage.enemies[0]![1], spot = [over, over] as const;
    await paint(s.stand, 'fog', spot, true);
    await look(s.stand, async eyes => { const names = (await called(eyes)).join(' | '); if (!names.includes('???') || names.includes('Мимик')) s.wrong('Глазами игроков мимик подписан не «???»: ' + names); });
    await paint(s.stand, 'fog', spot, false);
  }, gm: { 'у мастера мимик, игрокам «???»': (_, s) => tokenOf(s, 'Мимик').reveal?.name === false }, unseen },
  { n: '0.29', who: 'Мастер', does: 'Меняет сетку этой сцены после расстановки: никто не сдвинулся с клетки', run: async s => {
    const places = () => s.stand.gm.ear.view!.tokens.map(({ name, x, y }) => [name, x, y].join()).sort().join(' ');
    // Сетку карты из файла менять нельзя, её число идёт вместе с файлом. Двигаем у сцены со своим рисунком.
    await openScene(s.stand, ambush.name);
    const was = places();
    await lineGrid(s.stand, 62);
    if (places() !== was) s.wrong(`Фигуры сдвинулись: было ${was}, стало ${places()}`);
    await lineGrid(s.stand, 64);
    if (places() !== was) s.wrong(`Фигуры сдвинулись, когда сетку вернули: было ${was}, стало ${places()}`);
  }, unseen },
  { n: '0.30', who: 'Мастер', does: 'Затопленный зал: «Кипящий рассол» 1к6 огня за клетку, глубокая вода, мост 10 футов', run: async s => {
    await drawn(s, flood);
    await stand(s, flood, openly(flood));
    await stand(s, flood, lurking(flood));
    await waves(s, flood);
    await hard(s, flood, 8, 'Волна');
  }, gm: { 'рассол и вода лежат': v => (v.field?.length ?? 0) >= 3, 'ведьма скрыта': (_, s) => tokenOf(s, witch.name).hidden, 'волна из двух псов': v => v.waves?.[0]?.tokens.length === 2 }, unseen: [...unseen, 'Кипящий рассол'] },
  { n: '0.31', who: 'Мастер', does: 'Стоянка без карты. Склеп из файла: окна, гроб, волна по кнопке: Граф', run: async s => {
    await newScene(s.stand, halt.name);
    for (const [from, to] of halt.walls!) await wall(s.stand, [from!, to!]);
    await ground(s, halt);
    await stand(s, halt, openly(halt));
    await hard(s, halt, 8, 'Уровень');
    await newScene(s.stand, crypt.name, await file(crypt));
    await ground(s, crypt);
    await mark(s.stand, { x: 18, y: 6 }, 'note', 'Гроб');
    await stand(s, crypt, openly(crypt));
    await waves(s, crypt);
    await hard(s, crypt, 11, 'Волна');
  }, gm: { 'дева и шестеро': v => v.tokens.length === 7, 'под витражом солнце': v => v.lighting?.sources.length === 1 && v.lighting.sources[0]!.sun, 'Граф ждёт кнопки': v => v.waves?.[0]?.round === null && v.waves[0].tokens[0]?.name === 'Граф' }, unseen: [...unseen, 'Гроб'] },
  { n: '0.32', who: 'Мастер', does: 'Сердце горы: 30×20, острова, нижний ярус за стеной и лестницей, волна по кнопке: Граф', run: async s => {
    await drawn(s, heart);
    await stand(s, heart, openly(heart));
    await waves(s, heart);
    await hard(s, heart, 11, 'Волна');
  }, gm: { 'поле 30×20': v => v.grid?.cols === 30 && v.grid.rows === 20, 'четверо в рое': v => count(v, swarm.name) === 4 }, unseen },
  { n: '0.33', who: 'Мастер', does: 'Копирует сцену, удаляет, «Вернуть»', run: async s => {
    const copy = await copyScene(s.stand, ambush.name);
    await dropScene(s.stand, copy);
    await bringSceneBack(s.stand, copy);
    await openScene(s.stand, copy);
    const { tokens, waves } = s.stand.gm.ear.view!;
    if (tokens.length !== 6 || waves?.[0]?.tokens.length !== 2) s.wrong(`Вернулась не вся: фигур ${tokens.length}, в волне ${waves?.[0]?.tokens.length}`);
    await dropScene(s.stand, copy);
  }, unseen },
  { n: '0.34', who: 'Мастер', does: '«Вторая папка», «Сохранить» с названием, закрывает программу, открывает', run: async s => {
    await closePrep(s.stand);
    await keepBeside(s.stand, beside(s));
    await saveNow(s, 'Всё готово');
    await restart(s.stand, 'close');
    await openPrep(s.stand, 'mobs');
    const left = await shelf(s.stand);
    for (const { name } of twelve) if (!left.includes(name)) s.wrong('После перезапуска на полке нет: ' + name);
    for (const { name, enemies } of stages) {
      await openScene(s.stand, name);
      const all = s.stand.gm.ear.view!.tokens.length + (s.stand.gm.ear.view!.waves?.flatMap(({ tokens }) => tokens).length ?? 0);
      if (all !== enemies.length) s.wrong(`В сцене «${name}» после перезапуска фигур ${all}, а ставили ${enemies.length}`);
    }
    await closePrep(s.stand);
  }, unseen },
], save: 'К0' });
