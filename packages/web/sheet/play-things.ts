import { defaultGrid, type Cell, type View } from '@vtt/shared/table/protocol.ts';
import { revealedCells } from '@vtt/shared/table/fog.ts';

/** Where else the hero may hide, as far as the hero can know. */
export function hideoutsOf({ hideouts, grid = defaultGrid }: View): Cell[] {
  return [...revealedCells(hideouts, grid) ?? []].map(cell => ({ x: cell % grid.cols, y: Math.floor(cell / grid.cols) }));
}
