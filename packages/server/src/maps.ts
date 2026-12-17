import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { defaultGrid, inBounds, type Grid } from '@vtt/shared/table/protocol.ts';
import { fitGrid } from '@vtt/shared/table/calibration.ts';
import { fillFog, revealedCells, visibleToken } from '@vtt/shared/table/fog.ts';
import { fits, span } from '@vtt/shared/table/footprint.ts';
import { reliefFits, reliefSchema, spansRelief } from '@vtt/shared/table/relief.ts';
import { buildLevels } from '@vtt/shared/tiles/pyramid.ts';
import { UvttInputError } from '@vtt/shared/table/uvtt.ts';
import { maxLights } from '@vtt/shared/table/lighting.ts';
import { MapInputError, MapTiles, maxMapBytes, tileSize } from './map-tiles.ts';
import { currentScene, type Campaign, type Scene } from './locations.ts';
import { resizeTerrain, sourceTerrain } from './terrain.ts';
import { initialLighting } from './vision.ts';
import { isSheetOrigin } from './player-origin.ts';
import type { ReliefLibrary } from './relief-library.ts';

type Info = NonNullable<ReturnType<MapTiles['info']>>;

function source(id: string, info: Info, preview: string) {
  const { width, height, uvtt } = info;
  const initial = uvtt && fitGrid(info, { ...defaultGrid, ...uvtt.grid });
  if (uvtt && !initial) throw new MapInputError('Сетка Universal VTT выходит за пределы допустимого размера.');
  const warnings = uvtt?.warnings?.slice();
  if (uvtt && uvtt.lights.filter(s => s.intensity && s.range).length > maxLights) {
    warnings?.push(`Будут учтены первые ${maxLights} активных источника света в пределах поля.`);
  }
  return { id, width, height, preview, initial, uvtt: !!uvtt, warnings };
}

// Never use the private source hash as a public URL. A request is bound to a
// particular scene and rendering, and still requires a valid seat on every fetch.
export function artFor(scene: Scene, gm = false) {
  const mask = gm ? undefined : scene.fog;
  if (!scene.asset && !(scene.map && mask)) return;
  const id = createHash('sha256').update(JSON.stringify([scene.id, scene.asset ?? scene.map, scene.grid, mask])).digest('hex');
  return { id };
}

// Bind the job to both the calibrated artwork and the current fog. A change to
// either invalidates a running job, even if another GM window made the edit.
function preloadId(scene: Scene) {
  return scene.asset && scene.grid ? 'preload-' + artFor(scene)!.id : undefined;
}

export function locationForGM(scene: Scene) {
  const { id, name, music, grid } = scene;
  const job = preloadId(scene);
  if (!job || !grid) return { id, name, music };
  // The overview and the next finer layer cost at most 1 + 4 tiles, even at 16k.
  const levels = buildLevels(Math.round(grid.cols * grid.cellPx), Math.round(grid.rows * grid.cellPx), tileSize);
  // Rounding can leave a one-pixel third column on e.g. a 4097 px source.
  const tiles = levels.slice(-2).reverse().filter(l => l.cols * l.rows <= 4).flatMap(({ level, cols, rows }) =>
    Array.from({ length: cols * rows }, (_, i) => ({ level, col: i % cols, row: Math.floor(i / cols) })));
  return { id, name, music, preload: { id: job, art: artFor(scene, true)!.id, tiles } };
}

