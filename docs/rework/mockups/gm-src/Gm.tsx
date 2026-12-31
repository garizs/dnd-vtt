import { useEffect, useRef, useState, type CSSProperties, type PointerEvent as Press } from "react";
import { IconArrowBackUp, IconCircleDashed, IconCloudFog, IconGrave2, IconMessageQuestion, IconUsersPlus, IconFlag, IconMapPin, IconMapPinCheck, IconDice5, IconPlayerPlay, IconDeviceMobile, IconDeviceTv, IconEye, IconEyeOff, IconHeartPlus, IconInfoCircle, IconPlayerTrackNext, IconPointer, IconRuler2, IconShield, IconSwords } from "@tabler/icons-react";
import { Art } from "../ui/Art";
import { RolledDie } from "../ui/Dice";
import { damageColor } from "../ui/library/damage";
import { ECO_ICON } from "../ui/library/Economy";
import { EffectsPreview, Facts, MechanicPrice, MechanicRow } from "../ui/library/Mechanics";
import { Modifier } from "../ui/library/Dice";
import { Effect } from "../battle/Phone";
import { MapImage } from "./MapImage";
import { SKILLS } from "../battle/model";
import { Relief } from "./Relief";
import { Examine } from "./Examine";
import { actFacts, actPrice, facts } from "./facts";
export { actFacts, actPrice };
import { cellsOf, mid } from "./field";
import { key } from "../battle/path";
import { ABILITIES, RU, CONDITIONS, DAMAGE, COMMON, apply, canStop, chance, check, choose, current, dist, flip, formula, inArea, modeFor, moveMap, next, pick, preview, reachable, speedOf, toggleStatus, brushFog, callWave, toggleDoor, begin, onMap as placed, over, placeHero, rollInit, waiting, canPlace, undo, unit, use, actsOf, barOf, askCheck, dead, stable, clearBody, corpse, conjures, dismiss, put, spots, spotFor, useG, walk, why,
  type Act, type Cell, type Entry, type Thing, type Unit, type Wait } from "./model";

const CELL = 52.75;
const extent = () => { const f = useG.getState().field; return { W: f.cols * CELL, H: f.rows * CELL }; };
const Face = ({ u, size }: { u: Unit; size: number }) => <span className={"face" + (dead(u) ? " dead" : u.hp <= 0 ? " down" : "")} style={{ "--c": u.color, width: size, height: size } as CSSProperties}>{u.art ? <Art art={u.art} size={size - 8} /> : u.name[0]}{u.tag && <s>{u.tag}</s>}</span>;
const Bar = ({ u }: { u: Unit }) => <span className="hpbar" data-low={u.hp <= u.max / 2 || undefined}><i style={{ width: 100 * u.hp / u.max + "%" }} /></span>;

// ── Очередь ──
function Order() {
  const s = useG();
  return <header className="order">{s.phase === "fight" && <span className="round" data-tip="Раунд">{s.round}</span>}{s.order.map(id => unit(id)!).map(u => {
    const ask = s.waits.some(w => w.unit === u.id);
    return <button key={u.id} data-unit={u.id} className={["seat", s.phase === "fight" && u.id === s.active ? "now" : "", s.picked.includes(u.id) ? "on" : "", dead(u) ? "dead" : "", u.hidden ? "hid" : ""].join(" ")} aria-label={`${u.name}, ${u.hp} из ${u.max}, КД ${u.ac}`} data-tip={u.name}
      onClick={e => pick(u.id, e.shiftKey || e.ctrlKey)} onDoubleClick={() => useG.setState({ card: u.id })}>
      <Face u={u} size={s.phase === "fight" && u.id === s.active ? 58 : 46} />{s.phase === "place" ? <b className="init">{u.init}</b> : <><b>{u.hp}</b><Bar u={u} /></>}
      {!u.reaction && <em className="spent">◆</em>}{u.conc && <span className="conc"><Art art={u.conc} size={18} /></span>}{u.hidden && <em className="eye"><IconEyeOff size={13} /></em>}{ask && <em className="call"><IconDeviceMobile size={14} /></em>}
      <span className="marks">{u.status.filter(x => !x.art.startsWith("spell:")).slice(0, 3).map(x => <Art key={x.art} art={x.art} size={16} />)}</span>
    </button>; })}</header>;
}

