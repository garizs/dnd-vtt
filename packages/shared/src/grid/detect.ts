/**
 * Grid detection prototype (ТЗ, раздел 4 «Порядок определения сетки», шаги 2–5).
 * Pure functions over a grayscale image so the same code runs in a Web Worker and in Node tests.
 *
 * Image analysis: thin-line filter → column/row sums per band (3 bands per axis, weighted by
 * their own confidence, i.e. tile voting) → normalized autocorrelation → strongest peak →
 * harmonic suppression (½, ⅓ with ≥ 85 % of the peak) → rejection of JPEG periods 8/16 px →
 * subpixel refinement over harmonics → phase by comb filter.
 */
import { divisorCandidates, hintFromFilename, MIN_PRINTED_CELL_PX, type FilenameHint } from './filename.ts';

export interface GrayImage {
  /** Luminance 0..1, row-major. */
  data: Float32Array;
  width: number;
  height: number;
}

export type GridMethod = 'filename' | 'image' | 'divisor' | 'none';

export interface GridGuess {
  cellPx: number;
  offsetX: number;
  offsetY: number;
  cols: number;
  rows: number;
  confidence: number;
  method: GridMethod;
  image: ImageEstimate;
  filename: FilenameHint | null;
  snappedToDivisor: boolean;
  notes: string[];
}

/**
 * Offsets are continuous image coordinates (pixel i covers [i, i + 1)) of a grid line,
 * normalized to [0, cellPx).
 */
export interface ImageEstimate {
  /** Original-image pixels per cell. */
  cellPx: number;
  offsetX: number;
  offsetY: number;
  /** Peak above background, limited by the weaker axis. Autocorrelation normalized to A(0) = 1. */
  confidence: number;
}

/** Below this the map is treated as a map without a grid (ТЗ, раздел 4, шаг 5). */
export const CONFIDENCE_MIN = 0.25;
/** Search range for visible printed lines, in original pixels. */
export const CELL_MIN_PX = MIN_PRINTED_CELL_PX;
export const CELL_MAX_PX = 400;
/** Analysis size (ТЗ, раздел 4, шаг 4). */
export const ANALYSIS_MAX_SIDE = 4096;

const RESPONSE_CLAMP = 0.2;
const BANDS = 3;

export function rgbaToGray(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number, channels = 4): GrayImage {
  const data = new Float32Array(width * height);
  for (let i = 0, j = 0; i < data.length; i++, j += channels) {
    data[i] = (0.2126 * rgba[j]! + 0.7152 * rgba[j + 1]! + 0.0722 * rgba[j + 2]!) / 255;
  }
  return { data, width, height };
}

/** Area (box) downscale so that the longer side is ≤ maxSide. */
export function downscaleGray(img: GrayImage, maxSide = ANALYSIS_MAX_SIDE): GrayImage {
  const longer = Math.max(img.width, img.height);
  if (longer <= maxSide) return img;
  const f = longer / maxSide;
  const w = Math.max(1, Math.round(img.width / f));
  const h = Math.max(1, Math.round(img.height / f));
  const fx = img.width / w;
  const fy = img.height / h;
  // Horizontal pass.
  const tmp = new Float32Array(w * img.height);
  for (let x = 0; x < w; x++) {
    const a = x * fx;
    const b = a + fx;
    for (let y = 0; y < img.height; y++) {
      const row = y * img.width;
      let s = 0;
      for (let sx = Math.floor(a); sx < Math.ceil(b); sx++) {
        const wgt = Math.min(b, sx + 1) - Math.max(a, sx);
        s += img.data[row + Math.min(sx, img.width - 1)]! * wgt;
      }
      tmp[y * w + x] = s / fx;
    }
  }
  // Vertical pass.
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const a = y * fy;
    const b = a + fy;
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let sy = Math.floor(a); sy < Math.ceil(b); sy++) {
        const wgt = Math.min(b, sy + 1) - Math.max(a, sy);
        s += tmp[Math.min(sy, img.height - 1) * w + x]! * wgt;
      }
      out[y * w + x] = s / fy;
    }
  }
  return { data: out, width: w, height: h };
}

/**
 * Thin-line response summed into profiles. Column profiles (vertical lines) are summed per
 * horizontal band, row profiles per vertical band.
 */
