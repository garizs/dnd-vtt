import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as Press } from "react";
import { derive } from "../rules/derive";
import { turnOf } from "../rules/turn";
import { useStore } from "../state/store";
import { Art } from "../ui/Art";
import { AbilityInfo } from "../ui/AbilityInfo";
import { DiceRow, RolledDie } from "../ui/Dice";
import { Vitals } from "../ui/Vitals";
import { damageColor } from "../ui/library/damage";
import { ECO_ICON } from "../ui/library/Economy";
import { AttackBonus, EffectsPreview, Facts, MechanicCard, MechanicPrice, weaponEffects } from "../ui/library/Mechanics";
import { CalcParts } from "../ui/library/Dice";
import { RollOutcome } from "../ui/library/Outcomes";
import { ItemInfo } from "../ui/tabs/ItemInfo";
import { SpellRead } from "../ui/tabs/SpellCard";
import { weaponArt } from "../ui/tabs/useWeaponAttack";
import { Button } from "../ui/library/Button";
import { createPortal } from "react-dom";
import { paint } from "./landscape";
import { Study } from "./Study";
import { DiceChoice, Throw } from "./Throw";
import { Asked, Down, Free, MyEffects, Won } from "./Moments";
import { key } from "./path";
import { formatDice, parseDice } from "../rules/dice";
import { beast, answer, canStop, chaser, examine, confirmHit, dist, endTurn, go, goRoute, landed, rollInitiative, rolledInit, standing, makeMain, moveMap, pagesOf, point, ready, lands, within, respond, riders, say, select, spared, speed, targets, toggleRider, useB,
  BUSH, STABLE, mineOf, type Cell, type Fx, type Info, type Tile, type Unit } from "./model";
import { useKnown } from "../gm/known";

