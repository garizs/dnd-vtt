import { expect, test } from "vitest";
import { LORE, difficulty, flip, learn, reveals, useKnown, wound } from "./known";
import mobs from "../mob/bestiary.json";
test("пороги: меньше сложности ничего, затем +5 и +10", () => {
  expect(reveals("lore", 12, 13)).toEqual([]); expect(reveals("lore", 13, 13)).toEqual(["ac", "defence"]); expect(reveals("lore", 17, 13)).toEqual(["ac", "defence"]);
  expect(reveals("lore", 18, 13)).toEqual(["ac", "defence", "stats", "acts"]); expect(reveals("lore", 23, 13)).toContain("hp"); expect(reveals("lore", 22, 13)).not.toContain("hp");
  expect(reveals("perception", 10, 10)).toEqual(["ac", "wound"]); expect(reveals("perception", 30, 10)).not.toContain("hp"); expect(reveals("insight", 30, 10)).toEqual([]);
});
test("сложность: 10 + опасность вниз", () => { expect(difficulty("lore", .25, 0)).toBe(10); expect(difficulty("lore", 3, 0)).toBe(13); expect(difficulty("insight", 9, 2)).toBe(12); });
test("у каждого типа бестиария есть навык", () => { const list = (Array.isArray(mobs) ? mobs : Object.values(mobs)) as { type: string }[]; expect([...new Set(list.map(m => m.type))].filter(x => !LORE[x])).toEqual([]); });
test("знание общее для вида, не теряется и закрывается ГМом", () => { learn("Волк", ["ac"]); learn("Волк", ["ac", "stats"]); expect(useKnown.getState().by["Волк"]).toEqual(["ac", "stats"]); flip("Волк", "ac"); expect(useKnown.getState().by["Волк"]).toEqual(["stats"]); expect(useKnown.getState().by["Ветеран"]).toBeUndefined(); });
test("рана словами", () => { expect([58, 40, 20, 10, 0].map(h => wound(h, 58))).toEqual(["Невредим", "Ранен", "Тяжело ранен", "Едва стоит", "Повержен"]); });
