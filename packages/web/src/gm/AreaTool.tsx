import { lineBetween } from '@garizs/dnd-core/geometry/areas';
import { Button, Segmented } from '@garizs/dnd-ui/Button';
import { AreaMark } from '@garizs/dnd-ui/Field';
import type { Spot } from '@garizs/dnd-ui/play';
import { Stepper } from '@garizs/dnd-ui/table/controls';
import { useEffect, useMemo, useState } from 'react';
import { feetPerCell } from '@vtt/shared/table/distance.ts';
import { effectCells } from '@vtt/shared/table/effect-path.ts';
import { footprint } from '@vtt/shared/table/footprint.ts';
import { coord, defaultGrid, type Area, type Cell, type Grid, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { fateOf, onField } from '../table/battle-model.ts';
import { msg } from '../table/i18n.ts';
import { areaText, shapeNames } from '../table/mechanic-row.ts';
import { angleTo, radial, sameArea, shapeOf } from './aim.ts';
import { offStage, type GmTool, type ToolPart } from './tool.ts';

export type Form = Pick<Area, 'kind' | 'size' | 'width'>;
const kinds = Object.keys(shapeNames) as Area['kind'][];
const sizeNames: Record<Area['kind'], string> = { cone: msg('Длина'), cube: msg('Ребро'), sphere: msg('Радиус'), cylinder: msg('Радиус'), line: msg('Длина') };
const feet = (n: number) => msg`${n} фт`;

/** A circle follows the pointer. Anything else begins where the drag did and turns after the pointer,
 * right beside the beginning it keeps the angle it had. A line goes from cell to cell. */
export function areaFrom({ kind, size, width }: Form, angle: number, from: Spot, to: Spot, { cols, rows }: Pick<Grid, 'cols' | 'rows'> = defaultGrid): Area {
  const round = radial(kind), at = round ? to : from;
  if (kind === 'line') {
    const start = { x: Math.max(0, Math.min(cols - 1e-6, from.x)), y: Math.max(0, Math.min(rows - 1e-6, from.y)) };
    return { kind, size, width, ...lineBetween(width, start, Math.hypot(to.x - from.x, to.y - from.y) > .75 ? to : start, angle) };
  }
  const origin = { x: Math.max(0, Math.min(cols, Math.round(at.x))), y: Math.max(0, Math.min(rows, Math.round(at.y))) };
  const dx = to.x - origin.x, dy = to.y - origin.y;
  return { kind, size, width: feetPerCell, origin, angle: round ? 0 : Math.hypot(dx, dy) > .75 ? angleTo(dx, dy) : angle };
}
/** Count each affected creature once, including each miniature sharing a cell. */
function areaTargets(tokens: Token[], cells: Cell[]) {
  const covered = new Set(cells.map(coord));
  return tokens.filter(token => !token.away && footprint(token).some(cell => covered.has(coord(cell))));
}
export const coveredBy = (view: View, area: Area) => areaTargets(onField(view).filter(t => fateOf(t) !== 'dead'), effectCells(view, area)).length;

/** The area everybody sees. It only shows the place: damage is dealt by acts and by hand. */
export function useArea({ view, send, disabled, on, say }: ToolPart): GmTool | undefined {
  const [form, change] = useState<Form>({ kind: 'cone', size: 3 * feetPerCell, width: feetPerCell }), [angle, turn] = useState(0);
  /** Follows the pointer before the press, and is pulled after it. */
  const [draft, draw] = useState<{ area: Area; pulled: boolean }>(), { area: shared, areaRevision: revision, grid } = view;
  useEffect(() => draw(undefined), [on, form, view.locationId, view.mapRevision]);
  const area = on ? draft?.area : undefined, counted = draft?.pulled && area || shared;
  const cells = useMemo(() => area ? effectCells(view, area) : [], [view, area]);
  const count = useMemo(() => counted && coveredBy(view, counted), [view, counted]);
  if (revision === undefined) return;

  const show = (area: Area, pulled: boolean) => draw(now => now?.pulled === pulled && sameArea(now.area, area) ? now : { area, pulled });
  function put(area: Area | null) {
    draw(undefined);
    if (disabled) return say(msg('Ждём ответа'));
    if (area) turn(area.angle);
    send({ type: 'area', area, revision: revision! });
  }
  return {
    id: 'area', sign: 'area', name: msg('Область'), hotkey: 'A', blocked: offStage(view), badge: count === undefined ? undefined : String(count),
    settings: <div className="gm-area-form">
      <Segmented label={msg('Форма')} layout="separate" value={form.kind} onChange={kind => change({ ...form, kind })} options={kinds.map(value => ({ value, label: shapeNames[value] }))} />
      <div><span>{sizeNames[form.kind]}</span><Stepper data-part="size" label={sizeNames[form.kind]} value={form.size} min={5} max={999} by={5} show={feet(form.size)} onChange={size => change({ ...form, size })} /></div>
      {form.kind === 'line' && <div><span>{msg('Ширина')}</span><Stepper data-part="width" label={msg('Ширина')} value={form.width} min={5} max={999} by={5} show={feet(form.width)} onChange={width => change({ ...form, width })} /></div>}
    </div>,
    panel: <>
      <p>{msg`${areaText(form.kind, form.size)} · протяните`}</p>
      {shared && <Button variant="secondary" data-part="area-clear" disabled={disabled} onClick={() => put(null)}>{msg('Убрать область')}</Button>}
    </>,
    under: area && <AreaMark draft shape={shapeOf(area)} cells={cells} label={areaText(area.kind, area.size)} />,
    point(p) {
      put(areaFrom(form, angle, p, p, grid));
      return true;
    },
    drag(from, to, end) {
      if (!end) show(areaFrom(form, angle, from, to, grid), true);
      else if (to === from) draw(undefined);
      else put(areaFrom(form, angle, from, to, grid));
      return true;
    },
    hover(p) { if (p) show(areaFrom(form, angle, p, p, grid), false); else draw(undefined); },
    stop() {
      draw(undefined);
      return !!draft?.pulled;
    },
  };
}