const W = 844, H = 475, CELL = 52.75;
const ROMAN = ["", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX"];
// Центр дуги в 58 точках от угла, углы идут от горизонтали вверх.
const C = 58, at = (r: number, deg: number, d = 54): CSSProperties => { const a = deg * Math.PI / 180; return { right: C + r * Math.cos(a) - d / 2, bottom: C + r * Math.sin(a) - d / 2, width: d, height: d }; };
const PLACE: [number, number][] = [[98, 45], [98, 0], [98, 90], [163, 45], [163, 22.5], [163, 67.5], [163, 0], [163, 90]];
const ICONS: Record<string, string> = {
  atk: "M14.5 17.5 3 6V3h3l11.500 11.500M13 19l6-6M16 16l4 4M19 21l2-2M14.500 6.500 18 3h3v3l-3.500 3.500M5 14l4 4M7 17l-3 3M3 19l2 2",
  com: "M4 16v-2.400C4 11.500 3 10.500 3 8c0-2.700 1.500-6 4.500-6C9.400 2 10 3.800 10 5.500c0 3.100-2 5.700-2 8.700V16a2 2 0 1 1-4 0ZM20 20v-2.400c0-2.100 1-3.100 1-5.600 0-2.700-1.500-6-4.500-6C14.600 6 14 7.800 14 9.500c0 3.100 2 5.700 2 8.700V20a2 2 0 1 0 4 0ZM16 17h4M4 13h4",
  bag: "M6 9h12l1 11H5zM9 9V6a3 3 0 0 1 6 0v3",
};

// ── Поле ──
/** secret — бросок врага глазами игрока: кость крутится, но грани, суммы и сложности нет. */
export function Effect({ fx, secret }: { fx: Fx; secret?: boolean }) {
  const style = { "--d": (fx.delay ?? 0) + "ms" } as CSSProperties;
  if (fx.kind === "save") return <SaveDie fx={fx} secret={secret} />;
  if (fx.kind === "dice") return <DamageDice faces={fx.faces!} />;
  if (fx.kind === "icon") return <span className="fx icon" style={style}><Art art={fx.art!} size={54} /></span>;
  if (fx.kind === "number") return <span className="fx number" style={{ ...style, color: fx.tone ? damageColor(fx.tone) : undefined }}>{fx.tone && fx.tone !== "healing" && <Art art={"damage:" + fx.tone} size={20} />}{fx.text}</span>;
  return <span className={"fx stamp " + (fx.ok ? "ok" : "no")} style={style}>{fx.text}</span>;
}
/** Кости урона катятся до того, как числа вычтутся из хитов. */
function DamageDice({ faces }: { faces: NonNullable<Fx["faces"]> }) { return <span className="fx roll-dice"><DiceRow faces={faces} animate tones={faces.map(x => x.type)} /></span>; }
function SaveDie({ fx, secret }: { fx: Fx; secret?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null), rolling = useRolling(700 + (fx.delay ?? 0));
  return <span ref={ref} className={"fx save " + (rolling ? "" : fx.text ? "" : fx.ok ? "ok" : "no")}>
    {secret && !rolling ? <div className="die landed" role="img" aria-label="Бросок врага"><svg viewBox="0 0 100 100" aria-hidden="true"><path d="M50 2 L93 26 V74 L50 98 L7 74 V26 Z" className="die-body" /></svg></div> : <RolledDie face={{ d: 20, v: fx.die! }} rolling={rolling} />}{!rolling && !fx.text && <i>{fx.ok ? "✓" : "✕"}</i>}{!secret && !rolling && fx.sum != null && fx.need == null && <small>{fx.sum}</small>}{!secret && !rolling && fx.sum != null && fx.need != null && <small>{fx.sum} {fx.sum >= fx.need ? "≥" : "<"} {fx.need}</small>}</span>;
}
function useRolling(ms: number) { const [on, set] = useState(true); useEffect(() => { const t = window.setTimeout(() => set(false), ms); return () => clearTimeout(t); }, [ms]); return on; }

function Token({ u, tile, fx }: { u: Unit; tile?: Tile; fx: Fx[] }) {
  const s = useB(), mine = u.id === s.hero;
  let mark = "";
  if (tile) {
    const hit = targets(tile).some(x => x.id === u.id), can = tile.kind === "enemy" ? !!u.foe : tile.kind === "ally" ? !u.foe : false;
    mark = spared(tile).includes(u.id) ? "safe" : hit && (tile.kind !== "self") ? (tile.kind === "area" || u.foe ? "aim" : "aim good") : can ? within(tile, u) ? "can" + (u.foe ? "" : " good") : "far" : "";
  } else if (s.flow?.targets.includes(u.id) && s.flow.step !== "save" && s.flow.step !== "reduce") mark = "locked";
  return <div className={["tok", mine ? "me" : "", mark, s.route?.hits.some(h => h.id === u.id) ? "chaser" : "", u.hp <= 0 ? u.foe ? "dead" : "down" : "", mine && s.hidden ? "hiding" : "", fx.some(f => f.kind === "number" && f.tone !== "healing") ? "struck" : ""].join(" ")} data-tok={u.id}
    style={{ "--c": u.color, left: u.p[0] * CELL + 3.4, top: u.p[1] * CELL + 3.4 } as CSSProperties} role="img" aria-label={u.name + (u.status.length ? ", есть эффект" : "")}>
    {u.art ? <Art art={u.art} size={38} /> : u.id.toUpperCase()}
    {s.route?.hits.some(h => h.id === u.id) && <span className="will">◆</span>}
    {mark === "safe" && <span className="ward"><Art art="feature:sculpt-spells" size={20} /></span>}
    {u.hp <= 0 && !u.foe && <span className={"lying" + (u.status.includes(STABLE) ? " ok" : "")}>{u.status.includes(STABLE) ? "✓" : "✚"}</span>}
    {u.status.some(a => a !== STABLE) && <span className="status">{u.status.filter(a => a !== STABLE).slice(-3).map(a => <Art key={a} art={a} size={19} />)}</span>}
    {fx.map(f => <Effect key={f.id} fx={f} secret={!!u.foe} />)}
  </div>;
}
function Board({ tile }: { tile?: Tile }) {
  const s = useB(), me = s.units.find(u => u.id === s.hero), ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => { if (ref.current) paint(ref.current); }, []);
  if (!me) return null;
  const free = (s.moment === "turn" || s.moment === "free") && !tile && !s.flow && !s.marching, map = free ? moveMap() : null, cells: Cell[] = [];
  if (free || tile?.kind === "place" || tile?.order) for (let x = 0; x < 16; x++) for (let y = 0; y < 9; y++) if (tile?.order ? lands(tile, [x, y]) : tile ? dist(me.p, [x, y]) <= tile.reach && !s.units.some(u => u.p[0] === x && u.p[1] === y) : canStop(map!, [x, y])) cells.push([x, y]);
  const px = (n: number) => (n + .5) * CELL, reach = tile && tile.kind !== "self" && tile.kind !== "place" && !tile.order && tile.reach < 100 ? (tile.reach / 5 + .5) * CELL : 0;
  return <><canvas ref={ref} width={1600} height={900} /><div className="field" data-field>
    {cells.map(([x, y]) => <i key={x + "-" + y} className={tile ? "jump" : map!.get(key([x, y]))!.danger ? "risky" : ""} style={{ left: x * CELL, top: y * CELL }} />)}
    {(s.hint || s.moment === "free") && BUSH.map(b => <b key={b.join()} className={"bush" + (s.hint ? " call" : "")} style={{ left: b[0] * CELL, top: b[1] * CELL }} />)}
    {s.zone.map(k => { const [x, y] = k.split(",").map(Number); return <i key={"z" + k} className="entry" style={{ left: x * CELL, top: y * CELL }} />; })}
    {s.route && <svg className="route" viewBox={`0 0 ${W} ${H}`}><polyline points={[me.p, ...s.route.path].map(p => px(p[0]) + "," + px(p[1])).join(" ")} />{s.route.hits.map(h => { const f = s.units.find(u => u.id === h.id)!.p; return <line key={h.id} x1={px(f[0])} y1={px(f[1])} x2={px(h.at[0])} y2={px(h.at[1])} />; })}</svg>}
    {reach > 0 && <b className="reach" style={{ left: px(me.p[0]) - reach, top: px(me.p[1]) - reach, width: reach * 2, height: reach * 2 }} />}
    {s.patches.map(q => <b key={q.art} className={"patch" + (q.square ? " square" : "")} role="img" aria-label={q.name} style={{ left: (q.at[0] - q.r) * CELL, top: (q.at[1] - q.r) * CELL, width: q.r * 2 * CELL, height: q.r * 2 * CELL }}><Art art={q.art} size={46} /></b>)}
    {tile?.kind === "place" && s.at && <b className="land" style={{ left: s.at[0] * CELL, top: s.at[1] * CELL }}><Art art={tile.spell?.access.spell.id === "misty-step" ? me.art! : tile.art} size={36} /></b>}
    {s.aura && <b className="aura" style={{ left: px(me.p[0]) - 3.5 * CELL, top: px(me.p[1]) - 3.5 * CELL, width: 7 * CELL, height: 7 * CELL }} />}
    {tile?.kind === "area" && s.at && (tile.square ? <b className="aoe square" style={{ left: (s.at[0] - tile.r!) * CELL, top: (s.at[1] - tile.r!) * CELL, width: tile.r! * 2 * CELL, height: tile.r! * 2 * CELL, "--ink": ink(tile) } as CSSProperties} />
      : <b className="aoe" style={{ left: px(s.at[0]) - tile.r! * CELL, top: px(s.at[1]) - tile.r! * CELL, width: tile.r! * 2 * CELL, height: tile.r! * 2 * CELL, "--ink": ink(tile) } as CSSProperties} />)}
  </div>{s.units.filter(u => u.p[0] >= 0).map(u => <Token key={u.id} u={u} tile={tile} fx={s.fx.filter(f => f.unit === u.id)} />)}
    {s.things.filter(x => x.id !== tile?.order?.id || !s.at || x.p.join() === s.at.join()).map(x => <Spectre key={x.id} name={x.name} art={x.art} color={x.color} p={x.p} shared={s.units.some(u => u.hp > 0 && u.p.join() === x.p.join())} id={x.id} />)}{tile?.thing && s.at && s.at.join() !== tile.order?.p.join() && <Spectre ghost name={tile.name} art={tile.art} color={me.color} p={s.at} />}</>;
}
const Spectre = ({ id, name, art, color, p, ghost, shared }: { id?: string; name: string; art: string; color: string; p: Cell; ghost?: boolean; shared?: boolean }) => <div className={"thing" + (ghost ? " ghost" : "") + (shared ? " shared" : "")} data-thing={id} role="img" aria-label={name} style={{ "--c": color, left: p[0] * CELL, top: p[1] * CELL } as CSSProperties}><Art art={art} size={44} /></div>;
const ink = (t: Tile) => t.effects[0]?.type ? damageColor(t.effects[0].type) : "#9bccff";

