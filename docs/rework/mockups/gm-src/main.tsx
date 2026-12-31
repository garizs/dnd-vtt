import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Gm } from "./Gm";
import { reset } from "./model";
import "../styles.css";
import "../mobile.css";
import "../ui/RollDialog.css";
import "../battle/battle.css";
import "./gm.css";

const SIZES: Record<string, [number, number]> = { "1366 × 768": [1366, 768], "1920 × 1080": [1920, 1080] };
declare global { interface Window { FRAME?: boolean; restart?: () => void } }
const source = () => '<!doctype html><html lang="ru" data-theme="dark"><head>' + document.head.innerHTML + '<script>window.FRAME=true</' + 'script></head><body><div id="root"></div><script>' + document.getElementById("app")!.textContent + "</" + "script></body></html>";
function Screen() { useEffect(() => { reset(); }, []); return <Gm />; }
function Desk() {
  const [size, set] = useState("1366 × 768"), [room, setRoom] = useState([innerWidth, innerHeight]), [page] = useState(source), frame = useRef<HTMLIFrameElement>(null), [w, h] = SIZES[size], k = Math.min(1, (room[0] - 16) / w);
  useEffect(() => { const f = () => setRoom([document.documentElement.clientWidth, innerHeight]); f(); addEventListener("resize", f); return () => removeEventListener("resize", f); }, []);
  return <main className="desk gm-desk"><header><h1>Бой у ГМа</h1><div className="seg">{Object.keys(SIZES).map(x => <button key={x} data-v={x} aria-pressed={x === size} onClick={() => set(x)}>{x}</button>)}</div><div className="seg"><button data-v="reset" onClick={() => frame.current?.contentWindow?.restart?.()}>Сначала</button></div></header>
    <div className="device" style={{ width: w * k, height: h * k }}><iframe ref={frame} title="Экран ГМа" srcDoc={page} style={{ width: w, height: h, transform: `scale(${k})` }} /></div></main>;
}
window.restart = reset;
// На большом мониторе макет занимает всё окно, в маленьком окне показывается уменьшенный экран.
const roomy = () => !!window.FRAME || innerWidth >= 1280 && innerHeight >= 660;
function Root() {
  const [full, set] = useState(roomy);
  useEffect(() => { const f = () => set(roomy()); addEventListener("resize", f); return () => removeEventListener("resize", f); }, []);
  useEffect(() => { document.documentElement.classList.toggle("is-phone", full); document.documentElement.classList.toggle("is-desk", !full); }, [full]);
  return full ? <Screen /> : <Desk />;
}
createRoot(document.getElementById("root")!).render(<Root />);