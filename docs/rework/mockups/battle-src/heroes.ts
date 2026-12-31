import { blankCharacter, type Character } from "../rules/character";
// Лев и Мира те же, что в проверочных профилях листа (tools/mobile/profiles.mjs).
const item = (baseId: string | null, qty = 1, extra = {}) =>
  ({ uid: baseId, baseId, magicId: null, custom: null, qty, equipped: false, attuned: false, ...extra });
const potion = item(null, 2, { uid: "potion", magicId: "potion-of-healing" });
const slots = (...spent: number[]) => [...spent, ...Array(9 - spent.length).fill(0)];
const hero = (data: object) => ({ ...blankCharacter(), created: true, raceId: "human", ...data }) as unknown as Character;
const spells = (classId: string, ids: string[]) => ids.map(id => ({ id, classId, prepared: true }));

export const heroes: Record<string, Character> = {
  mira: hero({
    id: "mira", name: "Мира", base: { str: 7, dex: 15, con: 11, int: 17, wis: 11, cha: 9 },
    classes: [{ classId: "wizard", subclassId: "evocation", level: 5, hpRolls: [] }],
    hp: { current: 21, temp: 0, maxOverride: null }, slotsUsed: slots(1, 1, 1),
    spells: spells("wizard", ["mage-hand", "ray-of-frost", "fire-bolt", "light", "magic-missile", "mage-armor", "shield",
      "detect-magic", "sleep", "web", "misty-step", "invisibility", "fireball", "fly"]),
    inventory: [item("dagger", 1, { equipped: true }), potion],
  }),
  lev: hero({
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
  nor: hero({
    id: "nor", name: "Норин", base: { str: 13, dex: 9, con: 13, int: 9, wis: 15, cha: 12 },
    asi: { "cleric:4": { kind: "asi", abilities: { wis: 2 } }, "cleric:8": { kind: "asi", abilities: { con: 2 } } },
    classes: [{ classId: "cleric", subclassId: "life", level: 9, hpRolls: [] }],
    hp: { current: 58, temp: 0, maxOverride: null }, slotsUsed: slots(2, 0, 2, 1, 0),
    spells: spells("cleric", ["sacred-flame", "guidance", "thaumaturgy", "light", "healing-word", "guiding-bolt", "shield-of-faith",
      "sanctuary", "command", "bane", "inflict-wounds", "hold-person", "aid", "spirit-guardians", "mass-healing-word", "banishment", "flame-strike"]),
    inventory: [item("mace", 1, { equipped: true }), item("chain-mail", 1, { equipped: true }), item("shield", 1, { equipped: true }), potion],
  }),
};
export const badge: Record<string, string> = { mira: "badge:evocation", lev: "badge:open-hand", nor: "badge:life" };
export const color: Record<string, string> = { mira: "#9bccff", lev: "#74dbab", nor: "#d9b3ff" };
export const start: Record<string, [number, number]> = { mira: [3, 4], lev: [9, 4], nor: [8, 5] };

export type Save = "str" | "dex" | "con" | "int" | "wis" | "cha";
export interface Foe { id: string; name: string; color: string; p: [number, number]; ac: number; hp: number; saves: Record<Save, number>; strike: [number, string, string]; eye: number }
// SRD 5.1: Veteran, Cult Fanatic, Wolf
export const foes = (): Foe[] => [
  { id: "В", name: "Ветеран", color: "#ff9d8a", p: [10, 4], ac: 17, hp: 58, saves: { str: 3, dex: 1, con: 2, int: 0, wis: 0, cha: 0 }, strike: [5, "1d8+3", "slashing"], eye: 12 },
  { id: "Ф", name: "Фанатик", color: "#e78ac0", p: [12, 5], ac: 13, hp: 22, saves: { str: 0, dex: 2, con: 1, int: 0, wis: 1, cha: 2 }, strike: [4, "1d4+2", "piercing"], eye: 11 },
  { id: "к", name: "Волк", color: "#f6b967", p: [11, 2], ac: 13, hp: 11, saves: { str: 1, dex: 2, con: 1, int: -4, wis: 1, cha: -2 }, strike: [4, "2d4+2", "piercing"], eye: 13 },
];
