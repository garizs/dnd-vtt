import { Button } from '@garizs/dnd-ui/Button';
import { SelectField } from '@garizs/dnd-ui/Fields';
import { CellMarks } from '@garizs/dnd-ui/Field';
import { HeightPanel, Part, Tip, Tools, type HeightTool } from '@garizs/dnd-ui/table/EditorPanels';
import { Pick, Stepper, ToolButton, TwoStep } from '@garizs/dnd-ui/table/controls';
import { Sign } from '@garizs/dnd-ui/table/Sign';
import { useEffect, useMemo, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { visibleCell } from '@vtt/shared/table/fog.ts';
import { coord, sameCell, type Cell, type View } from '@vtt/shared/table/protocol.ts';
import { edgeKey, excludedCell, hasRelief, type Relief } from '@vtt/shared/table/relief.ts';
import { crossing } from '../../gm/map-tool.ts';
import type { StagePoint } from '../../table/BattleField.tsx';
import { currentMap } from '../../table/connection.ts';
import { msg } from '../../table/i18n.ts';
import { TrialPath } from '../../table/ReliefAim.tsx';
import { excludeCells, resizeBox, suggestedBounds } from '../../table/relief-bounds.ts';
import { assignEdges, atHeight, edgeCells, neighbours, stamp, strokeEdges, zoneAt, type EdgeBrush } from '../../table/relief-draft.ts';
import { edgeNames, ReliefInk, signedFeet } from '../../table/ReliefInk.tsx';
import { loadRelief, ReliefLibraryError, saveRelief } from '../../table/relief-library.ts';
import { probe, reliefFor, seenBy } from '../../table/relief-probe.ts';
import { boardOf, bordersOf, levelsOf, lostWays, raised, reliefOf, reliefStep, underWhom } from '../relief-edits.ts';
import { useStroke } from './stroke.tsx';
import type { PrepTool, ToolPart } from './tool.ts';

type Border = 'bounds' | 'exclude' | 'carve' | 'restore';
type Mode = HeightTool | Border | 'check';
type EdgeRow = ComponentProps<typeof HeightPanel>['edges'][number];
const edges: readonly EdgeRow[] = [
  { id: 'ledge', name: edgeNames.ledge, about: msg('не пройти'), look: 'ledge' }, { id: 'cliff', name: edgeNames.cliff, about: msg('не пройти'), look: 'ledge' },
  { id: 'steep', name: edgeNames.steep, about: msg('вдвое дороже'), look: 'steep' }, { id: 'gentle', name: edgeNames.gentle, about: msg('свободно'), look: 'gentle' },
  { id: 'stairs', name: edgeNames.stairs, about: msg('свободно'), look: 'stairs' }, { id: 'pass', name: edgeNames.pass, about: msg('куда можно'), look: 'pass' },
  { id: 'clear', name: msg('Без края'), about: msg('стереть вид'), look: 'clear' },
];
const directions = [{ id: 'pass', name: msg('В обе стороны') }, ...(['forward', 'back', 'ask'] as const).map(id => ({ id, name: edgeNames[id] }))];
const borders: readonly { id: Border; name: string; sign: 'rect' | 'erase' | 'polygon' | 'brush'; hint: string }[] = [
  { id: 'bounds', sign: 'rect', name: msg('Границы'), hint: msg('Протяните прямоугольник поля. Готовую рамку можно тянуть за любой край.') },
  { id: 'exclude', sign: 'erase', name: msg('Убрать'), hint: msg('Протяните прямоугольник: сюда фигуры не встанут. Картинка останется.') },
  { id: 'carve', sign: 'polygon', name: msg('Убрать контуром'), hint: msg('Отметьте вершины по порядку и замкните контур: внутри фигуры не встанут.') },
  { id: 'restore', sign: 'brush', name: msg('Вернуть'), hint: msg('Протяните прямоугольник по заштрихованным клеткам, чтобы вернуть их в поле.') },
];
const shapeOf: Partial<Record<Mode, 'brush' | 'rect' | 'polygon'>> = { brush: 'brush', erase: 'brush', rect: 'rect', exclude: 'rect', restore: 'rect', polygon: 'polygon', carve: 'polygon' };
const isBorder = (mode: Mode): mode is Border => borders.some(({ id }) => id === mode);
type Asked = { text: string; yes: string; cells?: Cell[]; edges?: readonly string[]; go(): void };
type Trial = { side: number; hero?: string; from?: Cell; to?: Cell };

/** Hills, pits, ledges and stairs. A stroke is saved at once and taken back whole, like everything else in the editor. */
export function useHeight(part: ToolPart): PrepTool {
  const { scene, view, queue, closed, on, say } = part, grid = boardOf(view), value = reliefOf(view);
  const [tool, setTool] = useState<Mode>('brush'), [level, setLevel] = useState(10), [radius, setRadius] = useState(0), [edge, setEdge] = useState<EdgeBrush>('ledge'), [perimeter, setPerimeter] = useState(false);
  /** The line, the frame or the way that is being led, and where it has been begun with a press alone. */
  const [pull, lead] = useState<{ from: StagePoint; to: StagePoint; line: boolean }>(), [begun, begin] = useState<StagePoint>(), [hint, aim] = useState<StagePoint>();
  const [asked, ask] = useState<Asked>(), [trial, tryOn] = useState<Trial>({ side: 1 });
  const live = useRef<{ from: StagePoint; idle?: true }>(undefined), hand = shapeOf[tool];

  function change(make: (value: Relief, view: View) => Relief) {
    ask(undefined);
    if (closed) return say(closed);
    const next = make(value, view), why = next !== value && underWhom(view, next);
    if (why) say(why);
    else if (next !== value) queue.push(reliefStep(scene, make));
  }
  /** The ways cut through an edge do not vanish unnoticed. */
  function paint(cells: Cell[], height: number, warning = '') {
    const make = (now: Relief) => raised(now, cells, height, edge, grid).value, lost = lostWays(value, raised(value, cells, height, edge, grid).removed);
    if (closed || !lost.length && !warning) return change(make);
    const names = [...new Set(lost.map(key => edgeNames[value.edges[key]!].toLowerCase()))].join(', ');
    ask({ text: [warning, lost.length && msg`Вместе с прежним краем исчезнет: ${names}. Отмечено красным.`].filter(Boolean).join(' '), yes: height ? msg('Закрасить') : msg('Стереть'), cells, edges: lost, go: () => change(make) });
  }
  function fill(at: Cell) {
    if (atHeight(value, at) === level) return;
    const { cells, exposed } = zoneAt(value, at, grid, { blocked: view.ground?.blocked });
    paint(cells, level, exposed ? msg`Заливка дошла до края карты и закрасит клеток: ${cells.length}.` : '');
  }
  const line = (keys: string[]) => keys.length ? change(now => assignEdges(now, keys, edge).value) : say(msg('Ведите линию по границе клеток.'));
  function around(at: Cell) {
    const { keys } = zoneAt(value, at, grid);
    if (keys.length) line(keys); else say(msg('Здесь нет перепада высот. Нажмите на поднятую или опущенную клетку.'));
  }
  const strokes = useStroke(part, {
    // The same height once more takes it away.
    kind: hand ?? 'brush', radius: hand === 'brush' ? radius : 0, adding: tool !== 'erase' && tool !== 'exclude' && tool !== 'carve' && !(tool === 'brush' && hint && atHeight(value, hint.cell) === level),
    looks: { add: tool === 'restore' ? 'entry' : level < 0 ? 'move' : 'risk', cut: 'hazard' },
    put(shape) {
      const cells = stamp(grid, { ...shape, radius: hand === 'brush' ? radius : 0 });
      if (!cells.length) say(msg('В контур не попали центры клеток.'));
      else if (tool === 'exclude' || tool === 'carve' || tool === 'restore') change(now => excludeCells(now, cells, tool === 'restore'));
      else paint(cells, tool === 'erase' || tool === 'brush' && atHeight(value, shape.points[0]!) === level ? 0 : level);
    },
  });
  function stop() {
    const something = !!pull || !!begun || !!asked || tool === 'check' && !!trial.from && !trial.hero;
    if (live.current) live.current.idle = true;
    lead(undefined);
    begin(undefined);
    ask(undefined);
    tryOn(({ side, hero }) => ({ side, hero }));
    return strokes.stop() || something;
  }
  useEffect(() => { stop(); aim(undefined); }, [on, tool, view.locationId, view.mapRevision]);

  const seen = tool === 'check' ? seenBy(view, trial.hero) : undefined, relief = seen ? reliefFor(value, grid, seen.view.fog) : value;
  const checked = useMemo(() => on && tool === 'check' ? probe(seen?.view ?? view, trial, seen?.actor, relief) : undefined, [on, tool, view, trial]);
  /** What two ends mean: a line along the edges, the frame of the field, a way. */
  function join(from: StagePoint, to: StagePoint, edging: boolean) {
    begin(undefined);
    if (edging) line(strokeEdges(crossing(from), crossing(to), grid));
    else if (tool === 'bounds') change(now => ({ ...now, bounds: resizeBox(from.cell, to.cell, now.bounds) }));
    else if (tool === 'check') tryOn(now => now.hero ? { ...now, to: to.cell } : { ...now, from: from.cell, to: to.cell });
  }
  const edging = tool === 'edge' && !perimeter, joins = edging || tool === 'bounds' || tool === 'check';
  function point(p: StagePoint) {
    ask(undefined);
    if (p.alt || tool === 'sample') { setLevel(atHeight(value, p.cell)); return setTool('brush'); }
    if (tool === 'fill') return fill(p.cell);
    if (tool === 'edge' && perimeter) return around(p.cell);
    if (tool === 'check' && trial.hero) {
      if (!visibleCell(seen?.view.fog, grid, p.cell)) return say(msg('Эту клетку герой не видит: она под туманом.'));
      return tryOn({ ...trial, to: p.cell });
    }
    if (tool === 'check') return tryOn(now => now.from && !now.to ? { ...now, to: p.cell } : { side: now.side, from: p.cell });
    if (!joins) return strokes.point({ ...p, shift: false });
    if (begun) join(begun, p, edging); else begin(p);
  }
  const lines = edging || pull?.line, ends = pull ?? (begun && hint && { from: begun, to: hint }), node = lines && (pull?.to ?? hint);
  const drawn = lines && ends ? strokeEdges(crossing(ends.from), crossing(ends.to), grid) : perimeter && tool === 'edge' && hint ? zoneAt(value, hint.cell, grid).keys : [];
  const box = tool === 'bounds' && ends ? resizeBox(ends.from.cell, ends.to.cell, value.bounds) : undefined;
  const single = (tool === 'fill' || tool === 'sample' || tool === 'check' || tool === 'bounds' || tool === 'edge' && perimeter) && hint;
  const seam = (key: string) => { const [a, b] = edgeCells(key); return 'M' + b.x + ' ' + b.y + (a.x === b.x ? 'h1' : 'v1'); };
  const roster = view.preview?.tokens.filter(t => t.kind === 'hero') ?? [], known = hint && visibleCell(seen?.view.fog, grid, hint.cell) ? hint.cell : undefined;
  const own = isBorder(tool) || tool === 'check' ? undefined : tool, passage = directions.some(({ id }) => id === edge);
  return {
    buttons: [{ id: 'height', sign: 'mountain', name: msg('Высота: холмы, обрывы, лестницы'), hotkey: 'V' }], at: 'height',
    relief: <ReliefInk value={relief} grid={grid} editing highlight={checked?.trial.hit} tokens={(seen?.view ?? view).tokens} trail={checked?.trial.cells} side={checked?.trial.side} baseline={!seen && !checked?.trial.from} />,
    over: <>
      {asked?.cells && <CellMarks cells={asked.cells} look="risk" />}
      {hand && !asked && !pull?.line && strokes.over}
      {single && !box && <CellMarks cells={[single.cell]} look="move" />}
      <svg className="prep-relief relief-cursor" data-part="relief-aim" viewBox={'0 0 ' + grid.cols + ' ' + grid.rows} preserveAspectRatio="none" aria-hidden="true">
        {checked && <TrialPath {...checked.trial} />}
        {box && <rect className="relief-box" {...box} />}
        {drawn.length > 0 && <path className="relief-edge-preview" d={drawn.map(seam).join('')} fill="none" />}
        {asked?.edges && <path d={asked.edges.map(seam).join('')} stroke="#ff514e" strokeWidth=".14" strokeDasharray=".17 .08" fill="none" />}
        {node && <circle cx={crossing(node).x} cy={crossing(node).y} r=".12" />}
      </svg>
    </>,
    front: on && known && <p className="prep-hint" data-part="cell">{coord(known)} · {[excludedCell(relief, known) ? msg('вне поля') : signedFeet(atHeight(relief, known)), visibleCell(view.ground?.difficult ?? '', grid, known) && view.ground?.difficult && msg('трудная местность'),
      ...new Set(neighbours(known).flatMap(near => { const kind = relief.edges[edgeKey(known, near)]; return kind ? [edgeNames[kind].toLowerCase()] : []; }))].filter(Boolean).join(' · ')}</p>,
    panel: <HeightPanel className="prep-side" data-part="height" tool={own} onTool={setTool} level={level} onLevel={setLevel} levels={levelsOf(value)} radius={radius} onRadius={setRadius}
      edge={passage ? 'pass' : edge} edges={edges} onEdge={id => setEdge(id as EdgeBrush)} ways={passage ? { value: edge, options: directions, onChange: id => setEdge(id as EdgeBrush) } : undefined}
      perimeter={perimeter} onPerimeter={next => { setPerimeter(next); if (next) setTool('edge'); }} onAllEdges={levelsOf(value).length ? () => line(bordersOf(value, grid)) : undefined}
      points={strokes.corners} onFinish={() => void strokes.finish()}
      onTv={!!value.show} onTvChange={show => hasRelief(value) ? change(({ show: was, ...now }) => show ? { ...now, show } : now) : say(msg('Сначала нарисуйте высоты: показывать пока нечего.'))}
      footer={asked && <>
        <p className="tb-warning" role="status" data-part="ask"><Sign id="alert" size={18} /><span>{asked.text}</span></p>
        <div className="tb-side-buttons"><Button data-part="no" variant="secondary" onClick={() => ask(undefined)}>{msg('Отмена')}</Button><Button data-part="yes" variant="primary" onClick={asked.go}>{asked.yes}</Button></div>
      </>}>
      <Part title={msg('Проверить путь')} data-part="check">
        <div className="tb-side-line">
          <Pick data-part="check-on" on={tool === 'check'} hint={msg('Пройти по карте пробной фигурой')} onClick={() => setTool(tool === 'check' ? 'brush' : 'check')}><Sign id="run" size={18} />{msg('Пробная фигура')}</Pick>
          {!trial.hero && <Stepper data-part="side" label={msg('Размер фигуры, клеток')} value={trial.side} min={1} max={8} show={trial.side + ' × ' + trial.side} onChange={side => { setTool('check'); tryOn({ ...trial, side }); }} />}
        </div>
        {roster.length > 0 && <SelectField data-part="hero" label={msg('Чьими глазами')} value={trial.hero ?? ''} onValueChange={id => { setTool('check'); tryOn({ side: trial.side, ...(id && { hero: id }) }); }}>
          <option value="">{msg('Пробная фигура')}</option>{roster.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
        </SelectField>}
        {tool === 'check' && <CheckedWay checked={checked} hero={!!seen} />}
      </Part>
      <Part title={msg('Игровое поле')} data-part="field">
        <Tools<Mode> label={msg('Игровое поле')} tools={borders.map(({ id, name, sign }) => ({ id, name, sign }))} value={tool} onPick={id => setTool(id === tool ? 'brush' : id)} />
        <Tip>{borders.find(({ id }) => id === tool)?.hint ?? msg('За границами фигуры не встают и не ходят. Картинка остаётся целой.')}</Tip>
        {tool === 'carve' && <ToolButton data-part="carve" variant="secondary" sign="check" hint={msg('Замкнуть контур')} blocked={strokes.corners < 3 ? msg('Нужно вершин: 3') : null} onClick={() => void strokes.finish()}>{msg`Замкнуть контур · ${strokes.corners}`}</ToolButton>}
        <div className="tb-side-buttons">
          {view.art && <Suggest view={view} closed={closed} say={say} onFound={bounds => ask({ text: msg('Нашли рамку картинки. Проверьте её на карте.'), yes: msg('Принять'), cells: frameCells(bounds), go: () => change(now => ({ ...now, bounds })) })} />}
          {value.bounds && <Button data-part="unbound" variant="secondary" onClick={() => change(({ bounds, ...now }) => now)}>{msg('Снять границы')}</Button>}
        </div>
      </Part>
      {view.art && <Templates view={view} value={value} closed={closed} say={say} onLoaded={saved => {
        const go = () => change(() => saved);
        if (hasRelief(value)) ask({ text: msg('Высоты этой сцены заменит разметка из библиотеки.'), yes: msg('Заменить'), go }); else go();
      }} />}
    </HeightPanel>,
    point,
    drag(from, to, end) {
      const g = live.current?.from === from ? live.current : live.current = { from };
      if (end) live.current = undefined;
      if (g.idle || from.alt) return;
      // Shift leads along an edge with any tool in the hand.
      const byEdge = edging || from.shift && !isBorder(tool) && tool !== 'check';
      if (byEdge || tool === 'bounds' || tool === 'check') {
        if (to === from || end) lead(undefined);
        else if (tool !== 'check' || byEdge) lead({ from, to, line: byEdge });
        if (to !== from && (end || tool === 'check')) join(from, to, byEdge);
        return;
      }
      if (hand) return strokes.drag(from, to, end);
      // A hand that has trembled over the cell still presses it.
      if (end && to !== from) point(to);
    },
    hover(p) {
      aim(now => p && now && sameCell(now.cell, p.cell) && sameCell(crossing(now), crossing(p)) ? now : p ?? undefined);
      strokes.hover(p && { ...p, shift: false });
    },
    stop,
    back() {
      if (strokes.back()) return true;
      if (!asked && !begun) return false;
      ask(undefined);
      begin(undefined);
      return true;
    },
    key(key) {
      if (key !== 'Enter') return false;
      if (asked) asked.go(); else if (strokes.corners) strokes.finish(); else return false;
      return true;
    },
  };
}
const frameCells = ({ x, y, width, height }: NonNullable<Relief['bounds']>): Cell[] => Array.from({ length: width * height }, (_, i) => ({ x: x + i % width, y: y + Math.floor(i / width) }))
  .filter(p => p.x === x || p.y === y || p.x === x + width - 1 || p.y === y + height - 1);

function CheckedWay({ checked, hero }: { checked: ReturnType<typeof probe> | undefined; hero: boolean }): ReactNode {
  const { trial, path, plan, portion, note } = checked ?? {};
  if (!trial?.from || !trial.to) return <Tip>{hero || trial?.from ? msg('Теперь нажмите, куда идти.') : msg('Нажмите начало пути и цель. Фигуры на карте не сдвинутся.')}</Tip>;
  return <div className="prep-way" role="status" data-part="way" data-cost={path?.cost ?? 'none'}>
    <b>{coord(trial.from)} → {coord(trial.to)} · {path ? msg`${path.cost} фт` : msg('пути нет')}</b>
    {plan?.mine && <span>{msg`Осталось движения: ${plan.remaining} фт`}</span>}
    {portion && plan && <span>{msg`За этот ход до ${coord(portion.at)}: ${portion.cost} фт`}</span>}
    {note && <span>{note}</span>}
    {plan?.reason === 'occupied' && <span>{msg('Там уже кто-то стоит.')}</span>}
  </div>;
}
function Suggest({ view, closed, say, onFound }: Asker & { onFound(bounds: NonNullable<Relief['bounds']>): void }) {
  const [busy, wait] = useState(false), latest = useRef(view);
  latest.current = view;
  async function look() {
    wait(true);
    try {
      const bounds = await suggestedBounds(await currentMap(), boardOf(view));
      // Another map has come while this one was being read.
      if (latest.current.locationId !== view.locationId || latest.current.mapRevision !== view.mapRevision) return;
      if (bounds) onFound(bounds); else say(msg('Явной рамки на картинке нет. Укажите границы сами.'));
    } catch { say(msg('Не удалось прочитать картинку. Укажите границы сами.')); }
    finally { wait(false); }
  }
  return <Button data-part="suggest" variant="secondary" disabled={busy || !!closed} onClick={() => void look()}>{busy ? msg('Ищем рамку…') : msg('Найти границы')}</Button>;
}
type Asker = Omit<ToolPart, 'scene' | 'queue' | 'on' | 'shown'>;

/** One relief for a picture: another scene on the same map takes it from here. */
function Templates({ view, value, closed, say, onLoaded }: Asker & { value: Relief; onLoaded(relief: Relief): void }) {
  const [busy, wait] = useState(false), empty = !hasRelief(value);
  async function run(job: () => Promise<string | void>) {
    if (busy) return;
    wait(true);
    try { const said = await job(); if (said) say(said); }
    catch (error) { say(error instanceof ReliefLibraryError ? error.message : msg('Не удалось прочитать разметку. Проверьте связь со столом и попробуйте ещё раз.')); }
    finally { wait(false); }
  }
  return <Part title={msg('Для других сцен')} data-part="template">
    <Tip>{msg('Высоты этой карты можно запомнить и взять в другой сцене с той же картинкой и сеткой.')}</Tip>
    <div className="tb-side-buttons">
      <TwoStep data-part="keep" variant="secondary" hint={empty ? msg('Забыть запомненные высоты') : msg('Запомнить высоты')} ask={empty ? msg('Забыть? Ещё раз') : msg('Заменить прежние? Ещё раз')} disabled={busy}
        onConfirm={() => void run(async () => { await saveRelief(view, value); return empty ? msg('Запомненные высоты забыты.') : msg('Высоты запомнены для этой карты.'); })}>{empty ? msg('Забыть') : msg('Запомнить')}</TwoStep>
      <Button data-part="take" variant="secondary" disabled={busy || !!closed} onClick={() => void run(async () => {
        const saved = await loadRelief(view);
        if (!saved) return msg('Для этой карты и сетки высоты ещё не запоминали.');
        onLoaded(saved);
      })}>{msg('Взять')}</Button>
    </div>
  </Part>;
}
