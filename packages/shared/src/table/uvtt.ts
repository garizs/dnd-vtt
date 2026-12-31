import { z } from 'zod';
import { feetPerCell } from './distance.ts';

// Universal VTT 0.2/0.3 (.dd2vtt, .df2vtt, .uvtt), docs/spec.md §§4, 10.
// Check file.size or the upload limit before reading the file into a string.
export const maxUvttBytes = 160 * 1024 * 1024;
const maxPoints = 50_000;
const maxCuts = 4_000_000;
const coordinate = z.number().min(-1_000_000).max(1_000_000);
const point = z.object({ x: coordinate, y: coordinate });
type Point = z.infer<typeof point>;
const size = z.number().positive().max(65_536);
const color = z.string().regex(/^#?(?:[\da-f]{2})?[\da-f]{6}$/i)
  .transform(value => value.replace(/^#/, '').toUpperCase().padStart(8, 'F'));
const portal = z.object({ bounds: z.tuple([point, point]), closed: z.boolean() });
const light = z.object({
  position: point,
  range: coordinate.nonnegative(),
  intensity: coordinate.nonnegative().default(1),
  color: color.default('FFFFFFFF'),
  shadows: z.boolean().optional(),
});
// Bound lists before validating their elements. A damaged file must not
// allocate a Zod issue for every bad vertex in a large array.
const list = (limit: number) => z.custom<unknown[]>(v => Array.isArray(v) && v.length <= limit);
const source = z.object({
  format: z.literal([0.2, 0.3]),
  image: z.string(),
  resolution: z.object({
    pixels_per_grid: size.min(1),
    map_size: z.object({ x: size, y: size }),
    map_origin: point.optional(),
  }),
  line_of_sight: list(maxPoints).optional(),
  objects_line_of_sight: list(maxPoints).optional(),
  portals: list(2048).optional(),
  lights: list(4096).optional(),
  environment: z.object({
    ambient_light: color.optional(),
    baked_lighting: z.boolean().optional(),
  }).optional(),
});

type Span = { from: Point; to: Point };
export type UvttWall = Span & ({ kind: 'wall' } | { kind: 'door' | 'window'; closed: boolean });
export type UvttLight = Point & Omit<z.infer<typeof light>, 'position'>;
export type UvttMap = ReturnType<typeof parseUvtt>;

export class UvttInputError extends Error {}

function read<T>(schema: z.ZodType<T>, value: unknown, field: string): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    const path = [field, ...result.error.issues[0]!.path].join('.');
    throw new UvttInputError(`Проверьте поле ${path} в файле Universal VTT.`);
  }
  return result.data;
}

// Verify the container and dimensions without expanding the entire image.
// The caller still needs to decode the pixels before committing the import.
function raster(image: string) {
  const invalid = 'Нужна встроенная картинка PNG, JPEG или WebP в base64.';
  if (image.length < 40 || image.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(image)) throw new UvttInputError(invalid);
  const tail = atob(image.slice(-16));
  if (btoa(tail) !== image.slice(-16)) throw new UvttInputError(invalid);
  const length = (image.length - 16) / 4 * 3 + tail.length;
  // JPEGs can contain variable-length metadata before the frame header.
  const head = atob(image.slice(0, image.startsWith('/9j/') ? 256 * 1024 : 64));
  const bytes = new DataView(Uint8Array.from(head, c => c.charCodeAt(0)).buffer);
  if (head.startsWith('\x89PNG\r\n\x1a\n\0\0\0\rIHDR') && length > 56 && tail.endsWith('IEND\xaeB\x60\x82')) {
    return { mime: 'image/png', width: bytes.getUint32(16), height: bytes.getUint32(20) };
  }
  if (head.startsWith('\xff\xd8\xff') && tail.endsWith('\xff\xd9')) {
    for (let i = 2; i + 9 <= head.length && bytes.getUint8(i) === 0xff;) {
      while (head.charCodeAt(i) === 0xff) i++;
      if (i + 8 > head.length) break;
      const marker = bytes.getUint8(i++);
      const size = bytes.getUint16(i);
      if (size < 2 || i + size > length || marker === 0xda) break;
      if (marker >= 0xc0 && marker <= 0xc3 && size >= 8) {
        return { mime: 'image/jpeg', width: bytes.getUint16(i + 5), height: bytes.getUint16(i + 3) };
      }
      i += size;
    }
  }
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP' && bytes.getUint32(4, true) + 8 === length) {
    const mime = 'image/webp';
    const chunk = head.slice(12, 16);
    if (chunk === 'VP8L' && head[20] === '/') {
      const dimensions = bytes.getUint32(21, true);
      return { mime, width: (dimensions & 0x3fff) + 1, height: ((dimensions >>> 14) & 0x3fff) + 1 };
    }
    if (chunk === 'VP8 ' && length >= 30 && head.slice(23, 26) === '\x9d\x01\x2a') {
      return { mime, width: bytes.getUint16(26, true) & 0x3fff, height: bytes.getUint16(28, true) & 0x3fff };
    }
    if (chunk === 'VP8X' && length > 30 && !(bytes.getUint8(20) & 2)) {
      const width = (bytes.getUint32(24, true) & 0xffffff) + 1;
      const height = (bytes.getUint32(26, true) >>> 8) + 1;
      return { mime, width, height };
    }
  }
  throw new UvttInputError(invalid);
}

