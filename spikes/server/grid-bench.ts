/**
 * Spike (г): sweep the detector over synthetic maps with a known grid and print a Markdown table.
 *
 *   node spikes/server/grid-bench.ts
 *
 * Success = cell size within 1 % and phase within 1.5 px. Also measures false positives on maps
 * without a grid (confidence ≥ 0.25).
 */
import { CONFIDENCE_MIN, detectGrid, downscaleGray } from '@vtt/shared/grid/detect.ts';
import { synthMap, type SynthOptions } from '@vtt/shared/grid/synth.ts';

const alphas = [0.08, 0.12, 0.2, 0.35, 0.6];
const textures = [0.2, 0.45, 0.8];
const cells = [50, 70, 100, 140, 200];
const CELLS_PER_SIDE = 20;

function phaseErr(a: number, b: number, c: number): number {
  const d = Math.abs(a - b) % c;
  return Math.min(d, c - d);
}

const table: string[] = ['| Прозрачность линий \\ текстура | ' + textures.map((t) => `${t}`).join(' | ') + ' |', '|---|' + textures.map(() => '---').join('|') + '|'];
let total = 0;
let ok = 0;
let ms = 0;
for (const alpha of alphas) {
  const cellsRow: string[] = [];
  for (const texture of textures) {
    let hit = 0;
    for (const [i, base] of cells.entries()) {
      const cellPx = base + (i % 2 ? 0.4 : 0); // some fractional sizes
      const o: SynthOptions = {
        width: Math.round(cellPx * CELLS_PER_SIDE * 1.1),
        height: Math.round(cellPx * CELLS_PER_SIDE * 0.8),
        cellPx,
        offsetX: (cellPx * 0.37 * (i + 1)) % cellPx,
        offsetY: (cellPx * 0.61 * (i + 1)) % cellPx,
        lineAlpha: alpha,
        texture,
        lineWidth: cellPx >= 140 ? 3 : 1.5,
        seed: 100 + i,
        gridRegion: i === 2 ? { x0: 0.2, y0: 0.25, x1: 0.8, y1: 0.75 } : undefined,
      };
      const t0 = performance.now();
      const g = detectGrid({ name: 'map.png', width: o.width, height: o.height, gray: downscaleGray(synthMap(o)) });
      ms += performance.now() - t0;
      const good =
        g.method === 'image' &&
        Math.abs(g.cellPx - o.cellPx) / o.cellPx <= 0.01 &&
        phaseErr(g.offsetX, o.offsetX!, o.cellPx) <= 1.5 &&
        phaseErr(g.offsetY, o.offsetY!, o.cellPx) <= 1.5;
      if (good) hit++;
      total++;
    }
    ok += hit;
    cellsRow.push(`${hit}/${cells.length}`);
  }
  table.push(`| α ${alpha} | ${cellsRow.join(' | ')} |`);
}

let falsePos = 0;
const NO_GRID = 20;
for (let s = 0; s < NO_GRID; s++) {
  const o: SynthOptions = { width: 1800, height: 1400, cellPx: 0, texture: 0.2 + (s % 4) * 0.2, seed: 500 + s, jpegBlocks: s % 3 === 0 ? 0.1 : 0 };
  const g = detectGrid({ name: 'map.png', width: o.width, height: o.height, gray: synthMap(o) });
  if (g.image.confidence >= CONFIDENCE_MIN) falsePos++;
}

console.log(table.join('\n'));
console.log(`\nВсего: ${ok}/${total} верно; среднее время детекта ${(ms / total).toFixed(0)} мс (Node, один поток).`);
console.log(`Карты без сетки: ложных срабатываний ${falsePos}/${NO_GRID}.`);
