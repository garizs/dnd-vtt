import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { IconEye, IconEyeOff, IconHeart, IconPencil, IconRun, IconShield, IconX } from "@tabler/icons-react";
import { Art } from "../ui/Art";
import { MechanicRow } from "../ui/library/Mechanics";
import { ABILITIES, CONDITIONS, DAMAGE, RU, formula, type Unit } from "./model";
import { actFacts, actPrice } from "./facts";
import { flip, useKnown, type Part } from "./known";


// Окно рисуется в body, но события React всё равно поднимаются к карте, под которой оно создано. Поэтому ввод здесь останавливается.
/** Осмотр в духе BG3: фигура слева, всё о ней справа. ГМ у каждого раздела решает, видят ли его игроки. */
export function Examine({ u, close, gm, edit, note }: { u: Unit; close: () => void; gm?: boolean; edit?: () => void; note?: string }) {
  const known = useKnown(s => s.by[u.kind]) ?? [], box = useRef<HTMLDialogElement>(null); useEffect(() => { box.current?.showModal(); }, []);
  const eye = (p: Part, name: string) => gm && !u.hero && <button className="reveal" aria-pressed={known.includes(p)} aria-label={name + (known.includes(p) ? ". Игроки видят" : ". Скрыто от игроков")} data-tip={known.includes(p) ? "Игроки видят" : "Скрыто от игроков"} onClick={() => flip(u.kind, p)}>{known.includes(p) ? <IconEye size={17} /> : <IconEyeOff size={17} />}</button>;
  const head = (name: string, p: Part): ReactNode => <h3><span>{name}</span>{eye(p, name)}</h3>, guard = [...u.immune.map(k => [k, "0", "иммунитет"]), ...(u.resist ?? []).map(k => [k, "½", "сопротивление"]), ...(u.weak ?? []).map(k => [k, "×2", "уязвимость"])], sturdy = u.sturdy ?? [], calm = u.status.length > 0;
  return createPortal(<dialog className="examine" ref={box} aria-label={"Осмотр. " + u.name} onCancel={e => { e.preventDefault(); close(); }} onClick={e => { e.stopPropagation(); if (e.target === e.currentTarget) close(); }} onPointerDown={e => e.stopPropagation()} onPointerMove={e => e.stopPropagation()} onPointerUp={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()} onWheel={e => e.stopPropagation()} onContextMenu={e => e.stopPropagation()}><div className="gm">
    <div className="figure" style={{ "--c": u.color } as CSSProperties}><i /><Art art={u.art ?? ""} size={230} />{(u.span ?? 1) > 1 && <small>{u.span} × {u.span}</small>}</div>
    <section><header><h2>{u.name}</h2>{note && <p>{note}</p>}<div className="vitals"><span className="ac" data-tip="Класс доспеха"><IconShield size={42} stroke={1.3} /><b>{u.ac}</b></span>{eye("ac", "КД")}<span className="hp"><IconHeart size={17} /><b>{u.hp}</b>/{u.max}{eye("hp", "Хиты")}</span><span><IconRun size={17} /><b>{u.speed}</b></span></div></header>
      {head("Характеристики", "stats")}<div className="six">{ABILITIES.map((a, i) => <span key={a}><small>{RU[a]}</small>{u.scores && <b>{u.scores[i]}</b>}<em data-tip="Спасбросок">{u.saves[a] >= 0 ? "+" : "−"}{Math.abs(u.saves[a])}</em></span>)}</div>
      {calm && <><h3><span>Состояния</span></h3><div className="lines">{u.status.map(s => <span key={s.art}><Art art={s.art} size={26} />{CONDITIONS.find(c => "condition:" + c[0] === s.art)?.[1] ?? "Эффект"}</span>)}</div></>}
      {!!(guard.length || sturdy.length) && <>{head("Защита", "defence")}<div className="guards">{guard.map(([k, m, n]) => <span key={k + m} data-m={m} role="img" aria-label={DAMAGE.find(d => d[0] === k)?.[1] + ", " + n} data-tip={DAMAGE.find(d => d[0] === k)?.[1] + " · " + n}><Art art={"damage:" + k} size={27} /><b>{m}</b></span>)}{sturdy.map(k => <span key={k} data-m="0" role="img" aria-label={CONDITIONS.find(c => "condition:" + c[0] === k)?.[1] + ", иммунитет"} data-tip={CONDITIONS.find(c => "condition:" + c[0] === k)?.[1] + " · иммунитет"}><Art art={k} size={27} /><b>0</b></span>)}</div></>}
      {head("Действия", "acts")}<div className="game-group">{u.acts.map(a => <MechanicRow key={a.id} kind="weapon" art={a.art} title={a.name + (u.multi?.[a.id] ? " ×" + u.multi[a.id] : "")} effects={formula(a)} detail={actFacts(a)} price={actPrice(a)} />)}</div>
      {head("Особенности", "traits")}<div className="lines">{u.acts.some(a => a.hit != null && !a.ranged) && <span><Art art="feature:base:opportunity-attack" size={26} />Бьёт вслед</span>}</div>{u.traits.map(([n, t]) => <p key={n}><b>{n}.</b> {t}.</p>)}
      {edit && <button className="keep" onClick={edit}><IconPencil size={18} />Изменить моба</button>}</section>
    <button className="ghost-icon shut" aria-label="Закрыть" onClick={close}><IconX size={22} /></button></div></dialog>, document.body);
}