// ── Поле ──
function Question({ w }: { w: Wait }) {
  if (w.kind === "check") return <button className="ask-save" aria-label={"Бросить за игрока. " + w.text} data-tip="Бросить за игрока" onClick={e => { e.stopPropagation(); w.done(true); }}><IconDeviceMobile size={19} /><b>{w.text}</b></button>;
  if (w.kind === "save") return <button className="ask-save" aria-label="Бросить за игрока" data-tip="Бросить за игрока" onClick={e => { e.stopPropagation(); w.done(true); }}><IconDeviceMobile size={19} /><b>{RU[w.ability!]} {w.dc}</b></button>;
  return <span className="ask-react" onClick={e => e.stopPropagation()}><Art art={w.art} size={34} /><b>{w.text}</b><button aria-label="Да, за игрока" onClick={() => w.done(true)}>✓</button><button aria-label="Нет, за игрока" onClick={() => w.done(false)}>✕</button><i /></span>;
}
function Token({ u, act, chaser }: { u: Unit; act?: Act; chaser?: boolean }) {
  const s = useG(), me = current(), mine = u.id === s.active, foe = !!u.hero !== !!me.hero;
  const cone = act?.area ? inArea(me, act, s.mouse).list.some(x => x.id === u.id) : false, can = act && !act.area && reachable(me, act, u), over = s.hover && cellsOf(u).some(q => q[0] === s.hover![0] && q[1] === s.hover![1]);
  const cls = ["tok", mine ? "me" : "", s.picked.includes(u.id) ? "sel" : "", cone || can && over ? "aim" + (foe ? "" : " good") : can && foe ? "can" : act && foe ? "far" : "", dead(u) ? "dead" : u.hp <= 0 ? "down" : "", u.hidden ? "hid" : "", s.struck.includes(u.id) ? "struck" : "", chaser ? "chaser" : ""].join(" ");
  const mode = can && foe && act!.hit != null ? modeFor(me, act!, u).mode : "normal";
  return <div className={cls} data-tok={u.id} role="img" aria-label={u.name} style={{ "--c": u.color, left: u.p[0] * CELL + 3.4, top: u.p[1] * CELL + 3.4, width: (u.span ?? 1) * CELL - 6.75, height: (u.span ?? 1) * CELL - 6.75 } as CSSProperties}>
    {u.art ? <Art art={u.art} size={(u.span ?? 1) * CELL - 14.75} /> : u.name[0]}{u.tag && <s>{u.tag}</s>}<Bar u={u} />
    {!!u.status.length && <span className="status">{u.status.slice(-3).map(x => <Art key={x.art} art={x.art} size={17} />)}</span>}
    {chaser && <span className="will">◆</span>}
    {(can || cone) && foe && <span className={"odds " + mode}>{chance(me, act!, u)}%</span>}
    {s.fx.filter(f => f.unit === u.id).map(f => <Effect key={f.id} fx={f} />)}
    {s.waits.filter(w => w.unit === u.id).map(w => <Question key={w.id} w={w} />)}
  </div>;
}
/** Предмет заклинания: призрачный, без кольца и хитов. Если в его клетке стоит существо, сдвигается в угол. */
export function Conjured({ t, ghost, gm }: { t: Pick<Thing, "id" | "name" | "art" | "color" | "p">; ghost?: boolean; gm?: boolean }) {
  const shared = useG(s => s.units.some(u => u.hp > 0 && cellsOf(u).some(q => q[0] === t.p[0] && q[1] === t.p[1])));
  return <div className={"thing" + (ghost ? " ghost" : "") + (shared ? " shared" : "")} data-thing={ghost ? undefined : t.id} role="img" aria-label={t.name} data-tip={gm && !ghost ? t.name : undefined} style={{ "--c": t.color, left: t.p[0] * CELL, top: t.p[1] * CELL } as CSSProperties}><Art art={t.art} size={44} />{gm && !ghost && <button aria-label={"Убрать. " + t.name} onClick={e => { e.stopPropagation(); dismiss(t.id); }}>✕</button>}</div>;
}
function Board({ act }: { act?: Act }) {
  const s = useG(), me = current(), { W, H } = extent(), g = s.field;
  const px = (n: number) => n * CELL, cells: Cell[] = [], map = s.phase === "fight" && !act && s.tool === "select" && !s.picked.length && !s.busy ? moveMap() : null; if (map) for (const k of map.keys()) { const p = k.split(",").map(Number) as Cell; if (canStop(map, p)) cells.push(p); }
  const plan = map && s.hover && canStop(map, s.hover) ? preview(map, s.hover) : null;
  const cone = act?.area ? inArea(me, act, s.mouse) : null, o = mid(me).map(px), target = act && !act.area && s.hover ? s.units.find(u => cellsOf(u).some(q => q[0] === s.hover![0] && q[1] === s.hover![1]) && reachable(me, act, u)) : undefined;
  const calls = conjures(act), lands = calls ? spots(me, act!) : [], ghost = !calls ? undefined : target ? spotFor(me, act!, target) : lands.find(p => s.hover && p[0] === s.hover[0] && p[1] === s.hover[1]);
  const reach = act && !act.area && !calls && act.reach < 100 ? px(act.reach / 5 + (me.span ?? 1) / 2) : 0;
  return <><MapImage map={g.map} src={g.src} style={{ left: px(g.x), top: px(g.y), width: px(g.w), height: px(g.h) }} /><div className="field" data-field style={{ width: W, height: H }}>{(g.cover ?? []).map(k => { const [x, y] = k.split(",").map(Number); return <u key={"c" + k} className="cover" style={{ left: px(x), top: px(y) }} />; })}{g.rough.map(k => { const [x, y] = k.split(",").map(Number); return <u key={"r" + k} className="rough" style={{ left: px(x), top: px(y) }} />; })}{lands.map(([x, y]) => <i key={"l" + x + "-" + y} className="lay" style={{ left: px(x), top: px(y) }} />)}{cells.map(([x, y]) => <i key={x + "-" + y} className={map!.get(key([x, y]))!.danger ? "risky" : ""} style={{ left: px(x), top: px(y) }} />)}
    <Relief f={g} /><svg width={W} height={H} viewBox={`0 0 ${W} ${H}`}>
      {reach > 0 && <circle cx={o[0]} cy={o[1]} r={reach} className="reach-line" />}
      {cone && (() => { const L = px(cone.k), a = cone.ang, f = [o[0] + L * Math.cos(a), o[1] + L * Math.sin(a)], w = cone.shape === "line" ? CELL / 2 : L / 2, s0 = cone.shape === "line" ? w : 0, sn = Math.sin(a), cs = Math.cos(a); if (cone.shape === "sphere") return <circle className="cone" cx={px(cone.c[0])} cy={px(cone.c[1])} r={L} />;
        return <path className="cone" d={`M${o[0] - s0 * sn} ${o[1] + s0 * cs}L${f[0] - w * sn} ${f[1] + w * cs}L${f[0] + w * sn} ${f[1] - w * cs}L${o[0] + s0 * sn} ${o[1] - s0 * cs}Z`} />; })()}
      {plan && <><polyline className={"way" + (plan.hits.length ? " risky" : "")} points={[me.p, ...plan.path].map(p => mid({ p, span: me.span }).map(px).join(",")).join(" ")} />{plan.hits.map(h => { const f = mid(unit(h.id)!), z = mid({ p: h.at, span: me.span }); return <g key={h.id} className="strike"><line x1={px(f[0])} y1={px(f[1])} x2={px(z[0])} y2={px(z[1])} /></g>; })}</>}
      {target && <line className="shot" x1={ghost ? px(ghost[0] + .5) : o[0]} y1={ghost ? px(ghost[1] + .5) : o[1]} x2={px(mid(target)[0])} y2={px(mid(target)[1])} />}
      {s.tool === "area" && <circle cx={px(s.mouse[0])} cy={px(s.mouse[1])} r={px(s.radius)} className="spot" />}
    {g.walls.map((w, i) => <line key={"w" + i} className={w.door ? "door" + (w.open ? " open" : "") : "wall"} x1={px(w.a[0])} y1={px(w.a[1])} x2={px(w.b[0])} y2={px(w.b[1])} />)}</svg></div>{g.fog.map(k => { const [x, y] = k.split(",").map(Number); return <u key={"f" + k} className="mist" style={{ left: px(x), top: px(y) }} />; })}{s.phase === "place" && s.zone.map(k => { const [x, y] = k.split(",").map(Number); return <u key={"z" + k} className="zone" style={{ left: px(x), top: px(y) }} />; })}{s.units.filter(placed).map(u => <Token key={u.id} u={u} act={act} chaser={plan?.hits.some(h => h.id === u.id)} />)}{s.things.map(t => <Conjured key={t.id} t={t} gm />)}{ghost && <Conjured ghost t={{ id: "", name: act!.name, art: act!.art, color: me.color, p: ghost }} />}</>;
}

