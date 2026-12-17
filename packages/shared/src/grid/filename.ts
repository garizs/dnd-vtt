/**
 * Grid hints from the file name (ТЗ, раздел 4, шаг 2): «C x R» (10–200 cells) and «NNNpx» / «NNNppi».
 * A «C x R» hint is accepted only if W/C and H/R agree within 2 %.
 */
export interface FilenameHint {
  cellPx: number;
  cols?: number;
  rows?: number;
  source: 'cols-x-rows' | 'px-token';
}

const COLS_ROWS = /(?<!\d)(\d{1,3})\s*[xх×]\s*(\d{1,3})(?!\d)/giu;
const PX_TOKEN = /(?<!\d)(\d{2,3})\s*(?:px|ppi|dpi)(?![a-z])/giu;
// Printed artwork can have finer lines than the 30–400 px divisor heuristic.
// Keep a margin above the recurring 8/16 px JPEG block boundaries.
export const MIN_PRINTED_CELL_PX = 20;

export function hintFromFilename(name: string, width: number, height: number): FilenameHint | null {
  const base = name.replace(/\.[a-z0-9]+$/i, '');
  for (const m of base.matchAll(COLS_ROWS)) {
    const c = Number(m[1]);
    const r = Number(m[2]);
    if (c < 10 || c > 200 || r < 10 || r > 200) continue;
    const a = width / c;
    const b = height / r;
    if (Math.abs(a - b) / Math.max(a, b) <= 0.02) {
      return { cellPx: (a + b) / 2, cols: c, rows: r, source: 'cols-x-rows' };
    }
  }
  for (const m of base.matchAll(PX_TOKEN)) {
    const px = Number(m[1]);
    if (px >= MIN_PRINTED_CELL_PX && px <= 400) return { cellPx: px, source: 'px-token' };
  }
  return null;
}

export function gcd(a: number, b: number): number {
  a = Math.abs(Math.round(a));
  b = Math.abs(Math.round(b));
  while (b) [a, b] = [b, a % b];
  return a;
}

/** Common sizes go first (ТЗ, раздел 4, шаг 3). */
export const COMMON_CELL_PX = [70, 100, 128, 140, 150, 200, 256, 300];

/** Divisors of gcd(width, height) in 30–400 px: exported maps have an integer number of pixels per cell. */
export function divisorCandidates(width: number, height: number, min = 30, max = 400): number[] {
  const g = gcd(width, height);
  const out: number[] = [];
  for (let d = min; d <= Math.min(max, g); d++) if (g % d === 0) out.push(d);
  return out.sort((a, b) => {
    const pa = COMMON_CELL_PX.includes(a) ? 0 : 1;
    const pb = COMMON_CELL_PX.includes(b) ? 0 : 1;
    return pa - pb || a - b;
  });
}
