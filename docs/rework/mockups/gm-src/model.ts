import { create } from "zustand";
import { computeSpell } from "../rules/spellcalc";
import { listedSpells } from "../rules/listedSpells";
import { derive } from "../rules/derive";
import { criticalDice, formatDice, hitChance, parseDice, rollDie, rollExpr, type DiceExpr } from "../rules/dice";
import { weaponGroups } from "../rules/weaponDamage";
import { badge, color, heroes, type Save } from "../battle/heroes";
import type { Fx } from "../battle/model";
import { key, pathTo, routes } from "../battle/path";
import { MEADOW, cellsOf, gap, mid, overlaps, walled, ledged, steep, straddles, type Field } from "./field";

export type Cell = [number, number];
export type Eco = "action" | "bonus" | "reaction";
export interface Area { shape: "cone" | "sphere" | "line"; size: number }
export type Until = "stay" | "turn" | "save";
export interface Part { expr: DiceExpr; type: string }
export interface Act {
  id: string; name: string; art: string; eco: Eco; reach: number; parts: Part[]; hit?: number; ranged?: boolean;
  save?: { ability: Save; dc: number; half?: boolean }; area?: Area; day?: number; until?: Until; status?: string; again?: boolean; conc?: boolean; slot?: number; recharge?: number;
  onHit?: { ability?: Save; dc: number; status: string; until?: Until }; note?: string; self?: boolean; own?: boolean;
  /** Заклинание ставит на поле предмет, бьёт он. by — приказ уже стоящему предмету. */
  thing?: { move: number; rounds: number }; by?: string;
}
/** Предмет заклинания: не существо. Без хитов и хода, клетку не занимает, целью не бывает, по возможности не бьёт. */
export interface Thing { id: string; name: string; art: string; color: string; owner: string; p: Cell; act: Act; until: number }
export interface Status { art: string; from?: string; conc?: boolean; once?: boolean; again?: { ability: Save; dc: number } }
export interface Unit {
  id: string; name: string; tag?: string; kind: string; hero?: boolean; color: string; art?: string; p: Cell; hp: number; max: number; ac: number; speed: number; init: number;
  scores?: number[]; saves: Record<Save, number>; immune: string[]; resist?: string[]; weak?: string[]; sturdy?: string[]; regen?: number; warded?: boolean; uses?: Record<string, [number, number]>; status: Status[]; conc?: string; hidden?: boolean; open?: boolean; reaction: boolean;
  acts: Act[]; multi?: Record<string, number>; slots?: [number, number][]; charged: Record<string, boolean>; pack?: boolean; melee?: Act; ask?: boolean; rolled?: { die: number; mod: number }; span?: number; xp?: number; death?: { ok: number; bad: number }; skills?: Record<string, number>; traits: [string, string][];
}
export interface Turn { action: boolean; bonus: boolean; left: Record<string, number> | null; moved: number; dash: number; calm: boolean; loose?: string }
export interface Face { d: number; v: number; type?: string }
export interface Hit { unit: string; mark?: "hit" | "miss" | "crit" | "ok" | "fail"; die?: number[]; kept?: number; total?: number; need?: number; parts: { n: number; type?: string }[]; heal?: boolean; status?: string; blocked?: string }
export interface Entry { id: number; round: number; who?: string; art: string; title: string; hits: Hit[]; undone?: boolean; secret?: boolean; chase?: boolean; need?: string; dice?: Face[]; back: { hp: Record<string, number>; added: Record<string, string[]>; removed: Record<string, Status[]>; conc: Record<string, string | undefined>; pay?: { unit: string; turn: Turn; slots?: [number, number][]; charged: Record<string, boolean>; reaction: boolean; uses?: Record<string, [number, number]> }; thing?: { id: string; was?: Thing; gone?: Thing }; body?: { id: string; p: Cell }; death?: Record<string, Unit["death"]> } }
export interface Wait { id: number; unit: string; kind: "save" | "reaction" | "check"; art: string; ability?: Save; dc?: number; text?: string; done: (yes: boolean) => void }

export const RU: Record<Save, string> = { str: "СИЛ", dex: "ЛОВ", con: "ТЕЛ", int: "ИНТ", wis: "МДР", cha: "ХАР" };
export const ABILITIES = Object.keys(RU) as Save[];
export const DAMAGE: [string, string][] = [["slashing", "рубящий"], ["piercing", "колющий"], ["bludgeoning", "дробящий"], ["fire", "огонь"], ["cold", "холод"], ["lightning", "молния"], ["thunder", "звук"], ["acid", "кислота"], ["poison", "яд"], ["necrotic", "некротический"], ["radiant", "излучение"], ["force", "силовое поле"], ["psychic", "психический"]];
export const CONDITIONS: [string, string][] = [["blinded", "Ослеплён"], ["charmed", "Очарован"], ["deafened", "Оглох"], ["exhaustion", "Истощён"], ["frightened", "Испуган"], ["grappled", "Схвачен"], ["incapacitated", "Недееспособен"], ["invisible", "Невидим"], ["paralyzed", "Парализован"], ["petrified", "Окаменел"], ["poisoned", "Отравлен"], ["prone", "Лежит"], ["restrained", "Опутан"], ["stunned", "Ошеломлён"], ["unconscious", "Без сознания"]];
const dmg = (dice: string, type: string): Part => ({ expr: parseDice(dice), type });
const mods = (s: number[], extra: Partial<Record<Save, number>> = {}) => Object.fromEntries(ABILITIES.map((a, i) => [a, extra[a] ?? Math.floor((s[i] - 10) / 2)])) as Record<Save, number>;

