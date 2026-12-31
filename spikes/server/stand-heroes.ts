// Герои стенда. Лев и Мира те же, что в проверочных профилях листа, dnd-sheet/tools/mobile/profiles.mjs.
// Пустого героя даёт лист: его поля здесь не повторяются.
const item = (baseId: string | null, qty = 1, extra = {}) =>
  ({ uid: baseId, baseId, magicId: null, custom: null, qty, equipped: false, attuned: false, ...extra });
const potion = item(null, 2, { uid: "potion", magicId: "potion-of-healing" });
const slots = (...spent: number[]) => [...spent, ...Array(9 - spent.length).fill(0)];
const spells = (classId: string, ids: string[]) => ids.map(id => ({ id, classId, prepared: true }));

export function standHeroes<Hero>(blankCharacter: () => object): Hero[] {
  const hero = (data: object) => ({ ...blankCharacter(), created: true, raceId: "human", ...data }) as Hero;
  return [
  hero({
    id: "mira", name: "Мира", base: { str: 7, dex: 15, con: 11, int: 17, wis: 11, cha: 9 },
    classes: [{ classId: "wizard", subclassId: "evocation", level: 5, hpRolls: [] }],
    hp: { current: 21, temp: 0, maxOverride: null }, slotsUsed: slots(1, 1, 1),
    spells: spells("wizard", ["mage-hand", "ray-of-frost", "fire-bolt", "light", "magic-missile", "mage-armor", "shield",
      "detect-magic", "sleep", "web", "misty-step", "invisibility", "fireball", "fly"]),
    inventory: [item("dagger", 1, { equipped: true }), potion],
  }),
  hero({
    id: "lev", name: "Лев", base: { str: 11, dex: 13, con: 13, int: 9, wis: 15, cha: 9 },
    asi: { "monk:4": { kind: "asi", abilities: { dex: 2 } } }, skills: ["acrobatics", "insight"],
    classes: [{ classId: "monk", subclassId: "open-hand", level: 5, hpRolls: [] }],
    hp: { current: 27, temp: 0, maxOverride: null }, used: { ki: 2 },
    inventory: [
      item("dagger", 1, { uid: "psy", equipped: true, stats: { name: "Психический кинжал", magical: true, extraDamage: [{ dice: "3d6", type: "psychic" }] } }),
      item(null, 1, { uid: "cloak", magicId: "cloak-of-protection", equipped: true, attuned: true }),
      item("dart", 8, { equipped: true }), potion,
    ],
  }),
  hero({
    id: "nor", name: "Норин", base: { str: 13, dex: 9, con: 13, int: 9, wis: 15, cha: 12 },
    asi: { "cleric:4": { kind: "asi", abilities: { wis: 2 } }, "cleric:8": { kind: "asi", abilities: { con: 2 } } },
    classes: [{ classId: "cleric", subclassId: "life", level: 9, hpRolls: [] }],
    hp: { current: 58, temp: 0, maxOverride: null }, slotsUsed: slots(2, 0, 2, 1, 0),
    spells: spells("cleric", ["sacred-flame", "guidance", "thaumaturgy", "light", "healing-word", "guiding-bolt", "shield-of-faith",
      "sanctuary", "command", "bane", "inflict-wounds", "hold-person", "aid", "spirit-guardians", "mass-healing-word", "banishment", "flame-strike"]),
    inventory: [item("mace", 1, { equipped: true }), item("chain-mail", 1, { equipped: true }), item("shield", 1, { equipped: true }), potion],
  }),
  ];
}
