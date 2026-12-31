import { create } from "zustand";
import type { Character } from "../rules/character";
import { derive, abilityShort, type AttackInfo, type Sheet } from "../rules/derive";
import { actCards, spellEconomy, type ActCard } from "../rules/acts";
import { actArt, abilityList } from "../rules/abilityList";
import { requiresManual } from "../rules/manualActs";
import { aimed, attemptsLeft, finishTurn, quoteAttempt } from "../rules/attempt";
import { turnMut, turnOf } from "../rules/turn";
import { isStable, resolveDeathSave } from "../rules/combat";
import { activeEffects, effectTime, endSpellEffect } from "../rules/vitals";
import { catalogFor } from "../data/personal";
import { listedSpells, spellListKey, type ListedSpell } from "../rules/listedSpells";
import { computeSpell } from "../rules/spellcalc";
import { castOutcome } from "../rules/spellPlan";
import { castLocalSpell, type SpellDraft } from "../rules/spellAction";
import { actsFor } from "../data/personal";
import { useStore, type RollResult } from "../state/store";
import type { EffectPart, Fact, Price } from "../ui/library/model";
import { weaponEffects } from "../ui/library/Mechanics";
import { abilityEffects, abilityPrice } from "../ui/abilityModel";
import { abilityReason } from "../ui/abilityOffer";
import { applyCard } from "../ui/Acts";
import { rollCheck, rollDamage } from "../ui/roll";
import { criticalDice, parseDice, rollDie, rollExpr } from "../rules/dice";
import { spellOffer } from "../ui/tabs/BattleSpells";
import { spellMechanics } from "../ui/tabs/spellMechanics";
import { resolveSpell } from "../ui/tabs/spellRoll";
import { personalAttack, weaponArt, weaponBlock } from "../ui/tabs/useWeaponAttack";
import { key as cellKey, pathTo, routes } from "./path";
import { difficulty, learn, reveals, useKnown, type Part, type Way } from "../gm/known";
import { enemies } from "../gm/model";
import { badge, color, foes, heroes, start, type Foe, type Save } from "./heroes";

export type Cell = [number, number];
export type Kind = "enemy" | "ally" | "self" | "area" | "allies" | "foes" | "place";
export type Eco = "action" | "bonus" | "reaction";
export type Info = { spell: ListedSpell } | { act: ActCard } | { weapon: AttackInfo; thrown: boolean } | { item: string } | { hero: true };
export interface Tile {
  key: string; name: string; art: string; eco: Eco; kind: Kind; reach: number; r?: number; n?: number; square?: boolean;
  why: string | null; price?: Price; effects: readonly EffectPart[]; facts: Fact[]; mark?: string; info: Info;
  weapon?: { a: AttackInfo; thrown: boolean }; spell?: ReturnType<typeof spellOffer>; act?: ActCard; item?: string;
  /** Бьёт предмет на поле, а не герой. order — он уже стоит, и это приказ. */
  thing?: boolean; order?: Thing;
}
/** Предмет заклинания: без хитов и хода, клетку не занимает, целью не бывает. */
export interface Thing { id: string; name: string; art: string; color: string; p: Cell; slot: number }
/** Заклинание, которое осталось на местности. */
/** Кто бросает: стол, сам игрок, или игрок ещё и считает сам. Личная настройка каждого. */
export type Dice = "table" | "hand" | "self";
/** Что действует на героя. what — коротко, как это меняет броски. */
export interface Mine { key: string; art: string; name: string; from?: string; what: string; left: string; own?: boolean; bad?: boolean }
export interface Patch { art: string; name: string; at: Cell; r: number; square?: boolean; conc: boolean }
export interface Page { id: string; name: string; level?: number; left?: number; max?: number; res?: string; tiles: Tile[] }

export const dist = (a: Cell, b: Cell) => 5 * Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));

// Как выбирается цель. Остальное (дальность, цена, урон, причина отказа) считает движок листа.
const AIM: Record<string, [Kind, number?, boolean?]> = {
  fireball: ["area", 4], sleep: ["area", 4], web: ["area", 2, true], "flame-strike": ["area", 2], "misty-step": ["place"],
  "mage-armor": ["ally"], fly: ["ally"], invisibility: ["ally"], guidance: ["ally"], "cure-wounds": ["ally"], "healing-word": ["ally"],
  "shield-of-faith": ["ally"], sanctuary: ["ally"], "lesser-restoration": ["ally"], revivify: ["ally"], "death-ward": ["ally"],
  bless: ["allies", 3], aid: ["allies", 3], "mass-healing-word": ["allies", 6], "mass-cure-wounds": ["allies", 6], "beacon-of-hope": ["allies", 9], bane: ["foes", 3],
  "mage-hand": ["self"], light: ["self"], thaumaturgy: ["self"], "detect-magic": ["self"], "spirit-guardians": ["self"], "guardian-of-faith": ["place"],
};
// Короткая суть там, где движок не даёт числа. PHB, описания заклинаний.
const GIST: Record<string, string> = { bless: "+1к4", guidance: "+1к4", bane: "−1к4", "shield-of-faith": "+2 КД", aid: "+5 хитов", "beacon-of-hope": "макс. лечение" };
const feet = (range: string) => /касан/i.test(range) ? 5 : Number(range.match(/\d+/)?.[0] ?? 5);

