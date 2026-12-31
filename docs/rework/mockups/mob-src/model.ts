import { create } from "zustand";
import srd from "./bestiary.json";
import { average, criticalDice, parseDice, rollDie, rollExpr } from "../rules/dice";
import type { Save } from "../battle/heroes";
import { ABILITIES, CONDITIONS, type Act, type Area, type Eco, type Part, type Unit, type Until } from "../gm/model";

export type Shape = "one" | "self" | Area["shape"];
export interface DPart { n: number; d: number; plus: number; mod: boolean; type: string }
export interface DAct {
  id: string; name: string; art: string; eco: Eco; limit: "none" | "recharge" | "day"; count: number; shape: Shape; reach: number; size: number;
  check: "attack" | "save" | "auto"; own: Save; versus: Save; half: boolean; fixed: number | null; parts: DPart[]; effect: string | null; resist: Save | null; until: Until;
}
export interface Draft { id: string; name: string; art: string; color: string; size: number; ac: number; dice: number; hp: number | null; speed: number; scores: number[]; prof: Save[]; immune: string[]; resist: string[]; weak: string[]; sturdy: string[]; pack: boolean; warded: boolean; regen: number; multi: Record<string, number>; acts: DAct[]; from: string; type: string; mastery: number | null; cr: string; manual: string[]; text: string; sign?: string }

export const SIZES: [string, number][] = [["Крошечный", 4], ["Маленький", 6], ["Средний", 8], ["Большой", 10], ["Огромный", 12], ["Исполинский", 20]];
export const COLORS = ["#ff9d8a", "#f6b967", "#e78ac0", "#c9a2ff", "#7fd0e8", "#a8d977"];
export const FACES = ["beast:mastiff", "beast:wolf", "beast:dire-wolf", "beast:lion", "beast:brown-bear", "beast:ape", "beast:boar", "beast:giant-rat", "beast:giant-spider", "beast:giant-scorpion", "beast:giant-centipede", "beast:giant-poisonous-snake", "beast:crocodile", "beast:giant-octopus", "beast:raven", "beast:giant-eagle", "beast:bat", "beast:mammoth", "beast:triceratops", "beast:fire-elemental", "beast:water-elemental", "beast:earth-elemental", "beast:air-elemental", "badge:fighter", "badge:rogue", "badge:barbarian", "badge:trickery", "badge:warlock", "badge:sorcerer", "badge:druid"];
export const ICONS = ["beastact:bite", "beastact:claws", "beastact:gore", "beastact:slam", "beastact:tail", "beastact:tentacles", "beastact:sting", "beastact:constrict", "beastact:stomp", "beastact:web", "item:dagger", "item:shortsword", "item:longsword", "item:greatsword", "item:greataxe", "item:spear", "item:mace", "item:warhammer", "item:halberd", "item:whip", "item:longbow", "item:crossbow-heavy", "item:javelin", "feature:trait:breath-weapon/fire/cone", "feature:trait:breath-weapon/cold/cone", "feature:trait:breath-weapon/poison/cone", "feature:trait:breath-weapon/lightning/line", "feature:trait:breath-weapon/acid/line", "spell:fireball", "spell:ray-of-frost", "spell:lightning-bolt", "spell:hold-person", "spell:fear", "spell:inflict-wounds", "spell:web", "spell:misty-step"];
const part = (dice: string, type: string, mod = false): DPart => { const e = parseDice(dice); return { n: e.dice[0]?.n ?? 0, d: e.dice[0]?.d ?? 6, plus: e.flat, mod, type }; };
let seq = 0;
export const blank = (over: Partial<DAct> = {}): DAct => ({ id: "a" + ++seq, name: "Удар", art: "beastact:slam", eco: "action", limit: "none", count: 5, shape: "one", reach: 5, size: 15, check: "attack", own: "str", versus: "dex", half: true, fixed: null, parts: [part("1d6", "bludgeoning", true)], effect: null, resist: null, until: "stay", ...over });
/** Заготовки действий. Дальше любая часть меняется. */
export const KITS: [string, string, () => DAct][] = [
  ["Удар", "beastact:claws", () => blank({ name: "Когти", art: "beastact:claws", parts: [part("1d6", "slashing", true)] })],
  ["Выстрел", "item:longbow", () => blank({ name: "Лук", art: "item:longbow", reach: 80, own: "dex", parts: [part("1d8", "piercing", true)] })],
  ["Зачарованный кинжал", "item:dagger", () => blank({ name: "Проклятый кинжал", art: "item:dagger", own: "dex", parts: [part("1d4", "piercing", true), part("3d6", "necrotic")] })],
  ["Дыхание", "feature:trait:breath-weapon/fire/cone", () => blank({ name: "Дыхание", art: "feature:trait:breath-weapon/cold/cone", limit: "recharge", count: 5, shape: "cone", reach: 15, size: 15, check: "save", own: "con", parts: [part("4d6", "cold")] })],
  ["Взрыв", "spell:fireball", () => blank({ name: "Взрыв", art: "spell:fireball", limit: "day", count: 1, shape: "sphere", reach: 60, size: 15, check: "save", own: "cha", parts: [part("4d6", "fire")] })],
  ["Проклятие", "spell:hold-person", () => blank({ name: "Проклятие", art: "spell:hold-person", limit: "day", count: 2, reach: 30, check: "save", own: "wis", versus: "wis", half: false, parts: [], effect: "condition:frightened", until: "save" })],
];
const base = (over: Partial<Draft>): Draft => ({ id: "mine", name: "Новое существо", art: "beast:dire-wolf", color: COLORS[0], size: 2, ac: 12, dice: 3, hp: null, speed: 30, scores: [12, 12, 12, 10, 10, 10], prof: [], immune: [], resist: [], weak: [], sturdy: [], pack: false, warded: false, regen: 0, multi: {}, acts: [], from: "", type: "monstrosity", mastery: null, cr: "", manual: [], text: "", ...over });
// Игровая часть моба. Имя, портрет и цвет на опасность не влияют.
export const signature = (m: Draft) => JSON.stringify([m.size, m.ac, m.dice, m.hp, m.speed, m.scores, m.prof, m.immune, m.resist, m.weak, m.sturdy, m.pack, m.warded, m.regen, m.multi, m.acts.map(a => ({ ...a, id: "", name: "", art: "" }))]);
/** Шаблоны SRD 5.1. Их нельзя изменить, из них делают своих. */
export const SRD: Draft[] = (srd as unknown as Partial<Draft>[]).map(x => base({ ...x, from: "" }));
export const TYPES: [string, string][] = [["aberration", "Аберрации"], ["beast", "Звери"], ["celestial", "Небожители"], ["construct", "Конструкты"], ["dragon", "Драконы"], ["elemental", "Элементали"], ["fey", "Феи"], ["fiend", "Исчадия"], ["giant", "Великаны"], ["humanoid", "Гуманоиды"], ["monstrosity", "Чудовища"], ["ooze", "Слизи"], ["plant", "Растения"], ["undead", "Нежить"], ["swarm", "Рои"]];
export const crNumber = (c: string) => c.includes("/") ? 1 / Number(c.split("/")[1]) : Number(c);

