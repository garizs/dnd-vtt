import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Gm } from "../gm/Gm";
import { begin, arena, stage } from "../gm/model";
import { Mob } from "./Mob";
import { Library } from "./Library";
import { Editor, Scenes } from "./Scenes";
import { endScene, openScene, scenario, scene, useS } from "./scene";
import { build, find, useM } from "./model";
import "../styles.css";
import "../mobile.css";
import "../ui/RollDialog.css";
import "../battle/battle.css";
import "../gm/gm.css";
import "./mob.css";

const SIZES: Record<string, [number, number]> = { "1366 × 768": [1366, 768], "1920 × 1080": [1920, 1080] };
declare global { interface Window { FRAME?: boolean; restart?: () => void } }
const source = () => '<!doctype html><html lang="ru" data-theme="dark"><head>' + document.head.innerHTML + '<script>window.FRAME=true</' + 'script></head><body><div id="root"></div><script>' + document.getElementById("app")!.textContent + "</" + "script></body></html>";
function Screen() {
  const view = useM(s => s.view), open = useS(s => s.open), from = useRef<"scenes" | "scene" | "library" | "edit">("scenes"); useEffect(() => { window.restart = () => useM.setState({ view: "scenes" }); }, []);
  /** Начатый бой живёт дальше, пока ГМ смотрит сцену: «Продолжить» возвращает к нему же. */
  const running = useRef("");
  const go = (start: () => void) => { from.current = useM.getState().view as "scenes"; start(); useM.setState({ view: "fight" }); }, mob = (id: string) => go(() => { running.current = ""; arena(build(find(id)!)); });
  const play = (id: string) => { const back = useM.getState().view; if (back === "scenes") openScene(id); const s = scene(); useS.setState(g => ({ list: g.list.map(x => x.id === id ? { ...x, status: "live" } : x) })); from.current = back as "scenes"; if (s.status !== "live" || running.current !== s.id) { stage(scenario(s)); if (s.status === "live") begin(); running.current = s.id; } useM.setState({ view: "fight" }); };
  if (view === "fight") return <Gm finish={from.current === "scenes" || from.current === "scene" ? () => { endScene(open!); running.current = ""; arena(null); useM.setState({ view: "scenes" }); } : undefined} backTo={from.current === "scenes" ? "К сценам" : from.current === "scene" ? "К сцене" : "К мобу"} back={() => { if (!running.current) arena(null); useM.setState({ view: from.current }); }} />;
  return view === "scenes" ? <Scenes fight={play} /> : view === "scene" && open ? <Editor key={open} fight={() => play(open)} /> : view === "edit" ? <Mob key={useM.getState().mob.id} fight={() => mob(useM.getState().mob.id)} /> : <Library fight={mob} />;
}
function Desk() {
  const [size, set] = useState("1366 × 768"), [room, setRoom] = useState(innerWidth), [page] = useState(source), frame = useRef<HTMLIFrameElement>(null), [w, h] = SIZES[size], k = Math.min(1, (room - 16) / w);
  useEffect(() => { const f = () => setRoom(document.documentElement.clientWidth); f(); addEventListener("resize", f); return () => removeEventListener("resize", f); }, []);
  return <main className="desk gm-desk"><header><h1>Подготовка</h1><div className="seg">{Object.keys(SIZES).map(x => <button key={x} data-v={x} aria-pressed={x === size} onClick={() => set(x)}>{x}</button>)}</div><div className="seg"><button data-v="reset" onClick={() => frame.current?.contentWindow?.restart?.()}>Сначала</button></div></header>
    <div className="device" style={{ width: w * k, height: h * k }}><iframe ref={frame} title="Подготовка" srcDoc={page} style={{ width: w, height: h, transform: `scale(${k})` }} /></div></main>;
}
const roomy = () => !!window.FRAME || innerWidth >= 1280 && innerHeight >= 660;
function Root() {
  const [full, set] = useState(roomy);
  useEffect(() => { const f = () => set(roomy()); addEventListener("resize", f); return () => removeEventListener("resize", f); }, []);
  useEffect(() => { document.documentElement.classList.toggle("is-phone", full); document.documentElement.classList.toggle("is-desk", !full); }, [full]);
  return full ? <Screen /> : <Desk />;
}
createRoot(document.getElementById("root")!).render(<Root />);
