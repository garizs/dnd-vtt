// The two heroes of hero-live.ts as personal files of the sheet. The first one has every field filled in, and every
// text carries a word of its own: found on a screen that has no right to it, the word names the field it came from.
// Only ids of the catalogue are here, no text of a book.
import sharp from 'sharp';

/** Latin letters go through JSON, a file and a frame as they are, whatever the encoding. */
export const mark = (place: string): string => 'zq-' + place + '-zq';
const said = (words: string, place: string) => words + ' ' + mark(place);
export const marksOf = (value: unknown): string[] =>
  [...new Set((typeof value === 'string' ? value : JSON.stringify(value) ?? '').match(/zq-[a-z0-9]+(?:-[a-z0-9]+)*?-zq/g))];

/** key begins his words, text is his personal file, marks are all the words in it. */
export type LiveHero = { key: string; name: string; text: string; marks: string[] };

/** A picture for the check that a portrait arrives. A stand without that check shows the badge of the class, as the game
 * does: on a photograph a drawn face passes for a part of the game. */
async function portrait(ground: string, hair: string): Promise<string> {
  const face = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256"><rect width="256" height="256" fill="${ground}"/>
    <path d="M58 250c0-52 30-78 70-78s70 26 70 78z" fill="#2c3440"/><path d="M70 176V104a58 58 0 0 1 116 0v72z" fill="${hair}"/>
    <ellipse cx="128" cy="118" rx="42" ry="52" fill="#e8bf9d"/><path d="M84 104q44-46 88 0-20-52-44-52t-44 52z" fill="${hair}"/>
    <g fill="#26303a"><circle cx="112" cy="120" r="5"/><circle cx="144" cy="120" r="5"/></g><path d="M114 146q14 9 28 0" fill="none" stroke="#a5604f" stroke-width="4"/></svg>`;
  return 'data:image/jpeg;base64,' + (await sharp(Buffer.from(face)).jpeg({ quality: 86 }).toBuffer()).toString('base64');
}

const thing = (uid: string, baseId: string | null, more: object = {}) =>
  ({ uid, baseId, magicId: null, custom: null, qty: 1, equipped: false, attuned: false, ...more });
const known = (classId: string, always: readonly string[], prepared: readonly string[], rest: readonly string[] = []) =>
  [...always, ...prepared, ...rest].map(id => ({ id, classId, prepared: prepared.includes(id) || always.includes(id) }));
const texts = (hero: string) => ({
  notes: said('Трактирщик врёт про мельницу. Ночью проверить подвал.', hero + '-notes'),
  player: said('Аня', hero + '-player'), alignment: 'neutral-good',
  story: { personality: said('Записывает всё, что слышит.', hero + '-personality'), ideals: said('Знание принадлежит всем.', hero + '-ideals'),
    bonds: said('Вернуть книгу учителя.', hero + '-bonds'), flaws: said('Не умеет молчать о чужих тайнах.', hero + '-flaws'),
    allies: said('Орден Серого Пера, сестра Ида.', hero + '-allies'), history: said('Выросла при библиотеке у моря.', hero + '-history') },
  appearance: { age: said('24', hero + '-age'), height: said('171 см', hero + '-height'), weight: said('58 кг', hero + '-weight'),
    eyes: said('Серые', hero + '-eyes'), hair: said('Рыжие', hero + '-hair'), skin: said('Светлая', hero + '-skin') },
});

/** What stays empty on purpose. The scenario checks that nothing else does. */
export const emptyOnPurpose: Readonly<Record<string, string>> = {
  backgroundId: 'вместо неё своя предыстория',
  pactUsed: 'ячейки договора есть у второго героя',
  deathSaves: 'отметки бывают только на нуле хитов',
  supplement: 'книги кладёт сам лист, когда пишет файл',
  portrait: 'на снимках знак класса; портрет ставит live(путь, { portraits: true })',
};

/** Where the table says the words of a player aloud already now, before S-17. Only in these places: the same word anywhere
 * else is a leak. S-17 decides which of them stay. */
export const saidAloud: readonly { to: 'gm' | 'everyone'; word: string; where: RegExp; what: string }[] = [
  { to: 'everyone', word: mark('mira-rapier-name'), where: /^view\/view\/(?:preview\/)?outcome\/label$/, what: 'своё название оружия в минуту удара' },
  { to: 'gm', word: mark('mira-rapier-name'), where: /^view\/view\/(?:heroTurn\/attacks\/#\/name|log\/#\/.+)$/, what: 'своё название оружия в ход героя и в журнале' },
  { to: 'gm', word: mark('mira-source'), where: /^view\/view\/tokens\/#\/effects\/#\/from$/, what: 'откуда состояние' },
  { to: 'gm', word: mark('mira-ally'), where: /^view\/view\/tokens\/#\/effects\/#\/from$/, what: 'от кого эффект' },
  { to: 'gm', word: mark('mira-inspiration'), where: /^view\/view\/heroCards\/#\/effectLabels\/#\/detail$/, what: 'от кого кость вдохновения' },
];

/** Half-elf wizard 5 with a tradition, a feat, a lineage and spells that the table does not know. PHB 2014 pp. 38–39, 112–115. */
async function mira(portraits: boolean) {
  return {
    v: 1, id: 'live-mira', name: 'Мира', created: true, createdAt: 1_790_000_000_000, updatedAt: 1_790_000_000_000, ...texts('mira'),
    portrait: portraits ? await portrait('#33526b', '#a4502c') : null,
    raceId: 'half-elf', subraceId: 'half-elf-wood-fleet-of-foot', raceBonusChoice: ['dex', 'int'],
    backgroundId: null, customBackground: { name: said('Хранительница маяка', 'mira-background'),
      description: said('Десять зим у огня над проливом.', 'mira-background-about'), feature: said('Моряки узнают её по голосу.', 'mira-background-feature'),
      skills: ['history', 'nature'], tools: ['navigators-tools'], languages: ['dwarvish'], equipmentId: 'sage' },
    base: { str: 8, dex: 14, con: 13, int: 15, wis: 12, cha: 10 }, hpMethod: 'rolled',
    classes: [{ classId: 'wizard', subclassId: 'bladesinging', level: 5, hpRolls: [null, 4, 5, 3, 6] }],
    asi: { 'wizard:4': { kind: 'feat', featId: 'prodigy' } },
    skills: ['arcana', 'investigation'], expertise: ['arcana'], extraProfs: ['herbalism-kit'], languages: ['draconic'],
    choices: { 'feat:prodigy#0': ['perception'], 'feat:prodigy#1': ['thieves-tools'], 'feat:prodigy#2': ['sylvan'], 'feat:prodigy#3': ['arcana'] },
    spells: known('wizard', ['fire-bolt', 'mage-hand', 'booming-blade', 'toll-the-dead'],
      ['shield', 'mage-armor', 'detect-magic', 'absorb-elements', 'misty-step', 'shadow-blade', 'fireball', 'summon-fey'],
      ['find-familiar', 'magic-missile', 'chromatic-orb', 'web', 'haste', 'identify']),
    spellSets: [{ id: 'set-road', classId: 'wizard', name: said('Дорога', 'mira-set'), goal: said('Тихо пройти мимо башни', 'mira-set-goal'),
      spells: ['shield', 'mage-armor', 'detect-magic', 'misty-step', 'web', 'identify', 'haste', 'find-familiar'] }],
    inventory: [
      thing('mira-rapier', 'rapier', { equipped: true, notes: said('Нашли в склепе под часовней.', 'mira-rapier-notes'),
        stats: { name: said('Вдова', 'mira-rapier-name'), weight: 1.5, magical: true, attackBonus: 1, damageBonus: 1,
          effect: said('Звенит, когда рядом ложь.', 'mira-rapier-effect'), effectDice: '1d4' } }),
      thing('mira-staff', 'quarterstaff', { twoHanded: true, notes: said('Одолжен у Лева.', 'mira-staff-notes') }),
      thing('mira-dagger', 'dagger', { offHand: true, notes: said('Второй клинок.', 'mira-dagger-notes') }),
      thing('mira-cloak', null, { magicId: 'cloak-of-protection', equipped: true, attuned: true, notes: said('Подарок ордена.', 'mira-cloak-notes') }),
      thing('mira-potion', null, { magicId: 'potion-of-healing', qty: 3, notes: said('От бабушки.', 'mira-potion-notes') }),
      thing('mira-letter', null, { custom: { name: said('Письмо без подписи', 'mira-letter-name'), desc: said('Сургуч с пером.', 'mira-letter-about'), weight: 0.1 },
        notes: said('Показать магистру.', 'mira-letter-notes') }),
    ],
    startingGear: { uids: ['mira-staff'], gp: 4 },
    money: { cp: 7, sp: 11, ep: 2, gp: 93, pp: 3 }, xp: 7100,
    hp: { current: 19, temp: 4, maxOverride: null }, deathSaves: { ok: 0, fail: 0 }, hitDiceUsed: { 6: 2 }, exhaustion: 1, conditions: ['poisoned'],
    slotsUsed: [2, 1, 0, 0, 0, 0, 0, 0, 0], pactUsed: 0, used: { 'arcane-recovery': 1, 'bladesinging-bladesong': 1 },
    concentration: 'detect-magic', concentrationSlot: 1, inspiration: true, toggles: { bladesong: true },
    vitals: {
      elapsed: 7200, lastLongRest: 600, cast: 2, tempSeconds: 1800, manual: ['poisoned'], sources: { poisoned: said('Дротик в коридоре', 'mira-source') },
      effects: [{ id: 'mage-armor', target: 'self', slot: 1, remaining: 21_600, cast: 1 },
        { id: 'detect-magic', target: 'self', slot: 1, remaining: 420, concentration: true, cast: 2 }],
      // The spell of an ally, PHB 2014 p. 219.
      active: [{ key: 'bless', name: 'Благословение', art: 'spell:bless', mods: [{ to: ['attack', 'save'], dice: { n: 1, d: 4 } }], conditions: [], until: [{ minutes: 60 }],
        uid: 'received:bless:1', on: 'live-mira', from: said('Ивар', 'mira-ally'), since: { round: 1200, turn: '', n: 1 }, power: 1, rule: 'bless' }],
      features: [{ id: 'bladesinging-bladesong', name: 'Песнь клинка', remaining: 48 }],
      events: [{ at: 7100, label: said('Проверка письма', 'mira-event'), changes: [said('Чернила ещё пахнут', 'mira-event-change')] }],
    },
    companions: { raven: { name: said('Ворон Чернильница', 'mira-companion'), hp: 1, max: 1, ac: 12, order: said('Следить за дверью', 'mira-companion-order') } },
    resourceEffects: { ally: { source: said('Бард Ивар', 'mira-inspiration'), die: 8, expires: 7800 } },
    profiles: { arcana: { events: [{ at: 1, text: said('Руна на полях книги', 'mira-arcana') }] } },
    ready: { trigger: said('Дверь откроется', 'mira-ready'), response: said('Погасить свечу', 'mira-ready-response') },
    turn: { reaction: said('Щит', 'mira-turn') },
    log: [{ at: 1_790_000_000_000, label: said('Письмо', 'mira-log'), text: said('Узнала почерк', 'mira-log-text'), total: 19 }],
    resourceHistory: [{ at: 1_790_000_000_000, label: said('Ночь у костра', 'mira-history-of-stocks'), changes: [{ id: 'arcane-recovery', name: 'Магическое восстановление', from: 1, to: 0 }] }],
  };
}

/** Human warlock 5: slots of the pact, and a patron unknown to the table. PHB 2014 pp. 105–111. */
async function lev(portraits: boolean) {
  return {
    v: 1, id: 'live-lev', name: 'Лев', created: true, createdAt: 1_790_000_000_000, updatedAt: 1_790_000_000_000, ...texts('lev'),
    portrait: portraits ? await portrait('#5d4a33', '#2b2320') : null,
    raceId: 'human', backgroundId: 'acolyte', base: { str: 9, dex: 13, con: 13, int: 11, wis: 12, cha: 15 },
    classes: [{ classId: 'warlock', subclassId: 'hexblade', level: 5, hpRolls: [] }],
    asi: { 'warlock:4': { kind: 'asi', abilities: { cha: 2 } } }, skills: ['arcana', 'intimidation'], languages: ['orc', 'elvish', 'dwarvish'],
    choices: { 'eldritch-invocations': ['eldritch-invocation-agonizing-blast', 'eldritch-invocation-devils-sight', 'improved-pact-weapon'], 'pact-boon': ['pact-of-the-blade'] },
    spells: known('warlock', ['eldritch-blast', 'mage-hand', 'toll-the-dead'], ['hex', 'shield', 'armor-of-agathys', 'misty-step', 'blink', 'hypnotic-pattern']),
    inventory: [thing('lev-sword', 'longsword', { equipped: true, notes: said('Обет дан на этом мече.', 'lev-sword-notes') }),
      thing('lev-leather', 'leather-armor', { equipped: true })],
    money: { cp: 0, sp: 5, ep: 0, gp: 41, pp: 0 }, xp: 6900, hp: { current: 38, temp: 0, maxOverride: null }, pactUsed: 1,
  };
}

/** The personal files as the player keeps them: «Открыть файл» takes them. */
export async function liveHeroes({ portraits = false } = {}): Promise<{ mira: LiveHero; lev: LiveHero }> {
  const file = (key: string, hero: { name: string }): LiveHero => ({ key, name: hero.name, text: JSON.stringify(hero, null, 2), marks: marksOf(hero) });
  return { mira: file('mira', await mira(portraits)), lev: file('lev', await lev(portraits)) };
}
