import { useEffect, type CSSProperties, type ReactNode } from "react";
import { IconBook2, IconEye, IconHeart, IconLeaf, IconLock, IconMoodSearch, IconRun, IconShield, IconSparkles, IconSun, IconX } from "@tabler/icons-react";
import { derive } from "../rules/derive";
import { turnOf } from "../rules/turn";
import { useStore } from "../state/store";
import { Art } from "../ui/Art";
import { ECO_ICON } from "../ui/library/Economy";
import { MechanicRow } from "../ui/library/Mechanics";
import { actFacts, actPrice } from "../gm/facts";
import { LORE, useKnown, wound, type Part, type Way } from "../gm/known";
import { ABILITIES, CONDITIONS, DAMAGE, RU, formula } from "../gm/model";
import { beast, study, useB } from "./model";

const ICON: Record<string, typeof IconEye> = { arcana: IconSparkles, nature: IconLeaf, religion: IconSun, history: IconBook2, perception: IconEye, insight: IconMoodSearch };
const TYPE: Record<string, string> = { humanoid: "Гуманоид", beast: "Зверь" };
/** Осмотр врага игроком. Закрытые разделы видны только замком: ни чисел, ни количества. В столе закрытое не приходит на телефон совсем. */
export function Study({ low }: { low: boolean }) {
  const s = useB(), id = s.study!, foe = s.units.find(u => u.id === id)!, b = beast(id), known = useKnown(k => k.by[b.kind]) ?? [], c = useStore(q => q.chars[s.hero]), sheet = derive(c), t = turnOf(c);
  const close = () => useB.setState({ study: null, gained: null }); useEffect(() => { const f = (e: KeyboardEvent) => { if (e.key === "Escape") close(); }; addEventListener("keydown", f); return () => removeEventListener("keydown", f); }, []);
  const [skill, name] = LORE[b.type], ways: [Way, string, string][] = [["lore", skill, name], ["perception", "perception", "Внимательность"], ["insight", "insight", "Проницательность"]];
  const why = s.moment !== "turn" ? "Не твой ход" : t.action ? "Действие потрачено" : s.flow ? "Идёт бросок" : null, sees = (p: Part) => known.includes(p), fresh = (p: Part) => s.gained?.includes(p);
  const part = (p: Part, title: string, body: ReactNode) => <div className={"study-part" + (fresh(p) ? " fresh" : "")} data-part={p} data-known={sees(p) || undefined}><h3><span>{title}</span>{!sees(p) && <IconLock size={16} aria-label="Неизвестно" />}</h3>{sees(p) && body}</div>;
  const guard = [...b.immune.map(k => [k, "0", "иммунитет"]), ...(b.resist ?? []).map(k => [k, "½", "сопротивление"]), ...(b.weak ?? []).map(k => [k, "×2", "уязвимость"])];
  return <section className={"study" + (low ? " low" : "")} role="dialog" aria-label={"Осмотр. " + foe.name}>
    <div className="study-face" style={{ "--c": foe.color } as CSSProperties}><Art art={b.art ?? ""} size={low ? 104 : 124} /><h2>{foe.name}</h2><p>{TYPE[b.type]}</p>{sees("wound") && <b className={"wound" + (fresh("wound") ? " fresh" : "")}>{wound(foe.hp, foe.max)}</b>}{s.mood[id] && <span className="mood"><IconMoodSearch size={18} />{s.mood[id]}</span>}</div>
    <div className="study-body gm"><div className="vitals"><span className={"ac" + (fresh("ac") ? " fresh" : "")} data-part="ac" data-known={sees("ac") || undefined} aria-label={sees("ac") ? "КД " + b.ac : "КД неизвестен"}><IconShield size={42} stroke={1.3} /><b>{sees("ac") ? b.ac : "?"}</b></span><span className={"hp" + (fresh("hp") ? " fresh" : "")} data-part="hp" data-known={sees("hp") || undefined} aria-label={sees("hp") ? "Хиты " + foe.hp : "Хиты неизвестны"}><IconHeart size={17} />{sees("hp") ? <><b>{foe.hp}</b>/{foe.max}</> : <b>?</b>}</span>{sees("stats") && <span><IconRun size={17} /><b>{b.speed}</b></span>}</div>
      {!!foe.status.length && <div className="study-part" data-known><h3><span>Состояния</span></h3><div className="lines">{foe.status.map(q => <span key={q}><Art art={q} size={24} />{CONDITIONS.find(x => "condition:" + x[0] === q)?.[1] ?? "Эффект"}</span>)}</div></div>}
      {part("defence", "Защита", guard.length ? <div className="guards">{guard.map(([k, m, n]) => <span key={k + m} data-m={m} role="img" aria-label={DAMAGE.find(d => d[0] === k)?.[1] + ", " + n}><Art art={"damage:" + k} size={27} /><b>{m}</b></span>)}</div> : <p className="plain">Обычная, без сопротивлений</p>)}
      {part("stats", "Характеристики", <div className="six">{ABILITIES.map((a, i) => <span key={a}><small>{RU[a]}</small><b>{b.scores![i]}</b><em>{b.saves[a] >= 0 ? "+" : "−"}{Math.abs(b.saves[a])}</em></span>)}</div>)}
      {part("acts", "Действия", <div className="game-group">{b.acts.map(a => <MechanicRow key={a.id} kind="weapon" art={a.art} title={a.name + (b.multi?.[a.id] ? " ×" + b.multi[a.id] : "")} effects={formula(a)} detail={actFacts(a)} price={actPrice(a)} />)}</div>)}
      {part("traits", "Особенности", b.traits.length ? <>{b.traits.map(([n, x]) => <p key={n}><b>{n}.</b> {x}.</p>)}</> : <p className="plain">Ничего особенного</p>)}</div>
    <div className="ways" role="group" aria-label="Узнать броском">{ways.map(([w, k, n]) => { const I = ICON[k], v = sheet.skills[k].calc.value; return <button key={w} data-way={w} className="way" disabled={!!why || foe.hp <= 0} aria-label={`${n}, ${v >= 0 ? "+" : "−"}${Math.abs(v)}${why ? ". " + why : ""}`} onClick={() => study(w, n, k)}><I size={26} stroke={1.6} /><span>{n}</span><b>{v >= 0 ? "+" : "−"}{Math.abs(v)}</b><em>{ECO_ICON.action}</em></button>; })}</div>
    <button className="study-close" aria-label="Закрыть" onClick={close}><IconX size={22} /></button>
  </section>;
}