function lineProfiles(img: GrayImage): { cols: Float64Array[]; rows: Float64Array[] } {
  const { data, width: w, height: h } = img;
  const cols = Array.from({ length: BANDS }, () => new Float64Array(w));
  const rows = Array.from({ length: BANDS }, () => new Float64Array(h));
  const bandOfX = new Uint8Array(w);
  for (let x = 0; x < w; x++) bandOfX[x] = Math.min(BANDS - 1, Math.floor((x * BANDS) / w));
  for (let y = 2; y < h - 2; y++) {
    const band = cols[Math.min(BANDS - 1, Math.floor((y * BANDS) / h))]!;
    const row = y * w;
    const rowBands = new Float64Array(BANDS);
    for (let x = 2; x < w - 2; x++) {
      const i = row + x;
      const g = data[i]!;
      const rx = Math.min(RESPONSE_CLAMP, Math.abs(g - (data[i - 2]! + data[i + 2]!) / 2));
      band[x]! += rx;
      const ry = Math.min(RESPONSE_CLAMP, Math.abs(g - (data[i - 2 * w]! + data[i + 2 * w]!) / 2));
      rowBands[bandOfX[x]!]! += ry;
    }
    for (let b = 0; b < BANDS; b++) rows[b]![y] = rowBands[b]!;
  }
  return { cols, rows };
}

/** Removes the slow trend (moving average) and the mean. */
function detrend(p: Float64Array, win = 15): Float64Array {
  const n = p.length;
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i]! + p[i]!;
  const out = new Float64Array(n);
  const half = Math.floor(win / 2);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - half);
    const b = Math.min(n, i + half + 1);
    out[i] = p[i]! - (prefix[b]! - prefix[a]!) / (b - a);
  }
  // Edges carry filter artefacts.
  for (let i = 0; i < Math.min(n, 3); i++) {
    out[i] = 0;
    out[n - 1 - i] = 0;
  }
  // Light binomial smoothing widens one-pixel line peaks, so a fractional period
  // still lines up with itself at non-integer lags.
  const sm = new Float64Array(n);
  for (let i = 2; i < n - 2; i++) sm[i] = (out[i - 2]! + 4 * out[i - 1]! + 6 * out[i]! + 4 * out[i + 1]! + out[i + 2]!) / 16;
  return sm;
}

/** Autocorrelation normalized so that A(0) = 1, unbiased (divided by the overlap length). */
function autocorr(p: Float64Array, maxLag: number): Float64Array {
  const n = p.length;
  let e = 0;
  for (let i = 0; i < n; i++) e += p[i]! * p[i]!;
  const out = new Float64Array(maxLag + 1);
  if (e === 0) return out;
  const e0 = e / n;
  for (let l = 0; l <= maxLag; l++) {
    let s = 0;
    for (let i = 0; i + l < n; i++) s += p[i]! * p[i + l]!;
    out[l] = s / (n - l) / e0;
  }
  return out;
}

function at(a: ArrayLike<number>, x: number): number {
  if (x < 0 || x > a.length - 1) return 0;
  const i = Math.floor(x);
  const f = x - i;
  return i + 1 < a.length ? a[i]! * (1 - f) + a[i + 1]! * f : a[i]!;
}

function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)]! : 0;
}

function combMean(a: Float64Array, period: number): number {
  const k = Math.max(1, Math.min(10, Math.floor((a.length - 2) / period)));
  let s = 0;
  for (let i = 1; i <= k; i++) s += at(a, i * period);
  return s / k;
}

// A search over short lags favours an integer even when the real step differs
// by a fraction of a pixel. Fit lag = k × step to the centres of successive
// peaks all the way across each axis. A distant peak better constrains drift.
function fitPeriod(a: Float64Array, initial: number, scale: number) {
  let step = initial;
  let xy = 0, xx = 0;
  // Refine once, then align again. The first fit can bring more distant
  // peaks into range. Never let a noisy first peak move the entire train.
  for (let pass = 0; pass < 2; pass++) {
    xy = xx = 0;
    for (let k = 1; k * step < a.length - 3; k++) {
      const predicted = k * step;
      const m = Math.round(predicted);
      const i = a[m - 1]! > a[m]! ? m - 1 : a[m + 1]! > a[m]! ? m + 1 : m;
      const left = a[i - 1]!, peak = a[i]!, right = a[i + 1]!;
      const curvature = 2 * peak - left - right;
      if (peak < 0.15 || peak < left || peak < right || curvature <= 0) continue;
      const centre = i + (right - left) / (2 * curvature);
      const weight = peak ** 2;
      xy += weight * k * centre;
      xx += weight * k * k;
    }
    if (xx) step = xy / xx;
  }
  return { xy: xy * scale, xx: xx * scale ** 2 };
}

