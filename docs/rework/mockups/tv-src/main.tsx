import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { TvScreen } from "./TvScreen";
import { actsOf, begin, canStop, chance, current, enemies, moveMap, next, onMap, over, reachable, stage, unit, use, useG, waiting, walk, why, inArea } from "../gm/model";
import { MEADOW, gap, mid } from "../gm/field";
import type { Cell } from "../battle/path";
import "../styles.css";
import "../mobile.css";
import "../ui/RollDialog.css";
import "../battle/battle.css";
import "../gm/gm.css";
import "./tv.css";

declare global { interface Window { FRAME?: boolean; tv?: (cmd: string) => void } }
const rect = (x: number, y: number, w: number, h: number) => Array.from({ length: w * h }, (_, i) => (x + i % w) + "," + (y + Math.floor(i / w)));
function start() {
  const all = enemies(), later = all.filter(u => u.id === "w1" || u.id === "w2").map((u, i) => ({ ...u, p: [14, 2 + i * 3] as Cell }));
  stage({ name: "Мост у старой мельницы", field: { ...MEADOW, rough: [], fog: rect(13, 6, 3, 3) }, zone: rect(1, 3, 4, 4), units: all.filter(u => !later.some(l => l.id === u.id)), waves: [{ name: "Волна 1", round: 2, units: later }] });
}
/** В макете за ГМа играет простой сценарий: подойти, ударить, закончить ход. */
function think() {
  const s = useG.getState(); if (s.phase === "place") { if (!waiting().length && !s.fx.length) begin(); return; } if (s.busy || over()) return; const u = current(); if (u.hero) return;
  const foes = s.units.filter(x => x.hero && x.hp > 0 && onMap(x)), acts = actsOf(u).filter(a => !why(u, a, s.turn) && !(a.thing && s.things.some(t => t.owner === u.id && t.art === a.art)));
  for (const a of acts.sort((x, y) => Number(!!y.area) - Number(!!x.area))) { if (a.area) { for (const f of foes) { const l = inArea(u, a, mid(f)).list; if (l.length > 1 && l.every(x => x.hero)) return use(u, a, l.map(x => x.id)); } continue; } const to = foes.filter(f => reachable(u, a, f) && chance(u, a, f) > 0).sort((x, y) => x.hp - y.hp)[0]; if (to) return use(u, a, [to.id]); }
  if (!s.turn.moved && acts.length) { const map = moveMap(), near = foes.sort((x, y) => gap(u, x) - gap(u, y))[0]; if (near) { const best = [...map.keys()].map(k => k.split(",").map(Number) as Cell).filter(p => canStop(map, p)).sort((p, q) => gap({ ...u, p }, near) - gap({ ...u, p: q }, near) || map.get(p.join())!.steps - map.get(q.join())!.steps)[0]; if (best && gap({ ...u, p: best }, near) < gap(u, near)) return walk(best); } }
  next();
}
function Screen() {
  const [stop, pause] = useState(false); useEffect(() => { window.tv = cmd => cmd === "start" ? start() : pause(p => cmd === "pause" ? !p : p); }, []);
  useEffect(() => { if (stop) return; const t = window.setInterval(think, 1300); return () => clearInterval(t); }, [stop]); return <TvScreen />;
}
const source = () => '<!doctype html><html lang="ru" data-theme="dark"><head>' + document.head.innerHTML + '<script>window.FRAME=true</' + 'script></head><body><div id="root"></div><script>' + document.getElementById("app")!.textContent + "</" + "script></body></html>";
function Desk() {
  const [room, set] = useState([innerWidth, innerHeight]), [page] = useState(source), frame = useRef<HTMLIFrameElement>(null), k = Math.min((room[0] - 16) / 1920, (room[1] - 66) / 1080), tell = (c: string) => frame.current?.contentWindow?.tv?.(c);
  useEffect(() => { const f = () => set([document.documentElement.clientWidth, innerHeight]); f(); addEventListener("resize", f); return () => removeEventListener("resize", f); }, []);
  return <main className="desk gm-desk"><header><h1>Экран ТВ</h1><div className="seg"><button data-v="start" onClick={() => tell("start")}>Сначала</button><button data-v="pause" onClick={() => tell("pause")}>Пауза</button></div></header><div className="device" style={{ width: 1920 * k, height: 1080 * k }}><iframe ref={frame} title="Экран ТВ" srcDoc={page} style={{ width: 1920, height: 1080, transform: `scale(${k})` }} /></div></main>;
}
const full = !!window.FRAME; document.documentElement.classList.add(full ? "is-phone" : "is-desk"); if (full) start(); createRoot(document.getElementById("root")!).render(full ? <Screen /> : <Desk />); void unit;
