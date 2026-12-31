import type { DatabaseSync } from 'node:sqlite';
import { grid, type Grid } from '@vtt/shared/table/protocol.ts';
import { hasRelief, reliefFits, reliefSchema, type Relief } from '@vtt/shared/table/relief.ts';

/** Private GM catalogue, independent of the scene journal and campaign ZIPs.
 * Reusing a raster never alters a scene that already has that map attached. */
export class ReliefLibrary {
  readonly #db: DatabaseSync;
  readonly #changed?: () => void;
  readonly #work: <T>(run: () => T) => T;

  /** work: whoever answers for the file runs every query of it. */
  constructor(db: DatabaseSync, changed?: () => void, work: <T>(run: () => T) => T = run => run()) {
    this.#db = db;
    this.#changed = changed;
    this.#work = work;
  }

  save(asset: string, board: Grid, value: Relief) { this.#work(() => this.#save(asset, board, value)); }
  load(asset: string, target?: Grid) { return this.#work(() => this.#load(asset, target)); }

  #save(asset: string, board: Grid, value: Relief) {
    if (!hasRelief(value)) {
      if (this.#db.prepare('DELETE FROM gm_relief WHERE asset=?').run(asset).changes) this.#changed?.();
      return;
    }
    // Publishing heights on the display requires a fresh choice on each new map.
    const data = JSON.stringify({ ...value, show: undefined });
    this.#db.prepare('INSERT OR REPLACE INTO gm_relief (asset, grid, relief) VALUES (?, ?, ?)')
      .run(asset, JSON.stringify(board), data);
    this.#changed?.();
  }

  #load(asset: string, target?: Grid) {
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
