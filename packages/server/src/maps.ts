import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { defaultGrid, inBounds, type Grid, type LocationInfo, type View } from '@vtt/shared/table/protocol.ts';
import { fitGrid } from '@vtt/shared/table/calibration.ts';
import { fillFog, revealedCells, visibleToken } from '@vtt/shared/table/fog.ts';
import { fits, span } from '@vtt/shared/table/footprint.ts';
import { reliefFits, reliefSchema, spansRelief } from '@vtt/shared/table/relief.ts';
import { rescaled, rescaling } from '@vtt/shared/table/rescale.ts';
import { buildLevels } from '@vtt/shared/tiles/pyramid.ts';
import { UvttInputError } from '@vtt/shared/table/uvtt.ts';
import { maxLights } from '@vtt/shared/table/lighting.ts';
import { MapInputError, MapTiles, maxMapBytes, tileSize } from './map-tiles.ts';
import { currentScene, type Campaign, type Scene } from './locations.ts';
import { carry, pullIn } from './pull-in.ts';
import type { Reason } from './stage.ts';
import { resizeMask, resizeTerrain, sourceTerrain, trimTerrain } from './terrain.ts';
import { initialLighting } from './vision.ts';
import { isSheetOrigin } from './player-origin.ts';
import { holds, seatOf } from './seats.ts';
import { SaveError } from './rebuild.ts';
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
/** Which picture the scene lies on, the same for every grid. The number of the picture itself never goes with a view. */
export const pictureOf = ({ id, asset }: Scene) => asset && createHash('sha256').update(JSON.stringify(['picture', id, asset])).digest('hex').slice(0, 16);

function preloadId(scene: Scene) {
  return scene.asset && scene.grid ? 'preload-' + artFor(scene)!.id : undefined;
}

type Preload = NonNullable<NonNullable<View['locations']>[number]['preload']>;
export function locationForGM(scene: Scene): LocationInfo & { preload?: Preload } {
  const { id, name, music, note, grid } = scene, info = { id, name, music, ...(note && { note }) };
  const job = preloadId(scene);
  if (!job || !grid) return info;
  // The overview and the next finer layer cost at most 1 + 4 tiles, even at 16k.
  const levels = buildLevels(Math.round(grid.cols * grid.cellPx), Math.round(grid.rows * grid.cellPx), tileSize);
  // Rounding can leave a one-pixel third column on e.g. a 4097 px source.
  const tiles = levels.slice(-2).reverse().filter(l => l.cols * l.rows <= 4).flatMap(({ level, cols, rows }) =>
    Array.from({ length: cols * rows }, (_, i) => ({ level, col: i % cols, row: Math.floor(i / cols) })));
  return { ...info, preload: { id: job, art: artFor(scene, true)!.id, tiles } };
}

/** A scene that is only being prepared: nobody at the table sees it, and it is no fight of its own. The map of one that is
 * shown changes as strictly as ever: nobody is moved there but by hand. */
export type Quiet = { /** Whether walls stop large figures, see Strictness. */ strict: boolean; /** The GM has agreed to lose what lies beyond the edge. */ trim?: boolean };
export const quietly = (campaign: Campaign, scene: Scene, trim?: boolean): Quiet | undefined =>
  scene.id === campaign.activeId || scene.template || scene.initiative || scene.initiativeCall ? undefined
    : { strict: campaign.strictness !== 'off', ...(trim && { trim }) };