function weightedMean(list: Float64Array[], weights: number[], len: number): Float64Array {
  const out = new Float64Array(len);
  const total = weights.reduce((x, y) => x + y, 0) || 1;
  list.forEach((a, b) => {
    for (let l = 0; l < len; l++) out[l]! += (a[l]! * weights[b]!) / total;
  });
  return out;
}

function bandConfidence(a: Float64Array, minLag: number, maxLag: number): number {
  let best = -Infinity;
  const vals: number[] = [];
  for (let l = Math.ceil(minLag); l <= Math.min(maxLag, a.length - 1); l++) {
    vals.push(a[l]!);
    if (a[l]! > best) best = a[l]!;
  }
  return Math.max(0, best - median(vals));
}

/** Best phase φ ∈ [0, period) of a line profile: the shift where the comb of lines collects most response. */
export function phaseOf(profile: Float64Array, period: number): number {
  const STEP = 0.05;
  const n = Math.max(1, Math.floor(period / STEP));
  const scores = new Float64Array(n);
  let bestI = 0;
  for (let i = 0; i < n; i++) {
    let s = 0;
    let c = 0;
    for (let x = i * STEP; x < profile.length - 1; x += period) {
      s += at(profile, x);
      c++;
    }
    scores[i] = c ? s / c : 0;
    if (scores[i]! > scores[bestI]!) bestI = i;
  }
  // Lines of even width give a flat top between two pixels: take the middle of the top,
  // walking around the circle from the maximum.
  const top = scores[bestI]! - 0.02 * Math.abs(scores[bestI]!);
  let lo = 0;
  let hi = 0;
  while (lo < n / 2 && scores[(bestI - lo - 1 + n) % n]! >= top) lo++;
  while (hi < n / 2 && scores[(bestI + hi + 1) % n]! >= top) hi++;
  // A high-contrast line can have two bright shoulders in the filter
  // response. Centre their positive mass instead of choosing either side.
  const middle = bestI + (hi - lo) / 2;
  const radius = Math.min(n / 3, 4 / STEP);
  let moment = 0, mass = 0;
  for (let i = Math.ceil(middle - radius); i <= middle + radius; i++) {
    const weight = Math.max(0, scores[(i + n) % n]!);
    moment += weight * (i - middle);
    mass += weight;
  }
  return mod((middle + (mass ? moment / mass : 0)) * STEP, period);
}

interface Analysis {
  estimate: ImageEstimate;
  /** Detrended full-length line profiles in analysis pixels, for re-phasing with another period. */
  colProfile: Float64Array;
  rowProfile: Float64Array;
  scale: number;
  scaleY: number;
}

