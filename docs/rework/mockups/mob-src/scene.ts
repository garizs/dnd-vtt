import { create } from "zustand";
import type { Cell } from "../battle/path";
import { cellsOf, edgeKey, gap, straddles, type Edge, type Field, type Wall } from "../gm/field";
import type { Scenario, Unit } from "../gm/model";
import { SRD, build, danger, signature, useM, type Draft } from "./model";

/** Фигура в сцене. Моб хранится копией: правка заготовки сцену не меняет. */
export interface Placed { id: string; mob: string; draft: Draft; p: Cell; hidden: boolean; wave: number }
export interface SceneWave { round: number | null }
export interface SceneMap { map: string; src?: string; ratio: number; cell: number; ox: number; oy: number }
export interface Scene { id: string; name: string; status: "draft" | "live" | "done"; map: SceneMap; walls: Wall[]; rough: string[]; fog: string[]; zone: string[]; cover: string[]; heights: Record<string, number>; edges: Record<string, Edge>; foes: Placed[]; waves: SceneWave[]; note: string }
export const span = (m: Draft) => m.size < 3 ? 1 : m.size - 1;
/** Сетка задана в точках картинки шириной 1600: клетка и сдвиг. */
export const fieldOf = (s: Scene): Field => { const { cell, ox, oy, ratio } = s.map, h = 1600 / ratio, cols = Math.max(4, Math.floor((1600 - ox) / cell + .02)), rows = Math.max(4, Math.floor((h - oy) / cell + .02)); return { cols, rows, map: s.map.map, src: s.map.src, x: -ox / cell, y: -oy / cell, w: 1600 / cell, h: h / cell, walls: s.walls, rough: s.rough, fog: s.fog, cover: s.cover, heights: s.heights, edges: s.edges }; };

// Опыт за опасность: SRD 5.1. Пороги группы и множители за число врагов: DMG 2014, с. 82.
const XP: Record<string, number> = { "0": 10, "1/8": 25, "1/4": 50, "1/2": 100, "1": 200, "2": 450, "3": 700, "4": 1100, "5": 1800, "6": 2300, "7": 2900, "8": 3900, "9": 5000, "10": 5900, "11": 7200, "12": 8400, "13": 10000, "14": 11500, "15": 13000, "16": 15000, "17": 18000, "18": 20000, "19": 22000, "20": 25000, "21": 33000, "22": 41000, "23": 50000, "24": 62000, "30": 155000 };
const EDGE: Record<number, number[]> = { 5: [250, 500, 750, 1100], 9: [550, 1100, 1600, 2400] };
export const PARTY: [string, number, string][] = [["Мира", 5, "badge:evocation"], ["Лев", 5, "badge:open-hand"], ["Норин", 9, "badge:life"]];
export const LEVELS: [string, string][] = [["Пустяк", "#738196"], ["Лёгкий", "#74dbab"], ["Средний", "#9bccff"], ["Тяжёлый", "#f6b967"], ["Смертельный", "#ff9d8a"]];
export function difficulty(foes: Placed[]) {
  const xp = foes.reduce((n, f) => { const d = f.mob.startsWith("srd:") ? f.draft.cr : danger(f.draft).cr; return n + (XP[d] ?? 0); }, 0), n = foes.length, mult = n < 2 ? 1 : n < 3 ? 1.5 : n < 7 ? 2 : n < 11 ? 2.5 : n < 15 ? 3 : 4, value = xp * mult, edge = [0, 1, 2, 3].map(i => PARTY.reduce((s, [, l]) => s + EDGE[l][i], 0));
  const level = edge.filter(e => value >= e).length; return { xp, value, level, share: Math.min(1, value / (edge[3] * 1.35)), edge: edge.map(e => e / (edge[3] * 1.35)) };
}

