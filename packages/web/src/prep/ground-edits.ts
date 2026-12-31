import { daylight, type Lighting } from '@vtt/shared/table/lighting.ts';
import { applyMark, type MapMark } from '@vtt/shared/table/marks.ts';
import type { PlaceChange } from '@vtt/shared/table/field.ts';
import { defaultGrid, sameCell, type Cell, type View } from '@vtt/shared/table/protocol.ts';
import type { YouTubeTrack } from '@vtt/shared/table/youtube.ts';
import { placeCommand } from '../gm/places.ts';
import { msg } from '../table/i18n.ts';
import type { Step } from './queue.ts';

/* Lamps, marks, lava and gas, the music and the note of a scene. Every edit is a step of the line in queue.ts. */

export const lightingOf = ({ lighting }: Pick<View, 'lighting'>): Lighting => lighting ?? daylight;
/** change goes on from the light there is by then. undefined: nothing is left to do. */
export function lightStep(scene: string, change: (now: Lighting) => Lighting | undefined, key?: string): Step {
  return {
    scene, ...(key && { key: 'light:' + key }),
    ask(view) {
      const lighting = change(lightingOf(view));
      return lighting && { type: 'lighting', context: view.locationId, revision: view.lightingRevision ?? 0, lighting };
    },
    paint: view => { const lighting = change(lightingOf(view)); return lighting ? { ...view, lighting } : view; },
  };
}
export type Lamp = Lighting['sources'][number];
export const lampAt = ({ sources }: Lighting, at: Cell) => sources.find(lamp => sameCell(lamp.at, at));
/** The lamp of this cell with other numbers or in another cell, a new one if there is none. null puts it out. */
export function withLamp(now: Lighting, at: Cell, lamp: Lamp | null): Lighting | undefined {
  const index = now.sources.findIndex(one => sameCell(one.at, at)), taken = lamp && !sameCell(lamp.at, at) && lampAt(now, lamp.at);
  if (taken || index < 0 && !lamp) return;
  return { ...now, sources: index < 0 ? [...now.sources, lamp!] : lamp ? now.sources.with(index, lamp) : now.sources.toSpliced(index, 1) };
}

/** Everything about the marks the GM himself sees. */
export const marksOf = ({ marks }: Pick<View, 'marks'>): MapMark[] => (marks ?? []).filter((mark): mark is MapMark => 'kind' in mark);
/** from: the cell of the mark there is, null for a new one. mark: null takes it away. */
export function markStep(scene: string, from: Cell | null, mark: MapMark | null): Step {
  const change = { from: from && { x: from.x, y: from.y }, mark }, made = (view: View) => applyMark(marksOf(view), change, view.grid ?? defaultGrid);
  return {
    scene,
    ask: view => made(view) ? { type: 'mark', context: view.locationId, revision: view.markRevision ?? 0, mapRevision: view.mapRevision ?? 0, change } : msg('В этой клетке уже есть метка.'),
    paint: view => ({ ...view, marks: made(view) ?? view.marks }),
  };
}

export const placeStep = (scene: string, make: (view: View) => PlaceChange | undefined, done?: Step['done']): Step => ({
  scene, ...(done && { done }), ask(view) { const change = make(view); return change && placeCommand(view, change); },
});

/** What is said about a scene, whichever one is open. */
export const aboutStep = (id: string, about: { music?: YouTubeTrack | null; note?: string }): Step => ({
  key: 'about:' + Object.keys(about).join() + ':' + id,
  ask({ locations }) {
    const now = locations?.find(one => one.id === id);
    return now && { type: 'updateScene', id, name: now.name, music: about.music === undefined ? now.music : about.music, ...(about.note !== undefined && { note: about.note }) };
  },
});
