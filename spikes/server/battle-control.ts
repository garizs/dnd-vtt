/** Большой бой 4. Суккуб подчиняет воина, волшебник превращает варвара в зверя, раненый падает, кидает спасброски от смерти и возвращается от «Лечащего слова». */
import assert from 'node:assert/strict';
import { asGm, live, shot } from './hero-live.ts';
import { gather, heroOf, rounds, say, sheet, strikeAll, tokenOf, verdict, viewOf } from './battle-table.ts';

const party = [
  [heroOf('oak', 'Дуб', [['fighter', 'champion', 9]], { base: { str: 15, dex: 13, con: 14, int: 8, wis: 8, cha: 10 }, asi: { str: 2 }, items: ['longsword', 'chain-mail', 'shield'] }), { x: 5, y: 3 }],
  [heroOf('boar', 'Вепрь', [['barbarian', 'berserker', 9]], { base: { str: 15, dex: 14, con: 14, int: 8, wis: 10, cha: 10 }, asi: { str: 2 }, items: ['greataxe'] }), { x: 5, y: 5 }],
  [heroOf('ink', 'Инга', [['wizard', 'abjuration', 9]], { base: { str: 8, dex: 14, con: 14, int: 15, wis: 12, cha: 10 }, asi: { int: 2 }, items: ['dagger'],
    spells: ['fire-bolt', 'shield', 'magic-missile', 'polymorph', 'counterspell', 'misty-step'] }), { x: 2, y: 3 }],
  [heroOf('ray', 'Свет', [['cleric', 'life', 9]], { base: { str: 14, dex: 10, con: 14, int: 8, wis: 15, cha: 10 }, asi: { wis: 2 }, items: ['mace', 'chain-mail', 'shield'],
    spells: ['sacred-flame', 'healing-word', 'bless', 'spirit-guardians', 'mass-cure-wounds', 'lesser-restoration'] }), { x: 2, y: 5 }],
] as const;

await live(async stand => {
  const f = await gather(stand, { name: 'Склеп', cols: 14, rows: 9, heroes: party, enemies: [['succubus-incubus', { x: 9, y: 3 }], ['vampire', { x: 9, y: 6 }]],
    answer: q => /Упорный/.test(q.label) ? q.choices.find(c => c.pass)?.id : q.choices.find(c => /обезьян/i.test(c.label ?? ''))?.id });
  await sheet(f, 'начало');
  const at = (name: string) => () => tokenOf(f, name);
  // Инга падает по слову мастера: дальше стол должен всё сделать сам.
  let beast = false;
  await rounds(f, 1, {
    'Суккуб или инкуб': [[{ use: 'Очарование', to: at('Дуб'), d20: [1] }]],
    'Вампир': [strikeAll],
    'Инга': [[{ use: 'polymorph', level: 4, to: at('Вепрь') }]],
    'Свет': [[{ use: 'bless', level: 1, to: 'friend', count: 3 }]],
  }, async (f, who, round) => {
    // Облик держится, пока у зверя есть хиты: смотреть надо сразу после заклинания, а не в конце круга.
    if (who.name === 'Инга') beast = tokenOf(f, 'Вепрь').effects?.some(e => /облик/i.test(e.name)) ?? false;
    await sheet(f, `круг ${round}, ${who.name}`);
  });
  const charmed = tokenOf(f, 'Дуб').effects?.some(e => /Очарован/.test(e.name));
  say(f, `Дуб очарован: ${!!charmed}. Вепрь превращён: ${beast}`);
  if (!charmed) f.gaps.push('Дуб не очарован');
  if (!beast) f.gaps.push('Вепрь не превращён');
  const { id, health } = tokenOf(f, 'Инга');
  await asGm(stand, line => line.send({ type: 'health', id, revision: tokenOf(f, 'Инга').healthRevision ?? 0, change: { kind: 'damage', amount: health!.current + 1 } } as never));
  assert.equal(tokenOf(f, 'Инга').health!.current, 0);
  await shot(stand, f.phones.get('Инга')!, 'на нуле');
  await rounds(f, 2, {
    'Свет': [[], [{ use: 'healing-word', level: 1, to: at('Инга') }]],
    'Инга': [[], strikeAll],
    'Дуб': [[]],
  }, async (f, who, round) => { await sheet(f, `круг ${round + 1}, ${who.name}`); });
  if (!viewOf(f).tokens.find(t => t.id === id)?.health?.current) f.gaps.push('Инга не вернулась в бой');
  verdict(f);
}, { audit: true });