// ── Расчёт. Правятся только исходные величины, всё остальное следует из них ──
export const mod = (n: number) => Math.floor((n - 10) / 2);
export const score = (m: Draft, a: Save) => mod(m.scores[ABILITIES.indexOf(a)]);
export const hpOf = (m: Draft) => m.hp ?? Math.max(1, Math.floor(m.dice * ((SIZES[m.size][1] + 1) / 2 + score(m, "con"))));
// DMG 2014, с. 274, «Характеристики монстров по показателю опасности»: КД, верхняя граница хитов, бонус атаки, верхняя граница урона за раунд, Сл.
export const CR: [string, number, number, number, number, number][] = [["0", 13, 6, 3, 1, 13], ["1/8", 13, 35, 3, 3, 13], ["1/4", 13, 49, 3, 5, 13], ["1/2", 13, 70, 3, 8, 13], ["1", 13, 85, 3, 14, 13], ["2", 13, 100, 3, 20, 13], ["3", 13, 115, 4, 26, 13], ["4", 14, 130, 5, 32, 14], ["5", 15, 145, 6, 38, 15], ["6", 15, 160, 6, 44, 15], ["7", 15, 175, 6, 50, 15], ["8", 16, 190, 7, 56, 16], ["9", 16, 205, 7, 62, 16], ["10", 17, 220, 7, 68, 16], ["11", 17, 235, 8, 74, 17], ["12", 17, 250, 8, 80, 17], ["13", 18, 265, 8, 86, 18], ["14", 18, 280, 8, 92, 18], ["15", 18, 295, 8, 98, 18], ["16", 18, 310, 9, 104, 18], ["17", 19, 325, 10, 110, 19], ["18", 19, 340, 10, 116, 19], ["19", 19, 355, 10, 122, 19], ["20", 19, 400, 10, 140, 19]];
const profAt = (i: number) => i < 8 ? 2 : i < 12 ? 3 : i < 16 ? 4 : i < 20 ? 5 : 6;
const mean = (m: Draft, a: DAct) => a.parts.reduce((s, p) => s + average(expr(m, a, p)), 0);
const expr = (m: Draft, a: DAct, p: DPart) => ({ dice: p.n ? [{ n: p.n, d: p.d }] : [], flat: p.plus + (p.mod ? score(m, a.own) : 0) });
export function danger(m: Draft) {
  let prof = m.mastery ?? 2, res = { defence: 0, offence: 0, total: 0, prof: 2, round: 0 };
  for (let k = 0; k < 4; k++) {
    const clamp = (x: number) => Math.max(0, Math.min(CR.length - 1, x)), hp = hpOf(m) + m.regen * 3; let d = CR.findIndex(r => hp <= r[2]); if (d < 0) d = CR.length - 1; const defence = clamp(d + Math.trunc((m.ac - CR[d][1]) / 2));
    // Урон за раунд в среднем за три раунда. Область считается по двум целям.
    const value = (a: DAct) => mean(m, a) * (a.shape === "one" || a.shape === "self" ? 1 : 2), main = m.acts.filter(a => a.eco === "action"), often = main.filter(a => a.limit === "none"), series = Object.entries(m.multi).reduce((s, [id, n]) => s + (often.find(a => a.id === id) ? value(often.find(a => a.id === id)!) * n : 0), 0);
    const steady = Math.max(series, 0, ...often.map(value)), rare = Math.max(0, ...main.filter(a => a.limit !== "none").map(value)), bonus = Math.max(0, ...m.acts.filter(a => a.eco === "bonus" && a.limit === "none").map(value)), round = (rare > steady ? rare + steady * 2 : steady * 3) / 3 + bonus;
    let o = CR.findIndex(r => round <= r[4]); if (o < 0) o = CR.length - 1; const top = [...m.acts].sort((x, y) => value(y) - value(x))[0]; if (top) o = clamp(o + Math.trunc(top.check === "save" ? (dcOf(m, top, prof) - CR[o][5]) / 2 : top.check === "attack" ? (hitOf(m, top, prof) - CR[o][3]) / 2 : 0));
    const total = Math.round((defence + o) / 2); res = { defence, offence: o, total, prof, round: Math.round(round) }; if (m.mastery == null) prof = profAt(total);
  }
  // Пока игровая часть не тронута, верна опасность из книги.
  const exact = !!m.cr && m.sign === signature(m); return { ...res, exact, cr: exact ? m.cr : CR[res.total][0], defenceCr: CR[res.defence][0], offenceCr: CR[res.offence][0] };
}
export const hitOf = (m: Draft, a: DAct, prof = danger(m).prof) => a.fixed ?? prof + score(m, a.own);
export const dcOf = (m: Draft, a: DAct, prof = danger(m).prof) => a.fixed ?? 8 + prof + score(m, a.own);
export function build(m: Draft): Unit {
  const prof = danger(m).prof, acts = m.acts.map((a): Act => {
    const parts: Part[] = a.parts.map(p => ({ expr: expr(m, a, p), type: p.type })), ranged = a.shape === "one" && a.reach > 10, save = a.check === "save" ? { ability: a.versus, dc: dcOf(m, a, prof), half: a.half } : undefined;
    return { id: a.id, name: a.name, art: a.art, eco: a.eco, reach: a.shape === "self" ? 0 : a.shape === "one" || a.shape === "sphere" ? a.reach : a.size, ranged, parts, hit: a.check === "attack" ? hitOf(m, a, prof) : undefined, save, area: a.shape === "one" || a.shape === "self" ? undefined : { shape: a.shape, size: a.size },
      recharge: a.limit === "recharge" ? a.count : undefined, day: a.limit === "day" ? a.count : undefined, self: a.shape === "self" || undefined, own: a.fixed != null || undefined,
      ...(a.effect ? a.check === "attack" ? { onHit: { ability: a.resist ?? undefined, dc: 8 + prof + score(m, a.own), status: a.effect, until: a.until } } : { status: a.effect, until: a.until, again: a.check === "save" && a.until === "save" } : {}) };
  });
  const traits: [string, string][] = []; if (m.pack) traits.push(["Стая", "Преимущество на атаку, если рядом с целью стоит союзник, способный действовать"]); if (m.warded) traits.push(["Сопротивление магии", "Преимущество на спасброски от заклинаний"]); if (m.regen) traits.push(["Регенерация", m.regen + " хитов в начале своего хода"]);
  return { id: "mine", name: m.name, kind: m.name, color: m.color, art: m.art, p: [10, 5], hp: hpOf(m), max: hpOf(m), ac: m.ac, speed: m.speed, init: 20, scores: m.scores, saves: Object.fromEntries(ABILITIES.map(a => [a, score(m, a) + (m.prof.includes(a) ? prof : 0)])) as Record<Save, number>, immune: m.immune, resist: m.resist, weak: m.weak, sturdy: m.sturdy, pack: m.pack, warded: m.warded, regen: m.regen || undefined,
    status: [], reaction: true, acts, multi: Object.values(m.multi).some(Boolean) ? Object.fromEntries(Object.entries(m.multi).filter(([id, n]) => n && m.acts.some(a => a.id === id))) : undefined, charged: Object.fromEntries(acts.filter(a => a.recharge).map(a => [a.id, true])), uses: Object.fromEntries(acts.filter(a => a.day).map(a => [a.id, [a.day!, a.day!]])), traits };
}

