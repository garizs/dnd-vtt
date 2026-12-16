import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { parseUvtt } from '@vtt/shared/table/uvtt.ts';

// Build real containers in memory. No external maps, files or network.
const raster = (width = 64, height = 40) =>
  sharp({ create: { width, height, channels: 3, background: '#668899' } });
const image = (await raster().png().toBuffer()).toString('base64');
const p = (x: number, y: number) => ({ x, y });
const resolution = { map_origin: p(0, 0), map_size: p(8, 5), pixels_per_grid: 8 };
const file = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({ format: 0.3, resolution, image, ...overrides });
const parse = (overrides: Record<string, unknown> = {}) => parseUvtt(file(overrides));
const wall = (x1: number, y1: number, x2: number, y2: number) =>
  ({ kind: 'wall', from: p(x1, y1), to: p(x2, y2) });

describe('Universal VTT import', () => {
  it('reads BOM, numeric 0.2 and missing optional arrays', () => {
    const map = parseUvtt('\uFEFF' + file({ format: 0.2 }));
    expect(map).toMatchObject({
      format: 0.2, image: `data:image/png;base64,${image}`,
      grid: { type: 'square', cols: 8, rows: 5, cellPx: 8, offsetX: 0, offsetY: 0 },
      walls: [], lights: [], warnings: [],
    });
  });

  it('uses a zero origin only when missing and tells the GM to check', () => {
    const map = parse({ resolution: { ...resolution, map_origin: undefined } });
    expect(map.grid.origin).toEqual(p(0, 0));
    expect(map.warnings).toHaveLength(1);
  });

  it('converts all coordinates from a cropped export and preserves light settings', () => {
    const origin = p(2.25, -1.5);
    const map = parse({
      resolution: { ...resolution, map_origin: origin },
      line_of_sight: [[origin, p(3, 0), p(3, 2)]],
      objects_line_of_sight: [[p(4, -1), p(5, 1)]],
      portals: [
        { position: p(9, 1), bounds: [p(3, 2), p(4, 2)], closed: true, rotation: 1.57 },
        { bounds: [p(6, 2), p(6, 3)], closed: false, freestanding: true },
      ],
      lights: [
        { position: p(4, 0), range: 2.75, color: '80ff32b0', intensity: 1.5, shadows: true, note: 'private' },
        { position: p(5, 1), range: 0, color: '#00aacc', intensity: 0, shadows: false },
      ],
      environment: { ambient_light: 'ffc0ffee', baked_lighting: true, note: 'private' },
      notes: 'private',
    });
    expect(map.format).toBe(0.3);
    expect(map.grid).toMatchObject({ origin, offsetX: 6, offsetY: 4 });
    expect(map.walls).toEqual([
      wall(0, 0, 0.75, 1.5), wall(0.75, 1.5, 0.75, 3.5), wall(1.75, 0.5, 2.75, 2.5),
      { kind: 'door', closed: true, from: p(0.75, 3.5), to: p(1.75, 3.5) },
      { kind: 'window', closed: false, from: p(3.75, 3.5), to: p(3.75, 4.5) },
    ]);
    expect(map.warnings).toHaveLength(1);
    expect(map.lights).toEqual([
      { x: 1.75, y: 1.5, range: 2.75, color: '80FF32B0', intensity: 1.5, shadows: true },
      { x: 2.75, y: 2.5, range: 0, color: 'FF00AACC', intensity: 0, shadows: false },
    ]);
    expect(map.environment).toEqual({ ambientLight: 'FFC0FFEE', bakedLighting: true });
    expect(JSON.stringify(map)).not.toContain('private');
  });

  it('keeps fractional map sizes and cell sizes without rounding local geometry', () => {
    const map = parse({
      resolution: { ...resolution, pixels_per_grid: 12.5, map_size: p(5.12, 3.2) },
      line_of_sight: [[p(0.75, 0.625), p(3.25, 1)]],
    });
    expect(map.grid).toMatchObject({ cols: 5.12, rows: 3.2, cellPx: 12.5 });
    expect(map.walls).toEqual([wall(0.75, 0.625, 3.25, 1)]);
  });

  it('cuts door spans across wall vertices, reversed bounds and overlapping intervals', () => {
    const map = parse({
      line_of_sight: [[p(0, 2), p(3, 2), p(8, 2)], [p(0, 0), p(4, 4)]],
      portals: [
        { bounds: [p(4, 2), p(2, 2)], closed: true },
        { bounds: [p(3.5, 2), p(5, 2)], closed: true },
        { bounds: [p(1, 1), p(3, 3)], closed: true },
      ],
    });
    expect(map.walls.filter(w => w.kind === 'wall')).toEqual([
      wall(0, 2, 2, 2), wall(5, 2, 8, 2), wall(0, 0, 1, 1), wall(3, 3, 4, 4),
    ]);
    expect(map.walls.filter(w => w.kind === 'door')).toHaveLength(3);
  });

  it('warns on repeated points and does not turn a portal into a duplicate wall', () => {
    const bounds = [p(2, 0), p(2, 3)];
    const map = parse({
      line_of_sight: [[p(2, 0), ...bounds], [p(2.1, 0), p(2.1, 3)]],
      portals: [{ bounds, closed: true }],
    });
    expect(map.walls).toEqual([
      wall(2.1, 0, 2.1, 3), { kind: 'door', closed: true, from: p(2, 0), to: p(2, 3) },
    ]);
    expect(map.warnings).toHaveLength(1);
  });

  it.each([
    ['jpeg', raster().jpeg()],
    ['jpeg', raster().jpeg({ progressive: true }).withMetadata()],
    ['webp', raster().webp()],
    ['webp', raster().webp({ lossless: true })],
    ['webp', raster().webp().withMetadata()],
  ] as const)('recognizes %s by bytes and checks its dimensions', async (mime, input) => {
    const image = (await input.toBuffer()).toString('base64');
    expect(parse({ image }).image).toBe(`data:image/${mime};base64,${image}`);
    expect(() => parse({ image, resolution: { ...resolution, map_size: p(5, 8) } })).toThrow(/размер/i);
  });

  it('warns on a real image larger than 16k pixels on one side', async () => {
    const image = (await raster(16_400, 8).png().toBuffer()).toString('base64');
    const map = parse({ image, resolution: { ...resolution, map_size: p(2050, 1) } });
    expect(map.warnings).toHaveLength(1);
  });
});

