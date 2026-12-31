import { beforeEach, expect, test, vi } from "vitest";
vi.stubGlobal("window", globalThis);
const { useG, arena, unit, moveMap, canStop, clearBody, undo, callWave, corpse } = await import("./model");
const { overlaps } = await import("./field");
const get = useG.getState, turnOf = (id: string) => useG.setState({ active: id, turn: { action: false, bonus: false, left: null, moved: 0, dash: 0, calm: false } });
const set = (id: string, x: object) => useG.setState(s => ({ units: s.units.map(u => u.id === id ? { ...u, ...x } : u) }));
const alone = (...ids: string[]) => useG.setState(s => ({ units: s.units.filter(u => ids.includes(u.id)), order: s.order.filter(i => ids.includes(i)), field: { ...s.field, walls: [], rough: [], fog: [] } }));
beforeEach(() => { vi.useFakeTimers(); arena(null); });
test("на тело не встать и через него не пройти: ни герою, ни мобу", () => {
  alone("lev", "vet", "w1"); set("lev", { p: [4, 4] }); set("vet", { p: [12, 8] }); set("w1", { p: [5, 4], hp: 0 }); expect(corpse(unit("w1")!)).toBe(true);
  turnOf("lev"); expect(moveMap().has("5,4")).toBe(false); expect(canStop(moveMap(), [5, 4])).toBe(false); expect(moveMap().get("6,4")!.steps).toBeGreaterThanOrEqual(2);
  set("vet", { p: [6, 4] }); set("lev", { p: [12, 8] }); turnOf("vet"); expect(moveMap().has("5,4")).toBe(false);
});
test("тело в проходе запирает его, пока ГМ не уберёт; отмена возвращает", () => {
  alone("lev", "w1"); set("lev", { p: [4, 4] }); set("w1", { p: [5, 4], hp: 0 }); const { rows } = get().field; useG.setState(s => ({ field: { ...s.field, walls: [{ a: [5, 0], b: [5, 4] }, { a: [5, 5], b: [5, rows] }] } })); turnOf("lev");
  expect(moveMap().has("6,4")).toBe(false); clearBody("w1"); expect(moveMap().get("6,4")!.steps).toBe(2); undo(); expect(unit("w1")!.p).toEqual([5, 4]); expect(moveMap().has("6,4")).toBe(false);
});
test("герой на нуле жив: свой проходит, но не встаёт, враг не проходит; живого не убрать", () => {
  alone("lev", "mira", "vet"); set("lev", { p: [4, 4] }); set("mira", { p: [5, 4], hp: 0 }); set("vet", { p: [12, 8] }); turnOf("lev"); expect(moveMap().get("6,4")!.steps).toBe(2); expect(canStop(moveMap(), [5, 4])).toBe(false);
  set("vet", { p: [6, 4] }); set("lev", { p: [12, 8] }); turnOf("vet"); expect(moveMap().has("5,4")).toBe(false); clearBody("mira"); expect(unit("mira")!.p).toEqual([5, 4]);
});
test("подкрепление не появляется на теле", () => {
  alone("lev", "w1"); set("w1", { p: [5, 4], hp: 0 }); useG.setState(s => ({ waves: [{ name: "Волна", round: null, units: [{ ...unit("w1")!, id: "n1", hp: 11, p: [5, 4] }] }], field: s.field })); callWave(0); expect(unit("n1")!.p).not.toEqual([5, 4]); expect(overlaps(unit("n1")!, unit("w1")!)).toBe(false);
});
