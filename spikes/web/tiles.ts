/**
 * Spike (в): an 8k map as a pyramid of WebP 1024 px tiles in PixiJS v8 + pixi-viewport on phones.
 * Loads only visible tiles of the level that matches the zoom (capped, e.g. 4096 px for phones),
 * keeps the coarsest level as a backdrop, unloads tiles that left the view.
 * «Автотест» flies a fixed 30 s route and reports FPS, tile count, estimated GPU memory and JS heap.
 */
import { Application, Assets, Container, Sprite, type Texture } from 'pixi.js';
import { Viewport } from 'pixi-viewport';
import { frameStats, round } from '../src/stats.ts';
import { chooseLevel, levelForCap, tileUrl, visibleTiles, type PyramidInfo } from '@vtt/shared/tiles/pyramid.ts';
import { $, deviceInfo, heapMB, runId, sendReport, store } from './common.ts';

const T0 = performance.now();
const params = new URLSearchParams(location.search);
const capSel = $('#cap') as HTMLSelectElement;
const cap = Number(params.get('cap') ?? (store('tilesCap') || 4096));
capSel.value = String(cap);
capSel.addEventListener('change', () => {
  store('tilesCap', capSel.value);
  params.set('cap', capSel.value);
  location.search = params.toString();
});

const infoRes = (await (await fetch('/api/info')).json()) as { tiles: string[] };
const mapName = params.get('map') ?? infoRes.tiles[0];
const hud = $('#hud');
if (!mapName) {
  hud.textContent = 'На сервере нет тайлов. На ПК: pnpm --filter @vtt/spikes tiles --synthetic 8192';
  throw new Error('no tiles');
}
const base = `/tiles/${encodeURIComponent(mapName)}`;
const info = (await (await fetch(`${base}/info.json`)).json()) as PyramidInfo;
const minLevel = levelForCap(info, cap);
const lastLevel = info.levels.length - 1;

const app = new Application();
await app.init({ resizeTo: window, background: '#101114', antialias: false, preference: 'webgl', autoDensity: true, resolution: devicePixelRatio });
document.body.prepend(app.canvas);
const renderer = app.renderer;

const viewport = new Viewport({
  screenWidth: innerWidth,
  screenHeight: innerHeight,
  worldWidth: info.width,
  worldHeight: info.height,
  events: renderer.events,
});
app.stage.addChild(viewport);
const fitScale = () => Math.min(innerWidth / info.width, innerHeight / info.height);
viewport.drag().pinch().wheel().decelerate().clampZoom({ minScale: fitScale() * 0.5, maxScale: 2 });
viewport.setZoom(fitScale(), true);
viewport.moveCenter(info.width / 2, info.height / 2);
addEventListener('resize', () => viewport.resize(innerWidth, innerHeight, info.width, info.height));

// One container per level; coarser levels below finer ones.
const layers = info.levels.map(() => new Container());
for (let l = lastLevel; l >= 0; l--) viewport.addChild(layers[l]!);

interface Tile {
  key: string;
  url: string;
  sprite: Sprite | null;
  loading: boolean;
  unwantedSince: number;
  bytes: number;
}
const tiles = new Map<string, Tile>();
const queue: Tile[] = [];
let inFlight = 0;
let loadErrors = 0;
let loadedTotal = 0;
let gpuBytes = 0;
const MAX_IN_FLIGHT = 6;

function pump(): void {
  while (inFlight < MAX_IN_FLIGHT && queue.length) {
    const t = queue.shift()!;
    if (t.unwantedSince) {
      t.loading = false;
      continue;
    }
    inFlight++;
    const [lvl, col, row] = t.key.split('/').map(Number) as [number, number, number];
    const level = info.levels[lvl]!;
    Assets.load<Texture>(t.url)
      .then((tex) => {
        const s = new Sprite(tex);
        const span = info.tileSize / level.scale;
        s.position.set(col * span, row * span);
        s.scale.set(1 / level.scale);
        layers[lvl]!.addChild(s);
        t.sprite = s;
        t.bytes = tex.width * tex.height * 4;
        gpuBytes += t.bytes;
        loadedTotal++;
      })
      .catch(() => loadErrors++)
      .finally(() => {
        t.loading = false;
        inFlight--;
        pump();
      });
  }
}

