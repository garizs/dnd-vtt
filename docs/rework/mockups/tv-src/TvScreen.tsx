import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Art } from "../ui/Art";
import { DiceRow } from "../ui/Dice";
import { damageColor } from "../ui/library/damage";
import { Effect } from "../battle/Phone";
import { key } from "../battle/path";
import { MapImage } from "../gm/MapImage";
import { Conjured, Marks } from "../gm/Gm";
import { mid } from "../gm/field";
import { dead, onMap, over, unit, useG, type Entry, type Unit } from "../gm/model";

const CELL = 52.75, px = (n: number) => n * CELL;
/** Публичный взгляд. Всё, чего игроки не должны знать, отбрасывается здесь, до отрисовки. В столе это делает сервер. */
const open = (u: Unit) => !u.hidden && !useG.getState().field.fog.includes(key(u.p));
const Seat = ({ u, now, init }: { u: Unit; now?: boolean; init?: boolean }) => <span className={"tv-seat" + (now ? " now" : "") + (dead(u) ? " dead" : u.hp <= 0 ? " down" : "")} style={{ "--c": u.color } as CSSProperties}><i><Art art={u.art ?? ""} size={now ? 96 : 66} />{u.tag && <s>{u.tag}</s>}</i>{init ? <b>{u.init}</b> : (u.hero || u.open) && <u><em style={{ width: 100 * u.hp / u.max + "%" }} /></u>}</span>;