describe('Universal VTT input validation', () => {
  it.each(['', '{', 'null', '[]', 'false', '{"format":0.3}', '{private'])('rejects malformed input %s', raw => {
    expect(() => parseUvtt(raw)).toThrow(/^(?!.*private).*Universal VTT/);
  });
  it.each([
    { format: '0.3' }, { format: 1 }, { format: undefined },
    { resolution: null }, { resolution: { ...resolution, map_origin: p(0, Number.NaN) } },
    { resolution: { ...resolution, map_size: p(-1, 0) } },
    { resolution: { ...resolution, pixels_per_grid: '8' } },
    { resolution: { ...resolution, pixels_per_grid: 0 } },
    { resolution: { ...resolution, pixels_per_grid: 9 } },
    { line_of_sight: null }, { objects_line_of_sight: ['wrong'] },
    { line_of_sight: [[p(2, 2), { x: 2 }]] },
    { portals: [{ bounds: [p(1, 1)], closed: true }] },
    { portals: [{ bounds: [p(1, 1), p(1, 1)], closed: false }] },
    { portals: [{ bounds: [p(0, 0), p(1, 0)], closed: 'false' }] },
    { lights: [{ position: p(2, 1), range: -2 }] },
    { lights: [{ position: p(2, 1), range: 1, color: 'red' }] },
    { environment: { ambient_light: '000' } },
  ])('rejects invalid structure %j', bad => {
    expect(() => parse(bad)).toThrow();
  });
  it('rejects numeric overflow and caps geometry before expanding it', () => {
    expect(() => parseUvtt(file().replace('"x":0', '"x":1e999'))).toThrow();
    expect(() => parse({ line_of_sight: [Array(50_001).fill(p(1, 1))] })).toThrow(/много точек/);
    expect(() => parse({ portals: Array(2_049).fill(null) })).toThrow(/portals/);
    expect(() => parse({ lights: Array(4_097).fill(null) })).toThrow(/lights/);
  });
  it('bounds the number of portal comparisons even when each list fits', () => {
    const portals = Array(2001).fill({ bounds: [p(0, 0), p(0, 1)], closed: true });
    expect(() => parse({ portals, line_of_sight: [Array(2000).fill(p(0, 0))] })).toThrow(/много точек/);
  });
  it('rejects oversized metadata before parsing even an unknown field', () => {
    const text = '{"extra":[' + '0,'.repeat(500_000) + '0]}';
    expect(() => parseUvtt(text)).toThrow(/много элементов/);
  });
  it('rejects excessive raster allocation even if the grid agrees', () => {
    const header = Buffer.from(image, 'base64');
    header.writeUInt32BE(32_768, 16);
    header.writeUInt32BE(32_768, 20);
    const grid = { ...resolution, map_size: p(4096, 4096) };
    expect(() => parse({ resolution: grid, image: header.toString('base64') })).toThrow(/разрешение/);
  });
  it.each([
    '', 'https://example.com/map.png', `data:image/png;base64,${image}`, image.slice(0, -4),
    image.slice(0, 40) + '?' + image.slice(41), image + '===', 'UklGR' + 'A'.repeat(55),
    Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>').toString('base64'),
  ])('rejects a bad or unsupported embedded image (case %#)', bad => {
    expect(() => parse({ image: bad })).toThrow(/base64/);
  });
});
