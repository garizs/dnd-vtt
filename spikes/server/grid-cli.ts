/**
 * Spike (г): run the grid detector over a folder of maps (the user's set lives outside git).
 *
 *   pnpm --filter @vtt/spikes grid --dir "D:\dev\dnd-vtt\maps"
 *
 * Optional ground truth: <dir>/truth.json = { "file name": cellPx, ... }. Without it, a «C x R»
 * or «NNNpx» file name is used as the reference when present. Writes .data/grid-results.json.
 */
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, resolve } from 'node:path';
import sharp from 'sharp';
import { ANALYSIS_MAX_SIDE, detectGrid, rgbaToGray } from '@vtt/shared/grid/detect.ts';
import { hintFromFilename } from '@vtt/shared/grid/filename.ts';
import { args, DATA, ensureDir } from './paths.ts';

const a = args();
const dir = typeof a.dir === 'string' ? a.dir : resolve(DATA, '../maps');
if (!existsSync(dir)) {
  console.error(`Нет папки ${dir}. Укажите --dir <папка с картами>`);
  process.exit(1);
}
const truthFile = resolve(dir, 'truth.json');
const truth: Record<string, number> = existsSync(truthFile) ? JSON.parse(readFileSync(truthFile, 'utf8')) : {};
const files = readdirSync(dir).filter((f) => ['.png', '.jpg', '.jpeg', '.webp', '.avif'].includes(extname(f).toLowerCase()));

const rows: Record<string, unknown>[] = [];
for (const f of files) {
  const path = resolve(dir, f);
  const t0 = performance.now();
  const meta = await sharp(path, { limitInputPixels: false }).metadata();
  const W = meta.width!;
  const H = meta.height!;
  const k = Math.min(1, ANALYSIS_MAX_SIDE / Math.max(W, H));
  const raw = await sharp(path, { limitInputPixels: false })
    .resize(Math.round(W * k), Math.round(H * k), { kernel: 'cubic' })
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const t1 = performance.now();
  const gray = rgbaToGray(raw.data, raw.info.width, raw.info.height, raw.info.channels);
  // Ground truth must not leak into the image run: detect with a neutral name too.
  const g = detectGrid({ name: f, width: W, height: H, gray });
  const blind = detectGrid({ name: 'map', width: W, height: H, gray });
  const t2 = performance.now();
  const ref = truth[f] ?? hintFromFilename(f, W, H)?.cellPx;
  const err = (v: number) => (ref ? Math.abs(v - ref) / ref : null);
  rows.push({
    file: f,
    size: `${W}×${H}`,
    reference: ref ?? null,
    result: Number(g.cellPx.toFixed(2)),
    method: g.method,
    imageOnly: Number(blind.cellPx.toFixed(2)),
    imageMethod: blind.method,
    imageConfidence: Number(blind.image.confidence.toFixed(3)),
    imageOk: ref ? (err(blind.cellPx) ?? 1) <= 0.01 : null,
    offset: [Number(g.offsetX.toFixed(1)), Number(g.offsetY.toFixed(1))],
    decodeMs: Math.round(t1 - t0),
    detectMs: Math.round((t2 - t1) / 2),
    notes: g.notes,
  });
  const r = rows.at(-1)!;
  console.log(
    `${f}  ${r.size}  итог ${r.result} (${r.method})  по картинке ${r.imageOnly} [${r.imageMethod}, ув. ${r.imageConfidence}]  эталон ${ref ?? '—'}  ${r.imageOk === null ? '' : r.imageOk ? 'ВЕРНО' : 'МИМО'}  ${r.detectMs} мс`,
  );
}
ensureDir(DATA);
writeFileSync(resolve(DATA, 'grid-results.json'), JSON.stringify(rows, null, 2));
const judged = rows.filter((r) => r.imageOk !== null);
console.log(`\nкарт: ${rows.length}, с эталоном: ${judged.length}, картинка угадала: ${judged.filter((r) => r.imageOk).length}`);
