import type { CreatureType } from '@garizs/dnd-core/mechanic';
import { Run } from '@garizs/dnd-core/engine/runtime';
import { locates } from '@garizs/dnd-core/engine/sources';
import type { World } from '@garizs/dnd-core/engine/world';
import { feetPerCell } from '@vtt/shared/table/distance.ts';
import { clearPath } from '@vtt/shared/table/effect-path.ts';
import { statesOf } from '@vtt/shared/table/effects.ts';
import type { PlaceView } from '@vtt/shared/table/field.ts';
import { revealedCells } from '@vtt/shared/table/fog.ts';
import { footprint, sideOf, sizeOf, span } from '@vtt/shared/table/footprint.ts';
import { distanceToTarget } from '@vtt/shared/table/spell-distance.ts';
import { defaultGrid, type Cell, type View } from '@vtt/shared/table/protocol.ts';
import { maskOf } from './entry.ts';
import type { Campaign, Scene } from './locations.ts';
import { heavyCells, type Audience } from './vision.ts';

/** PHB 183, 194–195. О соседе под рукой игрок знает лишь имя и место.
 * Это не обзор. Касание не открывает остальным фигуру и её состояние. */
export function friendsAtHand(campaign: Campaign, scene: Scene, id: string): NonNullable<View['atHand']> {
  const me = scene.tokens.find(t => t.id === id && !t.away && t.kind === 'hero');
  if (!me || !campaign.sheets?.[id]) return [];
  return scene.tokens.filter(t => t !== me && !t.away && !t.hidden && sideOf(t) === sideOf(me)
    && distanceToTarget(me, t, campaign.alternating) <= feetPerCell && clearPath(scene, me, t))
    .map(t => ({ id:t.id, name:t.reveal?.name === false ? '???' : t.name, x:t.x, y:t.y,
      ...(span(t)>1 && { figure:{size:sizeOf(t),space:t.figure?.space} }) }));
}

/** Владельцу: стоит ли герой там, где прячутся, и где ещё это можно. PHB RU, с. 177: не на виду, то есть за нарисованным мастером
 * укрытием, в сильно заслонённом месте или невидимым. Под туманом мастера мест не называем, незнакомую завесу тоже. */
export function hideouts(campaign: Campaign, scene: Scene, seat: Audience, field: readonly PlaceView[]): Pick<View, 'canHide' | 'hideouts'> {
  const hero = seat.role === 'play' ? scene.tokens.find(t => t.id === seat.id && !t.away) : undefined;
  if (!hero) return {};
  const grid = scene.grid ?? defaultGrid, index = ({ x, y }: Cell) => y * grid.cols + x;
  const cover = scene.cover ? revealedCells(scene.cover, grid) : undefined, heavy = heavyCells(scene, campaign.alternating), open = revealedCells(scene.fog, grid);
  const known = [...new Set([...cover ?? [], ...field.flatMap(one => one.heavy ? one.cells.map(index) : [])])].filter(cell => !open || open.has(cell));
  const here = statesOf(hero).includes('invisible') || footprint(hero).every(cell => cover?.has(index(cell)) || heavy.has(index(cell)));
  return { ...(here && { canHide: true as const }), ...(known.length && { hideouts: maskOf(known, grid) }) };
}

/** Чутьё и метки героя: «Божественное чувство», «Поиск животных», ищущая стрела. PHB RU, с. 84; XGE RU, с. 34.
 * Невидимому герою существу — только место и, если чувство его различает, вид. Спрятанных мастером стол не выдаёт. */
export function sensedBy(scene: Scene, world: World, id: string, visible: ReadonlySet<string>): NonNullable<View['sensed']> {
  if (!world.state.actors[id]) return [];
  return locates(new Run(world, {}, true), id).flatMap(found => {
    const t = scene.tokens.find(t => t.id === found.id), seen = visible.has(found.id);
    if (!t || t.away || t.hidden || seen && !found.typed) return [];
    const kind = world.state.actors[t.id]!.type as CreatureType;
    return [{ x:t.x, y:t.y, name:found.from, ...(found.by && { art:found.by }), ...(found.typed && kind && { kind }), ...(seen && { id:t.id }),
      ...(span(t)>1 && { figure:{size:sizeOf(t),space:t.figure?.space} }) }];
  });
}