interface Trial { act: string; die?: number; total?: number; faces: { d: number; v: number; type: string }[]; sums: { n: number; type: string }[]; run: number }
// ── Библиотека. Свои мобы хранятся отдельно от сцены и кампании, на карту попадает копия ──
let made = 0;
const fresh = (m: Draft, over: Partial<Draft>): Draft => { const c = structuredClone(m); return { ...c, id: "own-" + ++made, ...over }; };
const sample = () => fresh(base({ name: "Пепельный страж", art: "beast:fire-elemental", color: COLORS[1], type: "elemental", ac: 15, dice: 9, scores: [16, 12, 16, 8, 12, 10], immune: ["fire"], weak: ["cold"], sturdy: ["condition:poisoned"], acts: [KITS[2][2](), KITS[3][2]()] }), {});
interface Store { lib: Draft[]; view: "scenes" | "scene" | "library" | "edit" | "fight"; mob: Draft; pick: string; trial: Trial | null; open: string | null; past: Draft[]; look: string; page: "own" | "srd"; place: string | null; back: "library" | "scene"; kind: string | null; query: string; top: number; focus: boolean }
const samples = (): Draft[] => {
  const hound = SRD.find(m => m.id === "srd:hell-hound")!, vet = SRD.find(m => m.id === "srd:veteran")!, ice = fresh(hound, { name: "Ледяная гончая", from: hound.name, art: "beast:dire-wolf", color: COLORS[4], immune: ["cold"], dice: 9 }), cursed = fresh(vet, { name: "Проклятый ветеран", from: vet.name, color: COLORS[3] });
  ice.acts = ice.acts.map(a => ({ ...a, name: a.name.replace("Огненное", "Ледяное"), art: a.art.replace("/fire/", "/cold/"), parts: a.parts.map(p => p.type === "fire" ? { ...p, type: "cold" } : p) })); cursed.acts = [...cursed.acts, KITS[2][2]()]; return [sample(), ice, cursed];
};
export const useM = create<Store>(() => {
  const lib = samples();
  return { lib, place: null, back: "library", page: "own", view: "scenes", mob: lib[0], pick: lib[0].acts[0].id, trial: null, open: null, past: [], look: lib[0].id, kind: null, query: "", top: 30, focus: false };
});
export const turnTo = (page: "own" | "srd") => set(s => ({ page, kind: null, query: "", place: null, top: 30, look: page === "srd" ? "srd:hell-hound" : s.lib[0]?.id ?? "" }));