function weaponTile(c: Character, sheet: Sheet, a: AttackInfo, thrown: boolean): Tile {
  const x = aimed(a, sheet, thrown), quote = quoteAttempt(turnOf(c), sheet, x);
  return {
    key: "w:" + a.uid + (thrown ? ":t" : ""), name: a.name, art: weaponArt(c, a), eco: "action", kind: "enemy",
    reach: thrown || !a.melee ? x.ranged?.normal ?? 20 : x.reach ?? 5, why: weaponBlock(c, a) ?? ("error" in quote ? quote.error : null),
    effects: weaponEffects(x), facts: [{ kind: "attack", bonus: x.toHit.value }], mark: thrown ? "↗" : undefined,
    weapon: { a, thrown }, info: { weapon: x, thrown },
  };
}
function spellTile(c: Character, sheet: Sheet, l: ListedSpell): Tile {
  const offer = spellOffer(c, sheet, l), r = computeSpell(l.spell, c, sheet, { classId: l.classId, slot: offer.slot });
  const { effects, detail } = spellMechanics(r, "row"), aim = AIM[l.spell.id] ?? ["enemy"], eco = offer.economy as Eco;
  const order = l.spell.id === "spiritual-weapon" ? useB.getState().things.find(x => x.art === "spell:spiritual-weapon") : undefined;
  if (order) { const power = computeSpell(l.spell, c, sheet, { classId: l.classId, slot: order.slot }), m = spellMechanics(power, "row");
    return { key: "s:" + spellListKey(l), name: l.spell.name, art: order.art, eco: "bonus", kind: "enemy", reach: 20, thing: true, order, mark: "20", why: turnOf(c).bonus ? "Бонусное действие потрачено" : null,
      price: { kind: "bonus", text: "" }, effects: m.effects, facts: m.detail.filter(f => typeof f === "object" && f.kind === "attack"), spell: offer, info: { spell: l } }; }
  const facts: Fact[] = detail.filter(f => typeof f === "object" && ["attack", "save", "armor", "speed"].includes(f.kind));
  if (r.save && !facts.some(f => typeof f === "object" && f.kind === "save")) facts.push({ kind: "save", ability: abilityShort(r.save.ability), dc: r.save.dc.value });
  if (GIST[l.spell.id]) facts.push(GIST[l.spell.id]);
  if (l.spell.conc) facts.push({ kind: "concentration", text: " " });
  return {
    key: "s:" + spellListKey(l), name: l.spell.name, art: "spell:" + l.spell.id, eco, kind: aim[0], r: aim[0] === "area" ? aim[1] : undefined,
    n: aim[0] === "area" ? undefined : aim[1], square: aim[2], reach: aim[0] === "self" ? 0 : l.spell.range === "На себя" ? 30 : feet(l.spell.range), why: offer.reason,
    price: { kind: "all", prices: [{ kind: eco, text: "" }, ...(l.spell.level ? [{ kind: "slot" as const, level: offer.slot, payment: offer.source }] : [])] },
    effects, facts, spell: offer, info: { spell: l }, thing: l.spell.id === "spiritual-weapon" || undefined,
  };
}
function actTile(c: Character, sheet: Sheet, k: ActCard): Tile {
  const punch = k.key === "flurry-of-blows" || k.key === "martial-arts", id = k.key.replace("base:", "");
  const kind: Kind = punch || id === "grapple" || id === "shove" ? "enemy" : id === "help" ? "ally" : "self";
  const price = abilityPrice(k, c, sheet);
  return {
    key: "a:" + k.id, name: k.name, art: actArt(k, c, sheet), eco: k.economy as Eco, kind, reach: 5, why: abilityReason(k, c, sheet) ?? (id === "hide" && !inBush() ? "Негде спрятаться. Встань в куст" : id === "hide" && useB.getState().hidden ? "Ты уже спрятался" : null),
    price: { kind: "all", prices: [{ kind: k.economy as Eco, text: "" }, ...(price ? [price] : [])] }, effects: abilityEffects(k, sheet),
    facts: k.save ? [{ kind: "save", ability: abilityShort(k.save.ability), dc: k.save.dc }] : [], act: k, info: { act: k },
  };
}

const MAIN: Record<string, string> = { mira: "s:wizard:fire-bolt:", lev: "w:psy", nor: "s:cleric:sacred-flame:" };
export function pagesOf(c: Character, sheet: Sheet) {
  const cards = actCards(c, sheet, actsFor(c)), known = listedSpells(c, sheet).filter(l => !l.ritualOnly && (!l.spell.level || l.prepared || l.always));
  const tiles = known.filter(l => ["action", "bonus"].includes(spellEconomy(l.spell.cast).economy)).map(l => spellTile(c, sheet, l));
  const level = (t: Tile) => t.spell!.access.spell.level;
  const base = abilityBase(c, sheet), special = cards.filter(k => !k.on && !k.key.startsWith("base:") && ["action", "bonus"].includes(k.economy) &&
    (k.key === "martial-arts" || k.cost && "res" in k.cost && ["ki", "channel-divinity"].includes(k.cost.res)));
  const attacks = sheet.attacks.flatMap(a => a.melee && a.ranged ? [weaponTile(c, sheet, a, false), weaponTile(c, sheet, a, true)] : [weaponTile(c, sheet, a, false)]);
  const fight = [...attacks, ...tiles.filter(t => !level(t))];
  const main = fight.find(t => t.key === MAIN[c.id]) ?? fight[0];
  const pick = (ids: string[]) => ids.flatMap(id => base.filter(k => k.key === "base:" + id)).map(k => actTile(c, sheet, k));
  const pages: Page[] = [{ id: "atk", name: "Атаки", tiles: [...fight.filter(t => t !== main && !(c.id !== "lev" && t.key === "w:unarmed")), ...pick(["grapple", "shove"])].slice(0, 8) }];
  pages.push({ id: "com", name: "Общие", tiles: pick(["dash", "disengage", "dodge", "help", "hide", "ready", "search", "use-object"]) });
  sheet.slots.forEach((max, i) => { const own = tiles.filter(t => level(t) === i + 1);
    if (max && own.length) pages.push({ id: String(i + 1), name: "Заклинания " + (i + 1) + " круга", level: i + 1, max, left: max - (c.slotsUsed[i] ?? 0), tiles: own }); });
  const res = sheet.resources.find(r => ["ki", "channel-divinity"].includes(r.id));
  if (res && special.length) pages.push({ id: "res", name: res.name, res: res.id, max: res.max, left: res.max - res.used, tiles: special.map(k => actTile(c, sheet, k)) });
  const potion = c.inventory.find(i => i.uid === "potion");
  if (potion?.qty) pages.push({ id: "bag", name: "Вещи", tiles: [{ key: "i:potion", name: "Зелье лечения", art: "item:potion-of-healing", eco: "action", kind: "ally", reach: 5,
    why: turnOf(c).action ? "Действие потрачено" : null, price: { kind: "action", text: "" }, effects: [{ kind: "heal", formula: "2к4 + 2" }], facts: [], mark: String(potion.qty), item: "potion", info: { item: "potion" } }] });
  const react: Tile[] = [
    ...known.filter(l => spellEconomy(l.spell.cast).economy === "reaction").map(l => spellTile(c, sheet, l)),
    ...cards.filter(k => k.economy === "reaction" && !k.key.startsWith("base:") && !k.id.endsWith("#1")).map(k => actTile(c, sheet, k)),
    ...base.filter(k => k.key === "base:opportunity-attack").map(k => actTile(c, sheet, k)),
  ].slice(0, 5);
  // Игрок может сделать главным любое своё действие. Прежнее встаёт на освободившееся место, остальные не сдвигаются.
  const own = useB.getState().main[c.id], chosen = own && pages.flatMap(p => p.tiles).find(t => t.key === own); let big = main;
  if (chosen) { big = chosen; const i = pages[0].tiles.indexOf(chosen); if (i >= 0) pages[0].tiles[i] = main; else pages[0].tiles.push(main); }
  return { pages, main: big, react, all: [big, ...pages.flatMap(p => p.tiles), ...react], attacks: { left: attemptsLeft(turnOf(c), sheet.attacksPerAction), max: sheet.attacksPerAction } };
}
const abilityBase = (c: Character, sheet: Sheet) => abilityList(c, sheet, actCards(c, sheet, actsFor(c))).flatMap(r => r.cards).concat(actCards(c, sheet, actsFor(c)))
  .filter((k, i, all) => k.key.startsWith("base:") && all.findIndex(x => x.id === k.id) === i);

