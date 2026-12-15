import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { defaultGrid, inBounds, type Grid } from '../src/table/protocol.ts';
import { fitGrid } from '../src/table/calibration.ts';
import { MapTiles, maxMapBytes } from './map-tiles.ts';
import { currentScene, type Campaign, type Scene } from './locations.ts';

type Info = NonNullable<ReturnType<MapTiles['info']>>;

function source(id: string, info: Info, preview: string) {
  const { width, height, uvtt } = info;
  const initial = uvtt && fitGrid(info, { ...defaultGrid, ...uvtt.grid });
  if (uvtt && !initial) throw Error('Сетка Universal VTT выходит за пределы допустимого размера.');
  return { id, width, height, preview, initial, uvtt: !!uvtt, warnings: uvtt?.warnings };
}

// Never use the private source hash as a public URL. A request is bound to a
// particular scene and rendering, and still requires a valid seat on every fetch.
export function artFor(scene: Scene) {
  if (!scene.asset || !scene.grid) return;
  const id = createHash('sha256').update(JSON.stringify([scene.id, scene.asset, scene.grid])).digest('hex');
  return { id };
}

export function replaceMap(scene: Scene, map: string | null, grid?: Grid, asset?: string) {
  if (scene.pendingMove) return 'pending';
  const board = grid ?? defaultGrid;
  const templates = [scene.area, ...(scene.casts ?? []).map(c => c.area)];
  if (scene.tokens.some(t => !inBounds(t, board))
      || templates.some(a => a && (a.origin.x > board.cols || a.origin.y > board.rows))) return 'fit';
  scene.map = map;
  scene.grid = grid;
  scene.asset = asset;
  scene.mapRevision = (scene.mapRevision ?? 0) + 1;
}

export function validGrid(maps: MapTiles, asset: string, grid: Grid) {
  const info = maps.info(asset);
  if (!info) return false;
  const aligned = fitGrid(info, info.uvtt ? { ...grid, ...info.uvtt.grid } : grid);
  return !!aligned && aligned.rows === grid.rows && aligned.cols === grid.cols && aligned.cellPx === grid.cellPx
    && aligned.offsetX === grid.offsetX && aligned.offsetY === grid.offsetY;
}

export function registerMaps(
  app: FastifyInstance, maps: MapTiles, state: () => Campaign, gmKey: string, displayKey: string,
) {
  const master = (req: FastifyRequest) => req.headers.authorization === 'Bearer ' + gmKey;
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
        const result = await maps.import(req.body, uvtt);
        return source(result.id, result, result.preview);
      } catch (error) {
        const message = error instanceof Error ? error.message : 'Не удалось прочитать карту.';
        return reply.code(400).send({ message });
      }
    });
  }
  app.get('/api/table/maps/current', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    if (!master(req)) return reply.code(403).send();
    const scene = currentScene(state(), true);
    const id = scene.asset, info = id && maps.info(id);
    if (!id || !info) return reply.code(404).send();
    return { ...source(id, info, await maps.preview(id)), initial: scene.grid };
  });
  type Tile = { id: string; level: string; col: string; row: string };
  app.get<{ Params: Tile }>('/api/table/tiles/:id/:level/:col/:row', async (req, reply) => {
    reply.header('Cache-Control', 'no-store');
    const { id, level, col, row } = req.params;
    const key = /^Bearer ([0-9a-f]{48})$/.exec(req.headers.authorization ?? '')?.[1];
    function permitted() {
      const current = state();
      if (!key || (key !== gmKey && key !== displayKey && !current.owners[key])) return;
      if (key !== gmKey && (current.curtain || current.presentation)) return;
      const scene = currentScene(current, key === gmKey);
      if (artFor(scene)?.id === id) return scene;
    }
    const scene = permitted();
    if (!scene?.asset || !scene.grid || ![level, col, row].every(n => /^\d{1,4}$/.test(n))) return reply.code(404).send();
    const tile = await maps.tile(scene.asset, scene.grid, Number(level), Number(col), Number(row));
    // Revocation or a curtain may have happened while libvips was running.
    if (!tile || !permitted()) return reply.code(404).send();
    return reply.type('image/webp').send(tile);
  });
}