let made = 0;
export const placeOf = (mob: Draft, p: Cell, over: Partial<Placed> = {}): Placed => ({ id: "f" + ++made, mob: mob.id, draft: structuredClone(mob), p, hidden: false, wave: 0, ...over });
const srd = (id: string) => SRD.find(m => m.id === "srd:" + id)!;
const rect = (x: number, y: number, w: number, h: number) => Array.from({ length: w * h }, (_, i) => (x + i % w) + "," + (y + Math.floor(i / w)));
/** Холм над трактом: к дороге обрывается уступом, слева на него ведёт лестница, со стороны леса пологий склон. */
const HILL = (() => { const cells = [...rect(9, 0, 8, 2), ...rect(10, 2, 6, 1)], heights = Object.fromEntries(cells.map(c => [c, 10])), edges: Record<string, Edge> = {}; for (const c of cells) { const [x, y] = c.split(",").map(Number); for (const [n, kind] of [[[x, y + 1], "ledge"], [[x - 1, y], y ? "stairs" : "gentle"], [[x + 1, y], y > 1 ? "ledge" : "gentle"]] as [Cell, Edge][]) if (!heights[n.join()]) edges[edgeKey([x, y], n)] = kind; } return { heights, edges }; })();
const GRID = { ratio: 16 / 9, ox: 0, oy: 0 };
function samples(): Scene[] {
  const [ash, ice, cursed] = useM.getState().lib;
  return [
    { id: "s1", name: "Мост у старой мельницы", status: "draft", map: { map: "bridge", cell: 100, ...GRID }, zone: rect(1, 3, 3, 4), cover: ["3,3", "2,5", "9,2", "9,7"], walls: [], heights: {}, edges: {}, rough: rect(6, 0, 2, 3), fog: rect(13, 0, 3, 3), waves: [{ round: null }], note: "Страж говорит, если герои не нападают первыми.", foes: [placeOf(ash, [10, 4]), placeOf(ice, [12, 5]), placeOf(ice, [11, 2]), placeOf(srd("wolf"), [14, 1], { hidden: true })] },
    { id: "s2", name: "Ледяной грот", status: "draft", map: { map: "cave", cell: 72.7, ...GRID }, walls: [{ a: [9, 3], b: [9, 5] }, { a: [9, 5], b: [9, 6], door: true }, { a: [9, 6], b: [9, 9] }], heights: {}, edges: {}, zone: rect(2, 4, 4, 3), cover: [], rough: rect(3, 7, 4, 2), fog: [...rect(9, 0, 13, 12)], waves: [{ round: 3 }], note: "", foes: [placeOf(ice, [12, 4]), placeOf(ice, [13, 7]), placeOf(srd("young-white-dragon"), [16, 7], { hidden: true }), placeOf(ice, [18, 3], { wave: 1 }), placeOf(ice, [19, 5], { wave: 1 })] },
    { id: "s3", name: "Засада на тракте", status: "done", map: { map: "road", cell: 80, ...GRID }, zone: rect(0, 6, 4, 4), cover: ["6,3", "7,3"], walls: [], ...HILL, rough: [], fog: [], waves: [], note: "", foes: [placeOf(ash, [8, 4], { hidden: true }), placeOf(cursed, [12, 1]), ...[[14, 2], [12, 5], [10, 6]].map(p => placeOf(srd("bandit"), p as Cell))] },
  ];
}
export type Tool = "move" | "mob" | "wall" | "door" | "rough" | "fog" | "zone" | "cover" | "height" | "erase" | "grid";
interface S { list: Scene[]; open: string | null; tool: Tool; brush: string | null; wave: number; sel: string | null; eyes: boolean; level: number; edge: Edge; fit: boolean; look: string | null; past: Scene[]; hint: string }
export const useS = create<S>(() => ({ list: samples(), open: null, tool: "move", brush: null, wave: 0, sel: null, eyes: false, level: 10, edge: "ledge", fit: false, look: null, past: [], hint: "" }));
const get = useS.getState, set = useS.setState;
export const scene = () => get().list.find(s => s.id === get().open)!;
let last = "";
/** Правки одним мазком кисти отменяются вместе: у них общая метка. */
export const change = (f: (s: Scene) => Partial<Scene>, stroke = "") => set(g => { const s = g.list.find(x => x.id === g.open)!, same = !!stroke && stroke === last; last = stroke; return { list: g.list.map(x => x.id === g.open ? { ...x, ...f(x) } : x), past: same ? g.past : [...g.past.slice(-80), s] }; });
export const undoScene = () => set(g => { const s = g.past[g.past.length - 1]; last = ""; return s ? { list: g.list.map(x => x.id === s.id ? s : x), past: g.past.slice(0, -1), sel: null } : g; });
export const openScene = (id: string) => { set({ open: id, tool: "move", brush: null, wave: 0, sel: null, eyes: false, fit: false, look: null, past: [] }); useM.setState({ view: "scene" }); };
const nameFree = (n: string) => { const stem = n.replace(/ \d+$/, ""), all = new Set(get().list.map(s => s.name)); if (!all.has(stem)) return stem; let i = 2; while (all.has(stem + " " + i)) i++; return stem + " " + i; };
export const copyScene = (id: string) => { const s = structuredClone(get().list.find(x => x.id === id)!), own = { ...s, id: "s" + Date.now(), name: nameFree(s.name), status: "draft" as const, foes: s.foes.map(f => ({ ...f, id: "f" + ++made })) }; set(g => { const i = g.list.findIndex(x => x.id === id), list = [...g.list]; list.splice(i + 1, 0, own); return { list }; }); };
export const newScene = (map: string, src?: string, ratio = 16 / 9) => { const s: Scene = { id: "s" + Date.now(), name: nameFree("Новая сцена"), status: "draft", map: { map, src, ratio, cell: map === "cave" ? 72.7 : map === "road" ? 80 : 100, ox: 0, oy: 0 }, zone: [], cover: [], walls: [], heights: {}, edges: {}, rough: [], fog: [], foes: [], waves: [], note: "" }; set(g => ({ list: [s, ...g.list] })); openScene(s.id); if (src) set({ tool: "grid", fit: true }); };
export const dropScene = (id: string) => set(g => ({ list: g.list.filter(s => s.id !== id) }));