// ── Правки у фишки ──
function Quick({ x, y }: { x: number; y: number }) {
  const s = useG(), list = s.picked.map(id => unit(id)!), one = list.length === 1 ? list[0] : null, all = (f: (u: Unit) => unknown) => list.every(u => !!f(u));
  return <section className="quick" style={{ left: x, top: y }} aria-label="Быстрые правки" onPointerDown={e => e.stopPropagation()}>
    <header>{one ? <><b>{one.name}</b><span className="ac" data-tip="КД"><IconShield size={15} />{one.ac}</span></> : <span className="faces">{list.slice(0, 7).map(u => <Face key={u.id} u={u} size={30} />)}</span>}
      <span className="grow" />{all(u => !u.hero) && <><button aria-pressed={!all(u => u.hidden)} aria-label="Фигура видна игрокам" data-tip="Видна игрокам · H" onClick={() => flip("hidden")}>{all(u => u.hidden) ? <IconEyeOff size={18} /> : <IconEye size={18} />}</button>
        <button className="bars" aria-pressed={all(u => u.open)} aria-label="Хиты видны игрокам" data-tip="Хиты видны игрокам" onClick={() => flip("open")}><i /></button></>}
      <button aria-pressed={all(u => u.reaction)} className="react" aria-label="Реакция" data-tip="Реакция" onClick={() => flip("reaction")}>◆</button>
      {all(u => u.hero) && <button className="follow" aria-pressed={!all(u => u.ask)} aria-label="Бьёт вслед сам" data-tip={all(u => u.ask) ? "Вслед: спросить игрока" : "Вслед: бьёт сам"} onClick={() => flip("ask")}><IconSwords size={18} /></button>}
      {one && corpse(one) && <button aria-label="Убрать тело" data-tip="Убрать тело. На нём нельзя стоять" onClick={() => clearBody(one.id)}><IconGrave2 size={18} /></button>}
      {one && <button aria-label="Карточка" data-tip="Карточка" onClick={() => useG.setState({ card: one.id })}><IconInfoCircle size={18} /></button>}</header>
    <div className="amount" style={{ "--ink": damageColor(s.type) } as CSSProperties}><output data-empty={!s.amount || undefined}>{s.amount || "0"}</output>
      <button className="hurt" disabled={!s.amount} aria-label="Нанести урон" data-tip="Урон · Enter" onClick={() => apply(false)}><IconSwords size={20} /></button><button className={"half" + (s.half ? " on" : "")} aria-pressed={s.half} aria-label="Половина урона" data-tip="Половина" onClick={() => useG.setState({ half: !s.half })}>½</button>
      <button className="heal" disabled={!s.amount} aria-label="Вылечить" data-tip="Лечение · Shift + Enter" onClick={() => apply(true)}><IconHeartPlus size={20} /></button></div>
    <div className="types" role="group" aria-label="Тип урона">{DAMAGE.map(([k, n]) => { const no = all(u => u.immune.includes(k)); return <button key={k} aria-pressed={s.type === k} className={no ? "immune" : ""} aria-label={n + (no ? ", иммунитет" : "")} data-tip={n + (no ? " · иммунитет" : "")} onClick={() => useG.setState({ type: k })}><Art art={"damage:" + k} size={20} /></button>; })}</div>
    <div className="conds" role="group" aria-label="Состояния">{CONDITIONS.map(([k, n]) => <button key={k} aria-pressed={all(u => u.status.some(q => q.art === "condition:" + k))} aria-label={n} data-tip={n} onClick={() => toggleStatus("condition:" + k)}><Art art={"condition:" + k} size={28} /></button>)}</div>
    <div className="saves" role="group" aria-label="Спасброски">{ABILITIES.map(a => <button key={a} aria-label={"Спасбросок " + RU[a]} onClick={() => check(a)}><small>{RU[a]}</small>{one ? <Modifier value={one.saves[a]} /> : <Art art="die:D20" size={18} />}</button>)}</div>
  </section>;
}