/** Preview dimensions round independently. Correct both scales in the original coordinate system. */
export function analyzeImage(img: GrayImage, scale: number, scaleY = scale): Analysis {
  const { cols, rows } = lineProfiles(img);
  const colsD = cols.map((p) => detrend(p));
  const rowsD = rows.map((p) => detrend(p));
  const minLag = Math.max(4, CELL_MIN_PX * scale);
  const maxLag = Math.min(CELL_MAX_PX * scale, Math.min(img.width, img.height) / 3);
  const lenX = Math.floor(img.width / 2);
  const lenY = Math.floor(img.height / 2);
  const ax = colsD.map((p) => autocorr(p, lenX));
  const ay = rowsD.map((p) => autocorr(p, lenY));
  // Tile voting: a band with a clear periodic peak outweighs bands without a grid.
  const wx = ax.map((a) => bandConfidence(a, minLag, maxLag) ** 2 + 1e-9);
  const wy = ay.map((a) => bandConfidence(a, minLag, maxLag) ** 2 + 1e-9);
  const len = Math.min(lenX, lenY);
  const axm = weightedMean(ax, wx, lenX + 1);
  const aym = weightedMean(ay, wy, lenY + 1);
  const a = new Float64Array(len + 1);
  for (let l = 0; l <= len; l++) a[l] = (axm[l]! + aym[l]!) / 2;

  const colProfile = new Float64Array(img.width);
  colsD.forEach((p) => p.forEach((v, i) => (colProfile[i]! += v)));
  const rowProfile = new Float64Array(img.height);
  rowsD.forEach((p) => p.forEach((v, i) => (rowProfile[i]! += v)));

  const empty: Analysis = {
    estimate: { cellPx: 0, offsetX: 0, offsetY: 0, confidence: 0 },
    colProfile,
    rowProfile,
    scale,
    scaleY,
  };
  if (maxLag <= minLag + 2) return empty;

  const inRange: number[] = [];
  for (let l = Math.ceil(minLag); l <= Math.floor(maxLag); l++) inRange.push(a[l]!);
  const med = median(inRange);

  const masked = new Set<number>();
  const floorLag = Math.max(2, 6 * scale);
  let period = 0;
  for (let attempt = 0; attempt < 4 && !period; attempt++) {
    // Strongest local maximum that is not masked.
    let peak = 0;
    let peakVal = -Infinity;
    for (let l = Math.ceil(minLag); l <= Math.floor(maxLag); l++) {
      if (masked.has(l)) continue;
      const v = a[l]!;
      if (v >= a[l - 1]! && v >= (a[l + 1] ?? -Infinity) && v > peakVal) {
        peak = l;
        peakVal = v;
      }
    }
    if (!peak) break;
    // Harmonic suppression: prefer p/k when it keeps ≥ 85 % of the peak. The ТЗ names ½ and ⅓;
    // checking every k (finest first) also catches JPEG blocks whose peak lands on 8 × prime.
    // The candidate's level is the mean of A at q, 2q … kq = peak, which is steadier than A(q) alone
    // on faint grids and does not depend on noisy lags beyond the peak.
    let p = peak;
    for (let k = Math.floor(peak / floorLag); k >= 2; k--) {
      const q = peak / k;
      let s = 0;
      for (let j = 1; j <= k; j++) s += Math.max(at(a, j * q - 1), at(a, j * q), at(a, j * q + 1));
      if (s / k >= 0.85 * peakVal) {
        p = q;
        break;
      }
    }
    const pOrig = p / scale;
    const jpeg = Math.abs(pOrig - 8) < 0.6 || Math.abs(pOrig - 16) < 0.6;
    if (jpeg || p < minLag) {
      // JPEG block artefacts (8/16 px) or a too fine texture: mask its multiples and look again.
      for (let m = p; m <= maxLag + 2; m += p) for (let d = -1; d <= 1; d++) masked.add(Math.round(m) + d);
      continue;
    }
    period = p;
  }
  if (!period) return empty;

  // Subpixel refinement over all harmonics.
  let best = period;
  let bestScore = -Infinity;
  for (let p = period - 1; p <= period + 1; p += 0.005) {
    const sc = combMean(a, p);
    if (sc > bestScore) {
      bestScore = sc;
      best = p;
    }
  }
  // A JPEG harmonic can be stronger than any one block peak on a noisy
  // image. Compare whole trains of peaks in both source and preview pixels.
  for (const block of [8, 16, 8 * scale, 16 * scale]) {
    const multiple = Math.round(best / block);
    if (block >= 4 && multiple >= 2 && Math.abs(best - multiple * block) < 0.6
        && combMean(a, block) >= 0.75 * bestScore) return empty;
  }
  // Parallel stripes alone do not establish a square grid.
  const vertical = combMean(axm, best);
  const horizontal = combMean(aym, best * scaleY / scale);
  const support = Math.sqrt(Math.max(0, vertical) * Math.max(0, horizontal));
  const confidence = Math.max(0, Math.min(1, bestScore - med, support, 1.5 * Math.min(vertical, horizontal)));
  const x = fitPeriod(axm, best, scale);
  const y = fitPeriod(aym, best * scaleY / scale, scaleY);
  const cellPx = x.xx + y.xx > 0 ? (x.xy + y.xy) / (x.xx + y.xx) : best / scale;
  return {
    estimate: {
      cellPx,
      ...rephase(empty, cellPx),
      confidence,
    },
    colProfile,
    rowProfile,
    scale,
    scaleY,
  };
}

