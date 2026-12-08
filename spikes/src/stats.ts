/** Small statistics helpers shared by the spike pages and the report summary. */

export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return Number.NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (idx - lo);
}

export function mean(values: readonly number[]): number {
  if (values.length === 0) return Number.NaN;
  let s = 0;
  for (const v of values) s += v;
  return s / values.length;
}

/**
 * Frame-time summary. `low1`/`low5` are the "1% / 5% low" FPS: the FPS that the slowest
 * 1% / 5% of frames run at (1000 / 99th or 95th percentile frame time).
 */
export function frameStats(frameMs: readonly number[]): {
  frames: number;
  avgFps: number;
  low5Fps: number;
  low1Fps: number;
  maxFrameMs: number;
} {
  if (frameMs.length === 0) return { frames: 0, avgFps: 0, low5Fps: 0, low1Fps: 0, maxFrameMs: 0 };
  return {
    frames: frameMs.length,
    avgFps: 1000 / mean(frameMs),
    low5Fps: 1000 / percentile(frameMs, 0.95),
    low1Fps: 1000 / percentile(frameMs, 0.99),
    maxFrameMs: Math.max(...frameMs),
  };
}

export function round(v: number, digits = 1): number {
  const k = 10 ** digits;
  return Math.round(v * k) / k;
}