// ── Журнал ──
const Rolled = ({ faces }: { faces: NonNullable<Entry["dice"]> }) => <div className="rolled" aria-label={"Кости урона " + faces.map(f => f.v).join(", ")}>{faces.map((f, i) => <span key={i} style={{ color: f.type ? damageColor(f.type) : undefined }}><RolledDie face={{ d: f.d, v: f.v }} /></span>)}</div>;
function Line({ e }: { e: Entry }) {
  const who = e.who ? unit(e.who) : undefined;
  return <article className={"entry" + (e.undone ? " undone" : "")} aria-label={e.title + (e.undone ? ", отменено" : "")}>
    <header>{who && <Face u={who} size={28} />}<span data-tip={e.title}><Art art={e.art} size={26} /></span>{e.chase && <em className="chase">◆</em>}{e.need && <b className="need">{e.need}</b>}{e.secret && <IconEyeOff size={14} />}<span className="grow" />{!e.undone && <button aria-label={"Отменить. " + e.title} data-tip="Отменить" onClick={() => undo(e.id)}><IconArrowBackUp size={17} /></button>}</header>
    {!!e.dice?.length && <Rolled faces={e.dice} />}
    {e.hits.map((h, i) => { const u = unit(h.unit)!; return <div className="hit" key={i} data-mark={h.mark}><Face u={u} size={24} />
      {h.die && <span className="dice">{h.die.map((v, j) => <RolledDie key={j} face={{ d: 20, v, dropped: h.die!.length > 1 && v !== h.kept || h.die!.length > 1 && j > 0 && h.die![0] === h.die![1] }} />)}</span>}{h.total != null && <b className="total">{h.total}{h.need != null && <small>/{h.need}</small>}</b>}
      {h.mark && <i className="mark">{h.mark === "hit" || h.mark === "ok" ? "✓" : h.mark === "crit" ? "✦" : "✕"}</i>}{h.blocked && <Art art={h.blocked} size={20} />}
      {h.parts.map((p, j) => <b key={j} className="dmg" style={{ color: h.heal ? "var(--mobile-positive)" : p.type ? damageColor(p.type) : undefined }}>{h.heal ? "+" : ""}{p.n}{p.type && <Art art={"damage:" + p.type} size={15} />}</b>)}{h.status && <Art art={h.status} size={20} />}</div>; })}
  </article>;
}
function Log() {
  const s = useG(), end = useRef<HTMLDivElement>(null); useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [s.log]);
  return <aside className="feed" aria-label="Журнал боя">{s.log.map((e, i) => <div key={e.id}>{(!i || s.log[i - 1].round !== e.round) && <div className="sep">{e.round}</div>}<Line e={e} /></div>)}<div ref={end} /></aside>;
}
function Tv() {
  const s = useG(), [open, set] = useState(true), g = s.field, pc = (n: number, of: number) => 100 * n / of + "%";
  return <div className={"tv" + (open ? "" : " shut")} style={open ? { aspectRatio: g.cols + "/" + g.rows } : undefined}><button aria-pressed={open} aria-label="Что видно на ТВ" data-tip="Что видно на ТВ" onClick={() => set(!open)}><IconDeviceTv size={17} /></button>{open && <><MapImage map={g.map} src={g.src} style={{ left: pc(g.x, g.cols), top: pc(g.y, g.rows), width: pc(g.w, g.cols), height: pc(g.h, g.rows) }} />{g.fog.map(k => { const [x, y] = k.split(",").map(Number); return <u key={k} style={{ left: pc(x, g.cols), top: pc(y, g.rows), width: pc(1.04, g.cols), height: pc(1.04, g.rows) }} />; })}{s.units.filter(u => placed(u) && !u.hidden && !g.fog.includes(key(u.p))).map(u => <i key={u.id} className={u.id === s.active ? "now" : ""} style={{ "--c": u.color, left: pc(mid(u)[0], g.cols), top: pc(mid(u)[1], g.rows), scale: String(u.span ?? 1), opacity: u.hp > 0 ? 1 : .35 } as CSSProperties} />)}{s.things.filter(t => !g.fog.includes(key(t.p))).map(t => <i key={t.id} className="spell-thing" style={{ "--c": t.color, left: pc(t.p[0] + .5, g.cols), top: pc(t.p[1] + .5, g.rows) } as CSSProperties} />)}</>}</div>;
}

