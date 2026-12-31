import { beforeEach, expect, test, vi } from "vitest";
// Правила предмета заклинания. PHB 2014, «Божественное оружие».
vi.stubGlobal("window", globalThis);
const { useG, actsOf, spots, spotFor, reachable, put, use, undo, next, unit, why, arena, moveMap, canStop, threats, current } = await import("./model");
const { gap } = await import("./field");
const get = useG.getState, cult = () => unit("cult")!, cast = () => actsOf(cult()).find(a => a.id === "spirit")!, order = () => actsOf(cult()).find(a => a.by)!;
const run = async (ms = 9000) => { await vi.advanceTimersByTimeAsync(ms); };
const turnOf = (id: string) => useG.setState({ active: id, turn: { action: false, bonus: false, left: null, moved: 0, dash: 0, calm: false } });
const move = (id: string, p: [number, number]) => useG.setState(s => ({ units: s.units.map(u => u.id === id ? { ...u, p } : u) }));
beforeEach(() => { vi.useFakeTimers(); arena(null); turnOf("cult"); });

test("удар: оружие стоит вплотную к цели, потрачены ячейка и бонусное действие", async () => {
  const slots = cult().slots![1][0]; use(cult(), cast(), ["lev"]); await run();
  const [t] = get().things; expect(get().things).toHaveLength(1); expect(gap({ p: t.p }, unit("lev")!)).toBe(5); expect(gap(cult(), { p: t.p })).toBeLessThanOrEqual(60);
  expect(cult().slots![1][0]).toBe(slots - 1); expect(get().turn.bonus).toBe(true); expect(get().turn.action).toBe(false); expect(get().order).not.toContain(t.id); expect(why(cult(), order(), get().turn)).toBeTruthy(); expect(cult().conc).toBeUndefined();
});
test("приказ: до 20 футов, без ячейки, только с нового хода", async () => {
  use(cult(), cast(), ["lev"]); await run(); const slots = cult().slots![1][0], from = get().things[0].p; turnOf("cult"); const a = order();
  expect(spots(cult(), a).every(p => gap({ p: from }, { p }) <= 20)).toBe(true); expect(why(cult(), a, get().turn)).toBeNull();
  const far = get().units.find(u => u.hero && gap({ p: from }, u) > 25); if (far) expect(reachable(cult(), a, far)).toBe(false);
  use(cult(), a, ["lev"]); await run(); expect(cult().slots![1][0]).toBe(slots); expect(get().turn.bonus).toBe(true); expect(get().things).toHaveLength(1);
});
test("пустая клетка: рядом с врагом даёт один бесплатный удар, вдали не даёт", async () => {
  const lev = unit("lev")!, p = spotFor(cult(), cast(), lev)!; put(cult(), cast(), p); expect(get().turn.loose).toBe(get().things[0].id); const a = order(); expect(why(cult(), a, get().turn)).toBeNull(); expect(spots(cult(), a)).toEqual([p]);
  use(cult(), a, ["lev"]); await run(); expect(get().turn.loose).toBeUndefined(); expect(why(cult(), order(), get().turn)).toBeTruthy();
  arena(null); turnOf("cult"); const lone = spots(cult(), cast()).find(q => get().units.filter(u => u.hero).every(u => gap({ p: q }, u) > 5))!; put(cult(), cast(), lone); expect(get().turn.loose).toBeUndefined(); expect(get().act).toBeNull();
});
test("отмена возвращает место, ячейку и прежнее оружие", async () => {
  const slots = cult().slots![1][0]; use(cult(), cast(), ["lev"]); await run(); const first = get().things[0]; turnOf("cult"); use(cult(), cast(), ["lev"]); await run(); expect(get().things).toHaveLength(1); expect(get().things[0].id).not.toBe(first.id);
  undo(); expect(get().things.map(t => t.id)).toEqual([first.id]); undo(); expect(get().things).toHaveLength(0); expect(cult().slots![1][0]).toBe(slots);
});
test("живёт 10 раундов и переживает гибель заклинателя, но не существо", async () => {
  use(cult(), cast(), ["lev"]); await run(); const t = get().things[0], r = get().round; expect(t.until).toBe(r + 10);
  const order = get().order, before = order[(order.indexOf("cult") + order.length - 1) % order.length]; useG.setState({ round: r + 8, active: before, busy: false }); next(true); await run(1200); expect(get().things).toHaveLength(1);
  arena(null); turnOf("cult"); use(cult(), cast(), ["lev"]); await run(); useG.setState({ round: get().round + (order.indexOf("cult") ? 10 : 9), active: before, busy: false }); next(true); await run(1200); expect(get().things).toHaveLength(0);
});
test("не мешает ходить, не бьёт вслед, не ставится сквозь стену", async () => {
  use(cult(), cast(), ["lev"]); await run(); const t = get().things[0]; turnOf("lev"); expect(canStop(moveMap(), t.p)).toBe(true); expect(threats(current(), current().p, [current().p[0] - 1, current().p[1]] as [number, number]).map(u => u.id)).not.toContain(t.id);
  arena(null); turnOf("cult"); move("cult", [12, 4]); move("lev", [4, 4]); expect(reachable(cult(), cast(), unit("lev")!)).toBe(true); useG.setState(s => ({ field: { ...s.field, walls: [{ a: [8, 0], b: [8, 9] }] } })); expect(reachable(cult(), cast(), unit("lev")!)).toBe(false);
});