/** Последнее открытое действие крупно: кто, чем, по кому, кости, исход. */
function Now({ e }: { e: Entry }) {
  const who = e.who ? unit(e.who) : undefined, hits = e.hits.filter(h => open(unit(h.unit)!)), one = hits[0], d20 = useMemo(() => one?.kept != null ? one.die!.map((v, i) => ({ d: 20, v, dropped: one.die!.length > 1 && (v !== one.kept || i > 0 && one.die![0] === one.die![1]) })) : [], [one?.kept, one?.die]), dice = useMemo(() => e.dice ?? [], [e.dice]);
  // Бросает тот, кто атакует, а спасбросок бросает цель. У врага виден только итог атаки: ни граней, ни бонуса, ни сложности.
  const save = one?.mark === "ok" || one?.mark === "fail", ours = !!(save ? unit(one!.unit) : who)?.hero, total = one?.total != null && (ours || !save && one.kept !== 20 && one.kept !== 1);
  const word = one && { hit: "Попал", crit: "Крит!", miss: "Мимо", ok: "Устоял", fail: "Не устоял" }[one.mark ?? "ok"];
  return <section className="tv-now" aria-live="polite"><div className="line">{who && open(who) && <span className="big-face" style={{ "--c": who.color } as CSSProperties}><Art art={who.art ?? ""} size={92} /></span>}<Art art={e.art} size={84} /><h2>{e.title.replace("Атака по возможности · ", "")}</h2>{hits.length === 1 && one && unit(one.unit) !== who && <><i>▸</i><span className="big-face" style={{ "--c": unit(one.unit)!.color } as CSSProperties}><Art art={unit(one.unit)!.art ?? ""} size={92} /></span></>}</div>
    {(d20.length > 0 || dice.length > 0) && <div className="line rolls">{d20.length > 0 && <>{ours ? <DiceRow faces={d20} animate crit={one.mark === "crit"} fumble={one.kept === 1} /> : null}{total && <b className="sum">{one.total}</b>}{hits.length === 1 && <strong className={one.mark}>{word}</strong>}</>}{dice.length > 0 && who?.hero && <DiceRow faces={dice} animate tones={dice.map(x => x.type)} />}{dice.length > 0 && !who?.hero && hits.length > 1 && [...new Set(dice.map(x => x.type))].map(k => <b key={k} className="sum">{dice.filter(x => x.type === k).reduce((n, x) => n + x.v, 0)}{k && <Art art={"damage:" + k} size={40} />}</b>)}{hits.length === 1 && one.parts.map((p, i) => <b key={i} className="sum" style={{ color: one.heal ? "var(--mobile-positive)" : p.type ? damageColor(p.type) : undefined }}>{one.heal ? "+" : ""}{p.n}{p.type && <Art art={"damage:" + p.type} size={40} />}</b>)}</div>}</section>;
}
export function TvScreen() {
  const s = useG(), g = s.field, W = px(g.cols), H = px(g.rows), [size, setSize] = useState([innerWidth, innerHeight]), [shown, setShown] = useState<number | null>(null), [banner, setBanner] = useState(""), seen = useRef(new Set<string>());
  useEffect(() => { const f = () => setSize([innerWidth, innerHeight]); addEventListener("resize", f); return () => removeEventListener("resize", f); }, []);
  const last = [...s.log].reverse().find(e => !e.secret && !e.undone && e.who && open(unit(e.who)!)), stamp = last && last.id + ":" + last.hits.length + ":" + (last.dice?.length ?? 0) + ":" + last.hits.reduce((n, h) => n + h.parts.length, 0);
  useEffect(() => { if (!last) return; setShown(last.id); const t = window.setTimeout(() => setShown(null), 3400); return () => clearTimeout(t); }, [stamp]);
  // Новый видимый участник после начала боя — подкрепление или раскрытая засада.
  const visible = s.units.filter(u => onMap(u) && open(u)); useEffect(() => { const fresh = visible.filter(u => !u.hero && !seen.current.has(u.id)); fresh.forEach(u => seen.current.add(u.id)); if (s.phase === "fight" && s.round > 1 && fresh.length) { setBanner(fresh.length > 1 ? "Подкрепление" : fresh[0].name); const t = window.setTimeout(() => setBanner(""), 2600); return () => clearTimeout(t); } }, [visible.map(u => u.id).join()]);
  const me = unit(s.active)!, busyWith = shown != null && last?.id === shown ? last : undefined, focus = s.phase === "fight" && open(me) && onMap(me) ? [me, ...(busyWith?.hits.map(h => unit(h.unit)!).filter(open) ?? [])] : [];
  // Камера вписывает карту, на действии мягко приближается к участникам.
  // Все видимые участники остаются в кадре, а действующие не попадают под очередь сверху и панель снизу.
  const box = (l: Unit[]) => [Math.min(...l.map(u => px(u.p[0]))), Math.min(...l.map(u => px(u.p[1]))), Math.max(...l.map(u => px(u.p[0] + (u.span ?? 1)))), Math.max(...l.map(u => px(u.p[1] + (u.span ?? 1))))], top = size[1] * .16, low = size[1] * .7, pad = size[0] * .02, fit = (v: number, lo: number, hi: number) => lo > hi ? (lo + hi) / 2 : Math.max(lo, Math.min(hi, v));
  const all = box(visible.length ? visible : s.units), cover = Math.max(size[0] / W, size[1] / H), k = Math.min(cover * (focus.length ? 1.14 : 1), (size[0] - pad * 2) / (all[2] - all[0]), (size[1] - pad * 2) / (all[3] - all[1])), c = focus.length ? [0, 1].map(i => focus.reduce((n, u) => n + mid(u)[i], 0) / focus.length * CELL) : [W / 2, H / 2];
  const edge = (i: 0 | 1, len: number) => fit(size[i] / 2 - c[i] * k, size[i] - len * k, 0), x = visible.length ? fit(edge(0, W), pad - all[0] * k, size[0] - pad - all[2] * k) : edge(0, W); let y = visible.length ? fit(edge(1, H), pad - all[1] * k, size[1] - pad - all[3] * k) : edge(1, H); if (focus.length) { const b = box(focus); y = fit(y, top - b[1] * k, low - b[3] * k); }
  const line = s.order.map(id => unit(id)!).filter(u => onMap(u) ? open(u) : !!u.hero), heroes = s.units.filter(u => u.hero), end = over();
  return <div className={"tv-screen phase-" + s.phase}><div className="world" style={{ transform: `translate(${x}px,${y}px) scale(${k})` }}><MapImage map={g.map} src={g.src} style={{ left: px(g.x), top: px(g.y), width: px(g.w), height: px(g.h) }} />
      {s.zone.map(z => { const [a, b] = z.split(",").map(Number); return <u key={z} className="zone" style={{ left: px(a), top: px(b) }} />; })}{g.fog.map(z => { const [a, b] = z.split(",").map(Number); return <u key={z} className="mist" style={{ left: px(a), top: px(b) }} />; })}
      {visible.map(u => <div key={u.id} className={["tok", s.phase === "fight" && u.id === s.active ? "me" : "", busyWith?.hits.some(h => h.unit === u.id) ? "aim" : "", dead(u) ? "dead" : u.hp <= 0 ? "down" : "", s.struck.includes(u.id) ? "struck" : ""].join(" ")} data-tok={u.id} role="img" aria-label={u.name} style={{ "--c": u.color, left: px(u.p[0]) + 3.4, top: px(u.p[1]) + 3.4, width: px(u.span ?? 1) - 6.75, height: px(u.span ?? 1) - 6.75 } as CSSProperties}><Art art={u.art ?? ""} size={px(u.span ?? 1) - 14.75} />{u.tag && <s>{u.tag}</s>}{u.status.some(q => !q.art.startsWith("spell:")) && <span className="status">{u.status.filter(q => !q.art.startsWith("spell:")).slice(-3).map(q => <Art key={q.art} art={q.art} size={20} />)}</span>}{s.fx.filter(e => e.unit === u.id && e.kind !== "dice" && !(busyWith && e.kind === "save" && busyWith.hits.length < 2 && !e.need)).map(e => <Effect key={e.id} fx={e.need != null ? { ...e, need: undefined, sum: u.hero ? e.sum : undefined } : e} secret={!u.hero} />)}</div>)}{s.things.filter(t => !g.fog.includes(key(t.p))).map(t => <Conjured key={t.id} t={t} />)}</div>
    <div className="tv-shade" /><header className="tv-order">{line.map(u => <Seat key={u.id} u={u} now={s.phase === "fight" && u.id === s.active} init={s.phase === "place"} />)}</header>
    {s.phase === "place" ? <footer className="tv-place"><h1>{s.title}</h1><div>{heroes.map(u => <span key={u.id} className={onMap(u) ? u.rolled ? "ready" : "stood" : ""} style={{ "--c": u.color } as CSSProperties}><Art art={u.art ?? ""} size={104} /><b>{u.name}</b><small>{!onMap(u) ? "выбирает место" : !u.rolled ? "бросает" : u.init}</small></span>)}</div></footer>
      : end ? <div className="tv-end"><h1>Победа</h1></div> : busyWith ? <Now key={busyWith.id} e={busyWith} /> : open(me) && <footer className="tv-turn"><span className="big-face" style={{ "--c": me.color } as CSSProperties}><Art art={me.art ?? ""} size={92} /></span><h1>{me.name}</h1>{me.hero && me.hp <= 0 && <Marks u={me} />}</footer>}
    {banner && !end && <div className="tv-banner">{banner}</div>}</div>;
}
