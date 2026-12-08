/** Grid detection off the main thread (ТЗ, раздел 4, шаг 4: Web Worker). */
import { ANALYSIS_MAX_SIDE, detectGrid, rgbaToGray } from '../src/grid/detect.ts';

self.onmessage = async (e: MessageEvent<{ id: number; file: File }>) => {
  const { id, file } = e.data;
  try {
    const t0 = performance.now();
    const bmp = await createImageBitmap(file);
    const W = bmp.width;
    const H = bmp.height;
    const k = Math.min(1, ANALYSIS_MAX_SIDE / Math.max(W, H));
    const w = Math.round(W * k);
    const h = Math.round(H * k);
    const canvas = new OffscreenCanvas(w, h);
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    const img = ctx.getImageData(0, 0, w, h);
    const t1 = performance.now();
    const guess = detectGrid({ name: file.name, width: W, height: H, gray: rgbaToGray(img.data, w, h) });
    const t2 = performance.now();
    self.postMessage({ id, ok: true, width: W, height: H, guess, decodeMs: t1 - t0, detectMs: t2 - t1 });
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err) });
  }
};
