import { heightKey, type Relief } from '../../../shared/src/table/relief.ts';
import type { Cell, Grid } from '../../../shared/src/table/protocol.ts';

type Box = NonNullable<Relief['bounds']>;

export function resizeBox(start: Cell, end: Cell, box?: Box): Box {
  // Drag an existing side to resize it. A stroke starting elsewhere
  // replaces the whole rectangle and includes both selected cells.
  if (box) {
    const right = box.x + box.width - 1, bottom = box.y + box.height - 1;
    if (start.y > box.y && start.y < bottom) {
      if (start.x === box.x && end.x <= right) return { ...box, x: end.x, width: right - end.x + 1 };
      if (start.x === right && end.x >= box.x) return { ...box, width: end.x - box.x + 1 };
    }
    if (start.x > box.x && start.x < right) {
      if (start.y === box.y && end.y <= bottom) return { ...box, y: end.y, height: bottom - end.y + 1 };
      if (start.y === bottom && end.y >= box.y) return { ...box, height: end.y - box.y + 1 };
    }
  }
  return { x: Math.min(start.x, end.x), y: Math.min(start.y, end.y),
    width: Math.abs(end.x - start.x) + 1, height: Math.abs(end.y - start.y) + 1 };
}

export function excludeCells(value: Relief, cells: Cell[], erase: boolean): Relief {
  const excluded = { ...value.excluded };
  for (const p of cells) {
    if (erase) delete excluded[heightKey(p)];
    else excluded[heightKey(p)] = true;
  }
  return { ...value, excluded: Object.keys(excluded).length ? excluded : undefined };
}

// Locate flat margins and header bands in a low-resolution preview of the
// calibrated artwork. Use robust per-line variation so a title or logo in
// one corner does not keep an otherwise featureless strip. Never auto-crop.
export function detectFrame(samples: Uint8ClampedArray, cols: number, rows: number): Box | undefined {
  const side = 4;
  const spread = (x: number, y: number) => {
    let range = 0;
    for (let c = 0; c < 3; c++) {
      let min = 255, max = 0;
      for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) {
        const v = samples[((y * side + j) * cols * side + x * side + i) * 4 + c]!;
        min = Math.min(min, v);
        max = Math.max(max, v);
      }
      range = Math.max(range, max - min);
    }
    return range;
  };
  const ranges = Array.from({ length: rows }, (_, y) => Array.from({ length: cols }, (_, x) => spread(x, y)));
  function median(values: number[]) {
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)]!;
  }
  function trim(values: number[]) {
    const n = values.length;
    const threshold = Math.max(4, median(values) * .24);
    const edge = (forward: boolean) => {
      let count = 0;
      while (count < n * .32 && values[forward ? count : n - count - 1]! < threshold) count++;
      return count >= n * .32 ? 0 : count;
    };
    return [edge(true), edge(false)] as const;
  }
  const [y, lower] = trim(ranges.map(median));
  const [x, right] = trim(Array.from({ length: cols }, (_, i) => median(ranges.map(row => row[i]!))));
  if (x || y || lower || right) return { x, y, width: cols - x - right, height: rows - y - lower };
}

export async function suggestedBounds(source: { width: number; height: number; preview: string }, grid: Grid) {
  const image = new Image();
  image.src = source.preview;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = grid.cols * 4;
  canvas.height = grid.rows * 4;
  const context = canvas.getContext('2d');
  if (!context) return;
  const sx = image.naturalWidth / source.width, sy = image.naturalHeight / source.height;
  context.drawImage(image, grid.offsetX * sx, grid.offsetY * sy, grid.cols * grid.cellPx * sx,
    grid.rows * grid.cellPx * sy, 0, 0, canvas.width, canvas.height);
  return detectFrame(context.getImageData(0, 0, canvas.width, canvas.height).data, grid.cols, grid.rows);
}
