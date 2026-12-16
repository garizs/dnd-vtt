/**
 * Spike (г) in the browser: detect the grid of the user's maps in a Web Worker, draw it over the map,
 * let the user mark the result right/wrong (and give the right size), report the table.
 */
import type { GridGuess } from '@vtt/shared/grid/detect.ts';
import { $, deviceInfo, runId, sendReport } from './common.ts';

interface Item {
  id: number;
  file: File;
  width?: number;
  height?: number;
  guess?: GridGuess;
  decodeMs?: number;
  detectMs?: number;
  error?: string;
  verdict?: 'верно' | 'неверно';
  correctPx?: number;
}

const worker = new Worker(new URL('../../packages/web/src/grid-worker.ts', import.meta.url), { type: 'module' });
const items = new Map<number, Item>();
let nextId = 1;

worker.onmessage = (e: MessageEvent) => {
  const m = e.data as { id: number; ok: boolean; width: number; height: number; guess: GridGuess; decodeMs: number; detectMs: number; error?: string };
  const it = items.get(m.id);
  if (!it) return;
  if (!m.ok) it.error = m.error;
  else Object.assign(it, { width: m.width, height: m.height, guess: m.guess, decodeMs: m.decodeMs, detectMs: m.detectMs });
  void render(it);
};

function add(files: FileList | File[]): void {
  for (const file of files) {
    if (!file.type.startsWith('image/')) continue;
    const it: Item = { id: nextId++, file };
    items.set(it.id, it);
    const el = document.createElement('div');
    el.className = 'card item';
    el.id = `it-${it.id}`;
    el.innerHTML = `<b>${escapeHtml(file.name)}</b> <span class="muted">считаю…</span>`;
    $('#list').append(el);
    worker.postMessage({ id: it.id, file });
  }
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
}

function drawGrid(ctx: CanvasRenderingContext2D, g: GridGuess, scale: number, ox: number, oy: number, w: number, h: number): void {
  ctx.strokeStyle = '#ffd34d';
  ctx.globalAlpha = 0.85;
  ctx.lineWidth = 1;
  ctx.beginPath();
  const step = g.cellPx * scale;
  const startX = ((g.offsetX - ox) * scale) % step;
  const startY = ((g.offsetY - oy) * scale) % step;
  for (let x = startX < 0 ? startX + step : startX; x <= w; x += step) {
    ctx.moveTo(Math.round(x) + 0.5, 0);
    ctx.lineTo(Math.round(x) + 0.5, h);
  }
  for (let y = startY < 0 ? startY + step : startY; y <= h; y += step) {
    ctx.moveTo(0, Math.round(y) + 0.5);
    ctx.lineTo(w, Math.round(y) + 0.5);
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
}

async function render(it: Item): Promise<void> {
  const el = $(`#it-${it.id}`);
  if (it.error || !it.guess) {
    el.innerHTML = `<b>${escapeHtml(it.file.name)}</b> <span class="bad">${escapeHtml(it.error ?? 'ошибка')}</span>`;
    return;
  }
  const g = it.guess;
  const bmp = await createImageBitmap(it.file);
  const fullW = Math.min(720, bmp.width);
  const k = fullW / bmp.width;
  const full = document.createElement('canvas');
  full.width = fullW;
  full.height = Math.round(bmp.height * k);
  const fc = full.getContext('2d')!;
  fc.drawImage(bmp, 0, 0, full.width, full.height);
  drawGrid(fc, g, k, 0, 0, full.width, full.height);

  const crop = document.createElement('canvas');
  const cs = 360;
  crop.width = cs;
  crop.height = cs;
  const cx = Math.max(0, Math.round(bmp.width / 2 - cs / 2));
  const cy = Math.max(0, Math.round(bmp.height / 2 - cs / 2));
  const cc = crop.getContext('2d')!;
  cc.drawImage(bmp, cx, cy, cs, cs, 0, 0, cs, cs);
  drawGrid(cc, g, 1, cx, cy, cs, cs);
  bmp.close();

  const methods: Record<string, string> = { filename: 'по имени файла', image: 'по изображению', divisor: 'делитель (сетки не видно)', none: 'не найдено' };
  el.innerHTML =
    `<div class="row" style="justify-content:space-between"><b>${escapeHtml(it.file.name)}</b><span class="muted">${it.width}×${it.height}</span></div>` +
    `<p>Клетка <b>${g.cellPx.toFixed(2)} px</b> (${g.cols}×${g.rows}), сдвиг ${g.offsetX.toFixed(1)}, ${g.offsetY.toFixed(1)} · ${methods[g.method]} · уверенность ${g.confidence.toFixed(2)}` +
    ` · по картинке ${g.image.cellPx.toFixed(2)} px (${g.image.confidence.toFixed(2)}) · ${Math.round(it.detectMs!)} мс${g.notes.length ? ' · ' + escapeHtml(g.notes.join('; ')) : ''}</p>` +
    `<div class="views"></div>` +
    `<div class="row verdict" style="margin-top:8px"><button data-v="верно">Верно</button><button data-v="неверно">Неверно</button>` +
    `<input type="number" step="0.01" placeholder="правильная клетка, px" style="max-width:220px"></div>`;
  el.querySelector('.views')!.append(full, crop);
  el.querySelectorAll<HTMLButtonElement>('button[data-v]').forEach((b) =>
    b.addEventListener('click', () => {
      it.verdict = b.dataset.v as Item['verdict'];
      el.querySelectorAll('button[data-v]').forEach((x) => x.classList.toggle('on', x === b));
    }),
  );
  el.querySelector('input')!.addEventListener('change', (e) => {
    const v = Number((e.target as HTMLInputElement).value);
    it.correctPx = v > 0 ? v : undefined;
  });
}

const drop = $('#drop');
drop.addEventListener('dragover', (e) => {
  e.preventDefault();
  drop.classList.add('over');
});
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => {
  e.preventDefault();
  drop.classList.remove('over');
  if (e.dataTransfer?.files) add(e.dataTransfer.files);
});
$('#files').addEventListener('change', (e) => add((e.target as HTMLInputElement).files ?? []));

$('#send').addEventListener('click', async () => {
  const list = [...items.values()].filter((i) => i.guess);
  try {
    const f = await sendReport('grid', {
      runId: runId('grid'),
      device: deviceInfo(),
      items: list.map((i) => ({
        file: i.file.name,
        size: `${i.width}×${i.height}`,
        bytes: i.file.size,
        cellPx: i.guess!.cellPx,
        offset: [i.guess!.offsetX, i.guess!.offsetY],
        method: i.guess!.method,
        confidence: i.guess!.confidence,
        imageCellPx: i.guess!.image.cellPx,
        imageConfidence: i.guess!.image.confidence,
        verdict: i.verdict ?? null,
        correctPx: i.correctPx ?? null,
        ms: Math.round((i.decodeMs ?? 0) + (i.detectMs ?? 0)),
      })),
    });
    $('#send-state').innerHTML = `<span class="ok">сохранено: ${f}</span>`;
  } catch (e) {
    $('#send-state').innerHTML = `<span class="bad">${e}</span>`;
  }
});