// Some exporters leave an unbroken wall behind a door. Subtract only
// collinear portal intervals, including reversed and overlapping bounds.
export function cutWall({ from, to }: Span, portals: Span[], tolerance: number, walls: UvttWall[]) {
  const dx = to.x - from.x, dy = to.y - from.y;
  const lengthSquared = dx * dx + dy * dy;
  const maxCross = tolerance * Math.sqrt(lengthSquared);
  const onLine = (p: Point) => Math.abs((p.x - from.x) * dy - (p.y - from.y) * dx) <= maxCross;
  const project = (p: Point) => ((p.x - from.x) * dx + (p.y - from.y) * dy) / lengthSquared;
  const at = (t: number) => ({ x: from.x + dx * t, y: from.y + dy * t });
  const cuts: [number, number][] = [];
  for (const p of portals) {
    if (!onLine(p.from) || !onLine(p.to)) continue;
    const a = project(p.from), b = project(p.to);
    const start = Math.max(0, Math.min(a, b)), end = Math.min(1, Math.max(a, b));
    if (start < end) cuts.push([start, end]);
  }
  let cursor = 0;
  for (const [start, end] of cuts.sort((a, b) => a[0] - b[0])) {
    if (start - cursor > 1e-10) walls.push({ kind: 'wall', from: at(cursor), to: at(start) });
    cursor = Math.max(cursor, end);
  }
  if (1 - cursor > 1e-10) walls.push({ kind: 'wall', from: at(cursor), to });
}

/** Parse for GM review. Geometry is in cells relative to the image's top left.
 * Multiply a returned coordinate by cellPx once to get its image pixel.
 * Throws a displayable error without echoing the user's JSON. */
