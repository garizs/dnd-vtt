/**
 * Synthetic maps with a known grid, for testing the detector (ТЗ, раздел 14: эталонный набор
 * + синтетические карты). Texture = value noise of several octaves + random rooms with hard
 * edges (not aligned to the grid) + pixel noise; optional JPEG-like 8×8 blocking.
 */
import type { GrayImage } from './detect.ts';

export interface SynthOptions {
  width: number;
  height: number;
  /** 0 = no grid. */
  cellPx: number;
  offsetX?: number;
  offsetY?: number;
  lineWidth?: number;
  /** Line opacity 0..1. */
  lineAlpha?: number;
  /** Dark (true) or light lines. */
  darkLines?: boolean;
  /** Texture amplitude 0..1. */
  texture?: number;
  rooms?: number;
  noise?: number;
  /** Grid drawn only inside this rectangle (fractions of the size). */
  gridRegion?: { x0: number; y0: number; x1: number; y1: number };
  /** Single-axis control images (fences, ruled paper) are not square grids. */
  lines?: 'vertical' | 'horizontal' | 'both';
  /** Add 8×8 block offsets like a low-quality JPEG. */
  jpegBlocks?: number;
  seed?: number;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function valueNoise(w: number, h: number, period: number, rnd: () => number): Float32Array {
  const gw = Math.ceil(w / period) + 2;
  const gh = Math.ceil(h / period) + 2;
  const lattice = new Float32Array(gw * gh);
  for (let i = 0; i < lattice.length; i++) lattice[i] = rnd();
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const fy = y / period;
    const iy = Math.floor(fy);
    const ty = fy - iy;
    const sy = ty * ty * (3 - 2 * ty);
    for (let x = 0; x < w; x++) {
      const fx = x / period;
      const ix = Math.floor(fx);
      const tx = fx - ix;
      const sx = tx * tx * (3 - 2 * tx);
      const a = lattice[iy * gw + ix]!;
      const b = lattice[iy * gw + ix + 1]!;
      const c = lattice[(iy + 1) * gw + ix]!;
      const d = lattice[(iy + 1) * gw + ix + 1]!;
      out[y * w + x] = (a * (1 - sx) + b * sx) * (1 - sy) + (c * (1 - sx) + d * sx) * sy;
    }
  }
  return out;
}

function lineCoverage(pos: number, period: number, offset: number, width: number): number {
  // Distance from pixel centre to the nearest line centre; box-filtered coverage.
  const t = (((pos + 0.5 - offset) % period) + period) % period;
  const d = Math.min(t, period - t);
  return Math.max(0, Math.min(1, width / 2 + 0.5 - d));
}

export function synthMap(o: SynthOptions): GrayImage {
  const { width: w, height: h, cellPx } = o;
  const rnd = mulberry32(o.seed ?? 1);
  const tex = o.texture ?? 0.35;
  const octaves: [number, number][] = [
    [211, 0.5],
    [53, 0.3],
    [13, 0.2],
  ];
  const data = new Float32Array(w * h).fill(0.5);
  for (const [period, amp] of octaves) {
    const n = valueNoise(w, h, period, rnd);
    for (let i = 0; i < data.length; i++) data[i]! += (n[i]! - 0.5) * tex * amp * 2;
  }
  const rooms = o.rooms ?? 12;
  for (let r = 0; r < rooms; r++) {
    const rw = Math.floor(w * (0.05 + rnd() * 0.25));
    const rh = Math.floor(h * (0.05 + rnd() * 0.25));
    const rx = Math.floor(rnd() * (w - rw));
    const ry = Math.floor(rnd() * (h - rh));
    const shade = (rnd() - 0.5) * 0.4;
    for (let y = ry; y < ry + rh; y++) for (let x = rx; x < rx + rw; x++) data[y * w + x]! += shade;
  }
  if (o.jpegBlocks) {
    const bw = Math.ceil(w / 8);
    const offs = Array.from({ length: bw * Math.ceil(h / 8) }, () => (rnd() - 0.5) * o.jpegBlocks!);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data[y * w + x]! += offs[(y >> 3) * bw + (x >> 3)]!;
  }
  if (cellPx > 0) {
    const lw = o.lineWidth ?? 1.5;
    const alpha = o.lineAlpha ?? 0.5;
    const ink = o.darkLines === false ? 1 : 0;
    const reg = o.gridRegion ?? { x0: 0, y0: 0, x1: 1, y1: 1 };
    const covX = new Float32Array(w);
    if (o.lines !== 'horizontal') {
      for (let x = 0; x < w; x++) covX[x] = lineCoverage(x, cellPx, o.offsetX ?? 0, lw);
    }
    for (let y = Math.floor(reg.y0 * h); y < Math.floor(reg.y1 * h); y++) {
      const cy = o.lines === 'vertical' ? 0 : lineCoverage(y, cellPx, o.offsetY ?? 0, lw);
      for (let x = Math.floor(reg.x0 * w); x < Math.floor(reg.x1 * w); x++) {
        const c = Math.max(covX[x]!, cy) * alpha;
        const i = y * w + x;
        data[i] = data[i]! * (1 - c) + ink * c;
      }
    }
  }
  const noise = o.noise ?? 0.03;
  for (let i = 0; i < data.length; i++) data[i] = Math.max(0, Math.min(1, data[i]! + (rnd() - 0.5) * 2 * noise));
  return { data, width: w, height: h };
}
