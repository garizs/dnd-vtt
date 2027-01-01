/** Проба стенда, первый кусок: от пустой программы до боя со всем сразу. Дело в бою одно, поэтому сцена короткая.
 * Мастер собирает мобов и сцену руками, герои приходят с телефонов, кампания уходит в файл для второй пробы. */
import { curtain, endFight, makeCampaign, makeLocation } from './hero-live.ts';
import { amount, beginFight, bringHeroes, callWave, deed, orderOf, ownDice, rollInitiative, showMob, sideTo, surprise, takePlaces, tokenOf, undoLast } from './battle-table.ts';
import { called, closePrep, look, makeMob, openScene } from './prep-hand.ts';
import { mara, torvald } from './sim-heroes.ts';
import { pocked, saltHound } from './sim-mobs.ts';
import { play, thereAndBack } from './sim-steps.ts';

const heroes = [torvald(4), mara(4)], unseen = ['Разведчик', 'Медвежатник'];

await play({ name: 'Проба стенда', trial: true, heroes, save: 'Проба стенда', steps: [
  { n: '0.1', who: 'Мастер', does: 'Пустая программа, кампания «Соль»', run: s => makeCampaign(s.stand, 'Соль'),
    gm: { 'открыта «Соль»': v => v.campaign?.name === 'Соль' } },
  { n: '0.2', who: 'Мастер', does: 'Рябой с нуля: тело, сабля, нож, подсечка', run: s => makeMob(s.stand, pocked) },
  { n: '0.3', who: 'Мастер', does: 'Соляной пёс на основе волка', run: s => makeMob(s.stand, saltHound) },
  { n: '0.4', who: 'Мастер', does: 'Привал, на него придут герои', run: async s => {
    await makeLocation(s.stand, { name: 'Привал', cols: 10, rows: 7 }, true);
    await curtain(s.stand, false);
  } },
  { n: '0.5', who: 'Мастер', does: 'Засада: вышка, заводь, рассол, туман, свои мобы, скрытый, «???», волна, союзник', unseen: ['У вышки', 'Рябой', 'Тальк'], run: s => makeLocation(s.stand, {
    name: 'У вышки', cols: 16, rows: 10, entry: [{ x: 2, y: 3 }, { x: 4, y: 6 }],
    heights: [[[{ x: 13, y: 1 }, { x: 14, y: 2 }], 20]],
    places: [[{ name: 'Заводь', difficult: true, art: 'spell:create-or-destroy-water' }, [{ x: 6, y: 7 }, { x: 9, y: 8 }]], [{ name: 'Кипящий рассол', damage: '1к6', type: 'fire' }, [{ x: 11, y: 7 }, { x: 12, y: 8 }]]],
    ambient: 'dim', lamps: [{ at: { x: 7, y: 2 }, bright: 20, dim: 40 }], open: [[{ x: 0, y: 0 }, { x: 12, y: 9 }]], waves: [null],
    enemies: [[pocked.name, { x: 9, y: 4 }], [saltHound.name, { x: 10, y: 6 }], ['bugbear', { x: 11, y: 4 }, { unknown: true }], ['scout', { x: 13, y: 1 }, { hidden: true }],
      ['guard', { x: 6, y: 5 }, { side: 'party', name: 'Тальк' }], ['commoner', { x: 8, y: 1 }, { side: 'neutral', name: 'Веда' }], [saltHound.name, { x: 12, y: 2 }, { wave: 1 }]],
  }) },
  { n: '0.6', who: 'Мастер', does: 'Глазами игроков: скрытого и волны нет', run: async s => {
    await openScene(s.stand, 'У вышки');
    await look(s.stand, async eyes => { const words = await eyes.innerText() + (await called(eyes)).join(' '); if (!words.includes('Рябой')) s.wrong('Глазами игроков не видно Рябого'); for (const word of unseen) if (words.includes(word)) s.wrong(`Глазами игроков видно «${word}»`); });
  }, gm: {
    'у Рябого 52 хита': (_, s) => tokenOf(s, 'Рябой')?.health?.max === 52, 'Тальк союзник': (_, s) => tokenOf(s, 'Тальк')?.figure?.side === 'party',
    'разведчик скрыт': (_, s) => tokenOf(s, 'Разведчик')?.hidden, 'волна из одного пса': v => v.waves?.[0]?.tokens.length === 1, 'вышка 20 футов': v => v.terrain?.relief, 'два места': v => v.field?.length === 2, 'туман': v => v.fog,
  } },
  { n: '0.7', who: 'Мастер', does: 'Герои пришли, Торвальд бросает свои кубики', run: async s => { await closePrep(s.stand); await bringHeroes(s, heroes); await ownDice(s, 'Торвальд', 'hand'); }, unseen: ['У вышки', 'Рябой'] },
  { n: '0.8', who: 'Мастер', does: 'Зовёт в бой, все встают', run: s => takePlaces(s, 'У вышки', [['Торвальд', { x: 4, y: 4 }], ['Мара', { x: 3, y: 5 }]]), unseen },
  { n: '0.9', who: 'Торвальд', does: 'Инициатива своими кубиками, Маре бросает стол', dice: [[20, 19, 'Торвальд: Инициатива'], [20, 4, 'Мара: Инициатива']],
    run: async s => { await rollInitiative(s, 'Торвальд'); await rollInitiative(s, 'Мара'); }, unseen },
  { n: '0.10', who: 'Мастер', does: 'Рябой застигнут врасплох, бой начат', run: async s => { await surprise(s, 'Рябой'); await beginFight(s); },
    gm: { 'первым Торвальд': (_, s) => orderOf(s)[0] === 'Торвальд' }, tv: { 'идёт бой': v => v.initiative }, unseen },
  { n: '0.11', who: 'Торвальд', does: 'Подходит и бьёт Рябого мечом', dice: [[20, 17], [8, 6]],
    run: s => deed(s, { use: 'Длинный меч', from: { x: 8, y: 4 }, to: () => tokenOf(s, 'Рябой') }), gm: { 'Рябой ранен': (_, s) => tokenOf(s, 'Рябой').health!.current < 52 }, unseen },
  { n: '0.12', who: 'Мастер', does: 'Веда переходит к врагам посреди боя', run: s => sideTo(s, 'Веда', 'enemy'), gm: { 'Веда противник': (_, s) => tokenOf(s, 'Веда').figure?.side === 'enemy' }, unseen },
  { n: '0.13', who: 'Мастер', does: 'Три дела и три отмены подряд', unseen, run: s => thereAndBack(s, [
    () => amount(s, 'Рябой', 'damage', 7), () => sideTo(s, 'Веда', 'neutral'), () => showMob(s, 'Разведчик')], times => undoLast(s, times)) },
  { n: '0.14', who: 'Мастер', does: 'Волна по кнопке', run: s => callWave(s, 1), gm: { 'волны впереди нет': v => !v.waves?.length }, unseen },
  { n: '0.15', who: 'Мастер', does: 'Бой закончен', run: s => endFight(s.stand) },
] });