// ── До боя: кто встал и кто бросил ──
function Muster({ chosen, choose: pickHero }: { chosen: string; choose: (id: string) => void }) {
  const s = useG(), [sure, setSure] = useState(false), late = waiting();
  return <footer className="turn muster" aria-label="Расстановка">{s.units.filter(u => u.hero).map(u => { const on = placed(u); return <div key={u.id} className={"recruit" + (on && u.rolled ? " ok" : "")}>
      <button className={"who" + (chosen === u.id ? " on" : "")} aria-pressed={chosen === u.id} aria-label={"Поставить за игрока. " + u.name} data-tip={on ? u.name : u.name + " выбирает место. Нажми, чтобы поставить самому"} onClick={() => pickHero(chosen === u.id ? "" : u.id)}><Face u={u} size={56} /></button>
      <span className={"stage" + (on ? " done" : "")} role="img" aria-label={on ? "Место выбрано" : "Выбирает место"}>{on ? <IconMapPinCheck size={21} /> : <IconMapPin size={21} />}</span>
      {u.rolled ? <span className="stage done rolled-init" aria-label={"Инициатива " + u.init}><RolledDie face={{ d: 20, v: u.rolled.die }} /><b>{u.init}</b></span> : <button className="stage" aria-label={"Бросить инициативу за игрока. " + u.name} data-tip="Бросить за игрока" onClick={() => rollInit(u.id)}><IconDice5 size={21} /></button>}</div>; })}
    <button className={"fight" + (late.length ? " wait" : "")} onClick={() => !late.length || sure ? begin() : setSure(true)}><IconPlayerPlay size={20} />{late.length && sure ? "Начать без ожидания" : late.length ? "Ждём: " + late.length : "Начать бой"}</button></footer>;
}
/** Спасброски от смерти: успехи и провалы. Одинаково у ГМа и на ТВ. */
export const Marks = ({ u }: { u: Unit }) => <span className="death-marks" role="img" aria-label={dead(u) ? "Погиб" : stable(u) ? "Стабилен" : `Успехи ${u.death?.ok ?? 0}, провалы ${u.death?.bad ?? 0}`}><span className="ok">{[0, 1, 2].map(i => <i key={i} className={i < (u.death?.ok ?? 0) ? "on" : ""}>✓</i>)}</span><b>{dead(u) ? "Погиб" : stable(u) ? "Стабилен" : "Без сознания"}</b><span className="bad">{[0, 1, 2].map(i => <i key={i} className={i < (u.death?.bad ?? 0) ? "on" : ""}>✕</i>)}</span></span>;
/** Просьба о проверке: навык, у кого, сложность по желанию. Ответы приходят в журнал. */
function AskPanel({ close }: { close: () => void }) {
  const s = useG(), all = s.units.filter(u => u.hero && u.hp > 0), [ids, pickIds] = useState(all.map(u => u.id)), [dc, setDc] = useState(0);
  return <section className="ask-panel" aria-label="Попросить проверку" onPointerDown={e => e.stopPropagation()}><header><h3>Попросить проверку</h3><button aria-label="Закрыть" onClick={close}>✕</button></header>
    <div className="who-asks">{all.map(u => <button key={u.id} aria-pressed={ids.includes(u.id)} aria-label={u.name} onClick={() => pickIds(l => l.includes(u.id) ? l.filter(x => x !== u.id) : [...l, u.id])}><Face u={u} size={44} /></button>)}<span className="dc"><button aria-label="Сложность меньше" onClick={() => setDc(v => v <= 5 ? 0 : v - 1)}>−</button><b>{dc ? "Сл " + dc : "Без Сл"}</b><button aria-label="Сложность больше" onClick={() => setDc(v => v ? Math.min(30, v + 1) : 10)}>+</button></span></div>
    <div className="skills">{SKILLS.map(([k, n]) => <button key={k} disabled={!ids.length} onClick={() => { askCheck(k, n, ids, dc || undefined); close(); }}>{n}</button>)}</div></section>;
}
/** Итоги боя: опыт, добыча и отдых. Награда не обязательна: всё выключено, пока ГМ сам не включит. Ничего не уходит игрокам, пока ГМ не нажмёт «Раздать». */
function Results({ done, back }: { done: () => void; back: () => void }) {
  const s = useG(), foes = s.units.filter(u => !u.hero), heroes = s.units.filter(u => u.hero), groups = [...new Set(foes.map(u => u.kind))].map(k => { const l = foes.filter(u => u.kind === k); return { k, l, n: l.filter(u => u.hp <= 0).length }; });
  const [count, setCount] = useState<Record<string, number>>(() => Object.fromEntries(groups.map(g => [g.k, g.n]))), [loot, setLoot] = useState<{ id: number; name: string; to: string }[]>([{ id: 1, name: "Зелье лечения", to: "" }]), [name, setName] = useState(""), [rest, setRest] = useState(false), [gives, setGives] = useState({ xp: false, loot: false });
  const xp = groups.reduce((n, g) => n + (g.l[0].xp ?? 0) * count[g.k], 0), each = Math.floor(xp / (heroes.length || 1)), add = () => { if (!name.trim()) return; setLoot(l => [...l, { id: Date.now(), name: name.trim(), to: "" }]); setName(""); };
  return <div className="results-back"><section className="results" role="dialog" aria-label="Итоги боя"><header><h2>Итоги боя</h2>{gives.xp && <span><b>{each}</b> опыта каждому<small>{xp} на {heroes.length}</small></span>}</header>
    <div className="spoils"><div><button className="give" role="switch" aria-checked={gives.xp} onClick={() => setGives(g => ({ ...g, xp: !g.xp }))}><i />Дать опыт</button>{gives.xp && groups.map(g => <div className="kill" key={g.k}><Face u={g.l[0]} size={40} /><b>{g.k}</b><small>{g.l[0].xp ?? 0}</small><span className="dc"><button aria-label={"Меньше. " + g.k} disabled={!count[g.k]} onClick={() => setCount(c => ({ ...c, [g.k]: c[g.k] - 1 }))}>−</button><b>{count[g.k]}/{g.l.length}</b><button aria-label={"Больше. " + g.k} disabled={count[g.k] >= g.l.length} onClick={() => setCount(c => ({ ...c, [g.k]: c[g.k] + 1 }))}>+</button></span></div>)}</div>
      <div><button className="give" role="switch" aria-checked={gives.loot} onClick={() => setGives(g => ({ ...g, loot: !g.loot }))}><i />Дать добычу</button>{gives.loot && <>{loot.map(x => <div className="drop" key={x.id}><b>{x.name}</b><span>{heroes.map(u => <button key={u.id} aria-pressed={x.to === u.id} aria-label={"Отдать. " + u.name} onClick={() => setLoot(l => l.map(q => q.id === x.id ? { ...q, to: q.to === u.id ? "" : u.id } : q))}><Face u={u} size={34} /></button>)}<button aria-label={"Убрать. " + x.name} onClick={() => setLoot(l => l.filter(q => q.id !== x.id))}>✕</button></span></div>)}<form onSubmit={e => { e.preventDefault(); add(); }}><input aria-label="Новая вещь" placeholder="Вещь или золото" value={name} maxLength={60} onChange={e => setName(e.target.value)} /><button disabled={!name.trim()}>Добавить</button></form><small>Без хозяина вещь видят все, забирает первый.</small></>}</div></div>
    <footer><button onClick={back}>К бою</button><button aria-pressed={rest} className="rest-toggle" onClick={() => setRest(!rest)}>{rest ? "✓ " : ""}Предложить отдых</button><button className="fight" onClick={done}>{gives.xp || gives.loot && loot.length ? "Раздать и закончить" : "Закончить без награды"}</button></footer></section></div>;
}
// ── Панель хода ──
const Pips = ({ left, max, cls = "" }: { left: number; max: number; cls?: string }) => <span className={"pips " + cls}>{Array.from({ length: max }, (_, i) => <i key={i} className={i < left ? "" : "e"} />)}</span>;
function Turn({ hover }: { hover: (a?: Act) => void }) {
  const [sure, setSure] = useState(""), s = useG(), u = current(), t = s.turn;
  return <footer className="turn"><button className="who" aria-label={u.name + ". Карточка"} data-tip={u.name} onClick={() => useG.setState({ card: u.id })}><span className="ring" style={{ "--hp": 360 * u.hp / u.max + "deg", "--c": u.color } as CSSProperties}><Art art={u.art ?? ""} size={52} /></span><b>{u.hp}</b></button>
    <div className="rest"><span className={"c-action" + (t.action && !t.left ? " gone" : "")} data-tip="Действие">●</span><span className={"c-bonus" + (t.bonus ? " gone" : "")} data-tip="Бонусное действие">▲</span><span className={"c-reaction" + (u.reaction ? "" : " gone")} data-tip="Реакция">◆</span>
      <span className="feet"><u><i style={{ width: 100 * (speedOf(u) - t.moved) / (speedOf(u) || 1) + "%" }} /></u><b>{Math.max(0, speedOf(u) - t.moved)}</b></span></div>
    {u.hero && u.hp <= 0 ? <div className="remote"><Marks u={u} /></div> : u.hero ? <div className="remote"><span className="pulse" data-tip="Игрок ходит с телефона"><IconDeviceMobile size={30} /></span>{u.slots?.map(([l, m], i) => <span className="bank" key={i}><strong>{["I", "II", "III", "IV", "V"][i]}</strong><Pips left={l} max={m} /></span>)}{u.conc && <span className="conc"><Art art={u.conc} size={34} /></span>}</div>
      : <div className="acts">{barOf(u).map(a => { const no = why(u, a, t), left = t.left ? t.left[a.id] ?? 0 : u.multi?.[a.id] ?? 0, max = u.multi?.[a.id] ?? 0;
        return <button key={a.id} data-act={a.id} className={["skill", a.eco, no ? "off" : "", s.act === a.id ? "chosen-act" : ""].join(" ")} aria-pressed={s.act === a.id} aria-label={a.name + (no ? ", " + no : "")} disabled={s.busy} onClick={() => choose(a.id)} onContextMenu={() => useG.setState({ card: u.id })} onPointerEnter={() => hover(a)} onPointerLeave={() => hover()}>
          <Art art={a.art} size={46} /><em>{ECO_ICON[a.eco]}</em>{max > 0 && <span className="count"><Pips left={t.action && !t.left ? 0 : left} max={max} /></span>}{a.by && <span className="count step">{t.loose === a.by ? "●" : a.reach}</span>}{a.recharge && <q className={u.charged[a.id] ? "" : "gone"}>{a.recharge}–6</q>}{a.day && <span className="count"><Pips left={u.uses?.[a.id]?.[0] ?? 0} max={a.day} /></span>}{a.slot && <span className="count slotted"><strong>{["", "I", "II", "III"][a.slot]}</strong><Pips left={u.slots![a.slot - 1][0]} max={u.slots![a.slot - 1][1]} /></span>}</button>; })}<span className="basic">{COMMON.map(a => { const no = why(u, a, t); return <button key={a.id} data-act={a.id} className={"skill action" + (no ? " off" : "") + (a.id === "disengage" && t.calm ? " chosen-act" : "")} aria-label={a.name + (no ? ", " + no : "")} data-tip={a.name} disabled={s.busy} onClick={() => choose(a.id)}><Art art={a.art} size={30} /></button>; })}</span></div>}
    <button className="secret" aria-pressed={s.secret} aria-label="Тайные броски" data-tip={s.secret ? "Броски видишь только ты" : "Броски видны на ТВ"} onClick={() => useG.setState({ secret: !s.secret })}>{s.secret ? <IconEyeOff size={20} /> : <IconEye size={20} />}</button>
    {u.hero ? <button className={"force" + (sure === u.id ? " sure" : "")} aria-label={"Пропустить ход за игрока. " + u.name} data-tip={sure === u.id ? "Нажми ещё раз" : "Игрок заканчивает ход сам. Пропустить, если что-то сломалось"} onClick={() => sure === u.id ? (setSure(""), next(true)) : setSure(u.id)}><IconPlayerTrackNext size={19} /></button>
      : <button className={"next" + (t.action && !t.left && !s.busy ? " glow" : "")} disabled={s.busy} aria-label="Следующий ход" data-tip="Пробел" onClick={() => next()}><IconPlayerTrackNext size={28} /></button>}</footer>;
}
export function Stats({ u }: { u: Unit }) {
  return <><div className="scores">{ABILITIES.map((a, i) => <span key={a}><small>{RU[a]}</small>{u.scores && <b>{u.scores[i]}</b>}<Modifier value={u.saves[a]} /></span>)}</div>
    {[[u.immune, "immune", "Иммунитет"], [u.resist, "resist", "Сопротивление"], [u.weak, "weak", "Уязвимость"]].map(([l, k, n]) => !!l?.length && <p className={"immunes " + k} key={k as string} aria-label={n as string}><b>{k === "immune" ? "0" : k === "resist" ? "½" : "×2"}</b>{(l as string[]).map(x => <Art key={x} art={"damage:" + x} size={22} />)}</p>)}
    <div className="game-group">{u.acts.map(a => <MechanicRow key={a.id} kind="weapon" art={a.art} title={a.name + (u.multi?.[a.id] ? " ×" + u.multi[a.id] : "") + (a.own ? " ✎" : "")} effects={formula(a)} detail={actFacts(a)} price={actPrice(a)} />)}</div>
    {u.traits.map(([n, t]) => <p key={n}><b>{n}.</b> {t}.</p>)}</>;
}