const get = useM.getState, set = useM.setState;
// Правка сразу попадает в библиотеку, отдельной кнопки «Сохранить» нет.
const keep = (s: Store, mob: Draft) => ({ mob, lib: s.lib.map(m => m.id === mob.id ? mob : m) });
export const edit = (f: (m: Draft) => Partial<Draft>) => set(s => ({ past: [...s.past.slice(-60), s.mob], ...keep(s, { ...s.mob, ...f(s.mob) }), trial: null }));
export const find = (id: string) => get().lib.find(m => m.id === id) ?? SRD.find(m => m.id === id);
const free = (name: string) => { const stem = name.replace(/ \d+$/, ""), names = new Set([...get().lib.map(m => m.name)]); if (!names.has(stem)) return stem; let n = 2; while (names.has(stem + " " + n)) n++; return stem + " " + n; };
export const openMob = (m: Draft, focus = false) => set(s => ({ back: s.view === "scene" ? "scene" : s.view === "edit" ? s.back : "library", mob: m, view: "edit", pick: m.acts[0]?.id ?? "", trial: null, open: null, past: [], look: m.id, focus }));
/** Свой моб по шаблону: всё уже заполнено, остаётся поменять нужное. */
export const fromTemplate = (id: string) => { const t = find(id)!, own = fresh(t, { name: free(t.name), from: t.name, color: COLORS[get().lib.length % COLORS.length] }); own.sign = own.cr ? signature(own) : t.sign; set(s => ({ lib: [own, ...s.lib], page: "own", kind: null, query: "", place: null })); openMob(own, true); };
export const newMob = () => { const own = fresh(base({ name: free("Новое существо"), acts: [blank()] }), {}); set(s => ({ lib: [own, ...s.lib], page: "own", kind: null, query: "", place: null })); openMob(own, true); };
/** Копия встаёт рядом с оригиналом и остаётся в библиотеке. */
export const duplicate = (id: string) => { const m = find(id)!, own = fresh(m, { name: free(m.name) }); set(s => { const i = s.lib.findIndex(x => x.id === id), lib = [...s.lib]; lib.splice(i + 1, 0, own); return { lib, look: own.id }; }); return own; };
export const removeMob = (id: string) => set(s => { const lib = s.lib.filter(m => m.id !== id); return { lib, look: lib[0]?.id ?? "", view: "library" as const }; });
export const copyAct = (id: string) => { const m = get().mob, i = m.acts.findIndex(a => a.id === id), a = { ...structuredClone(m.acts[i]), id: "a" + ++seq, name: m.acts[i].name + " 2" }; edit(x => { const acts = [...x.acts]; acts.splice(i + 1, 0, a); return { acts }; }); set({ pick: a.id, open: null }); };
export const editAct = (p: Partial<DAct>) => edit(m => ({ acts: m.acts.map(a => a.id === get().pick ? { ...a, ...p } : a) }));
export const undoEdit = () => set(s => s.past.length ? { ...keep(s, s.past[s.past.length - 1]), past: s.past.slice(0, -1), pick: s.past[s.past.length - 1].acts.some(a => a.id === s.pick) ? s.pick : s.past[s.past.length - 1].acts[0]?.id ?? "", trial: null } : s);
export const addAct = (i: number) => { const a = KITS[i][2](); edit(m => ({ acts: [...m.acts, a] })); set({ pick: a.id, open: null }); };
export const dropAct = (id: string) => { edit(m => ({ acts: m.acts.filter(a => a.id !== id), multi: { ...m.multi, [id]: 0 } })); set(s => ({ pick: s.pick === id ? s.mob.acts[0]?.id ?? "" : s.pick })); };
export const flipIn = <T,>(l: T[], x: T) => l.includes(x) ? l.filter(y => y !== x) : [...l, x];
/** Урон по типу: обычный → половина → иммунитет → уязвимость. */
export const cycleType = (k: string) => edit(m => m.resist.includes(k) ? { resist: flipIn(m.resist, k), immune: [...m.immune, k] } : m.immune.includes(k) ? { immune: flipIn(m.immune, k), weak: [...m.weak, k] } : m.weak.includes(k) ? { weak: flipIn(m.weak, k) } : { resist: [...m.resist, k] });
let runs = 0;
export function tryAct() {
  const m = get().mob, a = m.acts.find(x => x.id === get().pick)!, die = rollDie(20), faces: Trial["faces"] = [], sums: Trial["sums"] = [], crit = a.check === "attack" && die === 20;
  for (const p of a.parts) { const r = rollExpr(criticalDice(expr(m, a, p), crit)); r.terms.forEach(t => t.rolls.forEach(v => faces.push({ d: t.d, v, type: p.type }))); sums.push({ n: r.total, type: p.type }); }
  set({ trial: { act: a.id, die: a.check === "attack" ? die : undefined, total: a.check === "attack" ? die + hitOf(m, a) : undefined, faces, sums, run: ++runs } });
}
export const describe = (m: Draft, a: DAct) => Math.round(mean(m, a));
export { CONDITIONS };