// SRD 5.1: Hell Hound, Veteran, Cult Fanatic, Wolf. Бонусы, кости и Сл без изменений.
const bite = (dice: Part[], hit: number): Act => ({ id: "bite", name: "Укус", art: "beastact:bite", eco: "action", reach: 5, hit, parts: dice });
const wolf = (id: string, tag: string, p: Cell, hidden = false): Unit => ({
  id, name: "Волк " + tag, tag, kind: "Волк", color: "#f6b967", art: "beast:wolf", p, hp: 11, max: 11, ac: 13, speed: 40, init: 7, scores: [12, 15, 12, 3, 12, 6], saves: mods([12, 15, 12, 3, 12, 6]), immune: [], status: [], hidden, reaction: true,
  acts: [{ ...bite([dmg("2d4+2", "piercing")], 4), onHit: { ability: "str", dc: 11, status: "condition:prone" } }], charged: {}, pack: true,
  traits: [["Стая", "Преимущество на атаку, если рядом с целью стоит другой хищник, способный действовать"], ["Острый нюх", "Преимущество на Внимательность по слуху и запаху"]],
});
// Общие действия. PHB, «Действия в бою».
export const COMMON: Act[] = [["dash", "Рывок"], ["disengage", "Отход"], ["dodge", "Уклонение"]].map(([id, name]) => ({ id, name, art: "feature:base:" + id, eco: "action" as const, reach: 0, parts: [], self: true }));
const HERO_INIT: Record<string, number> = {};
function party(): Unit[] {
  const at: Record<string, Cell> = { mira: [3, 4], lev: [9, 4], nor: [8, 5] }, init: Record<string, number> = { lev: 19, mira: 15, nor: 11 };
  return Object.values(heroes).map(c => {
    const s = derive(c); HERO_INIT[c.id] = s.initiative.value; const w = (uid: string, id: string, art: string): Act => { const a = s.attacks.find(x => x.uid === uid)!; return { id, name: a.name, art, eco: "action", reach: a.reach ?? 5, hit: a.toHit.value, parts: weaponGroups(a).map(g => ({ expr: g.expr, type: g.type ?? "piercing" })) }; };
    const spell = (id: string, name: string): Act => { const l = listedSpells(c, s).find(x => x.spell.id === id)!, r = computeSpell(l.spell, c, s, { classId: l.classId, slot: l.spell.level }); return { id, name, art: "spell:" + id, eco: "action", reach: Number(l.spell.range.match(/\d+/)?.[0] ?? 5), ranged: true, hit: r.attack?.value, save: r.save ? { ability: r.save.ability as Save, dc: r.save.dc.value } : undefined, parts: r.effects.slice(0, 1).map(e => ({ expr: e.expr, type: e.type ?? "fire" })) }; };
    return { id: c.id, name: c.name, kind: "Герой", hero: true, color: color[c.id], art: badge[c.id], p: at[c.id], hp: c.hp.current, max: s.hpMax.value, ac: s.ac.value, speed: s.speed.value, init: init[c.id], saves: Object.fromEntries(ABILITIES.map(a => [a, s.saves[a].calc.value])) as Record<Save, number>, immune: [], reaction: true, charged: {}, traits: [],
      status: [{ art: "spell:bless", from: "nor", conc: true }], conc: c.id === "nor" ? "spell:bless" : undefined, slots: s.slots.flatMap((max, i) => max ? [[max - (c.slotsUsed[i] ?? 0), max] as [number, number]] : []),
      skills: Object.fromEntries(Object.entries(s.skills).map(([k, v]) => [k, v.calc.value])), melee: c.id === "lev" ? w("psy", "psy", "item:dagger") : c.id === "mira" ? w("dagger", "dagger", "item:dagger") : w("mace", "mace", "item:mace"), ask: c.id === "mira",
      acts: c.id === "lev" ? [w("psy", "psy", "item:dagger")] : c.id === "mira" ? [spell("fire-bolt", "Огненный снаряд")] : [spell("sacred-flame", "Священное пламя")] };
  });
}
export const enemies = (): Unit[] => [
  { id: "hound", name: "Адская гончая", kind: "Адская гончая", color: "#ff9d8a", art: "beast:mastiff", p: [10, 5], hp: 45, max: 45, ac: 15, speed: 50, init: 17, scores: [17, 12, 14, 6, 13, 6], saves: mods([17, 12, 14, 6, 13, 6]), immune: ["fire"], status: [], reaction: true, pack: true, charged: { breath: true },
    acts: [bite([dmg("1d8+3", "piercing"), dmg("2d6", "fire")], 5), { id: "breath", name: "Огненное дыхание", art: "feature:trait:breath-weapon/fire/cone", eco: "action", reach: 15, area: { shape: "cone", size: 15 }, parts: [dmg("6d6", "fire")], save: { ability: "dex", dc: 12, half: true }, recharge: 5 }],
    traits: [["Стая", "Преимущество на атаку, если рядом с целью стоит другой хищник, способный действовать"], ["Острый нюх", "Преимущество на Внимательность по слуху и запаху"]] },
  { id: "vet", name: "Ветеран", kind: "Ветеран", color: "#e78ac0", art: "badge:fighter", p: [10, 3], hp: 41, max: 58, ac: 17, speed: 30, init: 13, scores: [16, 13, 14, 10, 11, 10], saves: mods([16, 13, 14, 10, 11, 10]), immune: [], status: [], reaction: true, charged: {}, multi: { sword: 2, short: 1 }, traits: [["Мультиатака", "Два удара длинным мечом и один коротким"]],
    acts: [{ id: "sword", name: "Длинный меч", art: "item:longsword", eco: "action", reach: 5, hit: 5, parts: [dmg("1d8+3", "slashing")] }, { id: "short", name: "Короткий меч", art: "item:shortsword", eco: "action", reach: 5, hit: 5, parts: [dmg("1d6+3", "piercing")] }, { id: "bow", name: "Тяжёлый арбалет", art: "item:crossbow-heavy", eco: "action", reach: 100, ranged: true, hit: 3, parts: [dmg("1d10+1", "piercing")] }] },
  { id: "cult", name: "Фанатик культа", kind: "Фанатик культа", color: "#c9a2ff", art: "badge:trickery", p: [12, 4], hp: 22, max: 22, ac: 13, speed: 30, init: 9, scores: [11, 14, 12, 10, 13, 14], saves: mods([11, 14, 12, 10, 13, 14]), immune: [], status: [], reaction: true, charged: {}, multi: { dagger: 2 }, slots: [[4, 4], [3, 3]], traits: [["Тёмная преданность", "Преимущество на спасброски от очарования и испуга"], ["Мультиатака", "Два удара кинжалом"]],
    acts: [{ id: "dagger", name: "Кинжал", art: "item:dagger", eco: "action", reach: 5, hit: 4, parts: [dmg("1d4+2", "piercing")] }, { id: "flame", name: "Священное пламя", art: "spell:sacred-flame", eco: "action", reach: 60, ranged: true, save: { ability: "dex", dc: 11 }, parts: [dmg("1d8", "radiant")] },
      { id: "wounds", name: "Нанесение ран", art: "spell:inflict-wounds", eco: "action", reach: 5, hit: 3, slot: 1, parts: [dmg("3d10", "necrotic")] }, { id: "hold", name: "Удержание личности", art: "spell:hold-person", eco: "action", reach: 60, slot: 2, save: { ability: "wis", dc: 11 }, status: "condition:paralyzed", again: true, conc: true, parts: [] },
      { id: "spirit", name: "Божественное оружие", art: "spell:spiritual-weapon", eco: "bonus", reach: 60, hit: 3, slot: 2, thing: { move: 20, rounds: 10 }, parts: [dmg("1d8+1", "force")] }] },
  wolf("w1", "1", [11, 2]), wolf("w2", "2", [7, 2]), wolf("w3", "3", [13, 7], true),
];

export interface Wave { name: string; round: number | null; units: Unit[] }
/** Подготовленный бой: расстановка приходит из сцены, герои встают на отмеченные места. */
export interface Scenario { name: string; field: Field; zone: string[]; units: Unit[]; waves: Wave[] }
interface State { phase: "place" | "fight"; zone: string[]; title: string; field: Field; waves: Wave[]; things: Thing[]; units: Unit[]; order: string[]; active: string; round: number; turn: Turn; act: string | null; picked: string[]; amount: string; type: string; half: boolean; log: Entry[]; fx: Fx[]; waits: Wait[]; hover: Cell | null; mouse: [number, number]; tool: "select" | "area" | "ruler" | "fog"; radius: number; busy: boolean; secret: boolean; card: string | null; struck: string[] }
const fresh = (): Turn => ({ action: false, bonus: false, left: null, moved: 0, dash: 0, calm: false });
export const useG = create<State>(() => ({ phase: "fight", zone: [], title: "", field: MEADOW, waves: [], things: [], units: [], order: [], active: "hound", round: 2, turn: fresh(), act: null, picked: [], amount: "", type: "slashing", half: false, log: [], fx: [], waits: [], hover: null, mouse: [0, 0], tool: "select", radius: 4, busy: false, secret: false, card: null, struck: [] }));
const get = useG.getState, set = useG.setState;
export const unit = (id: string) => get().units.find(u => u.id === id);
const patch = (id: string, f: (u: Unit) => Partial<Unit>) => set(s => ({ units: s.units.map(u => u.id === id ? { ...u, ...f(u) } : u) }));
export const dist = (a: Cell, b: Cell) => 5 * Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
let timers: number[] = [], n = 0, run = 0;
const wait = (ms: number) => new Promise<void>((ok, stop) => { const r = run; timers.push(window.setTimeout(() => r === run ? ok() : stop("reset"), ms)); });
function show(fx: Omit<Fx, "id">, ms = 2100) { const id = ++n; set(s => ({ fx: [...s.fx, { ...fx, id }] })); timers.push(window.setTimeout(() => set(s => ({ fx: s.fx.filter(f => f.id !== id) })), ms)); }
const quiet = (p: Promise<unknown>) => void p.catch(e => { if (e !== "reset") throw e; });