function want(level: number, col: number, row: number, wanted: Set<string>): void {
  const key = `${level}/${col}/${row}`;
  wanted.add(key);
  let t = tiles.get(key);
  if (!t) {
    t = { key, url: tileUrl(base, level, col, row), sprite: null, loading: true, unwantedSince: 0, bytes: 0 };
    tiles.set(key, t);
    queue.push(t);
  } else if (!t.sprite && !t.loading) {
    t.loading = true;
    queue.push(t);
  }
  t.unwantedSince = 0;
}

let currentLevel = lastLevel;
let firstFullViewMs: number | null = null;
function update(): void {
  const now = performance.now();
  const devicePxPerMapPx = viewport.scale.x * renderer.resolution;
  currentLevel = chooseLevel(info, devicePxPerMapPx, minLevel);
  const b = viewport.getVisibleBounds();
  const rect = { x: b.x, y: b.y, width: b.width, height: b.height };
  const wanted = new Set<string>();
  for (const { col, row } of visibleTiles(info, lastLevel, { x: 0, y: 0, width: info.width, height: info.height })) want(lastLevel, col, row, wanted);
  for (const { col, row } of visibleTiles(info, currentLevel, rect, 1)) want(currentLevel, col, row, wanted);
  for (const t of tiles.values()) {
    if (wanted.has(t.key)) continue;
    if (!t.unwantedSince) t.unwantedSince = now;
    if (!t.sprite && !t.loading) {
      tiles.delete(t.key); // left the view before it was loaded
    } else if (t.sprite && now - t.unwantedSince > 1500) {
      t.sprite.destroy();
      void Assets.unload(t.url);
      gpuBytes -= t.bytes;
      tiles.delete(t.key);
    }
  }
  queue.sort((a, b) => Number(b.key.startsWith(`${lastLevel}/`)) - Number(a.key.startsWith(`${lastLevel}/`)));
  pump();
  if (firstFullViewMs === null) {
    const visible = visibleTiles(info, currentLevel, rect);
    if (visible.every(({ col, row }) => tiles.get(`${currentLevel}/${col}/${row}`)?.sprite)) firstFullViewMs = Math.round(performance.now() - T0);
  }
}

// ---- HUD ----
const dev = deviceInfo();
let frames = 0;
let lastSec = performance.now();
let fps = 0;
let peakTiles = 0;
let peakGpu = 0;
let peakHeap = 0;
app.ticker.add(() => {
  update();
  frames++;
  const now = performance.now();
  const loaded = [...tiles.values()].filter((t) => t.sprite).length;
  peakTiles = Math.max(peakTiles, loaded);
  peakGpu = Math.max(peakGpu, gpuBytes);
  peakHeap = Math.max(peakHeap, heapMB() ?? 0);
  if (now - lastSec >= 500) {
    fps = (frames * 1000) / (now - lastSec);
    frames = 0;
    lastSec = now;
    const h = heapMB();
    hud.textContent =
      `${mapName} ${info.width}×${info.height} · уровень ${currentLevel} (мин. ${minLevel}) · FPS ${fps.toFixed(0)}\n` +
      `тайлов ${loaded} · GPU ≈ ${(gpuBytes / 1048576).toFixed(0)} МБ · JS ${h === null ? '—' : h.toFixed(0) + ' МБ'} · MAX_TEXTURE ${dev.maxTexture ?? '?'}\n` +
      `${dev.gpu ?? ''}`;
  }
});

