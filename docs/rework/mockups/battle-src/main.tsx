import { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { Phone } from "./Phone";
import { chooseDice, reset, useB, type Dice } from "./model";
import "../styles.css";
import "../mobile.css";
import "../ui/RollDialog.css";
import "./battle.css";

const DICE = [["table", "Кидает стол"], ["hand", "Кидаю сам"], ["self", "Считаю сам"]];
const HEROES = [["mira", "Мира 5"], ["lev", "Лев 5"], ["nor", "Норин 9"]], MOMENTS = [["before", "Перед боем"], ["turn", "Мой ход"], ["weapon", "Оружие на поле"], ["other", "Чужой ход"], ["hurt", "Меня бьют"], ["save", "Спасбросок"], ["flee", "Враг убегает"], ["hit", "Я попал"], ["effects", "Эффекты на мне"], ["ally", "Союзник упал"], ["down", "Я на нуле"], ["free", "Вне боя"], ["asked", "ГМ просит"], ["won", "После боя"], ["plain", "Без награды"]];
const SIZES: Record<string, [number, number]> = { "667 × 375": [667, 375], "844 × 390": [844, 390], "932 × 430": [932, 430] };
declare global { interface Window { PHONE?: boolean; setBattle?: typeof reset; setDice?: (d: Dice) => void } }

const Seg = ({ rows, value, pick }: { rows: string[][]; value: string; pick: (v: string) => void }) =>
  <div className="seg">{rows.map(([k, n]) => <button key={k} data-v={k} aria-pressed={k === value} onClick={() => pick(k)}>{n}</button>)}</div>;

/** На телефоне макет занимает весь экран, выбор героя спрятан под «⋯». */
function Device() {
  const [menu, open] = useState(false), [, setHero] = useState("mira");
  useEffect(() => {
    reset("mira", "turn");
    if (window.PHONE) return;
    // Первое касание убирает панели браузера и поворачивает экран. iPhone этого не умеет, там просто повернуть телефон.
    const full = async () => {
      try { await document.documentElement.requestFullscreen?.({ navigationUI: "hide" }); await (screen.orientation as unknown as { lock?: (o: string) => Promise<void> })?.lock?.("landscape"); } catch { /* останется обычный режим */ }
    };
    addEventListener("click", full, { once: true });
    return () => removeEventListener("click", full);
  }, []);
  const go = (h: string, m: string) => { setHero(h); reset(h, m); open(false); };
  return <><Phone menu={window.PHONE ? undefined : () => open(true)} />
    {!window.PHONE && <div className="turn-phone"><span>Поверните телефон<small>Коснитесь, чтобы открыть на весь экран. Герои и моменты боя под «⋯»</small></span></div>}
    {menu && <div className="picker" onClick={() => open(false)}><div><b>Кубики</b>{DICE.map(([k, n]) => <button key={k} onClick={() => { window.setDice!(k as Dice); open(false); }}>{n}</button>)}</div>{HEROES.map(([h, n]) => <div key={h}><b>{n}</b>{MOMENTS.filter(([m]) => m !== "weapon" || h === "nor").map(([m, t]) => <button key={m} onClick={() => go(h, m)}>{t}</button>)}</div>)}</div>}</>;
}
function Desk() {
  const [hero, setHero] = useState("mira"), [moment, setMoment] = useState("turn"), [size, setSize] = useState("844 × 390"), [dice, setDice] = useState("table"), [room, setRoom] = useState(innerWidth), frame = useRef<HTMLIFrameElement>(null), [page] = useState(source);
  const [w, h] = SIZES[size], k = Math.min(1.4, (room - 28) / w);
  const set = (a: string, b: string) => { if (b === "weapon") a = "nor"; setHero(a); setMoment(b); frame.current?.contentWindow?.setBattle?.(a, b); };
  useEffect(() => { const f = () => setRoom(document.documentElement.clientWidth); f(); addEventListener("resize", f); return () => removeEventListener("resize", f); }, []);
  return <main className="desk"><header><h1>Бой на телефоне</h1><Seg rows={HEROES} value={hero} pick={v => set(v, moment === "weapon" && v !== "nor" ? "turn" : moment)} /><Seg rows={MOMENTS} value={moment} pick={v => set(hero, v)} />
    <Seg rows={Object.keys(SIZES).map(x => [x, x])} value={size} pick={setSize} /><Seg rows={DICE} value={dice} pick={v => { setDice(v); frame.current?.contentWindow?.setDice?.(v as Dice); }} /></header>
    <div className="device" style={{ width: w * k, height: h * k }}><iframe ref={frame} title="Экран телефона" srcDoc={page} style={{ width: w, height: h, transform: `scale(${k})` }} /></div>
    <p>Касание выбирает действие, большая кнопка подтверждает. Удержание открывает карточку. Значок можно тянуть на карту, а клетки на поле двигают героя.</p></main>;
}
window.setBattle = reset;
// Настройка в игре личная, в просмотре меняется сразу у всех героев.
window.setDice = d => { useB.setState({ dice: { mira: d, lev: d, nor: d } }); chooseDice(d); };
// Настоящий экран телефона: диалоги, шрифты и высота считаются от его размера, а не от окна.
const source = () => '<!doctype html><html lang="ru" data-theme="dark"><head>' + document.head.innerHTML + '<script>window.PHONE=true</' + 'script></head><body><div id="root"></div><script>'
  + document.getElementById("app")!.textContent + "</" + "script></body></html>";
const phone = window.PHONE || matchMedia("(pointer: coarse) and (max-width: 599px), (pointer: coarse) and (max-height: 520px)").matches;
document.documentElement.classList.add(phone ? "is-phone" : "is-desk");
createRoot(document.getElementById("root")!).render(phone ? <Device /> : <Desk />);