// ── Состояние поля ──
export interface Unit { id: string; name: string; color: string; p: Cell; foe?: Foe; art?: string; hp: number; max: number; status: string[] }
export interface Fx { id: number; unit: string; kind: "save" | "stamp" | "number" | "icon" | "dice"; sum?: number; need?: number; faces?: { d: number; v: number; type?: string }[]; text?: string; art?: string; tone?: string; ok?: boolean; die?: number; delay?: number }
export interface Flow { step: "attack" | "damage" | "saves" | "save" | "reduce" | "init" | "study" | "death" | "aid" | "check" | "hide"; targets: string[]; half?: boolean; success?: string[]; status?: string; heal?: boolean; effects?: { id: string; art: string; save?: { ability: string; dc: number } }[] }
interface Battle {
  hero: string; moment: string; page: string; more: number; sel: string | null; tgt: string | null; at: Cell | null; sculpt: boolean; units: Unit[]; moved: number; dash: number;
  fx: Fx[]; flow: Flow | null; landed: boolean; picked: string[]; info: Info | null; toast: string; route: null | { path: Cell[]; hits: { id: string; at: Cell }[] }; marching: boolean; used: string[]; calm: boolean; auto: Record<string, boolean>; main: Record<string, string>; held: string | null; zone: string[]; order: { id: string; init: number }[]; ask: null | { kind: "hit" | "save" | "chase"; from: string; total: number; damage: number; ready: boolean }; aura: boolean; things: Thing[]; patches: Patch[]; dice: Record<string, Dice>; study: string | null; gained: Part[] | null; mood: Record<string, string>; asked: string | null; skills: boolean; hint: boolean; hidden: boolean; reward: boolean; mine: Mine[]; round: number; run: number;
  shake: string | null;
}
export const useB = create<Battle>(() => ({ dice: { mira: "table", lev: "table", nor: "table" }, auto: { mira: false, lev: true, nor: true }, main: {}, held: null, hero: "mira", moment: "turn", page: "atk", more: 0, sel: null, tgt: null, at: null, sculpt: true, units: [], moved: 0, dash: 0, fx: [], flow: null,
  landed: false, picked: [], info: null, toast: "", ask: null, zone: [], order: [], route: null, marching: false, used: [], calm: false, aura: false, things: [], patches: [], study: null, gained: null, mood: {}, asked: null, skills: false, hint: false, hidden: false, reward: true, mine: [], round: 1, run: 0, shake: null }));
const get = useB.getState, set = useB.setState;
export const STABLE = "system:stable";
/** Где можно спрятаться. В столе такие клетки красит ГМ. */
export const BUSH: Cell[] = [[3, 3], [2, 5], [9, 2], [9, 7], [12, 1]];
export const inBush = () => { const u = get().units.find(x => x.id === get().hero); return !!u && BUSH.some(b => b[0] === u.p[0] && b[1] === u.p[1]); };
function reveal(text: string) { set({ hidden: false }); useStore.setState({ rollMode: "normal" }); say(text); }
export const char = () => useStore.getState().chars[get().hero];
export const unit = (id: string) => get().units.find(u => u.id === id);
const me = () => unit(get().hero)!;

let timers: number[] = [], fxId = 0, toastTimer = 0;
const later = (ms: number, f: () => void) => { timers.push(window.setTimeout(f, ms)); };
export function say(toast: string) { clearTimeout(toastTimer); set({ toast }); toastTimer = window.setTimeout(() => set({ toast: "" }), 2200); }
useStore.subscribe((s, old) => { if (s.notice && s.notice !== old.notice && !s.notice.action) say(s.notice.text); });
function show(fx: Omit<Fx, "id">, ms = 2100) { const id = ++fxId; set(s => ({ fx: [...s.fx, { ...fx, id }] })); later(ms, () => set(s => ({ fx: s.fx.filter(f => f.id !== id) }))); }
const patch = (id: string, f: (u: Unit) => Partial<Unit>) => set(s => ({ units: s.units.map(u => u.id === id ? { ...u, ...f(u) } : u) }));
const status = (id: string, art: string) => patch(id, u => ({ status: [...new Set([...u.status, art])] }));

export function reset(hero = get().hero, moment = "turn") {
  timers.forEach(clearTimeout); useStore.setState({ rollMode: "normal" });
  const stands = moment === "weapon"; if (stands) { hero = "nor"; moment = "turn"; }
  timers.forEach(clearTimeout); timers = []; after = null;
  const chars = structuredClone(heroes); useKnown.setState({ by: {} });
  if (!["turn", "hit", "effects", "ally", "free", "down"].includes(moment)) for (const c of Object.values(chars)) finishTurn(turnMut(c));
  useStore.setState({ chars, currentId: hero, lastRoll: null, notice: null, physicalDice: get().dice[hero] !== "table", animateDice: true, physicalPrompt: null });
  const units: Unit[] = [...Object.values(chars).map(c => ({ id: c.id, name: c.name, color: color[c.id], art: badge[c.id], p: start[c.id], hp: c.hp.current, max: derive(c).hpMax.value, status: [] as string[] })),
    ...foes().map(f => ({ id: f.id, name: f.name, color: f.color, p: f.p, foe: f, hp: f.hp, max: f.hp, status: [] as string[] }))];
  set(s => ({ hero, moment, page: "atk", more: 0, sel: null, tgt: null, at: null, sculpt: true, units, moved: 0, dash: 0, fx: [], flow: null, landed: false, picked: [], info: null, toast: "", ask: null, zone: [], order: [], route: null, marching: false, used: [], calm: false, aura: false, things: [], patches: [], study: null, gained: null, mood: {}, asked: null, skills: false, hint: false, hidden: false, reward: true, mine: [], round: 1, run: s.run + 1, shake: null }));
  if (stands) set({ page: "2", things: [{ id: "t0", name: "Божественное оружие", art: "spell:spiritual-weapon", color: color.nor, p: [9, 3], slot: 2 }] });
  if (moment === "hurt") later(350, incoming);
  scenes(moment);
  if (moment === "save") later(350, () => { show({ unit: "Ф", kind: "icon", art: "spell:hold-person" }); later(700, () => set({ ask: { kind: "save", from: "Ф", total: 11, damage: 0, ready: true } })); });
  if (moment === "before") before();
  if (moment === "flee") later(700, () => void flee());
  if (moment === "hit") later(200, () => { select(plan().main.key); set({ tgt: hero === "mira" ? "Ф" : "В" }); force = 15; go(); });
}
export const plan = () => { const c = char(); return pagesOf(c, derive(c)); };
/** Куда может встать предмет: наложение считает от героя, приказ — от самого предмета. */
export const lands = (t: Tile, p: Cell) => p[0] >= 0 && p[1] >= 0 && p[0] < 16 && p[1] < 9 && dist(t.order?.p ?? me().p, p) <= t.reach && !get().units.some(u => u.hp > 0 && u.p[0] === p[0] && u.p[1] === p[1]);
/** Место вплотную к цели, ближайшее к предмету или к герою. */
export function berth(t: Tile, to: Unit): Cell | null {
  const from = t.order?.p ?? me().p, far = (p: Cell) => Math.hypot(p[0] - from[0], p[1] - from[1]), l: Cell[] = [];
  for (let x = to.p[0] - 1; x <= to.p[0] + 1; x++) for (let y = to.p[1] - 1; y <= to.p[1] + 1; y++) if (lands(t, [x, y])) l.push([x, y]); return l.sort((a, b) => far(a) - far(b))[0] ?? null;
}
export const within = (t: Tile, u: Unit) => t.thing ? !!berth(t, u) : dist(me().p, u.p) <= t.reach;
/** Лечение и помощь действуют и на лежащего союзника. */
const alive = (t: Tile, u: Unit) => u.hp > 0 || !u.foe && u.p[0] >= 0 && (t.effects[0]?.kind === "heal" || t.act?.key === "base:help");
export const near = (t: Tile) => {
  const s = get(), a = me().p, list = s.units.filter(u => (t.kind === "enemy" || t.kind === "foes") === !!u.foe && alive(t, u) && within(t, u));
  // Помогают другому, и сначала тому, кто лежит.
  if (t.act?.key === "base:help") return list.filter(u => u.id !== s.hero).sort((x, y) => Number(x.hp > 0) - Number(y.hp > 0) || dist(a, x.p) - dist(a, y.p));
  return t.kind === "ally" && t.effects[0]?.kind === "heal" ? list.sort((x, y) => x.hp / x.max - y.hp / y.max) : list.sort((x, y) => dist(a, x.p) - dist(a, y.p) || (t.kind === "ally" ? 0 : 0));
};
export const inside = (t: Tile, p: Cell, at: Cell) => t.square ? p[0] >= at[0] - t.r! && p[0] < at[0] + t.r! && p[1] >= at[1] - t.r! && p[1] < at[1] + t.r!
  : Math.hypot(p[0] - at[0], p[1] - at[1]) <= t.r!;