// ---- benchmark ----
type Key = [cx: number, cy: number, zoom: number]; // zoom: 0 = fit, otherwise device px per map px
const W = info.width;
const H = info.height;
const route: Key[] = [
  [W / 2, H / 2, 0],
  [W * 0.25, H * 0.25, 1],
  [W * 0.75, H * 0.25, 1],
  [W * 0.75, H * 0.75, 1],
  [W / 2, H / 2, 0],
  [W / 2, H / 2, 2],
  [W * 0.3, H * 0.6, 2],
  [W * 0.3, H * 0.6, 0.5],
  [W / 2, H / 2, 0],
];
const SEG_MS = 30_000 / (route.length - 1);
const zoomOf = (z: number) => (z === 0 ? fitScale() : z / renderer.resolution);

$('#bench').addEventListener('click', () => {
  const btn = $('#bench') as HTMLButtonElement;
  btn.disabled = true;
  viewport.pause = true;
  peakTiles = 0;
  peakGpu = gpuBytes;
  peakHeap = heapMB() ?? 0;
  const frameMs: number[] = [];
  const start = performance.now();
  let prev = start;
  const tick = () => {
    const now = performance.now();
    frameMs.push(now - prev);
    prev = now;
    const t = now - start;
    const i = Math.min(route.length - 2, Math.floor(t / SEG_MS));
    const f = Math.min(1, (t - i * SEG_MS) / SEG_MS);
    const e = f < 0.5 ? 2 * f * f : 1 - (-2 * f + 2) ** 2 / 2;
    const [ax, ay, az] = route[i]!;
    const [bx, by, bz] = route[i + 1]!;
    const za = Math.log(zoomOf(az));
    const zb = Math.log(zoomOf(bz));
    viewport.setZoom(Math.exp(za + (zb - za) * e), true);
    viewport.moveCenter(ax + (bx - ax) * e, ay + (by - ay) * e);
    if (t < 30_000) requestAnimationFrame(tick);
    else void finish(frameMs.slice(1));
  };
  requestAnimationFrame(tick);

  async function finish(ms: number[]): Promise<void> {
    viewport.pause = false;
    btn.disabled = false;
    const stats = frameStats(ms);
    const transferred = (performance.getEntriesByType('resource') as PerformanceResourceTiming[])
      .filter((r) => r.name.includes('/tiles/'))
      .reduce((s, r) => s + r.transferSize, 0);
    const report = {
      runId: runId('tiles'),
      map: mapName,
      mapSize: [W, H],
      cap,
      minLevel,
      device: dev,
      bench: { ...stats, avgFps: round(stats.avgFps), low5Fps: round(stats.low5Fps), low1Fps: round(stats.low1Fps) },
      peakTiles,
      peakGpuMB: round(peakGpu / 1048576),
      peakHeapMB: peakHeap ? round(peakHeap) : null,
      firstFullViewMs,
      tilesLoadedTotal: loadedTotal,
      loadErrors,
      transferredMB: round(transferred / 1048576, 2),
    };
    const box = $('#result');
    box.hidden = false;
    box.innerHTML =
      `<b>Автотест</b><br>FPS средний <b>${report.bench.avgFps}</b>, 5% low ${report.bench.low5Fps}, 1% low ${report.bench.low1Fps}<br>` +
      `тайлов макс. ${peakTiles}, GPU ≈ ${report.peakGpuMB} МБ, JS ${report.peakHeapMB ?? '—'} МБ, первый полный кадр ${firstFullViewMs ?? '—'} мс<br>` +
      `<span id="sent" class="muted">отправляю…</span><div class="row" style="margin-top:8px"><button id="close">Закрыть</button></div>`;
    $('#close').addEventListener('click', () => (box.hidden = true));
    try {
      const f = await sendReport('tiles', report);
      $('#sent').innerHTML = `<span class="ok">сохранено: ${f}</span>`;
    } catch (e) {
      $('#sent').innerHTML = `<span class="bad">${e}</span>`;
    }
  }
});