/** Конструктор испытывает своего моба в том же бою: он встаёт против той же группы и ходит первым. */
let guest: Unit | null = null, plan: Scenario | null = null;
export const arena = (u: Unit | null) => { guest = u; plan = null; reset(); };
export const stage = (s: Scenario) => { guest = null; plan = s; reset(); quiet(gather()); };
const OFF: Cell = [-9, -9], LAND = 950;
export const onMap = (u: Unit) => u.p[0] >= 0;
/** Равные броски: выше Ловкость, затем герой раньше моба. */
const sorted = (l: Unit[]) => [...l].sort((a, b) => b.init - a.init || b.saves.dex - a.saves.dex || Number(!!b.hero) - Number(!!a.hero)).map(u => u.id);
/** Зону рисует ГМ. Если он её не нарисовал, подходит любая открытая клетка не вплотную к видимому врагу. */
function openZone(s: Scenario) { if (s.zone.length) return s.zone; const f = s.field, out: string[] = []; for (let x = 0; x < f.cols; x++) for (let y = 0; y < f.rows; y++) { const p: Cell = [x, y]; if (!f.fog.includes(key(p)) && !s.units.some(u => !u.hidden && !f.fog.includes(key(u.p)) && gap({ p }, u) <= 5) && !s.units.some(u => gap({ p }, u) === 0)) out.push(key(p)); } return out; }
export const canPlace = (id: string, p: Cell) => { const s = get(); return s.phase === "place" && s.zone.includes(key(p)) && !s.units.some(u => u.id !== id && onMap(u) && overlaps(u, { p })); };
export function placeHero(id: string, p: Cell) { if (!canPlace(id, p)) return false; patch(id, () => ({ p })); return true; }
const inAir = new Set<string>();
/** Итог попадает в панель, очередь и на ТВ, только когда кубик на карте остановился. now — без ожидания, когда ГМ начинает бой за отставших. */
export function rollInit(id: string, now = false) {
  const u = unit(id)!; if (u.rolled || get().phase !== "place" || inAir.has(id) && !now) return; const die = rollDie(20), mod = u.hero ? HERO_INIT[id] ?? 0 : 0;
  const land = () => { inAir.delete(id); if (get().phase !== "place" || unit(id)!.rolled) return; patch(id, () => ({ init: die + mod, rolled: { die, mod } })); set(s => ({ order: sorted(s.units.filter(x => x.rolled)) })); };
  if (now || !onMap(u)) return land(); inAir.add(id); show({ unit: id, kind: "save", die, ok: true, text: "raw", sum: die + mod }, 2400); quiet(wait(LAND).then(land));
}
export const waiting = () => get().units.filter(u => u.hero && (!onMap(u) || !u.rolled));
/** Макет играет за игроков: каждый в своё время ставит героя и бросает к20. */
async function gather() {
  const all = get().units.filter(u => u.hero).map(u => u.id), later = async (id: string, ms: number) => { await wait(ms); if (get().phase !== "place") return; if (!onMap(unit(id)!)) { const free = get().zone.map(k => k.split(",").map(Number) as Cell).filter(p => canPlace(id, p)); if (free.length) placeHero(id, free[Math.floor(Math.random() * free.length)]); } await wait(1500); if (get().phase === "place") rollInit(id); };
  await Promise.all(all.map((id, i) => later(id, 1600 + i * 1700)));
}
/** Отставших ставит и бросает за них сервер, если ГМ не хочет ждать. */
export function begin() {
  if (get().phase !== "place") return; for (const u of waiting()) { if (!onMap(u)) { const p = get().zone.map(k => k.split(",").map(Number) as Cell).find(p => canPlace(u.id, p)); if (p) placeHero(u.id, p); } rollInit(u.id, true); }
  const s = get(), order = sorted(s.units.filter(onMap)), first = order.find(id => !unit(id)!.hidden)!; set({ phase: "fight", order, active: first, turn: fresh(), picked: [], act: null, zone: [] }); if (current().hero) quiet(autoplay());
}
export const over = () => { const s = get(); return s.phase === "fight" && !!plan && !s.waves.length && !s.units.some(u => !u.hero && u.hp > 0); };
export function reset() {
  inAir.clear(); timers.forEach(clearTimeout); timers = []; run++;
  // Герои ещё не на карте: место каждый выбирает сам на телефоне.
  const units = plan ? [...party().map(u => ({ ...u, p: OFF, status: [], conc: undefined })), ...structuredClone(plan.units)] : guest ? [...party(), structuredClone(guest)] : [...party(), ...enemies()];
  if (plan) { const rolls: Record<string, number> = {}; units.filter(u => !u.hero).forEach(u => { const mod = u.scores ? Math.floor((u.scores[1] - 10) / 2) : 0, die = rolls[u.kind] ??= rollDie(20); u.init = die + mod; u.rolled = { die, mod }; }); }
  const order = sorted(plan ? units.filter(u => u.rolled) : units), first = plan ? order[0] ?? units[0].id : guest?.id ?? "hound";
  set({ phase: plan ? "place" : "fight", zone: plan ? openZone(plan) : [], title: plan?.name ?? "", units, order, active: first, round: plan ? 1 : 2, field: structuredClone(plan?.field ?? MEADOW), waves: structuredClone(plan?.waves ?? []), turn: fresh(), act: null, picked: [], amount: "", type: "slashing", half: false, fx: [], waits: [], hover: null, tool: "select", radius: 4, busy: false, secret: false, card: null, struck: [],
    things: [], log: guest || plan ? [] : [{ id: ++n, round: 2, who: "lev", art: "item:dagger", title: "Психический кинжал", hits: [{ unit: "vet", mark: "hit", die: [14], kept: 14, total: 20, parts: [{ n: 7, type: "piercing" }, { n: 10, type: "psychic" }] }], back: { hp: { vet: -17 }, added: {}, removed: {}, conc: {} } }] });
}

// ── Журнал и отмена ──
const entry = (who: string | undefined, art: string, title: string, pay?: string): Entry => { const u = pay ? unit(pay) : undefined, s = get();
  return { id: ++n, round: s.round, who, art, title, hits: [], secret: s.secret, back: { hp: {}, added: {}, removed: {}, conc: {}, pay: u && { unit: u.id, turn: structuredClone(s.turn), slots: structuredClone(u.slots), charged: { ...u.charged }, reaction: u.reaction, uses: structuredClone(u.uses) } } }; };
