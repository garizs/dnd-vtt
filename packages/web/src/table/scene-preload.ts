import type { View } from '../../../shared/src/table/protocol.ts';
import { getTile } from './connection.ts';

type Plan = NonNullable<NonNullable<View['locations']>[number]['preload']>;
type Tile = Plan['tiles'][number];
export type PreloadStatus = { id: string; done: number; total: number; failed?: boolean };
type Job = { campaign: string; plan: Plan; tiles: Map<string, Blob>; controller: AbortController };
const tileKey = ({ level, col, row }: Tile) => [level, col, row].join('/');
const limit = 12 * 1024 * 1024;
let job: Job | undefined;

// Keep a single scene in this GM window. In particular, the embedded public
// preview must use its own server projection, even if it has the same art ID.
export function preloadedTile(view: View, tile?: Tile) {
  if (!job || view.campaign?.id !== job.campaign || view.art?.id !== job.plan.art) return;
  const scene = view.locations?.find(item => item.id === view.locationId);
  if (scene?.preload?.id !== job.plan.id) return;
  return job.tiles.get(tileKey(tile ?? job.plan.tiles[0]!));
}

export function clearPreload() {
  job?.controller.abort();
  job = undefined;
}

export async function preloadScene(campaign: string, plan: Plan, report: (s: PreloadStatus) => void) {
  clearPreload();
  const { id, tiles } = plan;
  const total = tiles.length;
  const controller = new AbortController();
  const cache = new Map<string, Blob>();
  job = { campaign, plan, controller, tiles: cache };
  const request: View = { art: { id }, tokens: [], turn: null, map: null };
  let bytes = 0;
  report({ id, done: 0, total });
  try {
    if (!total || total > 5) throw Error();
    for (const tile of tiles) {
      // Serial requests leave room for live maps and bound work on cancellation.
      const timeout = setTimeout(() => controller.abort(), 90_000);
      let blob: Blob | undefined;
      try {
        blob = await getTile(request, tile.level, tile.col, tile.row, controller.signal);
      } finally { clearTimeout(timeout); }
      if (job?.controller !== controller) return;
      if (controller.signal.aborted || !blob?.size || bytes + blob.size > limit) throw Error();
      cache.set(tileKey(tile), blob);
      bytes += blob.size;
      report({ id, done: cache.size, total });
    }
  } catch {
    if (job?.controller !== controller) return;
    clearPreload();
    report({ id, done: cache.size, total, failed: true });
  }
}