export function Gm({ back, backTo = "К мобу", finish }: { back?: () => void; backTo?: string; finish?: () => void }) {
  const [hero, setHero] = useState(""), [stop, setStop] = useState(false), [sum, setSum] = useState(false), [asking, setAsking] = useState(false);
  const s = useG(), view = useRef<HTMLDivElement>(null), [cam, setCam] = useState({ k: 1.6, x: 0, y: 0 }), [hovered, hover] = useState<Act>(), [size, setSize] = useState([innerWidth, innerHeight]), drag = useRef<{ x: number; y: number; pan: boolean; cx: number; cy: number; moved: boolean } | null>(null), [box, setBox] = useState<number[] | null>(null), [ruler, setRuler] = useState<number[] | null>(null);
  useEffect(() => { const f = () => { const { W, H } = extent(), k = Math.min(3.2, Math.max(innerWidth / W, innerHeight / H)); setSize([innerWidth, innerHeight]); setCam({ k, x: (innerWidth - W * k) / 2, y: (innerHeight - H * k) * .35 }); }; f(); addEventListener("resize", f); return () => removeEventListener("resize", f); }, [s.field.cols, s.field.rows]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const g = useG.getState(); if (g.card || document.querySelector("dialog[open],.results,.ask-panel") || e.target instanceof HTMLInputElement) return;
      if (e.code === "Space") { e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur?.(); next(); } else if ((e.ctrlKey || e.metaKey) && e.code === "KeyZ") { e.preventDefault(); undo(); }
      else if (e.key === "Escape") useG.setState({ act: null, picked: [], tool: "select", amount: "" });
      else if (g.picked.length && /^\d$/.test(e.key)) useG.setState({ amount: (g.amount + e.key).replace(/^0+/, "").slice(0, 3) }); else if (g.picked.length && e.key === "Backspace") useG.setState({ amount: g.amount.slice(0, -1) });
      else if (g.picked.length && e.key === "Enter") { e.preventDefault(); apply(e.shiftKey); } else if (g.picked.length && e.code === "KeyH") flip("hidden");
    };
    addEventListener("keydown", key); return () => removeEventListener("keydown", key);
  }, []);
  if (!s.units.length) return null;
  const me = current(), act = s.act ? actsOf(me).find(a => a.id === s.act) : undefined, tip = hovered ?? act;
  const at = (e: { clientX: number; clientY: number }): [number, number] => [(e.clientX - cam.x) / cam.k / CELL, (e.clientY - cam.y) / cam.k / CELL], cell = (m: number[]): Cell => [Math.floor(m[0]), Math.floor(m[1])];
  const onMap = (e: Press | React.MouseEvent | React.WheelEvent) => !!(e.target as Element).closest(".world");
  const down = (e: Press) => { if (!onMap(e) || (e.target as Element).closest("button")) return; drag.current = { x: e.clientX, y: e.clientY, pan: e.button !== 0, cx: cam.x, cy: cam.y, moved: false }; };
  const move = (e: Press) => {
    const m = at(e), c = cell(m); if (onMap(e)) useG.setState({ mouse: m, hover: c });
    if (s.tool === "fog" && drag.current && !drag.current.pan && onMap(e)) { brushFog(c, e.shiftKey); drag.current.moved = true; return; }
    const d = drag.current; if (!d || !d.moved && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 8) return; d.moved = true;
    if (d.pan) setCam(v => ({ ...v, x: d.cx + e.clientX - d.x, y: d.cy + e.clientY - d.y })); else if (s.tool === "ruler") setRuler([...at({ clientX: d.x, clientY: d.y }), ...m]); else if (s.tool === "select" && !act) setBox([Math.min(d.x, e.clientX), Math.min(d.y, e.clientY), Math.abs(e.clientX - d.x), Math.abs(e.clientY - d.y)]);
  };
  const up = (e: Press) => {
    const d = drag.current; drag.current = null; if (!d) return;
    if (d.moved) { if (box) { const a = at({ clientX: box[0], clientY: box[1] }), b = at({ clientX: box[0] + box[2], clientY: box[1] + box[3] }); useG.setState({ picked: s.units.filter(u => u.p[0] + .5 >= a[0] && u.p[0] + .5 <= b[0] && u.p[1] + .5 >= a[1] && u.p[1] + .5 <= b[1]).map(u => u.id), amount: "" }); setBox(null); } return; }
    if (d.pan) return useG.setState({ act: null, picked: [], tool: "select" });
    const m = at(e), c = cell(m), id = (e.target as Element).closest<HTMLElement>("[data-tok]")?.dataset.tok ?? s.units.find(u => cellsOf(u).some(q => q[0] === c[0] && q[1] === c[1]))?.id;
    if (s.phase === "place") { const own = id && unit(id)?.hero ? id : ""; if (hero && canPlace(hero, c)) { placeHero(hero, c); setHero(""); } else if (own) setHero(own); else if (id) pick(id, e.shiftKey || e.ctrlKey); else useG.setState({ picked: [] }); return; }
    if (act?.area) { const l = inArea(me, act, m).list; if (l.length) use(me, act, l.map(u => u.id)); return; }
    if (act) { const to = id && unit(id); if (to && reachable(me, act, to)) use(me, act, [to.id]); else if (conjures(act) && put(me, act, c)) return; else if (!id) useG.setState({ act: null }); return; }
    if (s.tool === "area") return useG.setState({ picked: s.units.filter(u => u.hp > 0 && Math.hypot(u.p[0] + .5 - m[0], u.p[1] + .5 - m[1]) <= s.radius).map(u => u.id), tool: "select", amount: "" });
    if (s.tool === "ruler") return setRuler(null);
    if (s.tool === "fog") return brushFog(c, e.shiftKey);
    const door = s.field.walls.findIndex(w => w.door && Math.hypot((w.a[0] + w.b[0]) / 2 - m[0], (w.a[1] + w.b[1]) / 2 - m[1]) < .38); if (door >= 0) return toggleDoor(door);
    if (id) pick(id, e.shiftKey || e.ctrlKey); else if (s.picked.length) useG.setState({ picked: [], amount: "" }); else walk(c);
  };
  const wheel = (e: React.WheelEvent) => { if (!onMap(e)) return; if (s.tool === "area") return useG.setState({ radius: Math.max(1, Math.min(8, s.radius - Math.sign(e.deltaY))) }); setCam(v => { const k = Math.max(.6, Math.min(3.6, v.k * (e.deltaY < 0 ? 1.12 : 1 / 1.12))); return { k, x: e.clientX - (e.clientX - v.x) * k / v.k, y: e.clientY - (e.clientY - v.y) * k / v.k }; }); };
  const last = s.picked.length ? unit(s.picked[s.picked.length - 1])! : null, spot = last ? place(last) : [0, 0];
  // Панель встаёт там, где закрывает меньше фигур и не ложится на журнал.
  function place(u: Unit): [number, number] {
    const px = cam.k * CELL, x0 = cam.x + u.p[0] * px, y0 = cam.y + u.p[1] * px, w = 328, h = 318; let best: [number, number] = [8, 108], score = Infinity;
    for (const x of [x0 + px * 1.12, x0 - w - px * .12, x0 + px / 2 - w / 2]) for (const y of [y0 - 70, y0 - h + px, y0 - h - 22, y0 + px * 1.2, y0]) {
      const X = Math.max(62, Math.min(size[0] - w - 8, x)), Y = Math.max(100, Math.min(size[1] - 112 - h, y));
      const over = s.units.reduce((n, q) => { const a = cam.x + q.p[0] * px, b = cam.y + q.p[1] * px, hit = a + px > X && a < X + w && b + px > Y && b < Y + h; return n + (hit ? q.id === u.id ? 60 : q.hp > 0 ? 10 : 2 : 0); }, 0) + (X + w > size[0] - 250 ? 7 : 0) + Math.hypot(X + w / 2 - x0, Y + h / 2 - y0) / 400;
      if (over < score) { score = over; best = [X, Y]; }
    }
    return best;
  }
  return <div className="gm phone" ref={view} onPointerDown={down} onPointerMove={move} onPointerUp={up} onWheel={wheel} onContextMenu={e => e.preventDefault()}>
    <div className={"world" + (act ? " aiming" : "") + " tool-" + s.tool} style={{ transform: `translate(${cam.x}px,${cam.y}px) scale(${cam.k})` }}><Board act={act} /></div><div className="vignette" />
    {box && <div className="box" style={{ left: box[0], top: box[1], width: box[2], height: box[3] }} />}
    {ruler && <svg className="ruler"><line x1={cam.x + ruler[0] * CELL * cam.k} y1={cam.y + ruler[1] * CELL * cam.k} x2={cam.x + ruler[2] * CELL * cam.k} y2={cam.y + ruler[3] * CELL * cam.k} /><text x={cam.x + ruler[2] * CELL * cam.k + 12} y={cam.y + ruler[3] * CELL * cam.k - 10}>{dist(cell(ruler), cell(ruler.slice(2)))} фт</text></svg>}
    <nav className="rail" aria-label="Инструменты">{([["select", IconPointer, "Выбор"], ["area", IconCircleDashed, "Область · колесо меняет радиус"], ["ruler", IconRuler2, "Линейка"], ["fog", IconCloudFog, "Открыть туман · Shift закрывает"]] as const).map(([k, I, n]) => <button key={k} aria-pressed={s.tool === k} aria-label={n} data-tip={n} onClick={() => { setRuler(null); useG.setState({ tool: k, act: null, picked: [] }); }}><I size={21} /></button>)}<button aria-pressed={asking} aria-label="Попросить проверку" data-tip="Попросить проверку" onClick={() => setAsking(!asking)}><IconMessageQuestion size={21} /></button>{s.tool === "area" && <b>{s.radius * 5}</b>}</nav>
    {back && <button className="to-mob" onClick={back}><IconArrowBackUp size={20} />{backTo}</button>}{finish && s.phase === "fight" && !over() && <button className={"stop-fight" + (stop ? " sure" : "")} aria-label="Закончить бой" data-tip={stop ? "Нажми ещё раз" : "Закончить бой"} onClick={() => stop ? (setStop(false), setSum(true)) : setStop(true)} onBlur={() => setStop(false)}><IconFlag size={19} /></button>}{!!s.waves.length && <div className="waves-call">{s.waves.map((w, i) => <button key={i} aria-label={"Подкрепление. " + w.name} data-tip={w.round ? "Само на раунде " + w.round : "Вызвать подкрепление"} onClick={() => callWave(i)}><IconUsersPlus size={19} />{w.units.slice(0, 4).map(u => <Face key={u.id} u={u} size={28} />)}{w.round && <b>{w.round}</b>}</button>)}</div>}<Order /><Tv /><Log />
    {s.phase === "fight" && tip && !me.hero && <div className="sight"><h2>{tip.name}</h2><div className="lean"><MechanicPrice value={actPrice(tip)} /><EffectsPreview parts={formula(tip)} /><Facts items={facts(tip)} />{tip.status && <Art art={tip.status} size={22} />}{tip.onHit && <span className="then"><Facts items={tip.onHit.ability && { kind: "save", ability: RU[tip.onHit.ability], dc: tip.onHit.dc }} /><Art art={tip.onHit.status} size={22} /></span>}</div></div>}
    {s.phase === "place" ? <Muster chosen={hero} choose={setHero} /> : <Turn hover={hover} />}
    {finish && over() && !s.busy && !sum && <div className="victory"><h2>Врагов не осталось</h2><button className="fight" onClick={() => setSum(true)}><IconFlag size={20} />Итоги боя</button></div>}
    {asking && <AskPanel close={() => setAsking(false)} />}{sum && finish && <Results back={() => setSum(false)} done={finish} />}
    {last && !act && !sum && <Quick x={spot[0]} y={spot[1]} />}
    {s.card && <Examine gm u={unit(s.card)!} close={() => useG.setState({ card: null })} />}
  </div>;
}