const write = (e: Entry) => set(s => ({ log: s.log.some(x => x.id === e.id) ? s.log.map(x => x.id === e.id ? { ...e, hits: [...e.hits] } : x) : [...s.log, { ...e, hits: [...e.hits] }] }));
export function undo(id?: number) {
  const s = get(), e = id ? s.log.find(x => x.id === id) : [...s.log].reverse().find(x => !x.undone); if (!e || e.undone || s.busy) return;
  for (const u of s.units) {
    const d = e.back.hp[u.id] ?? 0, added = e.back.added[u.id] ?? [], removed = e.back.removed[u.id] ?? [];
    if (!d && !added.length && !removed.length && !(u.id in e.back.conc)) continue;
    patch(u.id, x => ({ hp: Math.max(0, Math.min(x.max, x.hp - d)), status: [...x.status.filter(q => !added.includes(q.art)), ...removed], conc: u.id in e.back.conc ? e.back.conc[u.id] : x.conc }));
    if (d) show({ unit: u.id, kind: "stamp", text: (d < 0 ? "+" : "−") + Math.abs(d), ok: d < 0 }, 1100);
  }
  for (const [k, v] of Object.entries(e.back.death ?? {})) patch(k, () => ({ death: v }));
  if (e.back.body) { const b = e.back.body; patch(b.id, () => ({ p: b.p })); }
  const p = e.back.pay, later = s.log.some(x => x.id > e.id && x.who === e.who && !x.undone), th = e.back.thing;
  if (th && (!th.was || !later)) set(x => ({ act: null, things: [...x.things.filter(q => q.id !== th.id), ...(th.was ? [th.was] : []), ...(th.gone ? [th.gone] : [])] }));
  if (p && !later) { patch(p.unit, () => ({ slots: p.slots, charged: p.charged, reaction: p.reaction, uses: p.uses })); if (p.unit === s.active) set({ turn: p.turn }); }
  set(x => ({ log: x.log.map(q => q.id === e.id ? { ...q, undone: true } : q) }));
}
/** Герой мёртв после трёх провалов. На нуле хитов он лежит без сознания и бросает спасбросок в свой ход. PHB, с. 197. */
export const dead = (u: Unit) => u.hp <= 0 && (!u.hero || (u.death?.bad ?? 0) >= 3);
export const stable = (u: Unit) => u.hp <= 0 && (u.death?.ok ?? 0) >= 3;
const setDeath = (e: Entry, id: string, death: Unit["death"]) => { const b = (e.back.death ??= {}); if (!(id in b)) b[id] = unit(id)!.death; patch(id, () => ({ death })); };
function harm(e: Entry, id: string, parts: { n: number; type?: string }[], heal = false, crit = false) {
  const u = unit(id)!, scale = (p: { n: number; type?: string }) => heal || !p.type ? p.n : u.immune.includes(p.type) ? 0 : u.resist?.includes(p.type) ? Math.floor(p.n / 2) : u.weak?.includes(p.type) ? p.n * 2 : p.n;
  const real = parts.map(p => ({ ...p, n: scale(p) })), sum = real.reduce((a, p) => a + p.n, 0), hp = Math.max(0, Math.min(u.max, u.hp + (heal ? sum : -sum)));
  real.forEach((p, i) => show({ unit: id, kind: "number", text: (heal ? "+" : "") + p.n, tone: heal ? "healing" : p.type, delay: i * 150 }, 2400 + i * 150));
  e.back.hp[id] = (e.back.hp[id] ?? 0) + hp - u.hp; patch(id, () => ({ hp }));
  if (u.hero && sum) {
    if (heal && u.hp <= 0) { setDeath(e, id, undefined); clear(e, id, s => s.art === "condition:unconscious"); }
    else if (!heal && u.hp <= 0) setDeath(e, id, { ok: 0, bad: sum >= u.max ? 3 : Math.min(3, (u.death?.bad ?? 0) + (crit ? 2 : 1)) });
    else if (!heal && hp <= 0) { setDeath(e, id, { ok: 0, bad: sum - u.hp >= u.max ? 3 : 0 }); mark(e, id, { art: "condition:unconscious" }); }
  }
  if (!heal && sum) { set(s => ({ struck: [...s.struck, id] })); timers.push(window.setTimeout(() => set(s => ({ struck: s.struck.filter(x => x !== id) })), 420)); }
  return { real, sum };
}
const lasting = (until: Until | undefined, s?: { ability?: Save; dc: number }) => ({ once: until === "turn" || undefined, again: until === "save" && s?.ability ? { ability: s.ability, dc: s.dc } : undefined });
function mark(e: Entry, id: string, st: Status) { if (unit(id)!.sturdy?.includes(st.art)) return show({ unit: id, kind: "stamp", text: "Иммунитет", ok: false }, 1500); if (unit(id)!.status.some(x => x.art === st.art)) return; (e.back.added[id] ??= []).push(st.art); patch(id, u => ({ status: [...u.status, st] })); show({ unit: id, kind: "icon", art: st.art }, 1600); if (/paralyzed|stunned|unconscious|petrified|incapacitated/.test(st.art)) dropConc(e, id); }
function clear(e: Entry, id: string, test: (s: Status) => boolean) { const gone = unit(id)!.status.filter(test); if (!gone.length) return; (e.back.removed[id] ??= []).push(...gone); patch(id, u => ({ status: u.status.filter(x => !test(x)) })); }
function dropConc(e: Entry, id: string) { const u = unit(id)!; if (!u.conc) return; e.back.conc[id] ??= u.conc; patch(id, () => ({ conc: undefined })); get().units.forEach(x => clear(e, x.id, s => !!s.conc && s.from === id)); }

// ── Спасброски: за мобов бросает сервер, игрок бросает на телефоне ──
function ask(w: Omit<Wait, "id" | "done">, ms: number, late = true) { return new Promise<boolean>((ok, stop) => { const id = ++n, r = run, finish = (yes: boolean) => { if (r !== run) return stop("reset"); set(s => ({ waits: s.waits.filter(x => x.id !== id) })); ok(yes); };
  set(s => ({ waits: [...s.waits, { ...w, id, done: finish }] })); timers.push(window.setTimeout(() => { if (get().waits.some(x => x.id === id)) finish(late); }, ms)); }); }
const helpless = (u: Unit) => u.status.some(s => /paralyzed|stunned|unconscious|petrified/.test(s.art));
async function save(id: string, ability: Save, dc: number, art: string, order = 0) {
  const u = unit(id)!, auto = helpless(u) && (ability === "str" || ability === "dex");
  if (u.hero && !auto) await ask({ unit: id, kind: "save", art, ability, dc }, 1700 + order * 420);
  const magic = !!u.warded && art.startsWith("spell:"), die = magic ? Math.max(rollDie(20), rollDie(20)) : rollDie(20), bless = u.status.some(s => s.art === "spell:bless") ? rollDie(4) : 0, total = die + u.saves[ability] + bless, ok = !auto && total >= dc;
  show({ unit: id, kind: "save", die, sum: total, need: dc, ok }, 2300); await wait(850); return { die, total, ok, need: dc };
}
async function concentration(e: Entry, id: string, sum: number) {
  const u = unit(id)!; if (!u.conc || !sum) return;
  if (u.hp <= 0) return dropConc(e, id);
  const art = u.conc, dc = Math.max(10, Math.floor(sum / 2)), r = await save(id, "con", dc, "condition:concentration");
  e.hits.push({ unit: id, mark: r.ok ? "ok" : "fail", die: [r.die], total: r.total, need: r.need, parts: [], status: art }); if (!r.ok) dropConc(e, id); write(e);
}

