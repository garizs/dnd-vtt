import { useState } from "react";
import { IconDice5, IconMoon, IconCoffee, IconX, IconUser } from "@tabler/icons-react";
import { isStable } from "../rules/combat";
import { derive } from "../rules/derive";
import { useStore } from "../state/store";
import { Art } from "../ui/Art";
import { Button } from "../ui/library/Button";
import { MechanicCard } from "../ui/library/Mechanics";
import { RestDialog } from "../ui/Rest";
import { SKILLS, skillCheck, deathSave, dropMine, useB, type Mine } from "./model";
import { badge } from "./heroes";
import { Corner } from "./Phone";

const sign = (n: number) => (n < 0 ? "−" : "+") + Math.abs(n), useHero = () => { const id = useB(s => s.hero); return useStore(s => s.chars[id]); };
/** Ноль хитов: одно решение и две шкалы. Остальной экран молчит. */
export function Down() {
  const s = useB(), c = useHero(), { ok, fail } = c.deathSaves, stable = isStable(c), dead = fail >= 3;
  return <><div className="fallen" /><div className="doom" role="status" aria-label={dead ? "Погиб" : stable ? "Стабилен" : `Успехи ${ok}, провалы ${fail}`}><span className="marks ok">{[0, 1, 2].map(i => <i key={i} className={i < ok || stable ? "on" : ""}>✓</i>)}</span><span className={"mid" + (stable ? " calm" : "")}><Art art={badge[c.id]} size={74} /><b>{dead ? "Погиб" : stable ? "Стабилен, без сознания" : s.moment === "wait" ? "Ждёшь своего хода" : "Без сознания"}</b></span><span className="marks bad">{[0, 1, 2].map(i => <i key={i} className={i < fail ? "on" : ""}>✕</i>)}</span></div>
    {s.moment === "down" && !s.flow && !stable && !dead && <Corner art="die:D20" label="Спасбросок от смерти" onClick={deathSave} />}</>;
}
export function MyEffects({ list }: { list: Mine[] }) {
  const [open, set] = useState(false);
  return <><button className="mine" aria-label={"Эффекты на мне: " + list.map(m => m.name).join(", ")} onClick={() => set(true)}>{list.slice(0, 3).map(m => <span key={m.key} className={m.bad ? "bad" : m.own ? "own" : ""}><Art art={m.art} size={27} /></span>)}</button>
    {open && <MechanicCard open kind="effect" mode="read" title="Что на мне" onClose={() => set(false)} className="effect-card"><div className="effect-list">{list.map(m => <article key={m.key} className={"effect-row" + (m.bad ? " bad" : m.own ? " own" : "")}><Art art={m.art} size={44} /><b>{m.name}</b><em>{m.left}</em><p>{m.what}</p>{m.own ? <small><Button variant="ghost" onClick={() => dropMine(m.key)}>Прервать концентрацию</Button></small> : m.from && <small>От кого: {m.from}</small>}</article>)}</div></MechanicCard>}</>;
}
/** Вне боя нет очереди и цены: ходи, смотри лист, проси проверку. */
export function Free() {
  const s = useB(), c = useHero(), sheet = derive(c); if (s.flow || s.asked) return null;
  return <><div className="free-pad"><button onClick={() => useB.setState({ info: { hero: true } })}><IconUser size={24} stroke={1.6} />Лист</button><button className="big" onClick={() => useB.setState({ skills: true })}><IconDice5 size={36} stroke={1.5} />Проверка</button></div>
    {s.skills && <section className="skill-grid" role="dialog" aria-label="Проверка навыка"><header><h2>Что проверяем?</h2><button aria-label="Закрыть" onClick={() => useB.setState({ skills: false })}><IconX size={21} /></button></header><div>{SKILLS.map(([k, n]) => <button key={k} data-skill={k} className={sheet.skills[k].prof === "none" ? "" : "pro"} onClick={() => skillCheck(k, "check")}>{n}<b>{sign(sheet.skills[k].calc.value)}</b></button>)}</div></section>}</>;
}
export function Asked() {
  const skill = useB(s => s.asked)!, sheet = derive(useHero()), name = SKILLS.find(x => x[0] === skill)![1];
  return <><div className="asked" role="status"><small>ГМ просит проверку</small><h2>{name}</h2><b>{sign(sheet.skills[skill].calc.value)}</b></div><Corner art="die:D20" label={"Бросить. " + name} onClick={() => skillCheck(skill, "check")} /></>;
}
const LOOT: [string, string, string, string][] = [["potion", "item:potion-of-healing", "Зелье лечения", "Лечит 2к4 + 2"], ["gold", "item:chest", "Кошель фанатика", "35 золотых на каждого"]];
/** Итоги. Опыт, вещи и отдых видны, только если ГМ их дал. Без награды экран просто сообщает, что бой окончен. */
export function Won() {
  const c = useHero(), sheet = derive(c), gift = useB(s => s.reward), [got, take] = useState<string[]>([]), [rest, setRest] = useState<"short" | "long" | null>(null);
  const grab = (k: string) => { take(l => [...l, k]); if (k === "potion") useStore.getState().update(c.id, x => { const i = x.inventory.find(q => q.uid === "potion"); if (i) i.qty++; }, "Добыча · зелье лечения"); };
  return <section className={"won" + (gift ? "" : " plain")} aria-label="Итоги боя"><div><h2>{gift ? "Победа" : "Бой окончен"}</h2>{gift && <span className="xp">+400<br /><small>опыта</small></span>}{!gift && <button onClick={() => useB.setState({ moment: "free" })}>Дальше</button>}</div>
    {gift && <div className="loot">{LOOT.map(([k, art, n, about]) => <article key={k} className={got.includes(k) ? "got" : ""}><Art art={art} size={44} /><span><b>{n}</b><small>{about}</small></span><button disabled={got.includes(k)} onClick={() => grab(k)}>{got.includes(k) ? "Взято" : "Взять"}</button></article>)}</div>}
    {gift && <div className="rest-offer"><small>ГМ предлагает отдохнуть</small><button onClick={() => setRest("short")}><IconCoffee size={20} />Короткий</button><button onClick={() => setRest("long")}><IconMoon size={20} />Длинный</button></div>}
    <RestDialog c={c} sheet={sheet} kind={rest} prepare={rest === "long"} onClose={() => setRest(null)} /></section>;
}
