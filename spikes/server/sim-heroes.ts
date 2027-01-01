/** Герои большой симуляции вехи 5. Группа одна на всю кампанию и растёт с 4 до 11 уровня, поэтому каждый герой описан один раз.
 * Остальные восемь классов играют два отдельных боя вне кампании. */
import { heroOf } from './battle-table.ts';

type Making = NonNullable<Parameters<typeof heroOf>[3]>;
const hero = (key: string, name: string, id: string, sub: string, making: Making) => (level: number, more: Making = {}) => heroOf(key, name, [[id, sub, level]], { ...making, ...more });

// ── Группа кампании. Ворон погибает на 5 уровне, вместо него тот же игрок приводит Северина ──
export const torvald = hero('rune', 'Торвальд', 'fighter', 'rune-knight', { base: { str: 15, dex: 13, con: 14, int: 8, wis: 12, cha: 10 }, asi: { str: 2 }, items: ['longsword', 'chain-mail', 'shield'],
  choices: { 'fighter-fighting-style': ['fighter-fighting-style-interception'], 'rune-knight-rune-carver': ['rune-stone', 'rune-fire'] } });
export const mara = hero('grave', 'Мара', 'cleric', 'grave', { base: { str: 10, dex: 13, con: 14, int: 8, wis: 15, cha: 12 }, asi: { wis: 2 }, items: ['mace', 'chain-shirt', 'shield'],
  spells: ['toll-the-dead', 'sacred-flame', 'guiding-bolt', 'healing-word', 'cure-wounds', 'bless', 'spiritual-weapon'] });
export const whisper = hero('hand', 'Шёпот', 'rogue', 'arcane-trickster', { base: { str: 8, dex: 15, con: 13, int: 14, wis: 12, cha: 10 }, asi: { dex: 2 }, items: ['shortsword', 'shortbow', 'leather-armor', 'thieves-tools'],
  spells: ['mage-hand', 'minor-illusion', 'sleep'] });
export const severin = hero('bones', 'Северин', 'wizard', 'necromancy', { base: { str: 8, dex: 14, con: 14, int: 15, wis: 12, cha: 10 }, asi: { int: 2 }, items: ['dagger'],
  spells: ['chill-touch', 'fire-bolt', 'shield', 'magic-missile', 'mage-armor', 'web', 'misty-step'] });
export const raven = hero('song', 'Ворон', 'bard', 'college-of-creation', { base: { str: 8, dex: 14, con: 13, int: 10, wis: 12, cha: 15 }, asi: { cha: 2 }, items: ['rapier', 'leather-armor'],
  spells: ['vicious-mockery', 'dissonant-whispers', 'healing-word', 'faerie-fire', 'heat-metal'] });

// ── Вне кампании, 9 уровень: герои со спутниками ──
export const aurelia = hero('glory', 'Аврелия', 'paladin', 'glory', { base: { str: 15, dex: 10, con: 14, int: 8, wis: 10, cha: 14 }, asi: { str: 2, cha: 2 }, items: ['longsword', 'chain-mail', 'shield'],
  choices: { 'paladin-fighting-style': ['fighting-style-dueling'] }, spells: ['find-steed', 'bless', 'thunderous-smite', 'aid', 'shield-of-faith'] });
export const ash = hero('ashes', 'Зольник', 'druid', 'wildfire', { base: { str: 10, dex: 14, con: 14, int: 10, wis: 15, cha: 8 }, asi: { wis: 2, con: 2 }, items: ['scimitar', 'leather-armor', 'shield'],
  spells: ['produce-flame', 'healing-word', 'thunderwave', 'spike-growth', 'flaming-sphere', 'call-lightning', 'wall-of-fire', 'polymorph'] });
export const les = hero('fang', 'Лесь', 'ranger', 'beast-master', { base: { str: 10, dex: 15, con: 14, int: 8, wis: 14, cha: 10 }, asi: { dex: 2, wis: 2 }, items: ['longbow', { baseId: 'arrow', qty: 40 }, 'shortsword', 'leather-armor'],
  choices: { 'ranger-fighting-style': ['ranger-fighting-style-archery'] }, spells: ['hunters-mark', 'cure-wounds', 'spike-growth', 'pass-without-trace'] });
export const bolt = hero('bolt', 'Болт', 'artificer', 'battle-smith', { base: { str: 10, dex: 14, con: 14, int: 15, wis: 10, cha: 8 }, asi: { int: 2, con: 2 }, items: ['warhammer', 'scale-mail', 'shield', 'smiths-tools'],
  choices: { 'artificer-infuse-item': ['infusion-enhanced-defense', 'infusion-repulsion-shield', 'infusion-enhanced-weapon', 'infusion-returning-weapon', 'infusion-radiant-weapon', 'infusion-boots-of-the-winding-path'] },
  spells: ['fire-bolt', 'mending', 'cure-wounds', 'faerie-fire', 'heat-metal', 'aid'] });

// ── Вне кампании, 11 уровень ──
export const surge = hero('surge', 'Вихрь', 'sorcerer', 'wild-magic', { base: { str: 8, dex: 14, con: 14, int: 10, wis: 10, cha: 15 }, asi: { cha: 2, con: 2 }, items: ['dagger'],
  choices: { 'metamagic-1': ['metamagic-quickened-spell', 'metamagic-heightened-spell'] }, spells: ['fire-bolt', 'chaos-bolt', 'shield', 'misty-step', 'fireball', 'counterspell', 'banishment'] });
export const ragnar = hero('beast', 'Рагнар', 'barbarian', 'path-of-the-beast', { base: { str: 15, dex: 14, con: 15, int: 8, wis: 12, cha: 8 }, asi: { str: 2, con: 2 }, items: ['greataxe'] });
export const mei = hero('mask', 'Мэй', 'monk', 'mercy', { base: { str: 10, dex: 15, con: 14, int: 8, wis: 14, cha: 10 }, asi: { dex: 2, wis: 2 }, items: ['shortsword'] });
export const sefir = hero('lamp', 'Сефир', 'warlock', 'genie', { base: { str: 8, dex: 14, con: 14, int: 10, wis: 10, cha: 15 }, asi: { cha: 2, con: 2 }, items: ['dagger', 'leather-armor'],
  choices: { 'pact-boon': ['pact-of-the-chain'], 'eldritch-invocations': ['eldritch-invocation-agonizing-blast', 'eldritch-invocation-repelling-blast'] },
  spells: ['eldritch-blast', 'hex', 'misty-step', 'fly', 'counterspell', 'banishment', 'hold-monster'] });
// ── Та же группа позже ──
export const grownMara = (level: 8 | 11, ...spells: string[]) => mara(level, { asi: { wis: 2, con: 2 },
  spells: ['toll-the-dead', 'healing-word', 'spirit-guardians', 'death-ward', 'banishment', ...(level > 8 ? ['mass-cure-wounds', 'greater-restoration', 'heal'] : ['bless']), ...spells] });
export const grownSeverin = (level: 8 | 11, ...spells: string[]) => severin(level, { asi: { int: 2, con: 2 },
  spells: ['chill-touch', 'fire-bolt', 'shield', 'magic-missile', 'misty-step', 'animate-dead', 'fireball', 'fly', ...spells] });
export const grownTorvald = (level: 8 | 11) => torvald(level, { asi: { str: 2, con: 2 } });
export const grownWhisper = (level: 8 | 11) => whisper(level, { asi: { dex: 2, con: 2 } });
