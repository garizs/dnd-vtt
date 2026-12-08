/**
 * Spike (б): the table screen opened in Chrome/Edge on the PC and cast to the Android TV.
 * - four grid columns with 40/56/80/112 px cells (on a 55" 1080p TV one inch ≈ 40 px, ТЗ раздел 11);
 * - text samples 24/32/48 px; a millisecond clock to photograph PC and TV together (cast latency);
 * - a token moving on its own (smoothness) and a token moved from a phone (/pwa.html → «Двинуть токен»);
 * - an FPS log per second with visibility/focus, so we see whether the tab keeps rendering while the
 *   GM works in another window. Reported every 30 s to /api/report.
 */
import { Application, Container, Graphics, Sprite, Text, Texture } from 'pixi.js';
import { mean } from '../src/stats.ts';
import { $, deviceInfo, runId, sendReport, store, wsUrl } from './common.ts';

const RUN = runId('display');
const app = new Application();
await app.init({ resizeTo: window, background: '#1b1d22', antialias: true, preference: 'webgl', autoDensity: true, resolution: devicePixelRatio });
document.body.prepend(app.canvas);

// ---- background "map": procedural texture ----
function mapTexture(w: number, h: number): Texture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  const lat = 48;
  const gw = Math.ceil(w / lat) + 2;
  const L = Array.from({ length: gw * (Math.ceil(h / lat) + 2) }, rnd);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const fx = x / lat;
      const fy = y / lat;
      const ix = Math.floor(fx);
      const iy = Math.floor(fy);
      const tx = fx - ix;
      const ty = fy - iy;
      const v = (L[iy * gw + ix]! * (1 - tx) + L[iy * gw + ix + 1]! * tx) * (1 - ty) + (L[(iy + 1) * gw + ix]! * (1 - tx) + L[(iy + 1) * gw + ix + 1]! * tx) * ty;
      const g = (rnd() - 0.5) * 30;
      const i = (y * w + x) * 4;
      img.data[i] = 70 + v * 80 + g;
      img.data[i + 1] = 80 + v * 90 + g;
      img.data[i + 2] = 55 + v * 50 + g;
      img.data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return Texture.from(c);
}
const bg = new Sprite(mapTexture(1920, 1080));
app.stage.addChild(bg);

const gridLayer = new Graphics();
app.stage.addChild(gridLayer);
const tokens = new Container();
app.stage.addChild(tokens);

const CELLS = [40, 56, 80, 112];
let lineWidth = 2;
let lineAlpha = 0.6;
let lineColor = 0x000000;

function token(color: number, letter: string, r: number): Container {
  const c = new Container();
  const g = new Graphics().circle(0, 0, r).fill(color).circle(0, 0, r).stroke({ width: 4, color: 0xffffff });
  const t = new Text({ text: letter, style: { fill: 0xffffff, fontSize: r, fontWeight: '700', fontFamily: 'system-ui' } });
  t.anchor.set(0.5);
  c.addChild(g, t);
  return c;
}
const roamer = token(0xd04848, 'Г', 36);
const phoneToken = token(0x3d8bfd, 'М', 36);
tokens.addChild(roamer, phoneToken);
let phoneCell = 0;

function layout(): void {
  const W = app.screen.width;
  const H = app.screen.height;
  bg.width = W;
  bg.height = H;
  gridLayer.clear();
  const colW = W / CELLS.length;
  const labels: string[] = [];
  CELLS.forEach((cell, i) => {
    const x0 = Math.round(i * colW);
    const x1 = Math.round((i + 1) * colW);
    for (let x = x0; x <= x1; x += cell) gridLayer.moveTo(x, 0).lineTo(x, H);
    for (let y = 0; y <= H; y += cell) gridLayer.moveTo(x0, y).lineTo(x1, y);
    labels.push(`<div class="cell-label" style="left:${x0 + 12}px; top:${H * 0.42}px">клетка ${cell} px</div>`);
  });
  gridLayer.stroke({ width: lineWidth, color: lineColor, alpha: lineAlpha, pixelLine: lineWidth === 1 });
  // column separators
  for (let i = 1; i < CELLS.length; i++) gridLayer.moveTo(Math.round(i * colW), 0).lineTo(Math.round(i * colW), H);
  gridLayer.stroke({ width: 6, color: 0xffd34d, alpha: 0.9 });
  $('#labels').innerHTML = labels.join('');
  phoneToken.position.set(80 + (phoneCell % 20) * 80, H * 0.72);
}
layout();
addEventListener('resize', layout);

