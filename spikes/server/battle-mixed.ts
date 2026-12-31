/** Большой бой 1. Четыре героя 5 уровня против смешанного отряда: приёмы, кары, реакции, места на поле. */
import { live } from './hero-live.ts';
import { gather, heroOf, rounds, sheet, verdict } from './battle-table.ts';

const party = [
  [heroOf('vet', 'Гаррик', [['fighter', 'battle-master', 5]], { base: { str: 15, dex: 13, con: 14, int: 8, wis: 12, cha: 10 }, asi: { str: 2 }, items: ['longsword', 'chain-mail', 'shield'],
    choices: { 'fighter-fighting-style': ['fighter-fighting-style-defense'], 'battle-master-maneuvers': ['maneuver-trip-attack', 'maneuver-parry', 'maneuver-riposte'] } }), { x: 4, y: 3 }],
  [heroOf('oath', 'Мирон', [['paladin', 'vengeance', 5]], { base: { str: 15, dex: 10, con: 13, int: 8, wis: 12, cha: 14 }, asi: { str: 2 }, items: ['greatsword', 'chain-mail'],
    choices: { 'paladin-fighting-style': ['fighting-style-great-weapon-fighting'] }, spells: ['thunderous-smite', 'wrathful-smite', 'shield-of-faith', 'bless'] }), { x: 4, y: 5 }],
  [heroOf('mage', 'Вея', [['wizard', 'evocation', 5]], { base: { str: 8, dex: 14, con: 14, int: 15, wis: 12, cha: 10 }, asi: { int: 2 }, items: ['dagger'],
    spells: ['fire-bolt', 'ray-of-frost', 'magic-missile', 'shield', 'scorching-ray', 'web', 'misty-step', 'fireball', 'counterspell'] }), { x: 2, y: 4 }],
  [heroOf('druid', 'Осока', [['druid', 'moon', 5]], { base: { str: 10, dex: 14, con: 14, int: 10, wis: 15, cha: 8 }, asi: { wis: 2 }, items: ['scimitar', 'leather-armor', 'shield'],
    spells: ['produce-flame', 'shillelagh', 'entangle', 'healing-word', 'spike-growth', 'moonbeam', 'call-lightning', 'faerie-fire'] }), { x: 2, y: 3 }],
] as const;

await live(async stand => {
  const f = await gather(stand, { name: 'Застава', cols: 14, rows: 9, heroes: party, enemies: [['ogre', { x: 8, y: 3 }], ['priest', { x: 9, y: 6 }], ['goblin', { x: 10, y: 5 }], ['goblin', { x: 11, y: 5 }], ['wolf', { x: 8, y: 7 }]] });
  await sheet(f, 'начало');
  await rounds(f, 3, {
    'Вея': [[{ use: 'fireball', level: 3, to: { x: 10, y: 5 } }], [{ use: 'web', to: { x: 9, y: 4 } }], [{ use: 'scorching-ray', level: 2 }]],
    'Осока': [[{ use: 'spike-growth', to: { x: 7, y: 5 } }], [{ use: 'moonbeam', to: 'foe' }], [{ use: 'healing-word', level: 1, to: 'friend' }]],
  }, async (f, who, round) => { if (f.phones.has(who.name)) await sheet(f, `круг ${round}, ${who.name}`); });
  verdict(f);
}, { audit: true });
