import { CellMarks } from '@garizs/dnd-ui/Field';
import { BrushPanel, type BrushShape } from '@garizs/dnd-ui/table/EditorPanels';
import { useEffect, useMemo, useRef, useState } from 'react';
import { defaultGrid } from '@vtt/shared/table/protocol.ts';
import { cellsOf, fogChange } from '../../gm/map-tool.ts';
import { msg } from '../../table/i18n.ts';
import { foggedBy, fogStep, type FogStroke } from '../map-edits.ts';
import { useStroke } from './stroke.tsx';
import type { PrepTool, ToolPart } from './tool.ts';

/** Nobody sees a scene that is being prepared, so its fog changes at once. On the screens the players would see every stroke:
 * there it is a draft until the GM applies it. */
export function useFog(part: ToolPart): PrepTool {
  const { scene, view, queue, shown, closed, say, on } = part, grid = view.grid ?? defaultGrid;
  const [mode, setAdding] = useState<boolean>(), [kind, setKind] = useState<BrushShape>('brush'), [radius, setRadius] = useState(0);
  const [strokes, draft] = useState<readonly FogStroke[]>([]), [instant, setInstant] = useState(false), waits = shown && !instant;
  // Where everything is open there is nothing to open: the hand closes first. What the GM is at does not change under it.
  const adding = mode ?? !!view.fog;
  function put(stroke: FogStroke) {
    if (closed) say(closed);
    else {
      setAdding(stroke.shape === 'all' ? !stroke.on : adding);
      if (waits) draft([...strokes, stroke]);
      else queue.push(fogStep(scene, [stroke]));
    }
  }
  function apply() {
    if (strokes.length) queue.push(fogStep(scene, strokes));
    draft([]);
  }
  const { over, ...hand } = useStroke(part, { kind, radius, adding, looks: { add: 'entry', cut: 'risk' }, put: (shape, on) => put({ shape: { ...shape, radius: kind === 'brush' ? radius : 0 }, on }) });
  useEffect(() => setAdding(undefined), [view.locationId]);
  // A stroke belongs to the map it was drawn on. A draft for a scene nobody looks at any more needs no decision.
  const left = useRef(false);
  left.current = strokes.length > 0;
  useEffect(() => {
    if (left.current && !on) say(msg('Туман остался прежним: вы не применили правки.'));
    draft([]);
  }, [view.locationId, view.mapRevision, on, shown]);
  const mask = useMemo(() => foggedBy(view, strokes), [strokes, view.fog, view.grid]), { opens, closes } = useMemo(() => fogChange(view, mask), [mask, view.fog, view.grid]);
  const changed = opens.length + closes.length > 0, open = cellsOf(view, mask).length;
  return {
    ...hand, buttons: [{ id: 'fog', sign: 'fog', name: msg('Туман'), hotkey: 'F' }], at: 'fog',
    over: <>{changed && <><CellMarks cells={opens} look="entry" /><CellMarks cells={closes} look="risk" /></>}{over}</>,
    panel: <BrushPanel className="prep-side" data-part="fog" title={msg('Туман')} tone="fog" adding={adding} addName={msg('Открывать')} cutName={msg('Закрывать')} onAdding={setAdding}
      hint={kind === 'polygon' ? msg('Отметьте вершины по порядку. Нажмите первую ещё раз или Enter, чтобы замкнуть контур.')
        : waits ? msg('Игроки ничего не увидят, пока вы не примените. С Shift кисть делает обратное.') : view.fog ? msg('Игроки видят только открытые клетки. С Shift кисть делает обратное.')
        : msg('Сейчас игроки видят всю карту. Закройте то, что им видеть рано. С Shift кисть делает обратное.')}
      shape={kind} shapes={['brush', 'rect', 'polygon']} onShape={setKind} radius={radius} maxRadius={5} onRadius={setRadius}
      all={[{ id: 'open', name: msg('Открыть всё'), onPick: () => put({ shape: 'all', on: true }) }, { id: 'close', name: msg('Закрыть всё'), onPick: () => put({ shape: 'all', on: false }) }]}
      draft={shown ? { count: msg`${open} из ${grid.cols * grid.rows}`, changed, instant, onInstant(next) { if (next) apply(); setInstant(next); }, onApply: apply, onReset: () => draft([]),
        ...(closes.length > 0 && { warning: msg('Клетки и фигуры на них пропадут с экранов. Увиденное игроки помнят.') }) } : undefined} />,
    stop() {
      if (hand.stop()) return true;
      if (!strokes.length) return false;
      draft([]);
      return true;
    },
    back() {
      if (hand.back()) return true;
      if (!strokes.length) return false;
      draft(strokes.slice(0, -1));
      return true;
    },
    key(key) {
      if (key !== 'Enter') return false;
      if (hand.corners) return hand.finish() || true;
      if (!changed) return false;
      apply();
      return true;
    },
  };
}