export const fits = (s: Scene, m: Draft, p: Cell, skip = "", wave = 0) => { const f = fieldOf(s), b = { p, span: span(m) }; return p[0] >= 0 && p[1] >= 0 && p[0] + b.span <= f.cols && p[1] + b.span <= f.rows && !s.foes.some(x => x.id !== skip && (x.wave === wave || !x.wave || !wave) && gap(b, { p: x.p, span: span(x.draft) }) === 0) && !straddles(f, b); };
export const putMob = (m: Draft, p: Cell) => { const s = scene(), w = get().wave; if (!fits(s, m, p, "", w)) return false; const own = placeOf(m, p, { wave: w, hidden: !!s.fog.includes(p[0] + "," + p[1]) && false }); change(x => ({ foes: [...x.foes, own] })); set({ sel: own.id }); return true; };
export const movePlaced = (id: string, p: Cell) => change(s => { const f = s.foes.find(x => x.id === id)!; return fits(s, f.draft, p, id, f.wave) ? { foes: s.foes.map(x => x.id === id ? { ...x, p } : x) } : {}; }, "move" + id);
export const editFoe = (id: string, over: Partial<Placed>) => change(s => ({ foes: s.foes.map(x => x.id === id ? { ...x, ...over } : x) }));
export const removeFoe = (id: string) => { change(s => ({ foes: s.foes.filter(x => x.id !== id) })); set({ sel: null }); };
/** Копия встаёт на ближайшее свободное место. */
export const cloneFoe = (id: string) => { const s = scene(), f = s.foes.find(x => x.id === id)!; for (let r = 1; r < 9; r++) for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) { if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue; const p: Cell = [f.p[0] + dx, f.p[1] + dy]; if (fits(s, f.draft, p, "", f.wave)) { const own = { ...structuredClone(f), id: "f" + ++made, p }; change(x => ({ foes: [...x.foes, own] })); set({ sel: own.id }); return; } } };
/** Номера одинаковым: Волк 1, Волк 2. */
export function tags(foes: Placed[]) { const by: Record<string, Placed[]> = {}, out: Record<string, string> = {}; foes.forEach(f => (by[f.draft.name] ??= []).push(f)); Object.values(by).forEach(l => l.length > 1 && l.forEach((f, i) => { out[f.id] = String(i + 1); })); return out; }
export const paintCell = (k: "rough" | "fog" | "zone" | "cover", p: Cell, on: boolean) => change(s => { const c = p[0] + "," + p[1], has = s[k].includes(c); return has === on ? {} : { [k]: on ? [...s[k], c] : s[k].filter(x => x !== c) }; }, k + on);
export const eraseAt = (m: [number, number], p: Cell) => change(s => { const c = p[0] + "," + p[1], near = (w: Wall) => { const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1], t = Math.max(0, Math.min(1, ((m[0] - w.a[0]) * dx + (m[1] - w.a[1]) * dy) / (dx * dx + dy * dy || 1))); return Math.hypot(m[0] - w.a[0] - dx * t, m[1] - w.a[1] - dy * t) < .3; }; return { walls: s.walls.filter(w => !near(w)), rough: s.rough.filter(x => x !== c), fog: s.fog.filter(x => x !== c), zone: s.zone.filter(x => x !== c), cover: s.cover.filter(x => x !== c), ...lift(s, p, 0, "gentle") }; }, "erase");
const around = ([x, y]: Cell): Cell[] => [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]];
/** Высота клетки. Новый край получает выбранное свойство, прежние участки края его сохраняют. */
function lift(s: Scene, p: Cell, h: number, kind: Edge): Pick<Scene, "heights" | "edges"> {
  const heights = { ...s.heights }, edges = { ...s.edges }, f = fieldOf(s), k = p.join(); if (h) heights[k] = h; else delete heights[k];
  for (const n of around(p)) { if (n[0] < 0 || n[1] < 0 || n[0] >= f.cols || n[1] >= f.rows) continue; const e = edgeKey(p, n); if ((heights[n.join()] ?? 0) === h) delete edges[e]; else edges[e] ??= kind; } return { heights, edges };
}
export const raise = (p: Cell, h: number, kind: Edge) => change(s => (s.heights[p.join()] ?? 0) === h ? {} : lift(s, p, h, kind), "raise" + h);
/** Свойство края от точки до точки по линиям сетки. */
export const drawEdge = (a: Cell, b: Cell, kind: Edge) => change(s => { const edges = { ...s.edges }, f = fieldOf(s), across = a[1] === b[1]; if (a[0] !== b[0] && !across) return {}; const lo = Math.min(a[across ? 0 : 1], b[across ? 0 : 1]), hi = Math.max(a[across ? 0 : 1], b[across ? 0 : 1]); for (let i = lo; i < hi; i++) { const p: Cell = across ? [i, a[1] - 1] : [a[0] - 1, i], q: Cell = across ? [i, a[1]] : [a[0], i]; if (p[0] < 0 || p[1] < 0 || q[0] >= f.cols || q[1] >= f.rows) continue; edges[edgeKey(p, q)] = kind; } return { edges }; });
export const wholeEdge = (kind: Edge) => change(s => ({ edges: Object.fromEntries(Object.keys(s.edges).map(k => [k, kind])) }));
/** Новая сетка меняет только разметку. Фигуры, стоявшие за краем, подтягиваются внутрь. */
export const setGrid = (m: Partial<SceneMap>) => change(s => { const next = { ...s, map: { ...s.map, ...m } }, f = fieldOf(next), clamp = (p: Cell, n = 1): Cell => [Math.max(0, Math.min(f.cols - n, p[0])), Math.max(0, Math.min(f.rows - n, p[1]))]; return { map: next.map, foes: s.foes.map(x => ({ ...x, p: clamp(x.p, span(x.draft)) })) }; }, "grid");