export function targets(t: Tile): Unit[] {
  const s = get();
  if (t.kind === "area") return s.at ? s.units.filter(u => u.hp > 0 && inside(t, u.p, s.at!)) : [];
  if (t.kind === "allies" || t.kind === "foes") return near(t).slice(0, t.n);
  if (t.kind === "self") return [me()];
  return s.units.filter(u => u.id === s.tgt);
}
export const spared = (t: Tile) => get().sculpt && t.spell?.access.spell.id === "fireball" ? targets(t).filter(u => !u.foe && u.id !== get().hero).map(u => u.id) : [];

export function select(key: string) {
  const t = plan().all.find(x => x.key === key);
  if (!t || get().flow || get().marching) return false;
  set({ route: null });
  if (t.why) { say(t.why); if (t.act?.key === "base:hide") { set({ hint: true }); later(2600, () => set({ hint: false })); } set({ shake: key }); window.setTimeout(() => set({ shake: null }), 400); return false; }
  const list = near(t);
  set({ sel: key, tgt: t.kind === "enemy" || t.kind === "ally" ? list[0]?.id ?? null : null, at: t.thing && list[0] ? berth(t, list[0]) : null });
  if (t.kind === "area") {
    // Лучшая точка для начала: больше врагов, меньше незащищённых своих.
    let best: Cell | null = null, top = 0;
    for (let x = 0; x < 16; x++) for (let y = 0; y < 9; y++) { const p: Cell = [x, y]; if (dist(me().p, p) > t.reach) continue;
      const v = get().units.filter(u => u.hp > 0 && inside(t, u.p, p)).reduce((n, u) => n + (u.foe ? 10 : -6), 0) - Math.hypot(x - 11, y - 4) * .1; if (v > top) { top = v; best = p; } }
    set({ at: best ?? list[0]?.p ?? me().p });
  }
  if (t.kind === "place") set({ at: null });
  return true;
}
export const ready = (t: Tile) => t.thing ? !!get().at : t.kind === "area" || t.kind === "place" ? !!get().at : t.kind === "allies" || t.kind === "foes" || t.kind === "self" ? targets(t).length > 0 : !!get().tgt;
export function point(p: Cell, quiet = false) {
  if (get().moment === "before") return stand(p);
  const s = get(), t = s.sel ? plan().all.find(x => x.key === s.sel) : undefined;
  if (p[0] < 0 || p[1] < 0 || p[0] > 15 || p[1] > 8 || s.flow) return;
  if (!t) { const f = at(p); if (f?.foe && !quiet) { examine(f.id); return; } if (s.moment === "turn" || s.moment === "free") walk(p); return; }
  if (t.kind === "area" || t.kind === "place") { if (dist(me().p, p) <= t.reach && (t.kind === "area" || !s.units.some(u => u.p[0] === p[0] && u.p[1] === p[1]))) set({ at: p }); return; }
  if (t.kind !== "enemy" && t.kind !== "ally") return;
  const o = s.units.filter(u => alive(t, u) && (t.kind === "enemy") === !!u.foe).find(u => Math.hypot(u.p[0] - p[0], u.p[1] - p[1]) < (quiet ? 1.3 : 1));
  if (!o) { if (t.thing && lands(t, p)) { const by = s.units.filter(u => u.foe && u.hp > 0 && dist(u.p, p) <= 5); set({ at: p, tgt: (by.find(u => u.id === s.tgt) ?? by[0])?.id ?? null }); } return; }
  if (within(t, o)) set({ tgt: o.id, at: t.thing ? s.at && dist(s.at, o.p) <= 5 ? s.at : berth(t, o) : s.at }); else if (!quiet) say("Далеко, " + dist(me().p, o.p) + " фт");
}
export const speed = () => get().moment === "free" ? 500 : derive(char()).speed.value * (1 + get().dash);
// ── Движение по клеткам и удары вслед. PHB, «Атака по возможности» ──
const helpless = (u: Unit) => u.status.some(s => /paralyzed|stunned|unconscious|petrified|incapacitated|blinded/.test(s));
export const threats = (a: Cell, b: Cell) => get().units.filter(u => u.foe && u.hp > 0 && !get().calm && !get().used.includes(u.id) && !helpless(u) && dist(u.p, a) <= 5 && dist(u.p, b) > 5);
const at = (p: Cell) => get().units.find(u => u.hp > 0 && u.p[0] === p[0] && u.p[1] === p[1]);
/** По телам не ходят. */
const body = (p: Cell) => get().units.find(u => u.foe && u.hp <= 0 && u.p[0] === p[0] && u.p[1] === p[1]);
export const moveMap = () => routes(me().p, Math.floor((speed() - get().moved) / 5), p => !!body(p) || !!at(p)?.foe, (a, b) => threats(a, b).length);
export const canStop = (map: ReturnType<typeof moveMap>, p: Cell) => (map.get(cellKey(p))?.steps ?? 0) > 0 && !get().units.some(u => u.id !== get().hero && u.p[0] === p[0] && u.p[1] === p[1]);
/** Безопасный путь идёт сразу. Если по дороге ударят, сначала видно кто, и нужно подтвердить. */
function walk(p: Cell) {
  if (get().marching) return; const map = moveMap(); if (!canStop(map, p)) return set({ route: null });
  const path = pathTo(map, p), hits: { id: string; at: Cell }[] = []; let from = me().p;
  for (const b of path) { for (const h of threats(from, b)) if (!hits.some(x => x.id === h.id)) hits.push({ id: h.id, at: from }); from = b; }
  if (hits.length) set({ route: { path, hits } }); else void march(path);
}
export const goRoute = () => { const r = get().route; if (r) void march(r.path); };
const sleep = (ms: number) => new Promise<void>(ok => later(ms, ok));
async function march(path: Cell[]) {
  set({ route: null, marching: true });
  for (const b of path) { for (const h of threats(me().p, b)) { await foeStrike(h); if (me().hp <= 0) return set({ marching: false }); } patch(get().hero, () => ({ p: b })); set(s => ({ moved: s.moved + 5 })); await sleep(150); }
  set({ marching: false }); if (get().moment === "free") set({ moved: 0 }); if (get().hidden && !inBush()) reveal("Тебя видно");
}
async function foeStrike(h: Unit) {
  const [hit, dice, type] = h.foe!.strike, die = rollDie(20), ok = die === 20 || die !== 1 && die + hit >= derive(char()).ac.value, id = get().hero;
  set(s => ({ used: [...s.used, h.id] })); show({ unit: h.id, kind: "icon", art: "feature:base:opportunity-attack" }, 1100); show({ unit: h.id, kind: "save", die, ok: true, text: "attack" }, 1700); await sleep(900);
  show({ unit: id, kind: "stamp", text: die === 20 ? "Крит" : ok ? "Попал" : "Мимо", ok: !ok }, 1200); if (!ok) return sleep(500);
  hurtUnit(id, [{ n: rollExpr(criticalDice(parseDice(dice), die === 20)).total, type }]); await sleep(700);
}
// Враг уходит мимо героя. Герой бьёт вслед сам или, если так выбрал игрок, стол спрашивает.
let after: (() => void) | null = null, reply: ((yes: boolean) => void) | null = null;
export const chaser = () => derive(char()).attacks.find(a => a.melee && a.uid !== "unarmed")!;
async function flee() {
  const h = get().hero, [from, to] = ({ mira: [[4, 4], [7, 2]], lev: [[9, 3], [6, 1]], nor: [[7, 6], [4, 8]] } as Record<string, [Cell, Cell]>)[h]; let done = false;
  patch("к", () => ({ p: from })); await sleep(900);
  for (const b of pathTo(routes(from, 8, p => { const u = at(p); return !!body(p) || !!u && !u.foe; }, () => 0), to)) {
    const w = unit("к")!; if (w.hp <= 0) break;
    if (!done && dist(me().p, w.p) <= 5 && dist(me().p, b) > 5) {
      done = true; const yes = get().auto[h] || await new Promise<boolean>(ok => { reply = ok; set({ ask: { kind: "chase", from: "к", total: 0, damage: 0, ready: true } }); });
      if (yes) { await new Promise<void>(ok => { after = ok; const c = char(); show({ unit: h, kind: "icon", art: "feature:base:opportunity-attack" }, 1200); set({ flow: { step: "attack", targets: ["к"] }, landed: false, picked: [] }); personalAttack(c, derive(c)).shoot(chaser(), "opportunity"); if (!rolling()) { after = null; set({ flow: null }); ok(); } }); }
      if (unit("к")!.hp <= 0) break;
    }
    patch("к", () => ({ p: b })); await sleep(190);
  }
  await sleep(700); if (get().moment === "flee") set({ moment: "other" });
}