export function replaceMap(
  scene: Scene, map: string | null, grid?: Grid, asset?: string, maps?: MapTiles, library?: ReliefLibrary,
) {
  if (scene.pendingMove) return 'pending';
  const board = grid ?? defaultGrid;
  const templates = [scene.area, ...(scene.casts ?? []).map(c => c.area)];
  if (scene.tokens.some(t => !fits(t, board))
      || scene.marks?.some(m => !inBounds(m, board))
      || templates.some(a => a && (a.origin.x > board.cols || a.origin.y > board.rows))) return 'fit';
  // A mask belongs to one raster alignment. Keep replacement artwork closed
  // until deliberately revealed, even when the new dimensions happen to match.
  const previous = scene.grid ?? defaultGrid;
  const newSource = scene.map !== map || scene.asset !== asset;
  if (newSource) {
    scene.lighting = initialLighting(asset && maps ? maps.info(asset)?.uvtt : undefined, board);
    scene.terrain = asset && maps ? sourceTerrain({ ...scene, asset, grid }, maps) : undefined;
    const preset = asset && grid && maps && library?.load(maps.libraryKey(asset), grid);
    if (preset) {
      if (scene.tokens.some(t => spansRelief(preset.relief, t, span(t)))) return 'fit';
      scene.terrain = { ...(scene.terrain ?? { walls: [] }), relief: preset.relief };
    }
  } else if (scene.terrain) {
    const terrain = resizeTerrain(scene.terrain, previous, board);
    if (!terrain) return 'fit';
    scene.terrain = terrain;
  }
  const replaced = scene.map !== map || scene.asset !== asset || previous.cellPx !== board.cellPx
      || previous.cols !== board.cols || previous.rows !== board.rows
      || previous.offsetX !== board.offsetX || previous.offsetY !== board.offsetY;
  if (replaced && scene.marks?.some(m => m.revealed)) {
    scene.marks = scene.marks.map(m => ({ ...m, revealed: false }));
    scene.markRevision = (scene.markRevision ?? 0) + 1;
  }
  if (scene.fog && replaced) {
    scene.fog = fillFog(board, false);
    scene.fogRevision = (scene.fogRevision ?? 0) + 1;
  }
  if (replaced) {
    if (scene.lighting) scene.lighting.sources = scene.lighting.sources.filter(s => inBounds(s.at, board));
    scene.lightingRevision = (scene.lightingRevision ?? 0) + 1;
    scene.terrainRevision = (scene.terrainRevision ?? 0) + 1;
    delete scene.camera;
    scene.cameraRevision = (scene.cameraRevision ?? 0) + 1;
  }
  scene.map = map;
  scene.grid = grid;
  scene.asset = asset;
  scene.mapRevision = (scene.mapRevision ?? 0) + 1;
}

export function validGrid(maps: MapTiles, asset: string, grid: Grid) {
  const info = maps.info(asset);
  if (!info) return false;
  // UVTT geometry and walls already share a scale fixed by the file.
  if (info.uvtt && grid.printedFeet !== undefined && grid.printedFeet !== info.uvtt.grid.feetPerCell) return false;
  const aligned = fitGrid(info, info.uvtt ? { ...grid, ...info.uvtt.grid } : grid);
  return !!aligned && aligned.rows === grid.rows && aligned.cols === grid.cols && aligned.cellPx === grid.cellPx
    && aligned.offsetX === grid.offsetX && aligned.offsetY === grid.offsetY;
}

