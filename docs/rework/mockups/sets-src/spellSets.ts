import { catalogFor } from "../data/personal";
import type { Character } from "./character";
import type { Sheet, SpellcastingInfo } from "./derive";
import { listedSpells } from "./listedSpells";
import { preparesFromList, selectableSpell, spellSelectionStatus } from "./spellselection";

/** Набор подготовленных заклинаний одного класса. Это список намерений: сам он ничего не готовит и мест не занимает. */
export interface SpellSet { id: string; classId: string; name: string; goal?: string; spells: string[] }
export const setsOf = (c: Character): SpellSet[] => (c as Character & { spellSets?: SpellSet[] }).spellSets ?? [];
const always = (c: Character, sheet: Sheet, classId: string) => new Set(listedSpells(c, sheet).filter(l => l.classId === classId && l.always).map(l => l.spell.id));
/** Что сейчас подготовлено этим классом, без заговоров и всегда готовых. */
export function preparedNow(c: Character, sheet: Sheet, classId: string) { const own = always(c, sheet, classId), book = catalogFor(c).spells; return c.spells.filter(s => s.classId === classId && s.prepared && book[s.id]?.level && !own.has(s.id)).map(s => s.id); }

/** Подставить набор. Заменяет подготовку только своего класса. Чего нет в списке класса, в книге волшебника или на этом уровне, попадает в missing.
 * Всегда готовые места не занимают. Если мест не хватает, берутся первые по порядку, остальные в over: молча ничего не пропадает. */
export function applySet(c: Character, sheet: Sheet, caster: SpellcastingInfo, set: Pick<SpellSet, "spells">) {
  const book = catalogFor(c).spells, ready = always(c, sheet, caster.classId), limit = spellSelectionStatus(c, caster).prepared?.limit ?? 0, fromList = preparesFromList(caster.classId);
  const owned = new Set(c.spells.filter(s => s.classId === caster.classId).map(s => s.id)), missing: string[] = [], free: string[] = [], take: string[] = [], over: string[] = [];
  for (const id of new Set(set.spells)) { const s = book[id]; if (ready.has(id)) free.push(id); else if (!s || !s.level || !(fromList ? selectableSpell(s, c, caster) : owned.has(id) && s.level <= caster.maxLevel)) missing.push(id); else (take.length < limit ? take : over).push(id); }
  const wanted = new Set(take), kept = c.spells.map(s => s.classId === caster.classId && book[s.id]?.level && !ready.has(s.id) ? { ...s, prepared: wanted.has(s.id) } : s);
  const spells = [...kept, ...take.filter(id => !owned.has(id)).map(id => ({ classId: caster.classId, id, prepared: true }))];
  return { spells, take, missing, over, always: free, limit, left: limit - take.length };
}
/** Совпадает ли нынешняя подготовка с набором. Порядок не важен. */
export function matches(c: Character, sheet: Sheet, caster: SpellcastingInfo, set: SpellSet) { const now = preparedNow(c, sheet, caster.classId), { take } = applySet(c, sheet, caster, set); return take.length > 0 && now.length === take.length && take.every(id => now.includes(id)); }
export function freeName(list: SpellSet[], base: string) { if (!list.some(s => s.name === base)) return base; let n = 2; while (list.some(s => s.name === base + " " + n)) n++; return base + " " + n; }