export function parseUvtt(text: string) {
  if (text.length > maxUvttBytes) throw new UvttInputError('Файл Universal VTT превышает 160 МиБ.');
  // A large file should be mostly base64. These characters never occur in
  // base64 and give an upper bound on JSON containers and list elements
  // before JSON.parse can allocate millions of objects, even in unused fields.
  const separators = /[[{,]/g;
  for (let count = 0; separators.test(text); count++) {
    if (count >= 500_000) throw new UvttInputError('Слишком много элементов в файле Universal VTT.');
  }
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new UvttInputError('Не удалось прочитать JSON файла Universal VTT.');
  }
  const map = read(source, data, 'UVTT');
  const { pixels_per_grid: cellPx, map_size: { x: cols, y: rows } } = map.resolution;
  const origin = map.resolution.map_origin ?? { x: 0, y: 0 };
  const { mime, width, height } = raster(map.image);
  if (width > 65_536 || height > 65_536 || width * height > 2 ** 29) {
    throw new UvttInputError('Слишком большое разрешение карты. Уменьшите число пикселей на клетку при экспорте.');
  }
  if (!width || !height || width !== Math.round(cols * cellPx) || height !== Math.round(rows * cellPx)) {
    throw new UvttInputError('Размер картинки не совпадает с размером сетки Universal VTT.');
  }
  const warnings: string[] = [];
  if (!map.resolution.map_origin) warnings.push('Начало сетки не указано. Проверьте совмещение с левым верхним углом.');
  if (width > 16_384 || height > 16_384 || text.length > 100 * 1024 * 1024) {
    warnings.push('Большая карта. Для загрузки может потребоваться много памяти.');
  }
  // PHB 2014 p. 192. UVTT supplies pixels per cell. The table assigns
  // the same five-foot scale to imported and hand-calibrated square grids.
  const grid = {
    type: 'square' as const, cellPx, cols, rows, origin, feetPerCell,
    offsetX: (Math.ceil(origin.x) - origin.x) * cellPx,
    offsetY: (Math.ceil(origin.y) - origin.y) * cellPx,
  };
  const local = (p: Point) => ({ x: p.x - origin.x, y: p.y - origin.y });
  const portals: UvttWall[] = (map.portals ?? []).map((value, i) => {
    const { bounds, closed } = read(portal, value, `portals[${i}]`);
    const from = local(bounds[0]), to = local(bounds[1]);
    if (from.x === to.x && from.y === to.y) throw new UvttInputError(`У проёма №${i + 1} совпадают концы.`);
    // Dungeondraft's Closed controls light occlusion. False can mean a
    // window or an open door. Preserve it even if the GM corrects the kind.
    // https://megasploot.github.io/DungeondraftModdingAPI/reference/Portal/
    return { kind: closed ? 'door' : 'window', closed, from, to };
  });
  if (portals.some(p => p.kind === 'window')) {
    warnings.push('Прозрачные проёмы отмечены как окна. Проверьте, нет ли среди них открытых дверей.');
  }

  const walls: UvttWall[] = [];
  let points = 0, skipped = 0;
  for (const field of ['line_of_sight', 'objects_line_of_sight'] as const) {
    for (const [i, line] of (map[field] ?? []).entries()) {
      if (!Array.isArray(line) || line.length < 2) throw new UvttInputError(`Проверьте линию ${field}[${i}].`);
      points += line.length;
      if (points > maxPoints || points * portals.length > maxCuts) throw new UvttInputError('Слишком много точек стен или проёмов.');
      let from = local(read(point, line[0], `${field}[${i}][0]`));
      for (let j = 1; j < line.length; j++) {
        const to = local(read(point, line[j], `${field}[${i}][${j}]`));
        if (Math.hypot(to.x - from.x, to.y - from.y) < 1e-9) skipped++;
        else cutWall({ from, to }, portals, 0.05 / cellPx, walls);
        if (walls.length > maxPoints) throw new UvttInputError('Слишком много участков стен.');
        from = to;
      }
    }
  }
  if (skipped) warnings.push(`Пропущено участков стен нулевой длины — ${skipped}.`);
  walls.push(...portals);
  const lights: UvttLight[] = (map.lights ?? []).map((value, i) => {
    const { position, ...settings } = read(light, value, `lights[${i}]`);
    return { ...local(position), ...settings };
  });
  const environment = {
    bakedLighting: map.environment?.baked_lighting,
    ambientLight: map.environment?.ambient_light,
  };
  return { format: map.format, image: `data:${mime};base64,${map.image}`, grid, walls, lights, environment, warnings };
}