// ── Применение: платит и бросает код листа, поле только показывает исход ──
let force = 0;
/** Бросок уже есть либо игрок сейчас вводит кости. */
const rolling = () => !!useStore.getState().lastRoll || !!useStore.getState().physicalPrompt;
export function chooseDice(d: Dice) { const h = get().hero; set(s => ({ dice: { ...s.dice, [h]: d } })); useStore.setState({ physicalDice: d !== "table" }); }
// Для просмотра попадания из переключателя грань к20 задана, остальные броски случайны.
function applyForce() {
  const r = useStore.getState().physicalPrompt ? null : useStore.getState().lastRoll, v = force; force = 0;
  if (!v || !r?.face) return;
  useStore.setState({ lastRoll: { ...r, faces: [{ d: 20, v }], face: v, total: r.total - r.face + v, crit: false, fumble: false, parts: [{ ...r.parts[0], value: v }, ...r.parts.slice(1)] } });
}
const hurtUnit = (id: string, parts: { n: number; type?: string }[], heal = false) => {
  parts.forEach((x, i) => show({ unit: id, kind: "number", text: (heal ? "+" : "") + x.n, tone: heal ? "healing" : x.type, delay: i * 170 }, 2400 + i * 170));
  const sum = parts.reduce((a, x) => a + x.n, 0);
  const lay = unit(id)!.hp <= 0; patch(id, u => ({ hp: Math.max(0, Math.min(u.max, u.hp + (heal ? sum : -sum))) })); if (lay && heal && sum) { patch(id, u => ({ status: u.status.filter(x => x !== STABLE) })); later(500, () => show({ unit: id, kind: "stamp", text: "Встал", ok: true }, 1500)); }
  if (id === get().hero) useStore.getState().update(id, x => { x.hp.current = unit(id)!.hp; });
};
export function go() {
  const s = get(), t = plan().all.find(x => x.key === s.sel);
  if (!t || !ready(t)) return;
  const list = targets(t), c = char(), sheet = derive(c), safe = spared(t), ids = list.map(u => u.id), at = s.at;
  set({ sel: null, picked: [], landed: false });
  if (t.weapon) return strike(t.weapon.a, t.weapon.thrown, ids);
  if (t.item) {
    useStore.getState().update(c.id, x => { turnMut(x).action = t.name; x.inventory.find(i => i.uid === "potion")!.qty--; });
    set({ flow: { step: "damage", targets: ids, heal: true } });
    rollDamage(t.name, parseDice("2d4+2"), { art: t.art, effectKind: "heal" }); return;
  }
  if (t.act) {
    const k = t.act;
    if (requiresManual(k.id)) useStore.getState().update(c.id, x => { if (k.economy === "action" || k.economy === "bonus") turnMut(x)[k.economy] = k.name; if (k.cost && "res" in k.cost) x.used[k.cost.res] = (x.used[k.cost.res] ?? 0) + k.cost.n; });
    else applyCard(c, sheet, k, undefined, { quiet: true, insteadOfRoll: () => {} });
    if (k.key === "base:dash" || k.key === "step-of-the-wind") set(x => ({ dash: x.dash + 1 }));
    if (k.key === "base:disengage") set({ calm: true });
    if (t.kind === "enemy" && (k.key === "flurry-of-blows" || k.key === "martial-arts")) return punch(ids);
    if (k.key === "base:hide") return skillCheck("stealth", "hide", [c.id]);
    if (k.key === "base:help" && unit(ids[0])!.hp <= 0) return skillCheck("medicine", "aid", ids);
    ids.forEach(id => { show({ unit: id, kind: "icon", art: t.art }); if (["base:dodge", "patient-defense"].includes(k.key)) status(id, t.art); });
    return;
  }
  const o = t.spell!, l = o.access, d: SpellDraft = { spellId: l.spell.id, classId: l.classId, access: spellListKey(l), source: l.spell.level ? o.source?.id ?? "" : "", special: o.special, slot: o.slot,
    target: ids.includes(c.id) && list.length === 1 ? "self" : "other", targets: list.map(u => u.name), sculpt: safe.map(id => unit(id)!.name), confirmed: true };
  if (t.order) { const own = t.order; useStore.getState().update(c.id, x => { turnMut(x).bonus = t.name; }); return conjure(t, at!, ids, () => { resolveSpell(char(), { ...d, slot: own.slot }); applyForce(); }); }
  let error: string | null = null;
  useStore.getState().update(c.id, x => { error = castLocalSpell(x, d); }, t.name);
  if (error) return say(error);
  if (l.spell.conc) set(x => ({ patches: x.patches.filter(q => !q.conc), aura: false }));
  if (t.thing && at) return conjure(t, at, ids, () => { resolveSpell(char(), d); applyForce(); });
  if (l.spell.id === "web" && at) return set(x => ({ patches: [...x.patches, { art: t.art, name: t.name, at, r: t.r!, square: true, conc: true }] }));
  if (l.spell.id === "guardian-of-faith" && at) return set(x => ({ things: [...x.things.filter(q => q.art !== t.art), { id: "g" + ++fxId, name: t.name, art: t.art, color: color[c.id], p: at, slot: o.slot }] }));
  if (t.kind === "place" && at) { show({ unit: c.id, kind: "icon", art: t.art }); patch(c.id, () => ({ p: at })); return; }
  const r = computeSpell(l.spell, char(), sheet, d), out = castOutcome(r);
  if (l.spell.id === "spirit-guardians") set({ aura: true });
  const spend = () => { resolveSpell(char(), d); applyForce(); };
  if (out === "attack") { set({ flow: { step: "attack", targets: ids } }); return spend(); }
  const half = r.save?.success === "half", heal = r.effects[0]?.kind === "heal";
  const done = (success: string[]) => {
    if (out === "roll") { set({ flow: { step: "damage", targets: ids.filter(id => !safe.includes(id)), half, success, heal, status: l.spell.id === "sleep" ? "sleep" : undefined }, landed: false }); spend(); }
    else { ids.filter(id => !success.includes(id)).forEach(id => { show({ unit: id, kind: "icon", art: t.art }); if (l.spell.level || l.spell.conc) status(id, l.spell.id === "hold-person" ? "condition:paralyzed" : t.art); }); set({ flow: null }); }
  };
  if (!r.save || t.kind === "self" || t.kind === "ally") return done([]);
  // Спасброски целей: кость над каждой фишкой, затем отметка исхода.
  const ability = r.save.ability as Save, dc = r.save.dc.value, ok: string[] = [];
  set({ flow: { step: "saves", targets: ids } });
  ids.forEach((id, i) => {
    if (safe.includes(id)) { show({ unit: id, kind: "icon", art: "feature:sculpt-spells" }, 1600); return; }
    const u = unit(id)!, bonus = u.foe ? u.foe.saves[ability] : derive(useStore.getState().chars[id]).saves[ability].calc.value, die = rollDie(20), pass = die + bonus >= dc;
    if (pass) ok.push(id);
    show({ unit: id, kind: "save", die, sum: die + bonus, need: dc, ok: pass, delay: i * 90 }, out === "roll" ? 3300 : 1900);
  });
  later(1900, () => done(ok));
}
/** Сначала на поле видно предмет, затем бросок атаки. Без врага рядом он просто встаёт. */
function conjure(t: Tile, p: Cell, ids: string[], roll: () => void) {
  const own = t.order; set(s => ({ things: own ? s.things.map(x => x.id === own.id ? { ...x, p } : x) : [...s.things.filter(x => x.art !== t.art), { id: "t" + ++fxId, name: t.name, art: t.art, color: color[s.hero], p, slot: t.spell!.slot }] }));
  if (!ids.length) return; set({ flow: { step: "attack", targets: ids } }); later(650, roll);
}
function strike(a: AttackInfo, thrown: boolean, ids: string[]) {
  const c = char(); set({ flow: { step: "attack", targets: ids } });
  personalAttack(c, derive(c)).shoot(a, "attack", thrown); applyForce();
  if (!rolling()) set({ flow: null });
}
function punch(ids: string[]) { const c = char(), a = derive(c).attacks.find(x => x.uid === "unarmed"); if (a) strike(a, false, ids); }

