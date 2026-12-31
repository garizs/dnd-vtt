import { CONDITIONS, RU, type Act } from "./model";
import type { Fact, Price } from "../ui/library/model";

// Строки действия для карточки: одни и те же у ГМа, в конструкторе и на телефоне игрока.
export const facts = (a: Act): Fact[] => [...(a.hit != null ? [{ kind: "attack" as const, bonus: a.hit }] : []), ...(a.save ? [{ kind: "save" as const, ability: RU[a.save.ability], dc: a.save.dc }] : []), ...(a.conc ? [{ kind: "concentration" as const, text: " " }] : [])];
export const actPrice = (a: Act): Price => ({ kind: "all", prices: [{ kind: a.eco, text: "" }, ...(a.slot ? [{ kind: "slot" as const, level: a.slot }] : [])] });
const outcome = (a: Act): Fact[] => { const art = a.onHit?.status ?? a.status; if (!art) return []; const id = art.replace("condition:", ""); return [...(a.onHit?.ability ? [{ kind: "save" as const, ability: RU[a.onHit.ability], dc: a.onHit.dc }] : []), { kind: "condition" as const, id: id as never, text: CONDITIONS.find(c => c[0] === id)?.[1] ?? "" }]; };
const zone = (a: Act): Fact => ({ kind: "range", text: a.area ? { cone: "Конус ", sphere: "Радиус ", line: "Линия " }[a.area.shape] + a.area.size + " фт" : a.reach + " фт" });
export const actFacts = (a: Act): Fact[] => [...facts(a), zone(a), ...outcome(a)];
