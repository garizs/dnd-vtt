/**
 * Tile pyramid of WebP 1024 px tiles, levels 1, ½, ¼… (ТЗ, раздел 4 «Большие карты»).
 * Level 0 is full resolution; level L has scale 1 / 2^L. The last level fits into one tile.
 */
export interface PyramidLevel {
  level: number;
  scale: number;
  width: number;
  height: number;
  cols: number;
  rows: number;
}

export interface PyramidInfo {
  name: string;
  width: number;
  height: number;
  tileSize: number;
  format: 'webp';
  levels: PyramidLevel[];
  /** Total bytes of the tile files per level, filled in by the tile cutter. */
  bytes?: number[];
}

export function buildLevels(width: number, height: number, tileSize: number): PyramidLevel[] {
  const levels: PyramidLevel[] = [];
  for (let level = 0; ; level++) {
    const scale = 1 / 2 ** level;
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    levels.push({ level, scale, width: w, height: h, cols: Math.ceil(w / tileSize), rows: Math.ceil(h / tileSize) });
    if (w <= tileSize && h <= tileSize) return levels;
  }
}

/**
 * Picks the level to show when one map pixel covers `devicePxPerMapPx` device pixels:
 * the coarsest level that still has at least one texel per device pixel.
 * `minLevel` caps the resolution, e.g. a phone limited to a 4096 px map.
 */
export function chooseLevel(info: PyramidInfo, devicePxPerMapPx: number, minLevel = 0): number {
  const last = info.levels.length - 1;
  const raw = devicePxPerMapPx >= 1 ? 0 : Math.floor(Math.log2(1 / devicePxPerMapPx));
  return Math.min(last, Math.max(minLevel, raw));
}

/** Finest level whose whole image fits into `maxMapPx` on both sides (0 = no cap). */
export function levelForCap(info: PyramidInfo, maxMapPx: number): number {
  if (maxMapPx <= 0) return 0;
  const found = info.levels.find((l) => l.width <= maxMapPx && l.height <= maxMapPx);
  return found ? found.level : info.levels.length - 1;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Tiles of `level` that intersect `rect` (given in full-resolution map pixels), plus `margin` tiles around. */
export function visibleTiles(info: PyramidInfo, level: number, rect: Rect, margin = 0): { col: number; row: number }[] {
  const l = info.levels[level];
  if (!l) return [];
  const span = info.tileSize / l.scale; // full-res pixels covered by one tile
  const c0 = Math.max(0, Math.floor(rect.x / span) - margin);
  const r0 = Math.max(0, Math.floor(rect.y / span) - margin);
  const c1 = Math.min(l.cols - 1, Math.floor((rect.x + rect.width) / span) + margin);
  const r1 = Math.min(l.rows - 1, Math.floor((rect.y + rect.height) / span) + margin);
  const out: { col: number; row: number }[] = [];
  for (let row = r0; row <= r1; row++) for (let col = c0; col <= c1; col++) out.push({ col, row });
  return out;
}

export function tileUrl(base: string, level: number, col: number, row: number): string {
  return `${base}/L${level}/${col}_${row}.webp`;
}
