/**
 * Spike (в): cut a map into a pyramid of WebP 1024 px tiles (ТЗ, раздел 4 «Большие карты»).
 *
 *   pnpm --filter @vtt/spikes tiles --synthetic 8192 [--name synthetic-8k]
 *   pnpm --filter @vtt/spikes tiles --in "D:\maps\Big Map.jpg" --name bigmap [--quality 80]
 *
 * Output: .data/tiles/<name>/info.json + L<level>/<col>_<row>.webp. Prints time and sizes per level.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import sharp from 'sharp';
import { buildLevels, type PyramidInfo } from '@vtt/shared/tiles/pyramid.ts';
import { mulberry32 } from '@vtt/shared/grid/synth.ts';
import { args, ensureDir, TILES_DIR } from './paths.ts';

const TILE = 1024;
const a = args();
const quality = Number(a.quality ?? 80);
sharp.cache(false);

/** A synthetic battle map: terrain colours, fine texture, rooms, a 128 px grid and cell labels. */
async function synthetic(size: number): Promise<Buffer> {
  const w = size;
  const h = size;
  const rnd = mulberry32(7);
  const lattice = 64;
  const gw = Math.ceil(w / lattice) + 2;
  const lat = Array.from({ length: gw * gw }, () => rnd());
  const px = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) {
    const fy = y / lattice;
    const iy = Math.floor(fy);
    const ty = fy - iy;
    for (let x = 0; x < w; x++) {
      const fx = x / lattice;
      const ix = Math.floor(fx);
      const tx = fx - ix;
      const v =
        (lat[iy * gw + ix]! * (1 - tx) + lat[iy * gw + ix + 1]! * tx) * (1 - ty) +
        (lat[(iy + 1) * gw + ix]! * (1 - tx) + lat[(iy + 1) * gw + ix + 1]! * tx) * ty;
      const grain = (rnd() - 0.5) * 40; // high-frequency detail so WebP has real work to do
      const i = (y * w + x) * 3;
      px[i] = Math.max(0, Math.min(255, 60 + v * 90 + grain));
      px[i + 1] = Math.max(0, Math.min(255, 70 + v * 110 + grain));
      px[i + 2] = Math.max(0, Math.min(255, 40 + v * 50 + grain));
    }
  }
  const cell = 128;
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">`;
  for (let r = 0; r < 40; r++) {
    const rx = Math.floor(rnd() * (w - 1200));
    const ry = Math.floor(rnd() * (h - 1200));
    svg += `<rect x="${rx}" y="${ry}" width="${300 + Math.floor(rnd() * 900)}" height="${300 + Math.floor(rnd() * 900)}" fill="#3b2f25" fill-opacity="0.55" stroke="#1a1410" stroke-width="12"/>`;
  }
  svg += `<g stroke="#000" stroke-opacity="0.45" stroke-width="2">`;
  for (let x = 0; x <= w; x += cell) svg += `<line x1="${x}" y1="0" x2="${x}" y2="${h}"/>`;
  for (let y = 0; y <= h; y += cell) svg += `<line x1="0" y1="${y}" x2="${w}" y2="${y}"/>`;
  svg += `</g><g font-family="Arial" font-size="40" fill="#fff" fill-opacity="0.85">`;
  for (let r = 0; r < h / cell; r += 4) for (let c = 0; c < w / cell; c += 4) svg += `<text x="${c * cell + 14}" y="${r * cell + 52}">${c},${r}</text>`;
  svg += `</g></svg>`;
  return sharp(px, { raw: { width: w, height: h, channels: 3 } })
    .composite([{ input: Buffer.from(svg), top: 0, left: 0 }])
    .png({ compressionLevel: 1 })
    .toBuffer();
}

const t0 = Date.now();
let input: Buffer | string;
let name: string;
if (a.synthetic) {
  const size = Number(a.synthetic === true ? 8192 : a.synthetic);
  name = typeof a.name === 'string' ? a.name : `synthetic-${Math.round(size / 1024)}k`;
  console.log(`генерирую синтетическую карту ${size}×${size}…`);
  input = await synthetic(size);
  console.log(`  ${((Date.now() - t0) / 1000).toFixed(1)} с`);
} else if (typeof a.in === 'string') {
  input = a.in;
  name = typeof a.name === 'string' ? a.name : 'map';
} else {
  console.error('Нужен --synthetic <размер> или --in <файл>');
  process.exit(1);
}

const t1 = Date.now();
const meta = await sharp(input, { limitInputPixels: false }).metadata();
const W = meta.width!;
const H = meta.height!;
const levels = buildLevels(W, H, TILE);
const out = ensureDir(resolve(TILES_DIR, name));
const info: PyramidInfo = { name, width: W, height: H, tileSize: TILE, format: 'webp', levels, bytes: [] };
console.log(`${name}: ${W}×${H}, уровней ${levels.length}, WebP q${quality}`);

for (const l of levels) {
  const tl = Date.now();
  const raw = await sharp(input, { limitInputPixels: false })
    .resize(l.width, l.height, { kernel: 'lanczos3', fit: 'fill' })
    .removeAlpha()
    .raw()
    .toBuffer();
  const dir = resolve(out, `L${l.level}`);
  mkdirSync(dir, { recursive: true });
  let bytes = 0;
  const jobs: Promise<void>[] = [];
  for (let row = 0; row < l.rows; row++) {
    for (let col = 0; col < l.cols; col++) {
      const left = col * TILE;
      const top = row * TILE;
      const width = Math.min(TILE, l.width - left);
      const height = Math.min(TILE, l.height - top);
      jobs.push(
        sharp(raw, { raw: { width: l.width, height: l.height, channels: 3 } })
          .extract({ left, top, width, height })
          .webp({ quality, effort: 3 })
          .toBuffer()
          .then((buf) => {
            bytes += buf.length;
            writeFileSync(resolve(dir, `${col}_${row}.webp`), buf);
          }),
      );
    }
  }
  await Promise.all(jobs);
  info.bytes!.push(bytes);
  console.log(
    `  L${l.level} ×${l.scale}: ${l.width}×${l.height}, ${l.cols * l.rows} тайлов, ${(bytes / 1048576).toFixed(1)} МБ, ${((Date.now() - tl) / 1000).toFixed(1)} с`,
  );
}
writeFileSync(resolve(out, 'info.json'), JSON.stringify(info, null, 2));
console.log(`готово за ${((Date.now() - t1) / 1000).toFixed(1)} с → .data/tiles/${name}/  (страница: /tiles.html?map=${encodeURIComponent(name)})`);
