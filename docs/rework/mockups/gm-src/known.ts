import { create } from "zustand";

/** Разделы, которые узнают по отдельности. ac — КД, wound — насколько ранен, без чисел. */
export type Part = "ac" | "hp" | "stats" | "defence" | "acts" | "traits" | "wound";
export type Way = "lore" | "perception" | "insight";
/** Что о существе уже знают игроки. Общее для одинаковых мобов: узнали одного волка, узнали всех. */
export const useKnown = create<{ by: Record<string, Part[]> }>(() => ({ by: {} }));
export const learn = (kind: string, parts: Part[]) => useKnown.setState(s => ({ by: { ...s.by, [kind]: [...new Set([...(s.by[kind] ?? []), ...parts])] } }));
export const flip = (kind: string, p: Part) => useKnown.setState(s => { const l = s.by[kind] ?? []; return { by: { ...s.by, [kind]: l.includes(p) ? l.filter(x => x !== p) : [...l, p] } }; });

/** Какой навык знает о существе. Домашнее правило, в PHB 2014 такой таблицы нет: соответствия утвердить с владельцем. */
export const LORE: Record<string, [string, string]> = {
  aberration: ["arcana", "Магия"], construct: ["arcana", "Магия"], elemental: ["arcana", "Магия"], fey: ["arcana", "Магия"], ooze: ["arcana", "Магия"],
  beast: ["nature", "Природа"], plant: ["nature", "Природа"], monstrosity: ["nature", "Природа"], dragon: ["nature", "Природа"], swarm: ["nature", "Природа"],
  celestial: ["religion", "Религия"], fiend: ["religion", "Религия"], undead: ["religion", "Религия"],
  humanoid: ["history", "История"], giant: ["history", "История"],
};
/** Сложность знания: 10 + опасность вниз до целого. Внимательность видит явное: 10. Проницательность против Обмана: 10 + Харизма. */
export const difficulty = (way: Way, cr: number, cha: number) => way === "lore" ? 10 + Math.floor(cr) : way === "perception" ? 10 : 10 + cha;
/** Что открывает бросок. Намерение сообщает ГМ, поэтому Проницательность разделов не открывает. */
export function reveals(way: Way, total: number, dc: number): Part[] {
  if (total < dc) return []; if (way === "perception") return ["ac", "wound"]; if (way === "insight") return [];
  return ["ac", "defence", ...(total >= dc + 5 ? ["stats", "acts"] as Part[] : []), ...(total >= dc + 10 ? ["traits", "hp", "wound"] as Part[] : [])];
}
export const wound = (hp: number, max: number) => hp <= 0 ? "Повержен" : hp >= max ? "Невредим" : hp > max / 2 ? "Ранен" : hp > max / 4 ? "Тяжело ранен" : "Едва стоит";
