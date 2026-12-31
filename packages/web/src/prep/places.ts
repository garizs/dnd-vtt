import type { PlaceView } from '@garizs/dnd-ui/table/CreatureTiles';
import type { View } from '@vtt/shared/table/protocol.ts';
import type { SceneBoard } from '@vtt/shared/table/scenes.ts';
import { scenesOf, type Scene } from './scene-list.ts';

/* In which scenes a mob of the GM stands. Counted from the scenes themselves each time, so a copy, a new name or a removal needs no care. */

export type Place = PlaceView & { /** The fight that goes on by its own numbers. */ run?: string };
type Boards = ReadonlyMap<string, SceneBoard>;
/** A fight belongs to the scene it was begun from: one line for both. */
export function placesOf(scenes: readonly Pick<Scene, 'id' | 'name' | 'run'>[], boards: Boards, mob: string): Place[] {
  const of = (scene?: string) => (scene && boards.get(scene)?.pieces || []).filter(({ origin }) => origin?.id === mob);
  return scenes.flatMap(({ id, name, run }) => {
    const own = of(id), fight = run === id ? own : of(run), count = own.length || fight.length;
    return count ? [{ id, name, count, ...(run && fight.length && { live: true, run }), ...(fight.some(({ stale }) => stale) && { stale: true }) }] : [];
  });
}
/** The scenes the GM's mobs stand in, for the row over the tiles. */
export function usedScenes(view: Pick<View, 'locations' | 'activeId' | 'presentation' | 'prompts'>, boards: Boards) {
  return scenesOf(view).filter(({ id, run }) => [id, run].some(one => one && boards.get(one)?.pieces.some(({ origin }) => origin)));
}
export const nowhere = '-';
/** place: a scene, nowhere, or null for everybody. */
export const standsIn = (places: readonly Place[] | undefined, place: string | null) =>
  place === null || !places || (place === nowhere ? !places.length : places.some(({ id }) => id === place));