// ── Действия моба ──
export const current = () => unit(get().active)!;
export function why(u: Unit, a: Act, t: Turn): string | null {
  if (a.recharge && !u.charged[a.id]) return "Перезарядка " + a.recharge + "–6";
  if (a.day && !u.uses?.[a.id]?.[0]) return "На сегодня всё";
  if (a.slot && !u.slots?.[a.slot - 1]?.[0]) return "Нет ячеек";
  if (a.by && t.loose === a.by) return null;
  if (a.eco === "bonus") return t.bonus ? "Бонусное действие потрачено" : null;
  if (a.eco === "reaction") return u.reaction ? null : "Реакция потрачена";
  if (t.left) return t.left[a.id] ? null : "Идёт другая атака";
  return t.action ? "Действие потрачено" : null;
}
export function modeFor(u: Unit, a: Act, to: Unit): { mode: "normal" | "advantage" | "disadvantage"; crit: boolean } {
  const near = gap(u, to) <= 5, has = (k: string) => to.status.some(s => s.art === "condition:" + k), own = (k: string) => u.status.some(s => s.art === "condition:" + k);
  const up = u.pack && get().units.some(x => !x.hero && x.id !== u.id && x.hp > 0 && !helpless(x) && gap(x, to) <= 5) || helpless(to) || has("restrained") || has("blinded") || has("prone") && near || own("invisible");
  const down = has("prone") && !near || !!a.ranged && !a.save && get().units.some(x => !!x.hero !== !!u.hero && x.hp > 0 && gap(x, u) <= 5) || own("poisoned") || own("frightened") || own("prone") || own("restrained") || own("blinded") || has("invisible") || to.status.some(s => s.art === "feature:base:dodge") && !helpless(to);
  return { mode: up === down || !up && !down ? "normal" : up ? "advantage" : "disadvantage", crit: near && (has("paralyzed") || has("unconscious")) };
}
const blessed = (u: Unit) => u.status.some(s => s.art === "spell:bless");
/** Шанс, что действие сработает: попадание или проваленный целью спасбросок. */
export function chance(u: Unit, a: Act, to: Unit) {
  const avg = (on: boolean, f: (d: number) => number) => on ? [1, 2, 3, 4].reduce((x, d) => x + f(d), 0) / 4 : f(0);
  if (a.hit != null) return Math.round(100 * avg(blessed(u), d => hitChance(a.hit! + d, to.ac, modeFor(u, a, to).mode)));
  if (!a.save) return 100;
  const { ability, dc } = a.save; if (helpless(to) && (ability === "str" || ability === "dex")) return 100;
  return Math.round(100 * avg(blessed(to), d => Math.max(0, Math.min(1, (dc - 1 - to.saves[ability] - d) / 20))));
}
// ── Предметы заклинаний ──
/** Свои действия и приказы своим предметам. */
export const actsOf = (u: Unit): Act[] => [...u.acts, ...get().things.filter(t => t.owner === u.id).map(t => ({ ...t.act, id: "by:" + t.id, by: t.id, slot: undefined, thing: undefined, reach: t.act.thing!.move }))];
/** Панель хода: приказ стоит на месте самого заклинания, пока предмет на поле. Чтобы наложить заново, ГМ убирает предмет. */
export const barOf = (u: Unit): Act[] => { const all = actsOf(u); return u.acts.map(a => a.thing && all.find(x => x.by && x.art === a.art) || a); };
const free = (p: Cell) => !get().units.some(x => x.hp > 0 && onMap(x) && gap({ p }, x) === 0);
/** Куда можно поставить или передвинуть предмет. Он парит: местность и существа не мешают, стены мешают. */
export function spots(u: Unit, a: Act): Cell[] {
  const f = get().field, t = a.by ? get().things.find(x => x.id === a.by) : undefined, out: Cell[] = [];
  if (t) { if (get().turn.loose === t.id) return [t.p]; const w = (q: Cell): [number, number] => [q[0] + .5, q[1] + .5]; return [t.p, ...[...routes(t.p, a.reach / 5, p => p[0] < 0 || p[1] < 0 || p[0] >= f.cols || p[1] >= f.rows, () => 0, { cols: f.cols, rows: f.rows, weight: () => 1, barred: (x, y) => walled(f, w(x), w(y)) }).keys()].map(k => k.split(",").map(Number) as Cell).filter(p => free(p) && key(p) !== key(t.p))]; }
  for (let x = 0; x < f.cols; x++) for (let y = 0; y < f.rows; y++) { const p: Cell = [x, y]; if (gap(u, { p }) <= a.reach && free(p) && !walled(f, mid(u), mid({ p }))) out.push(p); } return out;
}
/** Место вплотную к цели, ближайшее к предмету или к заклинателю. */
export function spotFor(u: Unit, a: Act, to: Unit): Cell | undefined {
  const from = mid(a.by ? { p: get().things.find(x => x.id === a.by)!.p } : u), far = (p: Cell) => Math.hypot(p[0] + .5 - from[0], p[1] + .5 - from[1]);
  return spots(u, a).filter(p => gap({ p }, to) <= 5 && !walled(get().field, mid({ p }), mid(to))).sort((p, q) => far(p) - far(q))[0];
}
export const conjures = (a?: Act) => !!a && !!(a.thing || a.by);
/** Поставить предмет или передвинуть его. Новое наложение убирает прежний. */
function moveThing(e: Entry, u: Unit, a: Act, p: Cell) {
  if (a.by) { const was = get().things.find(x => x.id === a.by)!; e.back.thing = { id: was.id, was }; set(s => ({ things: s.things.map(x => x.id === was.id ? { ...x, p } : x) })); return was.id; }
  const gone = get().things.find(x => x.owner === u.id && x.art === a.art), id = "t" + ++n; e.back.thing = { id, gone };
  set(s => ({ things: [...s.things.filter(x => x !== gone), { id, name: a.name, art: a.art, color: u.color, owner: u.id, p, act: a, until: s.round + a.thing!.rounds }] })); return id;
}
/** Поставить без удара. Если рядом есть враг, той же ценой можно ударить сразу. */
export function put(u: Unit, a: Act, p: Cell) {
  if (get().busy || !spots(u, a).some(q => key(q) === key(p))) return false; const e = entry(u.id, a.art, a.name, u.id); if (!pay(u, a)) return false; const id = moveThing(e, u, a, p); write(e);
  const near = get().units.some(x => !!x.hero !== !!u.hero && x.hp > 0 && onMap(x) && gap({ p }, x) <= 5 && !walled(get().field, mid({ p }), mid(x)));
  set(s => ({ act: near ? "by:" + id : null, turn: { ...s.turn, loose: near ? id : undefined } })); return true;
}
export const dismiss = (id: string) => set(s => ({ things: s.things.filter(x => x.id !== id), act: s.act === "by:" + id ? null : s.act }));
export const reachable = (u: Unit, a: Act, to: Unit) => conjures(a) ? to.hp > 0 && to.id !== u.id && onMap(to) && !!spotFor(u, a, to) : (to.hp > 0 || !!to.hero && !dead(to)) && to.id !== u.id && gap(u, to) <= a.reach && !walled(get().field, mid(u), mid(to));
export function inArea(u: Unit, a: Act, mouse: [number, number]) {
  const { shape, size } = a.area!, o = mid(u), own = (u.span ?? 1) / 2, dx = mouse[0] - o[0], dy = mouse[1] - o[1], ang = Math.atan2(dy, dx), far = Math.hypot(dx, dy), max = a.reach / 5 + own, r = size / 5;
  const c: [number, number] = far > max ? [o[0] + Math.cos(ang) * max, o[1] + Math.sin(ang) * max] : mouse, k = shape === "sphere" ? r : r + own;
  const list = get().units.filter(x => { if (x.hp <= 0 || x.id === u.id && shape !== "sphere") return false; if (walled(get().field, shape === "sphere" ? c : o, mid(x))) return false; return cellsOf(x).some(q => { const px = q[0] + .5, py = q[1] + .5; if (shape === "sphere") return Math.hypot(px - c[0], py - c[1]) <= r + .1;
    const X = px - o[0], Y = py - o[1], f = X * Math.cos(ang) + Y * Math.sin(ang), side = Math.abs(-X * Math.sin(ang) + Y * Math.cos(ang)); return f > .3 && f <= k && side <= (shape === "cone" ? f / 2 + .32 : .62); }); });
  return { shape, ang, k, c, list };
}
function pay(u: Unit, a: Act) {
  const t = structuredClone(get().turn); if (a.by && t.loose === a.by) { set({ turn: { ...t, loose: undefined } }); return true; } t.loose = undefined;
  if (a.eco === "bonus") t.bonus = true; else if (a.eco === "action") { if (!t.left) { t.action = true; if (u.multi?.[a.id]) t.left = { ...u.multi }; } if (t.left) { t.left[a.id]--; if (Object.values(t.left).every(x => !x)) t.left = null; } }
  patch(u.id, x => ({ slots: a.slot ? x.slots!.map((s, i) => i === a.slot! - 1 ? [s[0] - 1, s[1]] : s) : x.slots, charged: a.recharge ? { ...x.charged, [a.id]: false } : x.charged, uses: a.day && x.uses ? { ...x.uses, [a.id]: [x.uses[a.id][0] - 1, x.uses[a.id][1]] } : x.uses }));
  set({ turn: t }); return true;
}
/** Кости урона всегда видны: над фигурой и в записи журнала. */
async function roll(e: Entry, at: string, a: Act, crit = false) {
  const faces: Face[] = [], parts = a.parts.map(p => { const r = rollExpr(criticalDice(p.expr, crit)); r.terms.forEach(x => x.rolls.forEach(v => faces.push({ d: x.d, v, type: p.type }))); return { n: r.total, type: p.type }; });
  if (faces.length) { show({ unit: at, kind: "dice", faces }, 1900); await wait(750 + faces.length * 45); e.dice = [...(e.dice ?? []), ...faces]; write(e); } return parts; // журнал узнаёт итог, когда кости легли
}
export function choose(id: string) {
  const s = get(), u = current(), a = [...actsOf(u), ...COMMON].find(x => x.id === id); if (!a || s.busy || why(u, a, s.turn)) return;
  if (!a.self) return set({ act: s.act === id ? null : id, picked: [], tool: "select" });
  const e = entry(u.id, a.art, a.name, u.id); pay(u, a); set(x => ({ act: null, turn: { ...x.turn, dash: x.turn.dash + (id === "dash" ? 1 : 0), calm: x.turn.calm || id === "disengage" } }));
  if (id === "dodge") mark(e, u.id, { art: a.art }); else if (a.status) mark(e, u.id, { art: a.status, ...lasting(a.until) }); else show({ unit: u.id, kind: "icon", art: a.art }, 1500); write(e);
}
export function use(u: Unit, a: Act, ids: string[]) { if (get().busy || !ids.length) return; quiet(perform(u, a, ids)); }
async function perform(u: Unit, a: Act, ids: string[]) {
  const e = entry(u.id, a.art, a.name, u.id), spot = conjures(a) ? spotFor(u, a, unit(ids[0])!) : undefined; set({ busy: true }); pay(u, a); if (a.conc) dropConc(e, u.id);
  // Мультиатака остаётся в руке, пока есть удары.
  const left = get().turn.left; set({ act: left?.[a.id] ? a.id : null }); write(e);
  try {
    if (spot) { moveThing(e, u, a, spot); write(e); await wait(650); } // сначала видно оружие, потом бросок
    if (a.hit != null) await strike(e, u, a, ids[0]);
    else if (!a.save) { const parts = await roll(e, u.id, a); for (const id of ids) { const hit: Hit = { unit: id, parts: parts.length ? harm(e, id, parts).real : [], status: a.status }; if (a.status) mark(e, id, { art: a.status, from: u.id, ...lasting(a.until) }); e.hits.push(hit); } write(e); for (const h of [...e.hits]) await concentration(e, h.unit, h.parts.reduce((x, p) => x + p.n, 0)); }
    else if (a.save) {
      const s = a.save; e.need = RU[s.ability] + " " + s.dc; const results = await Promise.all(ids.map(async (id, i) => ({ id, ...await save(id, s.ability, s.dc, a.art, i) })));
      const parts = await roll(e, u.id, a);
      for (const r of results) {
        const hit: Hit = { unit: r.id, mark: r.ok ? "ok" : "fail", die: [r.die], total: r.total, need: s.dc, parts: [] };
        if (parts.length && (!r.ok || s.half)) hit.parts = harm(e, r.id, r.ok ? parts.map(p => ({ ...p, n: Math.floor(p.n / 2) })) : parts).real;
        if (a.status && !r.ok) { mark(e, r.id, { art: a.status, from: u.id, conc: a.conc, ...lasting(a.again ? "save" : a.until, s) }); hit.status = a.status; if (a.conc) { e.back.conc[u.id] ??= undefined; patch(u.id, () => ({ conc: a.art })); } }
        e.hits.push(hit);
      }
      write(e); await Promise.all(results.map(r => concentration(e, r.id, e.hits.find(h => h.unit === r.id)!.parts.reduce((x, p) => x + p.n, 0))));
    }
  } finally { write(e); set({ busy: false }); }
}
async function strike(e: Entry, u: Unit, a: Act, id: string) {
  const to = unit(id)!, m = modeFor(u, a, to), dice = m.mode === "normal" ? [rollDie(20)] : [rollDie(20), rollDie(20)], kept = m.mode === "disadvantage" ? Math.min(...dice) : Math.max(...dice), bless = u.status.some(s => s.art === "spell:bless") ? rollDie(4) : 0, total = kept + a.hit! + bless;
  show({ unit: id, kind: "save", die: kept, ok: true, text: "attack" }, 1500); await wait(850);
  let hit = kept === 20 || kept !== 1 && total >= to.ac; const crit = hit && (kept === 20 || m.crit), line: Hit = { unit: id, mark: crit ? "crit" : hit ? "hit" : "miss", die: dice, kept, total, need: to.ac, parts: [] };
  // Подходящую реакцию игрок решает на телефоне. ГМ видит вопрос и может ответить сам.
  if (hit && to.id === "mira" && to.reaction && to.slots?.[0][0] && kept !== 20 && total < to.ac + 5 && !helpless(to) && await ask({ unit: id, kind: "reaction", art: "spell:shield", text: total + " → КД " + (to.ac + 5) }, 3200)) {
    patch(id, x => ({ reaction: false, slots: x.slots!.map((s, i) => i ? s : [s[0] - 1, s[1]]) })); show({ unit: id, kind: "icon", art: "spell:shield" }, 1500); hit = false; line.mark = "miss"; line.blocked = "spell:shield";
  }
  show({ unit: id, kind: "stamp", text: !hit ? "Мимо" : crit ? "Крит" : "Попал", ok: hit }, 1200); e.hits.push(line); write(e); if (!hit) return;
  let parts = await roll(e, id, a, crit);
  if (to.id === "lev" && to.reaction && a.id === "bow" && await ask({ unit: id, kind: "reaction", art: "feature:deflect-missiles", text: "−1к10 + 8" }, 3200)) { patch(id, () => ({ reaction: false })); let cut = rollDie(10) + 8; parts = parts.map(p => { const n = Math.max(0, p.n - cut); cut -= p.n - n; return { ...p, n }; }); line.blocked = "feature:deflect-missiles"; }
  await wait(250); const r = harm(e, id, parts, false, crit); line.parts = r.real; write(e);
  if (a.onHit && !a.onHit.ability && unit(id)!.hp > 0) { mark(e, id, { art: a.onHit.status, from: u.id, ...lasting(a.onHit.until) }); line.status = a.onHit.status; write(e); }
  else if (a.onHit?.ability && unit(id)!.hp > 0) { const s = await save(id, a.onHit.ability, a.onHit.dc, a.onHit.status); e.hits.push({ unit: id, mark: s.ok ? "ok" : "fail", die: [s.die], total: s.total, need: s.need, parts: [], status: a.onHit.status }); if (!s.ok) mark(e, id, { art: a.onHit.status, from: u.id, ...lasting(a.onHit.until, a.onHit) }); }
  if (unit(id)!.hp <= 0 && !unit(id)!.hero) dropConc(e, id); else await concentration(e, id, r.sum);
}