for (const [id, set] of [
  ['#lw', (v: string) => (lineWidth = Number(v))],
  ['#la', (v: string) => (lineAlpha = Number(v))],
  ['#lc', (v: string) => (lineColor = Number(v))],
] as const) {
  $(id).addEventListener('change', (e) => {
    set((e.target as HTMLSelectElement).value);
    layout();
  });
}
addEventListener('keydown', (e) => {
  if (e.key === 'h' || e.key === 'H' || e.key === 'р' || e.key === 'Р') $('#panel').hidden = !$('#panel').hidden;
});

// ---- clock, roaming token, FPS log ----
const clock = $('#clock');
const frameEl = $('#frame');
const hud = $('#hud');
let frame = 0;
let secFrames = 0;
let secStart = performance.now();
interface Sec {
  t: number;
  fps: number;
  vis: DocumentVisibilityState;
  focus: boolean;
}
const seconds: Sec[] = [];
const started = Date.now();

app.ticker.add(() => {
  frame++;
  secFrames++;
  const now = new Date();
  clock.textContent = `${now.toTimeString().slice(0, 8)}.${String(now.getMilliseconds()).padStart(3, '0')}`;
  frameEl.textContent = `кадр ${frame}`;
  const t = performance.now() / 1000;
  const W = app.screen.width;
  const H = app.screen.height;
  roamer.position.set(W * 0.5 + Math.cos(t * 0.6) * W * 0.35, H * 0.3 + Math.sin(t * 1.2) * H * 0.12);
});

setInterval(() => {
  const now = performance.now();
  const fps = (secFrames * 1000) / (now - secStart);
  seconds.push({ t: Math.round((Date.now() - started) / 1000), fps: Math.round(fps * 10) / 10, vis: document.visibilityState, focus: document.hasFocus() });
  secFrames = 0;
  secStart = now;
  const last60 = seconds.slice(-60);
  hud.textContent = `FPS ${fps.toFixed(0)} · мин. за минуту ${Math.min(...last60.map((s) => s.fps)).toFixed(0)} · ${document.visibilityState}${document.hasFocus() ? '' : ' · без фокуса'}`;
}, 1000);

// ---- phone-driven token ----
function connect(): void {
  const ws = new WebSocket(wsUrl());
  ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', role: 'display' }));
  ws.onmessage = (ev) => {
    const m = JSON.parse(String(ev.data)) as { t: string; id: number; dx?: number };
    if (m.t !== 'move') return;
    phoneCell += m.dx ?? 1;
    phoneToken.position.x = 80 + (phoneCell % 20) * 80;
    // Answer after the frame with the new position has been drawn.
    requestAnimationFrame(() => requestAnimationFrame(() => ws.send(JSON.stringify({ t: 'shown', id: m.id }))));
  };
  ws.onclose = () => setTimeout(connect, 1000);
}
connect();

// ---- reports ----
const labelInput = $('#label') as HTMLInputElement;
labelInput.value = store('displayLabel');
labelInput.addEventListener('change', () => store('displayLabel', labelInput.value));

function summary(manual: boolean): Record<string, unknown> {
  const fpsAll = seconds.map((s) => s.fps);
  const hidden = seconds.filter((s) => s.vis === 'hidden');
  const blurred = seconds.filter((s) => s.vis === 'visible' && !s.focus);
  const data: Record<string, unknown> = {
    runId: RUN,
    label: labelInput.value,
    device: deviceInfo(),
    screen: { w: app.screen.width, h: app.screen.height, dpr: devicePixelRatio },
    seconds: seconds.length,
    fpsAvg: mean(fpsAll),
    fpsMin: Math.min(...fpsAll),
    hiddenSeconds: hidden.length,
    fpsHiddenAvg: hidden.length ? mean(hidden.map((s) => s.fps)) : null,
    blurredSeconds: blurred.length,
    fpsBlurredAvg: blurred.length ? mean(blurred.map((s) => s.fps)) : null,
    timeline: seconds,
  };
  if (manual) {
    data.manual = {
      castLatencyMs: ($('#lat') as HTMLInputElement).value,
      smallestReadableCell: ($('#cell') as HTMLSelectElement).value,
      notes: ($('#notes') as HTMLInputElement).value,
      line: { width: lineWidth, alpha: lineAlpha, color: lineColor === 0 ? 'black' : 'white' },
    };
  }
  return data;
}
let manualSent = false;
setInterval(() => {
  void sendReport('display', summary(manualSent)).catch(() => undefined);
}, 30_000);
$('#send').addEventListener('click', async () => {
  manualSent = true;
  try {
    const f = await sendReport('display', summary(true));
    $('#send-state').innerHTML = `<span class="ok">сохранено: ${f}</span>`;
  } catch (e) {
    $('#send-state').innerHTML = `<span class="bad">${e}</span>`;
  }
});