// ── Кнопки ──
function Skill({ t, style, main, series, on }: { t: Tile; style: CSSProperties; main?: boolean; on?: boolean; series?: { left: number; max: number } }) {
  const shake = useB(s => s.shake === t.key);
  return <button className={["skill", t.eco, main ? "main" : "", t.why ? "off" : "", shake ? "shake" : "", on ? "auto" : ""].join(" ")} style={style} data-tile={t.key} aria-pressed={on} aria-label={t.name + (t.why ? ", " + t.why : "")}>
    <Art art={t.art} size={main ? 62 : 42} />{t.mark && <q>{t.mark}</q>}<em>{ECO_ICON[t.eco]}</em>
    {series && series.max > 1 && <span className="series">{Array.from({ length: series.max }, (_, i) => <i key={i} className={i < series.left ? "" : "gone"} />)}</span>}
  </button>;
}
const Yes = ({ art, label, onClick, disabled, react }: { art: string; label: string; onClick: () => void; disabled?: boolean; react?: boolean }) =>
  <button className={"skill main yes" + (react ? " react" : "")} style={at(0, 0, 78)} aria-label={label} disabled={disabled} onClick={onClick}><Art art={art} size={58} /><em>✓</em></button>;
/** Одна большая кнопка в углу для окон, где решение единственное. */
export const Corner = ({ art, label, onClick }: { art: string; label: string; onClick: () => void }) => <div className="arc"><Rings /><Yes art={art} label={label} onClick={onClick} /></div>;
const No = ({ label, onClick }: { label: string; onClick: () => void }) => <button className="skill side" style={at(98, 0, 50)} aria-label={label} onClick={onClick}>✕</button>;