/** quiet: see above. from: the scene the picture comes from, with everything drawn on it. */
export function replaceMap(
  scene: Scene, map: string | null, grid?: Grid, asset?: string, maps?: MapTiles, library?: ReliefLibrary, quiet?: Quiet, from?: Scene,
): Reason | { reason: 'fit'; who: string[] } | undefined {
  if (scene.waiting) return 'pending';
  const board = grid ?? defaultGrid;
  // Mobs of a wave will stand on this board too. A hero who is away needs no cell.
  const figures = [...scene.tokens.filter(t => !t.away), ...(scene.waves ?? []).flatMap(w => w.tokens)];
  const templates = [scene.area];
  if (!quiet && (figures.some(t => !fits(t, board))
      || scene.marks?.some(m => !inBounds(m, board))
      || templates.some(a => a && (a.origin.x > board.cols || a.origin.y > board.rows)))) return 'fit';
  // The heights come with the picture: a large figure would stand across a cliff or in a cell that is cut out.
  const brought = from?.terrain?.relief;
  if (!quiet && brought && figures.some(t => spansRelief(brought, t, span(t)))) return 'fit';
  // A mask belongs to one raster alignment. Keep replacement artwork closed
  // until deliberately revealed, even when the new dimensions happen to match.
  const previous = scene.grid ?? defaultGrid;
  // A grid without a picture: the map was not in the copy, see dropAssets. The next one goes under what is drawn.
  // A location that is just being created looks the same, with nothing drawn yet: its walls and light come from the file.
  // The map of another scene is another map all the same.
  const lost = !from && !!scene.grid && !scene.asset && !scene.map;
  const newSource = !!from || !lost && (scene.map !== map || scene.asset !== asset);
  // The same picture with other feet in a printed cell: what is drawn stays where it is on the picture, and the GM hears what does not
  // lie evenly in the new cells. After that it is on the new board already. The players have the shown map in its cells.
  const scale = quiet && asset && !lost && !newSource ? rescaling(previous, board) : undefined, laid = scale ? board : previous;
  if (scale) {
    const { laid: drawn, uneven, cut } = rescaled(scene, previous, board, scale);
    if (!quiet!.trim && (uneven.size || cut.size)) return 'edge';
    Object.assign(scene, drawn);
    for (const layer of ['terrain', 'entry', 'cover', 'fog'] as const) if (!scene[layer]) delete scene[layer];
    if (scene.field) scene.fieldRevision = (scene.fieldRevision ?? 0) + 1;
    if (!scene.field?.length) delete scene.field;
  }
  if (newSource || (lost && !scene.lighting)) {
    const { darkvision = {} } = scene.lighting ?? {};
    scene.lighting = from ? from.lighting && { ...structuredClone(from.lighting), darkvision }
      : initialLighting(asset && maps ? maps.info(asset)?.uvtt : undefined, board);
  }
  if (from) scene.terrain = from.terrain && structuredClone(from.terrain);
  else if (newSource || (lost && !scene.terrain)) {
    scene.terrain = asset && maps ? sourceTerrain({ ...scene, asset, grid }, maps) : undefined;
    const preset = asset && grid && maps && library?.load(maps.libraryKey(asset), grid);
    if (preset) {
      if (!quiet && figures.some(t => spansRelief(preset.relief, t, span(t)))) return 'fit';
      scene.terrain = { ...(scene.terrain ?? { walls: [] }), relief: preset.relief };
    }
  } else if (scene.terrain) {
    const terrain = resizeTerrain(scene.terrain, laid, board) ?? (quiet?.trim ? trimTerrain(scene.terrain, laid, board) : undefined);
    if (!terrain) return quiet ? 'edge' : 'fit';
    scene.terrain = terrain;
  }
  // Another picture has its own doors and corners. The same one keeps every cell in place.
  for (const layer of ['entry', 'cover'] as const) {
    const mask = scene[layer], kept = mask && !newSource ? resizeMask(mask, laid, board) : undefined;
    // What lies beyond the new edge is lost: while the scene is prepared the GM hears about it first.
    if (quiet && !quiet.trim && mask && !newSource && (revealedCells(kept, board)?.size ?? 0) !== revealedCells(mask, laid)!.size) return 'edge';
    if (kept) scene[layer] = kept;
    else delete scene[layer];
  }
  // What the GM has drawn belongs to the picture too. A spell stays where it was cast, like the figures.
  const cast = scene.field?.filter(one => one.from !== undefined);
  if (newSource && cast && cast.length < scene.field!.length) {
    if (cast.length) scene.field = cast;
    else delete scene.field;
    scene.fieldRevision = (scene.fieldRevision ?? 0) + 1;
  }
  // A zone keeps the cells that are left of it, and goes with the last of them.
  if (quiet && scene.field) {
    const field = scene.field.flatMap(one => {
      const cells = one.cells?.filter(cell => inBounds(cell, board));
      return !cells || cells.length === one.cells!.length ? one : cells.length ? { ...one, cells } : [];
    });
    if (field.some((one, i) => one !== scene.field![i]) || field.length < scene.field.length) {
      if (!quiet.trim) return 'edge';
      if (field.length) scene.field = field;
      else delete scene.field;
      scene.fieldRevision = (scene.fieldRevision ?? 0) + 1;
    }
  }
  const replaced = scene.map !== map || scene.asset !== asset || previous.cellPx !== board.cellPx
      || previous.cols !== board.cols || previous.rows !== board.rows
      || previous.offsetX !== board.offsetX || previous.offsetY !== board.offsetY;
  // The fog and the marks are closed again for the sake of the players. While a scene is only prepared, the same picture
  // keeps the work of the GM in its cells.
  const kept = lost || !!quiet && !newSource;
  if (replaced && !kept && scene.marks?.some(m => m.revealed)) {
    scene.marks = scene.marks.map(m => ({ ...m, revealed: false }));
    scene.markRevision = (scene.markRevision ?? 0) + 1;
  }
  if (scene.fog && replaced) {
    scene.fog = (kept ? resizeMask(scene.fog, laid, board) : undefined) ?? fillFog(board, false);
    if (kept && scene.fog === fillFog(board, true)) delete scene.fog;
    scene.fogRevision = (scene.fogRevision ?? 0) + 1;
  }
  if (replaced) {
    if (scene.lighting && !quiet) scene.lighting.sources = scene.lighting.sources.filter(s => inBounds(s.at, board));
    scene.lightingRevision = (scene.lightingRevision ?? 0) + 1;
    scene.terrainRevision = (scene.terrainRevision ?? 0) + 1;
    delete scene.camera;
    scene.cameraRevision = (scene.cameraRevision ?? 0) + 1;
  }
  scene.map = map;
  scene.grid = grid;
  scene.asset = asset;
  scene.mapRevision = (scene.mapRevision ?? 0) + 1;
  const who = quiet && [...new Set([...scale ? carry(scene, scale, quiet.strict) : [], ...pullIn(scene, quiet.strict)])];
  if (who?.length) return { reason: 'fit', who };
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
  // «Испытать» stands in the same server and has inherited it.
  if (!app.hasContentTypeParser('application/octet-stream')) app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: maxMapBytes },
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
        const message = error instanceof MapInputError || error instanceof UvttInputError || error instanceof SaveError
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
    return { ...source(id, info, preview), initial: scene.grid, picture: pictureOf(scene) };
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
      const hero = key && key !== gmKey && key !== displayKey ? seatOf(current, key) : undefined;
      if (!key || (key !== gmKey && key !== displayKey && !(hero && holds(current, hero, key)))) return;
      if (key !== gmKey && (current.curtain || current.presentation)) return;
      const scene = currentScene(current, key === gmKey);
      if (key === gmKey && artFor(scene, true)?.id === id) return { scene, full: true };
      if (key !== gmKey && key !== displayKey) {
        const token = scene.tokens.find(t => t.id === hero);
        // A hero who is not on the map yet chooses a place on it.
        if (!token || (!token.away && !visibleToken(scene.fog, scene.grid ?? defaultGrid, token))) return;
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