export function registerMaps(
  app: FastifyInstance, currentMaps: () => MapTiles, state: () => Campaign, gmKey: string, screenKey: () => string,
  legacy: (hash: string) => string, library: ReliefLibrary,
) {
  const master = (req: FastifyRequest) => req.headers.authorization === 'Bearer ' + gmKey;
  app.route<{ Params: { id: string } }>({
    method: ['GET', 'PUT'], url: '/api/table/library/relief/:id', bodyLimit: 4 * 1024 * 1024,
    onRequest: async (req, reply) => {
      reply.header('Cache-Control', 'no-store');
      if (!master(req) || isSheetOrigin(req)) return reply.code(403).send();
    },
    handler: async (req, reply) => {
      const scene = currentScene(state(), true);
      if (!scene.asset || !scene.grid || artFor(scene, true)?.id !== req.params.id) return reply.code(409).send();
      if (req.method === 'GET') {
        const saved = library.load(currentMaps().libraryKey(scene.asset), scene.grid);
        return saved ? saved.relief : reply.code(404).send();
      }
      const value = reliefSchema.safeParse(req.body);
      if (!value.success || !reliefFits(value.data, scene.grid)) return reply.code(400).send();
      library.save(currentMaps().libraryKey(scene.asset), scene.grid, value.data);
      return reply.code(204).send();
    },
  });
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: maxMapBytes },
    (_req, data, done) => done(null, data));
  for (const uvtt of [false, true]) {
    app.post('/api/table/maps' + (uvtt ? '/uvtt' : ''), {
      bodyLimit: maxMapBytes,
      onRequest: async (req, reply) => {
        reply.header('Cache-Control', 'no-store');
        if (!master(req)) return reply.code(403).send();
      },
    }, async (req, reply) => {
      if (!Buffer.isBuffer(req.body)) return reply.code(415).send();
      try {
        const maps = currentMaps();
        const result = await maps.import(req.body, uvtt);
        if (maps !== currentMaps()) return reply.code(409).send();
        const uploaded = source(result.id, result, result.preview);
        const preset = library.load(maps.libraryKey(result.id));
        if (preset && validGrid(maps, result.id, preset.board)) uploaded.initial = preset.board;
        return uploaded;
      } catch (error) {
        const message = error instanceof MapInputError || error instanceof UvttInputError
          ? error.message : 'Не удалось загрузить карту. Проверьте файл и место на диске.';
        return reply.code(400).send({ message });
      }
    });
  }
  app.get('/api/table/maps/current', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (!master(req)) return reply.code(403).send();
    const scene = currentScene(state(), true);
    const maps = currentMaps();
    const id = scene.asset, info = id && maps.info(id);
    if (!id || !info) return reply.code(404).send();
    const preview = await maps.preview(id);
    if (maps !== currentMaps()) return reply.code(409).send();
    return { ...source(id, info, preview), initial: scene.grid };
  });
  type Tile = { id: string; level: string; col: string; row: string };
  let warming = 0;
  app.get<{ Params: Tile }>('/api/table/tiles/:id/:level/:col/:row', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const { id, level, col, row } = req.params;
    const maps = currentMaps();
    const displayKey = screenKey();
    const key = /^Bearer ([0-9a-f]{48})$/.exec(req.headers.authorization ?? '')?.[1];
    if (![level, col, row].every(n => /^\d{1,4}$/.test(n))) return reply.code(404).send();
    const args = [Number(level), Number(col), Number(row)] as const;
    if (id.startsWith('preload-')) {
      if (key !== gmKey || isSheetOrigin(req)) return reply.code(404).send();
      const scene = state().scenes.find(s => preloadId(s) === id);
      if (!scene?.asset || !scene.grid || !locationForGM(scene).preload?.tiles.some(t =>
        t.level === args[0] && t.col === args[1] && t.row === args[2])) return reply.code(404).send();
      // One request per client, with room for a replacement during cancellation.
      if (warming >= 2) return reply.code(429).send();
      const valid = () => !reply.raw.destroyed && maps === currentMaps() && displayKey === screenKey()
        && state().scenes.some(s => s.id === scene.id && preloadId(s) === id);
      warming++;
      try {
        const full = await maps.tile(scene.asset, scene.grid, ...args);
        if (!full || !valid()) return reply.code(404).send();
        // Warm the exact public render separately. Never put the GM image into
        // a masked cache entry, or send a public tile before a live seat asks.
        const open = revealedCells(scene.fog, scene.grid);
        if (open?.size) {
          await maps.tile(scene.asset, scene.grid, ...args, open);
          if (!valid()) return reply.code(404).send();
        }
        return reply.type('image/webp').send(full);
      } finally { warming--; }
    }
    function permitted() {
      if (maps !== currentMaps() || displayKey !== screenKey()) return;
      if (isSheetOrigin(req) && (key === gmKey || key === displayKey)) return;
      const current = state();
      if (!key || (key !== gmKey && key !== displayKey && !current.owners[key])) return;
      if (key !== gmKey && (current.curtain || current.presentation)) return;
      const scene = currentScene(current, key === gmKey);
      if (key === gmKey && artFor(scene, true)?.id === id) return { scene, full: true };
      if (key !== gmKey && key !== displayKey) {
        const token = scene.tokens.find(t => t.id === current.owners[key]);
        if (!token || !visibleToken(scene.fog, scene.grid ?? defaultGrid, token)) return;
      }
      if (artFor(scene)?.id === id) return { scene, full: false };
    }
    const grant = permitted();
    if (!grant) return reply.code(404).send();
    const { scene, full } = grant;
    const grid = scene.grid ?? defaultGrid;
    const open = full ? undefined : revealedCells(scene.fog, grid);
    if (open?.size === 0) return reply.code(404).send();
    const tile = scene.asset ? await maps.tile(scene.asset, grid, ...args, open)
      : scene.map && open ? await maps.legacyTile(scene.map, legacy(scene.map), ...args, open) : undefined;
    // Revocation or a curtain may have happened while libvips was running.
    if (!tile || !permitted()) return reply.code(404).send();
    return reply.type('image/webp').send(tile);
  });
}
