/** Большой бой 3, вторая половина классов: плут, чародей, колдун и изобретатель 6 уровня. Плут и колдун кидают свои кубики, остальные цифровые (бой 5).
 * После трёх ходов долгий отдых. */
import { live } from './hero-live.ts';
import { amid, gather, heroOf, ownDice, rest, rounds, sheet, verdict } from './battle-table.ts';

const party = [
  [heroOf('fox', 'Лис', [['rogue', 'thief', 6]], { base: { str: 8, dex: 15, con: 14, int: 12, wis: 12, cha: 10 }, asi: { dex: 2 }, items: ['shortsword', 'dagger', 'leather-armor'] }), { x: 5, y: 3 }],
  [heroOf('ember', 'Искра', [['sorcerer', 'draconic', 6]], { base: { str: 8, dex: 14, con: 14, int: 10, wis: 10, cha: 15 }, asi: { cha: 2 },
    choices: { 'dragon-ancestor': ['dragon-ancestor-gold---fire-damage'], 'metamagic-1': ['metamagic-quickened-spell', 'metamagic-twinned-spell'] },
    spells: ['fire-bolt', 'ray-of-frost', 'mage-armor', 'shield', 'scorching-ray', 'fireball', 'haste'] }), { x: 2, y: 2 }],
  [heroOf('pact', 'Морен', [['warlock', 'fiend', 6]], { base: { str: 8, dex: 14, con: 14, int: 10, wis: 12, cha: 15 }, asi: { cha: 2 }, items: ['dagger', 'leather-armor'],
    choices: { 'pact-boon': ['pact-of-the-blade'], 'eldritch-invocations': ['eldritch-invocation-agonizing-blast', 'eldritch-invocation-repelling-blast', 'eldritch-invocation-thirsting-blade'] },
    spells: ['eldritch-blast', 'hex', 'armor-of-agathys', 'hold-person', 'hunger-of-hadar', 'hellish-rebuke'] }), { x: 2, y: 5 }],
  [heroOf('gear', 'Шестерня', [['artificer', 'artillerist', 6]], { base: { str: 8, dex: 14, con: 14, int: 15, wis: 12, cha: 10 }, asi: { int: 2 }, items: ['smiths-tools', 'scale-mail', 'shield'],
    choices: { 'artificer-infuse-item': ['infusion-enhanced-defense', 'infusion-repulsion-shield', 'infusion-returning-weapon', 'infusion-repeating-shot'] },
    spells: ['fire-bolt', 'cure-wounds', 'faerie-fire', 'scorching-ray', 'shield'] }), { x: 4, y: 6 }],
] as const;

await live(async stand => {
  const f = await gather(stand, { name: 'Мельница', cols: 14, rows: 9, heroes: party, enemies: [['ogre', { x: 8, y: 3 }], ['bandit-captain', { x: 9, y: 6 }], ['hill-giant', { x: 10, y: 3 }]] });
  await ownDice(f, 'Лис', 'hand');
  await ownDice(f, 'Морен', 'self');
  await sheet(f, 'начало');
  await rounds(f, 3, {
    'Лис': [[{ use: 'Короткий меч', to: 'foe', from: { x: 7, y: 3 } }, { use: 'Кинжал', to: 'foe' }]],
    'Искра': [[{ use: 'scorching-ray', level: 2, to: 'foe' }], [{ use: 'fireball', level: 3, to: amid(4) }], [{ use: 'fire-bolt', to: 'foe' }]],
    'Морен': [[{ use: 'hex', to: 'foe' }, { use: 'eldritch-blast', to: 'foe', count: 2 }], [{ use: 'eldritch-blast', to: 'foe', count: 2 }], [{ use: 'eldritch-blast', to: 'foe', count: 2 }]],
    'Шестерня': [[{ use: /пушк/i, to: { x: 5, y: 6 } }], [{ use: 'scorching-ray', level: 2, to: 'foe' }], [{ use: 'cure-wounds', level: 1, to: 'friend' }]],
  }, async (f, who, round) => { if (f.phones.has(who.name)) await sheet(f, `круг ${round}, ${who.name}`); });
  await rest(f, 'long');
  await sheet(f, 'после отдыха');
  verdict(f);
}, { audit: true });