/** Сцена → бой. Бой идёт на копии, сцена остаётся готовой к повтору. */
export function scenario(s: Scene): Scenario {
  const names = tags(s.foes), unit = (f: Placed): Unit => { const u = build(f.draft); return { ...u, xp: XP[f.mob.startsWith("srd:") ? f.draft.cr : danger(f.draft).cr] ?? 0, id: f.id, kind: f.draft.name, name: f.draft.name + (names[f.id] ? " " + names[f.id] : ""), tag: names[f.id], p: f.p, span: span(f.draft), hidden: f.hidden }; };
  return { name: s.name, field: structuredClone(fieldOf(s)), zone: s.zone, units: s.foes.filter(f => !f.wave).map(unit), waves: s.waves.map((w, i) => ({ name: "Волна " + (i + 1), round: w.round, units: s.foes.filter(f => f.wave === i + 1).map(unit) })).filter(w => w.units.length) };
}
/** Где стоит моб. Те же данные показывает библиотека. */
export const usage = (list: Scene[], mob: string) => list.flatMap(s => { const f = s.foes.filter(x => x.mob === mob); return f.length ? [{ id: s.id, name: s.name, live: s.status === "live", n: f.length, stale: (sign: string) => f.some(x => signature(x.draft) !== sign) }] : []; });
export const renew = (sceneId: string, mob: Draft) => set(g => ({ list: g.list.map(s => s.id === sceneId ? { ...s, foes: s.foes.map(f => f.mob === mob.id ? { ...f, draft: structuredClone(mob) } : f) } : s) }));
export { cellsOf };

export const endScene = (id: string) => set(g => ({ list: g.list.map(s => s.id === id ? { ...s, status: "done" } : s) }));