function mod(v: number, m: number): number {
  return ((v % m) + m) % m;
}

function rephase(an: Analysis, cellPx: number): { offsetX: number; offsetY: number } {
  const phase = (profile: Float64Array, scale: number) =>
    mod((phaseOf(profile, cellPx * scale) + 0.5) / scale, cellPx);
  return {
    offsetX: phase(an.colProfile, an.scale),
    offsetY: phase(an.rowProfile, an.scaleY),
  };
}

export interface DetectInput {
  name: string;
  /** Original image size. */
  width: number;
  height: number;
  /** Grayscale image, already downscaled to ≤ ANALYSIS_MAX_SIDE (or full size). */
  gray: GrayImage;
}

/** Full chain: file name → image analysis (snapped to an exact divisor) → divisor fallback. */
export function detectGrid(input: DetectInput): GridGuess {
  const { name, width: W, height: H } = input;
  const notes: string[] = [];
  const an = analyzeImage(input.gray, input.gray.width / W, input.gray.height / H);
  const img = an.estimate;
  const hint = hintFromFilename(name, W, H);
  const imageOk = img.confidence >= CONFIDENCE_MIN;
  // With no visible lines keep the established 30–400 px fallback (ТЗ §4).
  const divisors = imageOk ? divisorCandidates(W, H, CELL_MIN_PX, CELL_MAX_PX) : divisorCandidates(W, H);
  const drift = (pitch: number) => Math.abs(pitch - img.cellPx) * Math.max(W, H) / pitch;

  const finish = (cellPx: number, method: GridMethod, confidence: number, snapped: boolean, off?: { offsetX: number; offsetY: number }): GridGuess => {
    const o = off ?? (imageOk ? rephase(an, cellPx) : { offsetX: 0, offsetY: 0 });
    return {
      cellPx,
      offsetX: o.offsetX,
      offsetY: o.offsetY,
      cols: Math.round(W / cellPx),
      rows: Math.round(H / cellPx),
      confidence,
      method,
      image: img,
      filename: hint,
      snappedToDivisor: snapped,
      notes,
    };
  };

  if (hint?.source === 'cols-x-rows') {
    if (imageOk && Math.abs(img.cellPx - hint.cellPx) / hint.cellPx > 0.02) notes.push(`изображение даёт ${img.cellPx.toFixed(1)} пкс, имя файла — ${hint.cellPx.toFixed(1)} пкс`);
    return finish(hint.cellPx, 'filename', 1, false);
  }
  if (hint?.source === 'px-token') {
    if (!imageOk || drift(hint.cellPx) <= 0.5) {
      return finish(hint.cellPx, 'filename', imageOk ? img.confidence : 0.5, false);
    }
    notes.push(`размер из имени файла дал бы смещение на ${drift(hint.cellPx).toFixed(1)} пкс у края`);
  }
  if (imageOk) {
    // Even 0.3% can displace the last line by many pixels. A matching
    // divisor is only useful if the change stays below half a pixel there.
    const near = divisors
      .filter((d) => Math.abs(d - img.cellPx) / d <= 0.003 && drift(d) <= 0.5)
      .sort((a, b) => Math.abs(a - img.cellPx) - Math.abs(b - img.cellPx))[0];
    if (near !== undefined) return finish(near, 'image', img.confidence, true);
    // Margins prevent a true integer step from dividing the whole raster.
    const integer = Math.round(img.cellPx);
    if (drift(integer) <= 0.1) return finish(integer, 'image', img.confidence, false);
    return finish(img.cellPx, 'image', img.confidence, false, { offsetX: img.offsetX, offsetY: img.offsetY });
  }
  if (divisors.length) {
    const d = [...divisors].sort((a, b) => Math.abs(Math.sqrt((W / a) * (H / a)) - 32) - Math.abs(Math.sqrt((W / b) * (H / b)) - 32))[0]!;
    notes.push('сетка на изображении не найдена: взят делитель, дающий ~32 клетки');
    return finish(d, 'divisor', img.confidence, true, { offsetX: 0, offsetY: 0 });
  }
  notes.push('сетка не найдена, делителей нет: нужна ручная калибровка');
  return finish(Math.sqrt(W * H) / 32, 'none', img.confidence, false, { offsetX: 0, offsetY: 0 });
}