const close = () => { useStore.getState().clearRoll(); set({ flow: null, landed: false, picked: [] });
  // Второй удар «Шквала» идёт по той же цели, пока есть удары серии.
  const c = char(), left = turnOf(c).pool?.left, s = get(), to = lastTarget && unit(lastTarget);
  if (left && s.moment !== "hurt" && to && to.hp > 0) later(350, () => { set({ picked: [] }); punch([to.id]); });
  else if (s.moment === "hit") set({ moment: "turn" });
  const next = after; after = null; if (next) later(250, next); };
let lastTarget = "";
export const riders = (r: RollResult) => (r.riders ?? []).filter(x => !x.disabled && (!x.critOnly || r.crit));
export function landed(r: RollResult) {
  const s = get(), f = s.flow; if (!f || s.landed) return; set({ landed: true });
  if (f.step === "attack") {
    if (get().hidden) reveal("Удар выдал тебя");
    const u = unit(f.targets[0])!; lastTarget = u.id;
    const hit = r.crit || !r.fumble && r.total >= u.foe!.ac;
    show({ unit: u.id, kind: "stamp", text: r.crit ? "Крит" : hit ? "Попал" : "Мимо", ok: hit }, 1300);
    if (!hit) later(1100, () => { r.onMiss?.(); close(); }); else if (!riders(r).length) later(900, () => confirmHit());
  } else if (f.step === "damage") {
    const parts = r.groups?.map(g => ({ n: g.total, type: g.type })) ?? [{ n: r.total, type: r.damageType }];
    if (f.status === "sleep") { let pool = r.total; for (const u of f.targets.map(id => unit(id)!).sort((a, b) => a.hp - b.hp)) { if (u.hp > pool) break; pool -= u.hp; show({ unit: u.id, kind: "icon", art: "spell:sleep" }); status(u.id, "condition:unconscious"); } }
    else f.targets.forEach(id => { const ok = f.success?.includes(id); if (ok && !f.half) return; hurtUnit(id, ok ? parts.map(p => ({ ...p, n: Math.floor(p.n / 2) })) : parts, f.heal); });
    const more = f.effects?.length && unit(f.targets[0])!.hp > 0;
    if (more) later(1300, () => afterHit(f.targets[0], f.effects!));
    later(more ? 4300 : 1900, () => { r.next ? r.next.run() : close(); });
  } else if (f.step === "death") {
    useStore.getState().update(s.hero, x => { resolveDeathSave(x, r.face ?? 10, r.total); }); const c = char(), d = c.deathSaves; if (c.hp.current > 0) patch(s.hero, () => ({ hp: c.hp.current }));
    show({ unit: s.hero, kind: "stamp", text: c.hp.current > 0 ? "Очнулся" : r.face === 1 ? "Два провала" : r.total >= 10 ? "Успех" : "Провал", ok: r.total >= 10 }, 1700);
    later(1900, () => { close(); if (c.hp.current > 0) { useStore.getState().update(s.hero, x => { x.turn = {}; }); set({ moment: "turn" }); return; } if (d.fail < 3 && !isStable(c)) { set({ moment: "wait" }); later(2600, () => set(x => x.moment === "wait" ? { moment: "down", round: x.round + 1 } : {})); } });
  } else if (f.step === "aid") { const ok = r.total >= 10; show({ unit: f.targets[0], kind: "stamp", text: ok ? "Стабилен" : "Не вышло", ok }, 1700); if (ok) status(f.targets[0], STABLE); later(1700, close);
  } else if (f.step === "check") { later(1900, () => { close(); say(s.asked ? "ГМ увидел результат" : "Результат у ГМа"); set({ asked: null }); });
  } else if (f.step === "hide") { const seen = Math.max(...foes().filter(x => unit(x.id)!.hp > 0).map(x => x.eye)), ok = r.total >= seen; show({ unit: s.hero, kind: "stamp", text: ok ? "Спрятался" : "Заметили", ok }, 1700); if (ok) { set({ hidden: true }); useStore.setState({ rollMode: "advantage" }); } later(1700, close);
  } else if (f.step === "study") {
    const id = f.targets[0], b = beast(id), got = reveals(way, r.total, difficulty(way, b.cr, b.saves.cha)), good = r.total >= difficulty(way, b.cr, b.saves.cha);
    later(700, () => { if (got.length) learn(b.kind, got); set(x => ({ gained: got, mood: good && way === "insight" ? { ...x.mood, [id]: INTENT[id] } : x.mood })); if (!good) say("Ничего не удалось понять"); });
    later(1900, () => { close(); });
  } else if (f.step === "init") { took(s.hero, r.total); later(1500, () => { close(); }); later(3600, open);
  } else if (f.step === "save") {
    const ok = r.total >= 11; show({ unit: s.hero, kind: "stamp", text: ok ? "Устоял" : "Паралич", ok }, 1700); if (!ok) status(s.hero, "condition:paralyzed");
    later(1900, () => { close(); set({ moment: "other", ask: null }); });
  } else if (f.step === "reduce") {
    const n = Math.max(0, 9 - r.total); hurtUnit(s.hero, [{ n, type: "piercing" }]); later(1700, () => { close(); set({ moment: "other", ask: null }); });
  }
}
export function confirmHit() {
  const r = useStore.getState().lastRoll; if (!r?.followUp || get().flow?.step !== "attack") return;
  const { picked, flow } = get(), chosen = riders(r).filter(x => picked.includes(x.id)), c = char(), cards = actCards(c, derive(c), actsFor(c));
  const effects = chosen.map(x => ({ art: x.art ?? "", save: cards.find(k => k.id === x.id)?.save, id: x.id }));
  if (r.followUp.run(!!r.crit, picked) === false) return;
  set({ flow: { step: "damage", targets: flow!.targets, effects }, landed: false, picked: [] });
}
// Приёмы попадания: сначала урон, затем спасбросок цели и отметка на фишке.
const MARK: Record<string, string> = { "stunning-strike": "condition:stunned", "open-hand-technique#0": "condition:prone" };
function afterHit(id: string, list: NonNullable<Flow["effects"]>) {
  list.forEach(e => {
    const u = unit(id)!, apply = () => { show({ unit: id, kind: "icon", art: e.art }); const k = Object.keys(MARK).find(x => e.id.startsWith(x)); if (k) status(id, MARK[k]); };
    if (!e.save || !u.foe) return apply();
    const die = rollDie(20), pass = die + u.foe.saves[e.save.ability as Save] >= e.save.dc;
    show({ unit: id, kind: "save", die, ok: pass }, 1900); if (!pass) later(1500, apply);
  });
}
export const toggleRider = (id: string) => { const list = riders(useStore.getState().lastRoll!), choice = list.find(x => x.id === id)?.choice;
  set(s => ({ picked: s.picked.includes(id) ? s.picked.filter(x => x !== id) : [...s.picked.filter(x => !choice || list.find(y => y.id === x)?.choice !== choice), id] })); };