// ── Ход ──
/** Ход моба завершает ГМ. Ход героя завершает сам игрок, ГМ может пропустить его только принудительно. */
export function next(force = false) { if (get().phase === "fight" && !get().busy && (force || !current().hero)) quiet(advance()); }
async function advance() {
  set({ busy: true, act: null, picked: [], tool: "select" });
  try {
    const old = current(), again = old.status.filter(s => s.again);
    for (const s of again) { const e = entry(old.id, s.art, "Конец хода"), r = await save(old.id, s.again!.ability, s.again!.dc, s.art); e.hits.push({ unit: old.id, mark: r.ok ? "ok" : "fail", die: [r.die], total: r.total, need: r.need, parts: [], status: s.art }); if (r.ok) clear(e, old.id, x => x.art === s.art); write(e); }
    if (old.status.some(x => x.once)) patch(old.id, u => ({ status: u.status.filter(x => !x.once) }));
    const s = get(); let i = s.order.indexOf(s.active), round = s.round;
    do { i++; if (i >= s.order.length) { i = 0; round++; } } while (dead(unit(s.order[i])!) || unit(s.order[i])!.hidden);
    if (round !== s.round) s.waves.forEach((w, k) => { if (w.round === round) callWave(k); });
    const id = s.order[i]; patch(id, x => ({ reaction: true, status: x.status.filter(q => q.art !== "feature:base:dodge") })); set(x => ({ active: id, round, turn: fresh(), things: x.things.filter(q => q.owner !== id || q.until > round) }));
    const u = unit(id)!;
    if (u.regen && u.hp > 0 && u.hp < u.max) { const e = entry(id, "spell:cure-wounds", "Регенерация"); const r = harm(e, id, [{ n: u.regen }], true); e.hits.push({ unit: id, parts: [{ n: Math.min(r.sum, u.max - u.hp) }], heal: true }); write(e); }
    for (const a of u.acts) if (a.recharge && !u.charged[a.id]) { const die = rollDie(6), ok = die >= a.recharge; show({ unit: id, kind: ok ? "icon" : "stamp", art: a.art, text: "Не готово · " + die, ok }, 1600); patch(id, x => ({ charged: { ...x.charged, [a.id]: ok } })); }
  } finally { set({ busy: false }); }
  await autoplay();
}
async function deathSave(id: string) {
  await ask({ unit: id, kind: "check", art: "die:D20", text: "Смерть" }, 2200); const u = unit(id)!, die = rollDie(20), ok = die >= 10, d = u.death ?? { ok: 0, bad: 0 }, e = entry(id, "die:D20", "Спасбросок от смерти"); show({ unit: id, kind: "save", die, ok, sum: die }, 2300); await wait(850);
  if (die === 20) { setDeath(e, id, undefined); clear(e, id, s => s.art === "condition:unconscious"); e.back.hp[id] = 1; patch(id, () => ({ hp: 1 })); show({ unit: id, kind: "stamp", text: "Очнулся", ok: true }, 1500); }
  else setDeath(e, id, { ok: d.ok + (ok ? 1 : 0), bad: Math.min(3, d.bad + (ok ? 0 : die === 1 ? 2 : 1)) });
  e.hits.push({ unit: id, mark: ok ? "ok" : "fail", die: [die], kept: die, total: die, need: 10, parts: [] }); write(e);
}
/** ГМ просит проверку у одного или нескольких героев. Каждый бросает у себя, сложность видит только ГМ. */
export function askCheck(skill: string, name: string, ids: string[], dc?: number) {
  const e = entry(undefined, "die:D20", name); if (dc) e.need = "Сл " + dc; e.secret = true; write(e);
  ids.forEach((id, i) => quiet((async () => { await ask({ unit: id, kind: "check", art: "die:D20", text: name }, 1500 + i * 900); const die = rollDie(20), total = die + (unit(id)!.skills?.[skill] ?? 0); show({ unit: id, kind: "save", die, ok: true, text: "raw", sum: total }, 2300); await wait(850); e.hits.push({ unit: id, mark: dc ? total >= dc ? "ok" : "fail" : undefined, die: [die], kept: die, total, need: dc, parts: [] }); e.hits.sort((a, b) => b.total! - a.total!); write(e); })()));
}
/** Подкрепление: по кнопке или само на своём раунде. Встаёт в очередь по своей инициативе. */
export function callWave(k: number) {
  const w = get().waves[k]; if (!w) return; const rolls: Record<string, number> = {}, units = structuredClone(w.units).map(u => ({ ...u, init: rolls[u.kind] ??= rollDie(20) + (u.scores ? Math.floor((u.scores[1] - 10) / 2) : 0) }));
  set(s => { const all = [...s.units, ...units], find = (id: string) => all.find(u => u.id === id)!; return { units: all, waves: s.waves.filter((_, i) => i !== k), order: [...s.order, ...units.map(u => u.id)].sort((a, b) => find(b).init - find(a).init) }; });
  for (const u of units) { const others = get().units.filter(x => x.id !== u.id && onMap(x)), f = get().field, n = u.span ?? 1; if (!others.some(x => overlaps(x, u))) continue; let best: Cell | null = null, far = Infinity; for (let x = 0; x + n <= f.cols; x++) for (let y = 0; y + n <= f.rows; y++) { const d = Math.hypot(x - u.p[0], y - u.p[1]); if (d < far && !others.some(o => overlaps(o, { ...u, p: [x, y] })) && !walled(f, mid(u), mid({ ...u, p: [x, y] }))) { far = d; best = [x, y]; } } if (best) { const p = best; patch(u.id, () => ({ p })); } }
  units.forEach(u => show({ unit: u.id, kind: "icon", art: "feature:base:opportunity-attack" }, 1200));
}
export const toggleDoor = (i: number) => set(s => ({ field: { ...s.field, walls: s.field.walls.map((w, j) => j === i ? { ...w, open: !w.open } : w) } }));
export const brushFog = (p: Cell, add: boolean) => set(s => { const k = key(p), has = s.field.fog.includes(k); return has === add ? s : { field: { ...s.field, fog: add ? [...s.field.fog, k] : s.field.fog.filter(x => x !== k) } }; });
// Ход игрока приходит с телефона. В макете он разыгрывается сам.
async function autoplay() {
  const u = current(), r = get().round, still = () => get().active === u.id && get().round === r; if (!u.hero) return;
  if (u.hp <= 0) { if (!stable(u) && !dead(u)) await deathSave(u.id); await wait(1500); if (still()) await advance(); return; }
  await wait(2300); if (!still() || get().busy) return; const me = unit(u.id)!;
  if (me.hp > 0 && !helpless(me)) { const a = me.acts[0], foes = get().units.filter(x => !x.hero && !x.hidden && !get().field.fog.includes(key(x.p)) && reachable(me, a, x)).sort((x, y) => x.hp - y.hp); if (foes[0]) await perform(me, a, [foes[0].id]); }
  // Игрок нажал «Конец хода» у себя на телефоне.
  await wait(1600); while (get().busy) await wait(300); if (still()) await advance();
}
// ── Движение по клеткам и удары вслед. PHB, «Атака по возможности» ──
const stuck = (u: Unit) => u.hp <= 0 || u.status.some(s => /paralyzed|grappled|restrained|stunned|unconscious|petrified/.test(s.art));
export const speedOf = (u: Unit) => stuck(u) ? 0 : u.speed * (1 + get().turn.dash);
const melee = (u: Unit) => u.melee ?? u.acts.find(a => a.hit != null && !a.ranged && !a.slot && a.eco === "action");
/** Может ли существо ударить вслед: есть реакция и оружие, оно видит цель и способно действовать. */
const alert = (h: Unit, u: Unit) => !!h.hero !== !!u.hero && h.hp > 0 && h.reaction && !h.hidden && !helpless(h) && !!melee(h) && !h.status.some(s => /blinded|incapacitated/.test(s.art)) && !u.status.some(s => s.art === "condition:invisible") && !(u.id === get().active && get().turn.calm);
export const threats = (u: Unit, a: Cell, b: Cell) => get().units.filter(h => alert(h, u) && gap(h, { ...u, p: a }) <= melee(h)!.reach && gap(h, { ...u, p: b }) > melee(h)!.reach && !walled(get().field, mid(h), mid({ ...u, p: a })));
const weight = (u: Unit, p: Cell, from: Cell) => { const f = get().field, was = cellsOf({ ...u, p: from }); return cellsOf({ ...u, p }).some((q, i) => f.rough.includes(key(q)) || steep(f, was[i], q)) ? 2 : 1; };
/** По телам не ходят: решение владельца. Герой на нуле хитов жив, свои через него пройти могут, встать на него нельзя. */
export const corpse = (u: Unit) => u.hp <= 0 && !u.hero;
/** Если тело закрыло проход, ГМ его убирает. */
export function clearBody(id: string) { const u = unit(id); if (!u || !corpse(u) || get().busy) return; const e = entry(undefined, "condition:unconscious", "Тело убрано"); e.back.body = { id, p: u.p }; e.hits.push({ unit: id, parts: [] }); patch(id, () => ({ p: OFF })); set({ picked: [] }); write(e); }
export function moveMap() {
  const u = current(), f = get().field, foes = get().units.filter(x => x.id !== u.id && onMap(x) && (corpse(x) || !!x.hero !== !!u.hero)), n = u.span ?? 1;
  return routes(u.p, Math.floor((speedOf(u) - get().turn.moved) / 5), p => p[0] + n > f.cols || p[1] + n > f.rows || foes.some(x => overlaps(x, { ...u, p })), (a, b) => threats(u, a, b).length,
    { cols: f.cols, rows: f.rows, weight: (p, from) => weight(u, p, from), barred: (a, b) => straddles(f, { ...u, p: b }) || cellsOf({ ...u, p: a }).some((q, i) => ledged(f, q, cellsOf({ ...u, p: b })[i])) || !!f.walls.length && cellsOf({ ...u, p: a }).some((q, i) => walled(f, [q[0] + .5, q[1] + .5], [cellsOf({ ...u, p: b })[i][0] + .5, cellsOf({ ...u, p: b })[i][1] + .5])) });
}
const taken = (p: Cell) => { const u = current(); return get().units.some(x => onMap(x) && x.id !== u.id && overlaps(x, { ...u, p })); };
export const canStop = (map: ReturnType<typeof moveMap>, p: Cell) => (map.get(key(p))?.steps ?? 0) > 0 && !taken(p);
/** Маршрут под курсором: клетки и те, кто ударит. Каждый бьёт один раз, реакция у него одна. */
export function preview(map: ReturnType<typeof moveMap>, p: Cell) {
  const u = current(), path = pathTo(map, p), seen = new Set<string>(), hits: { id: string; at: Cell }[] = []; let from = u.p;
  for (const b of path) { for (const h of threats(u, from, b)) if (!seen.has(h.id)) { seen.add(h.id); hits.push({ id: h.id, at: from }); } from = b; }
  return { path, hits };
}
export function walk(p: Cell) { if (get().busy) return; const map = moveMap(); if (canStop(map, p)) quiet(march(pathTo(map, p))); }
async function march(path: Cell[]) {
  set({ busy: true, picked: [] }); const id = get().active;
  try {
    for (const b of path) {
      for (const h of threats(unit(id)!, unit(id)!.p, b)) { await chase(h, id); if (stuck(unit(id)!) || unit(id)!.status.some(s => s.art === "condition:prone")) return; }
      const cost = 5 * weight(unit(id)!, b, unit(id)!.p); patch(id, () => ({ p: b })); set(s => ({ turn: { ...s.turn, moved: s.turn.moved + cost } })); await wait(140);
    }
  } finally { set({ busy: false }); }
}
async function chase(h: Unit, id: string) {
  const a = melee(h)!; if (h.ask && !await ask({ unit: h.id, kind: "reaction", art: a.art, text: chance(h, a, unit(id)!) + "%" }, 3200, false)) return;
  const e = entry(h.id, a.art, "Атака по возможности · " + a.name, h.id); e.chase = true; patch(h.id, () => ({ reaction: false })); show({ unit: h.id, kind: "icon", art: "feature:base:opportunity-attack" }, 1300); write(e);
  await strike(e, h, a, id); write(e); await wait(450);
}


