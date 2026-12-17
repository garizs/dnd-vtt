import type { DatabaseSync } from 'node:sqlite';
import { grid, type Grid } from '@vtt/shared/table/protocol.ts';
import { hasRelief, reliefFits, reliefSchema, type Relief } from '@vtt/shared/table/relief.ts';

/** Private GM catalogue, independent of the scene journal and campaign ZIPs.
 * Reusing a raster never alters a scene that already has that map attached. */
export class ReliefLibrary {
  readonly #db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.#db = db;
    db.exec('CREATE TABLE IF NOT EXISTS gm_relief (asset TEXT PRIMARY KEY, grid TEXT NOT NULL, relief TEXT NOT NULL)');
  }

  save(asset: string, board: Grid, value: Relief) {
    if (!hasRelief(value)) {
      this.#db.prepare('DELETE FROM gm_relief WHERE asset=?').run(asset);
      return;
    }
    // Publishing heights on the display requires a fresh choice on each new map.
    const data = JSON.stringify({ ...value, show: undefined });
    this.#db.prepare('INSERT OR REPLACE INTO gm_relief (asset, grid, relief) VALUES (?, ?, ?)')
      .run(asset, JSON.stringify(board), data);
  }

  load(asset: string, target?: Grid) {
    const row = this.#db.prepare('SELECT grid, relief FROM gm_relief WHERE asset=?').get(asset);
    if (!row) return;
    const board = grid.parse(JSON.parse(String(row.grid)));
    // Changes to line colour, thickness or opacity do not move an edge.
    if (target && (target.cols !== board.cols || target.rows !== board.rows || target.cellPx !== board.cellPx
        || target.offsetX !== board.offsetX || target.offsetY !== board.offsetY)) return;
    const relief = reliefSchema.parse(JSON.parse(String(row.relief)));
    if (reliefFits(relief, board)) return { board, relief };
  }
}
