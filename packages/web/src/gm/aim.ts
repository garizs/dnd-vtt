import { areaPolygon } from '@garizs/dnd-core/geometry/areas';
import type { AreaShape } from '@garizs/dnd-ui/play';
import { feetPerCell } from '@vtt/shared/table/distance.ts';
import type { Area } from '@vtt/shared/table/protocol.ts';

export const radial = (shape: Area['kind']) => shape === 'sphere' || shape === 'cylinder';
export const shapeOf = (area: Area): AreaShape => radial(area.kind) ? { circle: area.origin, radius: area.size / feetPerCell } : { polygon: areaPolygon(area) };
/** Whole degrees, so a small tremble gives the same area. */
export const angleTo = (dx: number, dy: number) => (Math.round(Math.atan2(dy, dx) * 180 / Math.PI) + 360) % 360;
export const sameArea = (a?: Area, b?: Area) =>
  a === b || !!a && !!b && a.kind === b.kind && a.size === b.size && a.angle === b.angle && a.origin.x === b.origin.x && a.origin.y === b.origin.y;