// ── Быстрые правки выбранных фишек ──
export function pick(id: string, add: boolean) { set(s => ({ picked: add ? s.picked.includes(id) ? s.picked.filter(x => x !== id) : [...s.picked, id] : s.picked.length === 1 && s.picked[0] === id ? [] : [id], act: null, amount: "" })); }
export function apply(heal: boolean) {
  const s = get(), v = Number(s.amount); if (!v || !s.picked.length || s.busy) return;
  const e = entry(undefined, heal ? "damage:radiant" : "damage:" + s.type, heal ? "Лечение" : "Урон"), sums: [string, number][] = [];
  for (const id of s.picked) { const n = s.half && !heal ? Math.floor(v / 2) : v, r = harm(e, id, [{ n, type: heal ? undefined : s.type }], heal); e.hits.push({ unit: id, parts: heal ? [{ n: r.sum }] : r.real, heal }); if (!heal) sums.push([id, r.sum]); }
  write(e); set({ amount: "" }); if (sums.some(([id]) => unit(id)!.conc)) quiet((async () => { set({ busy: true }); try { for (const [id, n] of sums) await concentration(e, id, n); } finally { set({ busy: false }); } })());
}
export function toggleStatus(art: string) {
  const s = get(), all = s.picked.every(id => unit(id)!.status.some(x => x.art === art)), e = entry(undefined, art, CONDITIONS.find(c => "condition:" + c[0] === art)?.[1] ?? "");
  for (const id of s.picked) { if (all) clear(e, id, x => x.art === art); else mark(e, id, { art }); e.hits.push({ unit: id, parts: [], status: art, mark: all ? "ok" : undefined }); } write(e);
}
export function check(ability: Save) { const s = get(); if (s.busy) return; const e = entry(undefined, "die:D20", "Спасбросок " + RU[ability]); for (const id of s.picked) { const u = unit(id)!, die = rollDie(20), total = die + u.saves[ability]; show({ unit: id, kind: "save", die, ok: true, text: "raw" }, 1500); timers.push(window.setTimeout(() => show({ unit: id, kind: "stamp", text: String(total), ok: true }, 1500), 800)); e.hits.push({ unit: id, die: [die], total, parts: [] }); } write(e); }
export const flip = (key: "hidden" | "open" | "reaction" | "ask") => { const on = get().picked.every(id => unit(id)![key]); get().picked.forEach(id => patch(id, () => ({ [key]: !on }))); };
export const formula = (a: Act) => a.parts.map(p => ({ formula: formatDice(p.expr), type: p.type, kind: "damage" as const }));
