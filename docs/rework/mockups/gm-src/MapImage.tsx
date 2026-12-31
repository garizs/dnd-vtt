import { useEffect, useRef } from "react";
import { paint } from "../battle/landscape";
import type { Field } from "./field";
const dice = (seed: number) => () => (seed = (seed * 16807) % 2147483647) / 2147483647;
type G = CanvasRenderingContext2D;
const speck = (g: G, r: () => number, n: number, colors: string[], size: number) => { for (let i = 0; i < n; i++) { g.fillStyle = colors[Math.floor(r() * colors.length)]; g.globalAlpha = .05 + r() * .16; g.beginPath(); g.ellipse(r() * 1600, r() * 900, r() * size + 2, r() * size * .6 + 1, r() * 3, 0, 7); g.fill(); } g.globalAlpha = 1; };
const blob = (g: G, r: () => number, x: number, y: number, w: number, h: number) => { g.beginPath(); for (let i = 0; i <= 26; i++) { const a = i / 26 * Math.PI * 2, k = .84 + r() * .3; g.lineTo(x + Math.cos(a) * w * k, y + Math.sin(a) * h * k); } g.closePath(); };
function cave(c: HTMLCanvasElement) {
  const g = c.getContext("2d")!, r = dice(77); g.fillStyle = "#0c1016"; g.fillRect(0, 0, 1600, 900);
  g.save(); g.beginPath(); for (const [x, y, w, h] of [[390, 470, 340, 290], [830, 330, 330, 215], [1220, 560, 300, 260], [820, 650, 260, 160], [1330, 250, 170, 140]]) { const p = new Path2D(); for (let i = 0; i <= 30; i++) { const a = i / 30 * Math.PI * 2, k = .88 + r() * .2; p.lineTo(x + Math.cos(a) * w * k, y + Math.sin(a) * h * k); } g.fillStyle = "#3a4653"; g.shadowColor = "#7fd0ff"; g.shadowBlur = 26; g.fill(p); g.shadowBlur = 0; } g.restore();
  g.globalCompositeOperation = "source-atop"; speck(g, r, 1500, ["#5a6b7c", "#26303b", "#7d92a5", "#1b232c"], 26);
  for (const [x, y, w, h] of [[360, 560, 120, 80], [1240, 640, 150, 70], [870, 300, 110, 50]]) { blob(g, r, x, y, w, h); const l = g.createRadialGradient(x, y, 5, x, y, w); l.addColorStop(0, "#9fe4ff"); l.addColorStop(1, "#3e7fa3"); g.fillStyle = l; g.globalAlpha = .75; g.fill(); g.globalAlpha = .9; g.strokeStyle = "#cdf2ff"; g.lineWidth = 2; g.stroke(); g.globalAlpha = 1; }
  for (let i = 0; i < 60; i++) { const x = r() * 1600, y = r() * 900, s = 8 + r() * 22; g.fillStyle = r() > .5 ? "#1a222b" : "#55687a"; g.beginPath(); g.moveTo(x, y - s); g.lineTo(x + s * .7, y + s * .4); g.lineTo(x - s * .6, y + s * .5); g.closePath(); g.fill(); g.strokeStyle = "#0b0f14"; g.lineWidth = 2; g.stroke(); }
  for (let i = 0; i < 16; i++) { let x = 200 + r() * 1200, y = 200 + r() * 500; g.strokeStyle = "#141b23"; g.lineWidth = 3; g.beginPath(); g.moveTo(x, y); for (let k = 0; k < 6; k++) g.lineTo(x += r() * 70 - 35, y += r() * 50 - 20); g.stroke(); } g.globalCompositeOperation = "source-over";
}
function road(c: HTMLCanvasElement) {
  const g = c.getContext("2d")!, r = dice(31); g.fillStyle = "#4e5a37"; g.fillRect(0, 0, 1600, 900); speck(g, r, 2200, ["#75814f", "#35401f", "#8a8f5c", "#2c3619"], 24);
  const way = () => { g.beginPath(); g.moveTo(-40, 640); g.bezierCurveTo(420, 720, 560, 300, 920, 380); g.bezierCurveTo(1200, 440, 1300, 300, 1660, 210); }; g.lineCap = "round"; for (const [w, s] of [[190, "#56492f"], [168, "#8a734d"], [120, "#9a835a"]] as [number, string][]) { way(); g.lineWidth = w; g.strokeStyle = s; g.stroke(); } g.setLineDash([26, 18]); for (const d of [-34, 34]) { g.save(); g.translate(0, d); way(); g.lineWidth = 9; g.strokeStyle = "#6e5b3b"; g.stroke(); g.restore(); } g.setLineDash([]); speck(g, r, 500, ["#c2ab7c", "#5b4a2e"], 9);
  for (let i = 0; i < 74; i++) { const x = r() * 1600, y = r() < .5 ? r() * 230 : 690 + r() * 230, s = 38 + r() * 48; if (Math.abs(y - 640) < 90 && x < 420) continue; g.fillStyle = "#0009"; g.beginPath(); g.ellipse(x + 13, y + 17, s, s * .92, 0, 0, 7); g.fill(); for (const [k, col] of [[1, "#1f331d"], [.8, "#2d4a27"], [.55, "#456a35"], [.28, "#5f8644"]] as [number, string][]) { blob(g, r, x - s * (1 - k) * .3, y - s * (1 - k) * .3, s * k, s * k); g.fillStyle = col; g.fill(); } }
  g.save(); g.translate(760, 395); g.rotate(-.22); g.fillStyle = "#0008"; g.fillRect(-60, -30, 150, 84); g.fillStyle = "#5e4022"; g.fillRect(-72, -42, 150, 84); g.fillStyle = "#7d5730"; for (let i = 0; i < 5; i++) g.fillRect(-68, -38 + i * 16, 142, 12); g.fillStyle = "#2b1c0d"; for (const [x, y] of [[-46, -50], [44, -50], [-46, 50], [44, 50]]) { g.beginPath(); g.ellipse(x, y, 25, 8, 0, 0, 7); g.fill(); } g.restore();
}
export const MAPS: [string, string][] = [["bridge", "Мост"], ["cave", "Грот"], ["road", "Тракт"]];
export function MapImage({ map, src, className, style }: Pick<Field, "map" | "src"> & { className?: string; style?: React.CSSProperties }) {
  const ref = useRef<HTMLCanvasElement>(null); useEffect(() => { if (ref.current) (map === "cave" ? cave : map === "road" ? road : paint)(ref.current); }, [map]);
  return src ? <img className={className} style={style} src={src} alt="" draggable={false} /> : <canvas ref={ref} className={className} style={style} width={1600} height={900} />;
}