function Rings({ wide, spent }: { wide?: boolean; spent?: Record<"action" | "bonus" | "reaction", boolean> }) {
  const c = 270 - C, ring = (r: number, w: number, o: number, dash?: string) => <circle cx={c} cy={c} r={r} fill="none" stroke="#efcf97" strokeWidth={w} opacity={o} strokeDasharray={dash} />;
  return <><svg className="rings" viewBox="0 0 270 270" aria-hidden="true">{ring(48, 1, .5)}{wide && <>{ring(130, .8, .3, "1 5")}{ring(203, 1, .4)}</>}</svg>
    {spent && (["reaction", "bonus", "action"] as const).map((k, i) => <span key={k} className={"gem " + k + (spent[k] ? " gone" : "")} role="img"
      aria-label={{ action: "Действие", bonus: "Бонусное действие", reaction: "Реакция" }[k] + (spent[k] ? " потрачено" : " есть")} style={at(203, 45 + (i - 1) * 9, 26)}>{ECO_ICON[k]}</span>)}</>;
}

function Card({ info, close }: { info: Info; close: () => void }) {
  const c = useStore(s => s.chars[useB.getState().hero]), sheet = useMemo(() => derive(c), [c]);
  if ("spell" in info) return <SpellRead c={c} id={info.spell.spell.id} classId={info.spell.classId} onClose={close} />;
  if ("act" in info) return <AbilityInfo c={c} sheet={sheet} cards={[info.act]} onClose={close} />;
  if ("item" in info) return <ItemInfo c={c} sheet={sheet} uid={info.item} battle onClose={close} />;
  if ("weapon" in info && c.inventory.some(i => i.uid === info.weapon.uid)) return <ItemInfo c={c} sheet={sheet} uid={info.weapon.uid} thrown={info.thrown} battle onClose={close} />;
  if ("weapon" in info) return <MechanicCard open kind="weapon" mode="read" title={info.weapon.name} art={weaponArt(c, info.weapon)} onClose={close} footer={<Button variant="secondary" onClick={close}>Закрыть</Button>}
    effects={weaponEffects(info.weapon)} detail={{ kind: "attack", bonus: info.weapon.toHit.value }}><CalcParts calc={info.weapon.toHit} signed layout="paragraphs" /><p>{info.weapon.damageParts.join(" ")}</p></MechanicCard>;
  return <MechanicCard open kind="stat" mode="read" title={c.name} subtitle={sheet.casting[0]?.className ?? "Монах"} art={"badge:" + c.classes[0].subclassId} onClose={close}><div className="personal-combat"><Vitals c={c} sheet={sheet} side={null} onSpell={() => {}} onAct={() => {}} /></div><DiceChoice /></MechanicCard>;
}