// ── Ход врага ──
function incoming() {
  const h = get().hero, die = h === "mira" ? 11 : h === "lev" ? 15 : 14, total = die + (h === "lev" ? 3 : 5);
  show({ unit: "В", kind: "save", die, ok: true, text: "attack" }, 2000);
  later(900, () => set({ ask: { kind: "hit", from: "В", total, damage: 9, ready: false } }));
  later(1500, () => set(s => ({ ask: s.ask && { ...s.ask, ready: true } })));
}
export const answer = () => { const h = get().hero; return plan().react.find(t => !t.why && (h === "mira" ? t.key.includes(":shield:") : h === "lev" && t.key.includes("deflect-missiles"))); };
export function respond(use: boolean) {
  const s = get(), t = answer(), c = char(), sheet = derive(c); if (!s.ask) return;
  if (s.ask.kind === "chase") { const f = reply; reply = null; set({ ask: null }); return f?.(use); }
  if (s.ask.kind === "save") {
    set({ flow: { step: "save", targets: [s.hero] }, landed: false, ask: null });
    rollCheck("Спасбросок Мудрости", sheet.saves.wis.calc, { art: "spell:hold-person", context: { character: c, sheet, kind: "save", ability: "wis" }, dc: 11 }); return;
  }
  const amount = s.ask.damage; set({ ask: null });
  if (!use || !t) { hurtUnit(s.hero, [{ n: amount, type: s.hero === "lev" ? "piercing" : "slashing" }]); later(1500, () => set({ moment: "other" })); return; }
  if (t.spell) {
    const l = t.spell.access; useStore.getState().update(c.id, x => { castLocalSpell(x, { spellId: l.spell.id, classId: l.classId, access: spellListKey(l), source: t.spell!.source?.id ?? "", slot: t.spell!.slot, target: "self", confirmed: true }); });
    show({ unit: s.hero, kind: "icon", art: t.art }); status(s.hero, t.art); later(700, () => show({ unit: s.hero, kind: "stamp", text: "Мимо", ok: true }, 1300)); later(1900, () => set({ moment: "other" })); return;
  }
  set({ flow: { step: "reduce", targets: [s.hero] }, landed: false });
  applyCard(c, sheet, t.act!, undefined, { quiet: true });
  if (!rolling()) { close(); set({ moment: "other" }); }
}
export function endTurn() { if (get().flow || get().marching) return; useStore.getState().update(char().id, x => finishTurn(turnMut(x))); set({ moment: "other", sel: null, route: null }); }


export const makeMain = (key: string) => { const id = get().hero; set(s => ({ main: { ...s.main, [id]: key }, held: null, info: null, sel: null, route: null })); };

