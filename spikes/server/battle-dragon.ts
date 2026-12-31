/** Большой бой 2. Четыре героя 11 уровня в логове взрослого красного дракона: легендарные действия и сопротивление, логово, облик, призыв,
 * «Контрзаклинание». Посреди призыва программу убивают и открывают снова. */
import assert from 'node:assert/strict';
import { live, restart, shot } from './hero-live.ts';
import { gather, heroOf, lairOf, rounds, say, sheet, strikeAll, tokenOf, verdict, viewOf } from './battle-table.ts';

const party = [
  [heroOf('alder', 'Ольха', [['druid', 'moon', 11]], { base: { str: 10, dex: 14, con: 14, int: 10, wis: 15, cha: 8 }, asi: { wis: 2, con: 2 }, items: ['scimitar', 'leather-armor', 'shield'],
    spells: ['produce-flame', 'healing-word', 'conjure-animals', 'moonbeam', 'heal', 'call-lightning', 'faerie-fire', 'absorb-elements'] }), { x: 3, y: 3 }],
  [heroOf('ash', 'Ясень', [['wizard', 'evocation', 11]], { base: { str: 8, dex: 14, con: 14, int: 15, wis: 12, cha: 10 }, asi: { int: 2, con: 2 }, items: ['dagger'],
    spells: ['ray-of-frost', 'shield', 'magic-missile', 'counterspell', 'hold-monster', 'cone-of-cold', 'misty-step', 'chain-lightning', 'absorb-elements'] }), { x: 3, y: 6 }],
  [heroOf('linden', 'Липа', [['cleric', 'life', 11]], { base: { str: 14, dex: 10, con: 14, int: 8, wis: 15, cha: 10 }, asi: { wis: 2, con: 2 }, items: ['mace', 'chain-mail', 'shield'],
    spells: ['sacred-flame', 'spirit-guardians', 'mass-cure-wounds', 'healing-word', 'bless', 'guiding-bolt', 'spiritual-weapon', 'heal'] }), { x: 4, y: 5 }],
  [heroOf('brand', 'Гром', [['fighter', 'champion', 11]], { base: { str: 15, dex: 13, con: 15, int: 8, wis: 12, cha: 10 }, asi: { str: 2, con: 2 }, items: ['greatsword', 'chain-mail'],
    choices: { 'fighter-fighting-style': ['fighter-fighting-style-great-weapon-fighting'] } }), { x: 5, y: 4 }],
] as const;

await live(async stand => {
  let killed = false;
  const f = await gather(stand, { name: 'Логово дракона', cols: 18, rows: 11, heroes: party, enemies: [['adult-red-dragon', { x: 11, y: 4 }], ['mage', { x: 15, y: 9 }]],
    before: async (q, f) => {
      if (killed || !/Призыв|Призвать/.test(q.label) && !q.choices.some(c => /опасность до/.test(c.label ?? ''))) return;
      killed = true;
      const was = { asked: q.id, turn: viewOf(f).turn, hp: tokenOf(f, 'Ольха').health?.current };
      say(f, 'Посреди призыва программу убили');
      await restart(stand, 'SIGKILL');
      assert.equal(viewOf(f).turn, was.turn, 'Тот же ход');
      assert.equal(viewOf(f).prompts?.[0]?.id, was.asked, 'Тот же вопрос');
      assert.equal(tokenOf(f, 'Ольха').health?.current, was.hp, 'Те же хиты');
      await shot(stand, stand.gm, 'после убийства');
    } });
  await lairOf(f, 'Взрослый красный дракон', ['Из земли бьёт магма', 'Дрожит земля']);
  await sheet(f, 'начало');
  await rounds(f, 3, {
    'Ольха': [[{ use: 'conjure-animals', level: 3, to: { x: 8, y: 3 } }], [{ use: /облик/i }], strikeAll],
    'Маг': [[{ use: 'fireball', level: 3, to: { x: 4, y: 4 } }], [{ use: 'cone-of-cold', level: 5, to: 'foe' }], [{ use: 'magic-missile', level: 1, to: 'foe' }]],
    'Ясень': [[{ use: 'cone-of-cold', level: 5, to: 'foe' }], [{ use: 'hold-monster', level: 5, to: 'foe' }], [{ use: 'magic-missile', level: 1, to: 'foe' }]],
    'Взрослый красный дракон': [[{ use: 'Мультиатака' }], [{ use: /дыхание/i, to: 'foe' }], strikeAll],
    'Липа': [[{ use: 'spirit-guardians', level: 3 }], [{ use: 'mass-cure-wounds', level: 5, to: 'friend' }], [{ use: 'heal', to: 'friend' }]],
  }, async (f, who, round) => { if (f.phones.has(who.name) || /дракон/.test(who.name)) await sheet(f, `круг ${round}, ${who.name}`); });
  if (!killed) f.gaps.push('Призыв не дошёл до вопроса, программу не перезапускали');
  if (!viewOf(f).log?.some(e => JSON.stringify(e).includes('Логово: '))) f.gaps.push('Логово ни разу не сработало');
  verdict(f);
}, { audit: true });
