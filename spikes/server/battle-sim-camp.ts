/** Проба стенда: привал и новый уровень у четверых, каждый отвечает своё. К3 симуляции, шаги 3.1–3.11 и 3.17. */
import { curtain, makeCampaign, makeLocation, shot } from './hero-live.ts';
import { amount, bringHeroes, say, tokenOf } from './battle-table.ts';
import { beginLevel, beginRest, callRest, doneRest, finishRest, grantLevel, growLevel, joinRest, putOffLevel, readRest, revokeLevel, spendDie } from './sim-camp.ts';
import { sheetNotice } from './sheet-page.ts';
import { mara, raven, torvald, whisper } from './sim-heroes.ts';
import { play, type Sim } from './sim-steps.ts';

const heroes = [torvald(4), mara(4), whisper(4), raven(4)];
const hp = (s: Sim, name: string) => tokenOf(s, name).health!.current;
const desk = (s: Sim, name: string) => s.stand.gm.ear.view!.heroDesk![tokenOf(s, name).id]!;
/** Хиты перед привалом: с ними сверяют, кому что вернулось. */
const before: Record<string, number> = {};

await play({ name: 'Проба: привал', trial: true, heroes,
  async build(s) {
    await makeCampaign(s.stand, 'Проба привала');
    await makeLocation(s.stand, { name: 'Привал', cols: 12, rows: 8 }, true);
    await curtain(s.stand, false);
    await bringHeroes(s, heroes);
    for (const [name, wound] of [['Торвальд', 20], ['Мара', 9], ['Шёпот', 7], ['Ворон', 12]] as const) await amount(s, name, 'damage', wound);
    for (const { name } of heroes) before[name] = hp(s, name);
  },
  steps: [
    { n: '3.1', who: 'Мастер', does: 'Зовёт на короткий отдых', run: s => callRest(s, 'short'), gm: { 'ждут четверых': v => v.rest?.heroes.filter(h => h.state === 'wait').length === 4 } },
    { n: '3.2', who: 'Шёпот', does: 'Трое согласны, Шёпот отвечает «Не сейчас»', run: async s => {
      for (const name of ['Торвальд', 'Мара', 'Ворон']) await joinRest(s, name);
      await joinRest(s, 'Шёпот', false);
      await shot(s.stand, s.stand.gm, 'ждут Шёпота');
    }, gm: { 'готовы трое, Шёпота ждут': v => v.rest?.heroes.filter(h => h.state === 'ready').length === 3 && v.rest.heroes.find(h => h.name === 'Шёпот')?.state === 'wait' } },
    { n: '3.3', who: 'Мастер', does: 'Начинает с готовыми', run: s => beginRest(s), gm: { 'Шёпот без отдыха': v => v.rest?.heroes.find(h => h.name === 'Шёпот')?.state === 'out' } },
    { n: '3.4', who: 'Торвальд', does: 'Торвальд тратит две кости, Ворон одну, Мара ни одной. Ворон поёт: каждому, кто тратил, ещё к6', dice: [[10, [9, 4]], [8, 5], [6, [3, 2]]], run: async s => {
      await spendDie(s, 'Торвальд', 2);
      await spendDie(s, 'Ворон');
      for (const name of ['Мара', 'Торвальд', 'Ворон']) await doneRest(s, name);
      const told = await readRest(s);
      for (const [name, words] of Object.entries(told)) say(s, `${name}: ${words}`);
      if (!/без отдыха/.test(told['Шёпот'] ?? '')) s.wrong('Телефон Шёпота не сказал, что она без отдыха: ' + told['Шёпот']);
    }, gm: {
      'Торвальду вернулись две кости с Телосложением и песня': (_, s) => hp(s, 'Торвальд') === before['Торвальд']! + 9 + 2 + 4 + 2 + 3,
      'Ворону одна и песня': (_, s) => hp(s, 'Ворон') === before['Ворон']! + 5 + 2 + 2,
      'Мара и Шёпот как были': (_, s) => hp(s, 'Мара') === before['Мара'] && hp(s, 'Шёпот') === before['Шёпот'],
    } },
    { n: '3.6', who: 'Мастер', does: '«Повысить всех»', run: s => grantLevel(s), others: { 'уровень разрешён': v => v.sheet?.grow === 5 } },
    { n: '3.7', who: 'Торвальд', does: 'Проходит повышение до конца', run: s => growLevel(s, 'Торвальд'), gm: { 'Торвальд 5 уровня, остальные ещё нет': (_, s) => heroes.every(({ name }) => desk(s, name).level === (name === 'Торвальд' ? 5 : 4)) } },
    { n: '3.8', who: 'Ворон', does: 'Выбирает заклинание и остаётся на этом шаге', run: s => growLevel(s, 'Ворон', { stop: 'spells' }), gm: { 'Ворон выбирает': (_, s) => desk(s, 'Ворон').choosing } },
    { n: '3.9', who: 'Мара', does: '«Позже»', run: s => putOffLevel(s, 'Мара'), gm: { 'уровень Мары ждёт': (_, s) => desk(s, 'Мара').grow === 5 && !desk(s, 'Мара').choosing } },
    { n: '3.10', who: 'Мастер', does: 'Отзывает уровень у Шёпота посреди выбора и даёт снова', run: async s => {
      await beginLevel(s, 'Шёпот');
      await revokeLevel(s, 'Шёпот');
      const { page } = s.phones.get('Шёпот')!;
      await sheetNotice(page).filter({ hasText: 'Мастер отозвал новый уровень' }).first().waitFor();
      await grantLevel(s, 'Шёпот');
    }, gm: { 'Шёпоту снова можно': (_, s) => desk(s, 'Шёпот').grow === 5 } },
    { n: '3.11', who: 'Мастер', does: 'Долгий отдых: Ворон ещё выбирает уровень, за Мару отдых заканчивает мастер', run: async s => {
      await growLevel(s, 'Ворон');
      await callRest(s, 'long');
      for (const { name } of heroes) await joinRest(s, name);
      for (const name of ['Торвальд', 'Шёпот', 'Ворон']) await doneRest(s, name);
      await finishRest(s);
      await readRest(s);
    }, gm: { 'все целы': v => v.tokens.filter(t => t.kind === 'hero').every(t => t.health!.current === t.health!.max) } },
    { n: '3.17', who: 'Мара', does: 'Доделывает отложенный уровень по метке', run: s => growLevel(s, 'Мара'), gm: { 'Мара 5 уровня': (_, s) => desk(s, 'Мара').level === 5 } },
  ] });
