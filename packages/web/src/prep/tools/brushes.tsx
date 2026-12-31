import { CellMarks } from '@garizs/dnd-ui/Field';
import { BrushPanel, type BrushShape } from '@garizs/dnd-ui/table/EditorPanels';
import { useState, type ReactNode } from 'react';
import { cellsOf } from '../../gm/map-tool.ts';
import { msg } from '../../table/i18n.ts';
import { drawStep, zoneStep } from '../map-edits.ts';
import { useStroke } from './stroke.tsx';
import type { PrepTool, ToolPart } from './tool.ts';

const layers = {
  rough: { sign: 'route', name: msg('Трудная местность'), add: msg('Трудная'), tone: 'rough', radius: 5, looks: { add: 'risk', cut: 'hazard' },
    hint: msg('Каждый фут по таким клеткам стоит двух. С Shift кисть делает обратное.') },
  entry: { sign: 'flag', name: msg('Зона входа'), add: msg('Добавить'), tone: 'zone', radius: 2, looks: { add: 'entry', cut: 'hazard' },
    hint: msg('Здесь игроки сами поставят героев, когда вы начнёте бой. С Shift кисть делает обратное.') },
  cover: { sign: 'cover', name: msg('Кусты и укрытия'), add: msg('Добавить'), tone: 'cover', radius: 2, looks: { add: 'cover', cut: 'hazard' },
    hint: msg('Где можно спрятаться от взгляда. Метки видите только вы. С Shift кисть делает обратное.') },
} as const;

/** Rough ground, the entrance and cover: the same brush in other words. */
export function useBrush(layer: keyof typeof layers, part: ToolPart): PrepTool {
  const { sign, name, add, tone, radius: maxRadius, looks, hint } = layers[layer], { scene, view, queue } = part;
  const [adding, setAdding] = useState(true), [kind, setKind] = useState<Exclude<BrushShape, 'polygon'>>('brush'), [radius, setRadius] = useState(0);
  const { over, ...hand } = useStroke(part, {
    kind, radius, adding, looks,
    put: ({ points }, on) => queue.push(layer === 'rough' ? drawStep(scene, { kind: 'brush', points, radius: kind === 'rect' ? 0 : radius, difficult: on, ...(kind === 'rect' && { rect: true }) })
      : zoneStep(scene, layer, on, { kind, points, radius: kind === 'rect' ? 0 : radius })),
  });
  return {
    ...hand, over, buttons: [{ id: layer, sign, name }], at: layer,
    panel: <><BrushPanel className="prep-side" data-part={layer} title={name} hint={[hint, layer === 'entry' && roomIn(view)].filter(Boolean).join(' ')} tone={tone} adding={adding} addName={add} cutName={msg('Стереть')} onAdding={setAdding}
      shape={kind} shapes={['brush', 'rect']} onShape={shape => { if (shape !== 'polygon') setKind(shape); }} radius={radius} maxRadius={maxRadius} onRadius={setRadius} /></>,
  };
}

/** A zone too small for the party is no mistake: the rest are offered the cells beside it. The GM only learns it before the fight. */
export function roomIn(view: Pick<Parameters<typeof cellsOf>[0], 'grid'> & { entry?: string; partySize?: number }): string {
  const cells = cellsOf(view, view.entry).length, { partySize: heroes = 0 } = view;
  if (!cells) return msg('Зоны пока нет: героев поставят на любые открытые клетки, но не вплотную к врагам.');
  return cells < heroes ? msg`Клеток в зоне: ${cells}, героев: ${heroes}. Кому не хватит места, тому стол предложит соседние клетки.` : msg`Клеток в зоне: ${cells}.`;
}
export const Zones = ({ view }: { view: Parameters<typeof cellsOf>[0] & { entry?: string; cover?: string } }): ReactNode =>
  <><CellMarks cells={cellsOf(view, view.entry)} look="entry" /><CellMarks cells={cellsOf(view, view.cover)} look="cover" /></>;