// ── До боя: место в зоне входа и бросок инициативы ──
const OFF: Cell = [-9, -9];
const took = (id: string, init: number) => set(s => ({ order: [...s.order.filter(x => x.id !== id), { id, init }].sort((a, b) => b.init - a.init) }));
function before() {
  const h = get().hero, mates = Object.keys(heroes).filter(x => x !== h), zone: string[] = []; for (let x = 1; x < 5; x++) for (let y = 2; y < 6; y++) zone.push(x + "," + y);
  set(s => ({ zone, order: [], units: s.units.map(u => u.foe ? u : { ...u, p: OFF }) })); foes().forEach(f => took(f.id, rollDie(20) + f.saves.dex));
  // Остальные игроки делают то же на своих телефонах.
  mates.forEach((id, i) => { later(1500 + i * 1800, () => { const free = get().zone.map(k => k.split(",").map(Number) as Cell).filter(p => !at(p)); patch(id, () => ({ p: free[Math.floor(Math.random() * free.length)] })); }); later(3000 + i * 1800, () => took(id, rollDie(20) + derive(useStore.getState().chars[id]).initiative.value)); });
}
/** Место можно менять, пока ГМ не начал бой. */
function stand(p: Cell) { const s = get(), id = s.hero, o = at(p); if (s.flow || !s.zone.includes(cellKey(p)) || o && o.id !== id) return; patch(id, () => ({ p })); }
export const standing = () => me().p[0] >= 0;
export const rolledInit = () => get().order.some(x => x.id === get().hero);
export function rollInitiative() {
  if (!standing() || rolledInit() || get().flow) return; const c = char(), sheet = derive(c); set({ flow: { step: "init", targets: [c.id] }, landed: false });
  rollCheck("Инициатива", sheet.initiative, { initiative: true, art: "die:D20", context: { character: c, sheet, kind: "check", ability: "dex" } });
}
function open() { if (get().moment !== "before") return; const first = get().order[0].id === get().hero; useStore.getState().update(char().id, x => { x.turn = {}; if (!first) finishTurn(turnMut(x)); }); set({ moment: first ? "turn" : "other", zone: [] }); }

// ── Осмотр врага ──
const CARD: Record<string, [string, string, number]> = { "В": ["vet", "humanoid", 3], "Ф": ["cult", "humanoid", 2], "к": ["w1", "beast", .25] };
/** Карточка существа для осмотра. В столе сервер присылает только открытые разделы. */
export const beast = (id: string) => { const [own, type, cr] = CARD[id]; return { ...enemies().find(u => u.id === own)!, type, cr }; };
/** Намерение в игре называет ГМ, когда бросок удался. В макете ответы заданы. */
export const examine = (id: string) => { const s = get(); if (!s.flow && !s.marching && !s.ask && unit(id)?.foe) set({ study: id, gained: null, route: null, sel: null }); };
const INTENT: Record<string, string> = { "В": "Метит в самого слабого", "Ф": "Готов сбежать", "к": "Держится стаи" };
let way: Way = "lore";
/** Осмотр стоит действия. Сложность игроку не показывают: по ней видна опасность врага. */
export function study(w: Way, name: string, skill: string) {
  const s = get(), c = char(), sheet = derive(c); if (!s.study || s.flow || s.moment !== "turn" || turnOf(c).action) return; way = w;
  useStore.getState().update(c.id, x => { turnMut(x).action = "Осмотр"; }); set({ flow: { step: "study", targets: [s.study] }, landed: false, gained: null });
  rollCheck(name, sheet.skills[skill].calc, { art: "die:D20", context: { character: c, sheet, kind: "check", ability: w === "lore" ? "int" : "wis", skillId: skill } });
}

// ── Ноль хитов, эффекты, прогулка вне боя, итоги ──
export const SKILLS: [string, string][] = [["perception", "Внимательность"], ["investigation", "Анализ"], ["insight", "Проницательность"], ["stealth", "Скрытность"], ["athletics", "Атлетика"], ["acrobatics", "Акробатика"], ["sleight-of-hand", "Ловкость рук"], ["survival", "Выживание"], ["nature", "Природа"], ["persuasion", "Убеждение"], ["deception", "Обман"], ["intimidation", "Запугивание"], ["arcana", "Магия"], ["history", "История"], ["religion", "Религия"], ["medicine", "Медицина"], ["animal-handling", "Уход за животными"], ["performance", "Выступление"]];
/** Проверка навыка. Сложность игроку не показывают. */
export function skillCheck(skill: string, step: "check" | "aid" | "hide", targets: string[] = [get().hero]) { const c = char(), sheet = derive(c), ab = { athletics: "str", acrobatics: "dex", "sleight-of-hand": "dex", stealth: "dex", arcana: "int", history: "int", investigation: "int", nature: "int", religion: "int", deception: "cha", intimidation: "cha", performance: "cha", persuasion: "cha" }[skill] ?? "wis";
  set({ flow: { step, targets }, landed: false, skills: false }); rollCheck(SKILLS.find(x => x[0] === skill)![1], sheet.skills[skill].calc, { art: "die:D20", context: { character: c, sheet, kind: "check", ability: ab as Save, skillId: skill } }); }
export function deathSave() { const c = char(), sheet = derive(c); if (get().flow) return; set({ flow: { step: "death", targets: [c.id] }, landed: false }); rollCheck("Спасбросок от смерти", sheet.deathSave, { art: "die:D20", context: { character: c, sheet, kind: "save" } }); }
export const dropMine = (key: string) => { useStore.getState().update(get().hero, x => { endSpellEffect(x, key); }); set(s => ({ mine: s.mine.filter(m => m.key !== key), patches: s.patches.filter(p => p.art !== "spell:" + key), aura: key === "spirit-guardians" ? false : s.aura })); };
function scenes(moment: string) {
  const h = get().hero, up = (id: string, f: (x: Character) => void) => useStore.getState().update(id, f);
  if (moment === "plain") set(s => ({ moment: "won", reward: false, units: s.units.map(u => u.foe ? { ...u, p: OFF } : u) }));
  if (moment === "down") { up(h, x => { x.hp.current = 0; x.concentration = null; }); patch(h, () => ({ hp: 0 })); }
  if (moment === "ally") { const mate = h === "lev" ? "nor" : "lev", at = me().p; patch(mate, () => ({ hp: 0, p: [at[0] + 1, at[1]] })); up(mate, x => { x.hp.current = 0; }); set({ moment: "turn" }); }
  if (moment === "effects") {
    up(h, x => { (x.vitals ??= {}).effects = [{ id: "bless", target: "self", slot: 1, remaining: 48 }]; x.conditions = ["poisoned"]; }); patch(h, () => ({ status: ["spell:bless", "condition:poisoned"] }));
    set({ moment: "turn", mine: [{ key: "bless", art: "spell:bless", name: "Благословение", from: h === "nor" ? "Ты сам" : "Норин", what: "+1к4 к атакам и спасброскам", left: "8 раундов" }, { key: "poisoned", art: "condition:poisoned", name: "Отравлен", from: "Фанатик", what: "Помеха на атаки и проверки", left: "До конца твоего следующего хода", bad: true }] }); }
  if (moment === "free" || moment === "asked") { set(s => ({ moment: "free", units: s.units.map(u => u.foe ? { ...u, p: OFF } : u) })); if (moment === "asked") later(700, () => set({ asked: "perception" })); }
}
/** Всё, что действует на героя: чужие эффекты и своя концентрация. */
export const mineOf = (c: Character): Mine[] => [...get().mine, ...(c.concentration && !get().mine.some(m => m.key === c.concentration) ? [{ key: c.concentration, art: "spell:" + c.concentration, name: catalogFor(c).spells[c.concentration]?.name ?? "", what: "Ты держишь концентрацию", left: effectTime(activeEffects(c).find(e => e.id === c.concentration)?.remaining), own: true }] : [])];