/** Одна и та же кнопка внизу карточки заклинания, оружия и умения. */
function MakeMain({ id }: { id: string }) {
  const [foot, find] = useState<Element | null>(null); useEffect(() => { find([...document.querySelectorAll("dialog[open] .sheet-footer")].at(-1) ?? null); }, [id]);
  return foot && createPortal(<Button variant="primary" className="make-main" onClick={() => makeMain(id)}>Сделать главным</Button>, foot);
}
// ── Экран ──
export function Phone({ menu }: { menu?: () => void }) {
  const s = useB(), c = useStore(x => x.chars[s.hero]), roll = useStore(x => x.lastRoll), prompt = useStore(x => x.physicalPrompt);
  // Итог, посчитанный игроком, приходит без граней: катить нечего, исход наступает сразу.
  useEffect(() => { if (roll && !roll.faces?.length && !prompt) landed(roll); }, [roll?.id, !!prompt]);
  const view = useRef<HTMLDivElement>(null), world = useRef<HTMLDivElement>(null), press = useRef<{ key: string; x: number; y: number; on: boolean; timer: number } | null>(null), mute = useRef(false);
  // Адресная строка браузера съедает высоту: на низком экране страницы встают в два столбца.
  const [low, setLow] = useState(innerHeight < 362);
  const p = useMemo(() => c && pagesOf(c, derive(c)), [c, s.main]);
  useEffect(() => {
    const fit = () => { setLow(innerHeight < 362); const w = innerWidth, h = innerHeight, k = Math.max(w / W, h / H, .95), x = Math.min(0, Math.max(w - W * k, w / 2 - CELL * 8.3 * k)); if (world.current) world.current.style.transform = `translate(${x}px,${-(H * k - h) * .45}px) scale(${k})`; };
    fit(); addEventListener("resize", fit); return () => removeEventListener("resize", fit);
  }, [!!p]);
  if (!p || !s.units.length) return null;
  const sheet = derive(c), t = turnOf(c), tile = s.sel ? p.all.find(x => x.key === s.sel) : undefined, me = s.units.find(u => u.id === s.hero)!;
  const page = p.pages.find(x => x.id === s.page) ?? p.pages[0], chunks = Math.ceil(page.tiles.length / 7), big = page.tiles.length > 8, k = s.more % chunks, list = big ? page.tiles.slice(k * 7, k * 7 + 7) : page.tiles;
  const outside = ["other", "hurt", "save", "flee", "before", "down", "wait", "free", "won"].includes(s.moment), idle = !tile && !s.flow && !s.ask && !s.route && !s.marching, two = p.pages.length > 6 || low && p.pages.length > 4;
  const spent = { action: !!t.action && !p.attacks.left, bonus: !!t.bonus, reaction: !!t.reaction };
  const cell = (e: { clientX: number; clientY: number }): Cell => { const r = view.current!.querySelector("[data-field]")!.getBoundingClientRect(); return [Math.floor((e.clientX - r.left) / r.width * 16), Math.floor((e.clientY - r.top) / r.height * 9)]; };
  const down = (e: Press) => {
    if ((e.target as Element).closest(".study")) return;
    const key = (e.target as Element).closest<HTMLElement>("[data-tile]")?.dataset.tile; mute.current = false; if (!key) return;
    press.current = { key, x: e.clientX, y: e.clientY, on: false, timer: window.setTimeout(() => { const x = p.all.find(q => q.key === key); press.current = null; mute.current = true; if (x) useB.setState({ info: x.info, held: x.eco !== "reaction" && x.key !== p.main.key ? x.key : null }); }, 430) };
  };
  const move = (e: Press) => { const q = press.current; if (!q) return;
    if (!q.on && Math.hypot(e.clientX - q.x, e.clientY - q.y) > 16) { clearTimeout(q.timer); if (outside || !select(q.key)) { press.current = null; mute.current = true; return; } q.on = true; }
    if (q.on) point(cell(e), true); };
  const up = () => { const q = press.current; if (!q) return; clearTimeout(q.timer); if (q.on) mute.current = true; press.current = null; };
  const click = (e: React.MouseEvent) => {
    if (mute.current) { mute.current = false; return; }
    const el = e.target as Element; if (el.closest(".study")) return; const key = el.closest<HTMLElement>("[data-tile]")?.dataset.tile;
    if (key) { const x = p.all.find(q => q.key === key); if (outside && key.includes("opportunity-attack")) { useB.setState({ auto: { ...s.auto, [s.hero]: !s.auto[s.hero] } }); say(s.auto[s.hero] ? "Вслед: спросить меня" : "Вслед: бью сам"); } else if (outside) useB.setState({ info: x!.info }); else select(key); return; }
    if (el.closest("[data-field],[data-tok]")) point(cell(e));
  };
  const reply = s.ask ? answer() : undefined, options = roll && s.landed && s.flow?.step === "attack" ? riders(roll) : [], tap = s.landed && s.flow?.step === "attack" && options.length > 0;
  const chosen = options.find(r => s.picked.includes(r.id));
  return <div className={"phone" + (innerWidth < 800 ? " small" : "")} ref={view} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onClick={click} onContextMenu={e => e.preventDefault()}>
    <div className="world" ref={world}><Board tile={tile} /></div><div className={"shade" + (idle && !outside ? "" : " light")} />
    <button className="hero" aria-label={`${c.name}, ${me.hp} из ${me.max} хитов, КД ${sheet.ac.value}`} onClick={() => useB.setState({ info: { hero: true } })}>
      <span className="ring" style={{ "--hp": 360 * me.hp / me.max + "deg" } as CSSProperties}><Art art={me.art!} size={42} /></span><b>{me.hp}</b>
      {c.concentration && <span className="conc"><Art art={"spell:" + c.concentration} size={26} /></span>}
    </button>
    <div className={"turns" + (["free", "won"].includes(s.moment) ? " off" : "")}>{(s.order.length ? s.order.map(x => x.id) : ["nor", "lev", "mira", "В", "Ф", "к"]).map(id => s.units.find(u => u.id === id)!).filter(u => (u.hp > 0 || !u.foe) && u.p[0] > -9 || s.moment === "before").map(u =>
      <button key={u.id} disabled={!u.foe} aria-label={u.foe ? "Осмотреть. " + u.name : u.name} data-look={u.foe ? u.id : undefined} onClick={() => examine(u.id)} className={s.moment === "before" ? u.id === s.hero ? "now" : "" : u.id === (outside ? s.moment === "save" ? "Ф" : s.moment === "flee" ? "к" : "В" : s.hero) ? "now" : ""} style={{ "--c": u.color } as CSSProperties}>{u.art ? <Art art={u.art} size={24} /> : u.id.toUpperCase()}{s.moment === "before" && <b>{s.order.find(x => x.id === u.id)?.init}</b>}</button>)}</div>

    {idle && !outside && <>
      <nav className={"tabs" + (two ? " two" : "")} aria-label="Страницы действий">{p.pages.map(x => <button key={x.id} className={"tab" + (x.tiles.every(q => q.why) ? " dry" : "")} aria-pressed={page.id === x.id} aria-label={x.name} onClick={() => useB.setState({ page: x.id, more: 0 })}>
        {x.level ? <strong>{ROMAN[x.level]}</strong> : x.res ? <Art art={"resource:" + x.res} size={24} /> : <svg viewBox="0 0 24 24" aria-hidden="true"><path d={ICONS[x.id]} /></svg>}
        {x.max != null && <span className={"pips " + (x.res ?? "")}>{Array.from({ length: x.max }, (_, i) => <i key={i} className={i < x.left! ? "" : "e"} />)}</span>}
      </button>)}</nav>
      <div className="arc"><Rings wide spent={spent} />{list.map((x, i) => <Skill key={x.key} t={x} style={at(...PLACE[i])} />)}
        {big && <button className="skill side more" style={at(...PLACE[7])} aria-label="Другие действия страницы" onClick={() => useB.setState({ more: s.more + 1 })}>{k === chunks - 1 ? "↺" : "+" + (page.tiles.length - (k + 1) * 7)}</button>}
        <Skill t={p.main} style={at(0, 0, 78)} main series={p.main.weapon && p.attacks} /></div>
      <div className="walk" role="img" aria-label={`Осталось ${speed() - s.moved} футов движения`}><u><i style={{ width: 100 * (speed() - s.moved) / speed() + "%" }} /></u><b>{speed() - s.moved}</b></div>
      <button className={"end" + (spent.action && spent.bonus ? " glow" : "")} onClick={endTurn}>Конец<br />хода</button>
    </>}

    {tile && <><div className="sight"><h2>{tile.name}</h2><div className="lean">
        <MechanicPrice value={tile.price ?? { kind: "action", text: "" }} /><EffectsPreview parts={tile.effects} /><Facts items={tile.facts} />
        {!ready(tile) && <span className="ask">{tile.kind === "place" || tile.thing ? "Куда?" : "Нет цели рядом"}</span>}
        {c.concentration && tile.facts.some(f => typeof f === "object" && f.kind === "concentration") && <span className="swap" role="img" aria-label="Прервёт текущую концентрацию"><Art art={"spell:" + c.concentration} size={24} /></span>}</div></div>
      <div className="arc"><Rings /><Yes art={tile.art} label={"Применить. " + tile.name} disabled={!ready(tile)} onClick={go} /><No label="Отмена" onClick={() => useB.setState({ sel: null })} />
        {tile.spell?.access.spell.id === "fireball" && c.classes[0].subclassId === "evocation" && targets(tile).some(u => !u.foe && u.id !== s.hero) &&
          <button className={"skill rider" + (s.sculpt ? " on" : "")} style={at(98, 90, 54)} aria-pressed={s.sculpt} aria-label="Построение заклинаний. Союзники не пострадают" onClick={() => useB.setState({ sculpt: !s.sculpt })}><Art art="feature:sculpt-spells" size={42} /></button>}</div></>}

    {s.study && <Study low={low} />}
    {s.flow && prompt?.groups && <Throw key={prompt.label + prompt.formula} prompt={prompt} />}
    {s.flow && roll && !prompt && <div className={"outcome roll" + (s.study ? " over-study" : "")} key={roll.id}><RollOutcome roll={roll} animate={!roll.hand} landed={s.landed} land={() => landed(roll)} />
      {chosen && <div className="chosen"><b>{chosen.label}</b><span className="lean">{chosen.price && <MechanicPrice value={chosen.price} />}<Facts items={chosen.detail ?? []} /></span></div>}</div>}
    {tap && <div className="arc"><Rings />{options.slice(0, 5).map((r, i) => <button key={r.id} className={"skill rider" + (s.picked.includes(r.id) ? " on" : "")} style={at(...([[98, 45], [98, 90], [98, 0], [163, 67.5], [163, 22.5]] as [number, number][])[i])}
        aria-pressed={s.picked.includes(r.id)} aria-label={r.label} onClick={() => toggleRider(r.id)}><Art art={r.art ?? ""} size={42} /></button>)}
      <Yes art={roll!.art ?? ""} label="Бросить урон" onClick={confirmHit} /></div>}

    {["down", "wait"].includes(s.moment) && <Down />}{s.moment === "free" && <Free />}{s.asked && !s.flow && <Asked />}{s.moment === "won" && <Won />}{!["down", "wait", "won"].includes(s.moment) && !s.study && !s.flow && !!mineOf(c).length && <MyEffects list={mineOf(c)} />}
    {s.moment === "before" && !s.flow && (rolledInit() ? <div className="arc"><Rings /><span className="wait calm" style={at(0, 0, 78)} role="img" aria-label="Ждём остальных"><Art art="die:D20" size={52} /></span></div>
      : <div className="arc"><Rings /><Yes art="die:D20" label={standing() ? "Бросить инициативу" : "Сначала выбери место в зелёной зоне"} disabled={!standing()} onClick={rollInitiative} /></div>)}
    {s.moment === "before" && !s.flow && !standing() && <div className="sight pick-place"><h2>Где встанешь?</h2></div>}
    {s.moment === "other" && !s.flow && <div className="arc"><Rings spent={{ action: true, bonus: true, reaction: !!t.reaction }} />{p.react.map((x, i) => <Skill key={x.key} t={x} style={at(98, [0, 45, 90][i] ?? 0)} on={x.key.includes("opportunity-attack") && s.auto[s.hero]} />)}<span className={"wait" + (t.reaction ? " gone" : "")} style={at(0, 0, 78)}>◆</span></div>}
    {s.ask?.kind === "hit" && <><div className="versus"><span><Art art="die:D20" size={34} /><b>{s.ask.total}</b></span><i>▸</i><span className="ac"><b>{sheet.ac.value}</b>{reply?.spell && <><i>→</i><b className="up">{sheet.ac.value + 5}</b></>}</span>{reply?.spell && <span className="lean"><MechanicPrice value={{ kind: "slot", level: reply.spell.slot }} /></span>}
        {reply?.act && <span className="lean less"><Art art={"damage:piercing"} size={26} /><b>{s.ask.damage}</b><span className="up">−<EffectsPreview parts={reply.effects} /></span></span>}</div>
      {s.ask.ready && <div className="arc"><Rings />{reply ? <><Yes react art={reply.art} label={"Ответить. " + reply.name} onClick={() => respond(true)} /><No label="Принять удар" onClick={() => respond(false)} /></>
        : <Yes art="damage:slashing" label="Принять удар" onClick={() => respond(false)} />}</div>}</>}
    {s.route && <><div className="versus">{s.route.hits.map(h => { const u = s.units.find(x => x.id === h.id)!; return <span key={h.id} className="lean foe-hit"><b style={{ color: u.color }}>{u.id.toUpperCase()}</b>{useKnown.getState().by[beast(h.id).kind]?.includes("acts") ? <><AttackBonus bonus={u.foe!.strike[0]} /><EffectsPreview parts={[{ kind: "damage", formula: formatDice(parseDice(u.foe!.strike[1])), type: u.foe!.strike[2] }]} /></> : <Art art={"damage:" + u.foe!.strike[2]} size={26} />}</span>; })}<i>▸</i><span className="ac"><b>{sheet.ac.value}</b></span></div>
      <div className="arc"><Rings /><Yes react art="feature:base:opportunity-attack" label="Идти под удар" onClick={goRoute} /><No label="Остаться" onClick={() => useB.setState({ route: null })} /></div></>}
    {s.ask?.kind === "chase" && (() => { const a = chaser(); return <><div className="versus"><Art art={weaponArt(c, a)} size={40} /><AttackBonus bonus={a.toHit.value} /><span className="lean"><EffectsPreview parts={weaponEffects(a)} /></span></div>
      <div className="arc"><Rings /><Yes react art="feature:base:opportunity-attack" label="Ударить вслед" onClick={() => respond(true)} /><No label="Сберечь реакцию" onClick={() => respond(false)} /></div></>; })()}
    {s.ask?.kind === "save" && <><div className="versus"><Art art="spell:hold-person" size={40} /><b>МДР</b><i>◂</i><AttackBonus bonus={sheet.saves.wis.calc.value} /></div>
      <div className="arc"><Rings /><Yes art="die:D20" label="Бросить спасбросок Мудрости" onClick={() => respond(true)} /></div></>}
    {menu && <button className="dots" aria-label="Выбрать героя и момент" onClick={menu}>⋯</button>}
    {s.toast && <div className="toast" role="status">{s.toast}</div>}
    {s.info && <Card info={s.info} close={() => useB.setState({ info: null, held: null })} />}{s.info && s.held && <MakeMain id={s.held} />}
  </div>;
}

