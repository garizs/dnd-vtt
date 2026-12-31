import { GridPanel } from '@garizs/dnd-ui/table/EditorPanels';
import { useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { printedStep, scaleGrid, type Alignment } from '@vtt/shared/table/calibration.ts';
import { feetPerCell } from '@vtt/shared/table/distance.ts';
import { defaultGrid, maxCellPx, type Grid } from '@vtt/shared/table/protocol.ts';
import type { StageHandle } from '../../table/BattleField.tsx';
import { alignmentError } from '../../table/find-grid.ts';
import { currentMap, MapReadError } from '../../table/connection.ts';
import { msg } from '../../table/i18n.ts';
import { arrived, gridFor, mapFiles, useMapFile, type MapSource, type NewMap } from '../map-file.ts';
import { bareStep, gridStep, lookStep, mapLoss, takeStep, unevenOf, type Trim } from '../map-edits.ts';
import { MapQuestion, type MapAsk } from '../MapQuestion.tsx';
import { mapsOf, useBoards, usePictures } from '../pictures.ts';
import type { Step } from '../queue.ts';
import { scenesOf } from '../scene-list.ts';
import { begins, Fit } from './fit.tsx';
import type { PrepTool, ToolPart } from './tool.ts';

/** The printed cell and how many feet it is. The cell of the table is always five, PHB 2014, p. 192. */
type Print = Alignment & { feet: number; /** What the search has said of it, and the scale it has spoken of. */ found?: { note?: string; feet: number } };
export const printOf = (grid: Grid): Print => ({ cellPx: printedStep(grid), offsetX: grid.offsetX, offsetY: grid.offsetY, feet: grid.printedFeet ?? feetPerCell });
const samePrint = (a: Print, b: Print) => a.cellPx === b.cellPx && a.offsetX === b.offsetX && a.offsetY === b.offsetY && a.feet === b.feet;
const lineColors = [
  { value: '#ffffff', name: msg('Белые') }, { value: '#101418', name: msg('Чёрные') }, { value: '#ffcd72', name: msg('Золотые') },
  { value: '#68dcca', name: msg('Бирюзовые') }, { value: '#ff8869', name: msg('Красные') },
];
/** How maps are usually drawn: docs/rules/terrain.md, «Сетка и масштаб». */
const scales = [5, 10, 15, 20];
/** Without a map. */
export const bare = 'none';

/** The new lines over the map that still lies on the former ones. */
function Tried({ saved, next }: { saved: Grid; next: Grid }) {
  const x = (n: number) => (next.offsetX + n * next.cellPx - saved.offsetX) / saved.cellPx, y = (n: number) => (next.offsetY + n * next.cellPx - saved.offsetY) / saved.cellPx;
  const across = Array.from({ length: next.cols + 1 }, (_, i) => `M${x(i)} ${y(0)}V${y(next.rows)}`), down = Array.from({ length: next.rows + 1 }, (_, i) => `M${x(0)} ${y(i)}H${x(next.cols)}`);
  return <svg className="gm-map-lines prep-tried" data-part="tried" viewBox={'0 0 ' + saved.cols + ' ' + saved.rows} preserveAspectRatio="none" aria-hidden="true"><path d={across.join('') + down.join('')} vectorEffect="non-scaling-stroke" /></svg>;
}

/** The picture under the scene and the cells on it. Everything about the cells is tried on first: the map moves once, by «Готово». */
export function useGrid({ scene, view, queue, on, shown, closed, say }: ToolPart, { stage }: { stage: RefObject<StageHandle | null> }): PrepTool {
  const saved = view.grid ?? defaultGrid, pictured = !!view.picture;
  const [source, setSource] = useState<MapSource>(), [failure, fail] = useState(''), [attempt, again] = useState(0);
  const [print, tryOn] = useState<Print>(), [fitting, fit] = useState(false), [corner, leaveAt] = useState<{ x: number; y: number }>(), [looking, look] = useState(false);
  const [note, setNote] = useState(() => arrived.get(scene)), [asked, ask] = useState<MapAsk>(), search = useRef<AbortController>(undefined), opacity = useRef(defaultGrid.opacity);
  useEffect(() => { arrived.delete(scene); }, [scene]);

  const { boards } = useBoards(view, !queue.size, on), pictures = usePictures(useMemo(() => [...boards?.values() ?? []].flatMap(({ image }) => image ? [image.key] : []), [boards]));
  const maps = mapsOf(scenesOf(view).filter(({ id }) => id !== scene), boards, pictures);

  // The size of the picture is asked for once for every map, not after every edit of its grid.
  const known = source && source.picture === view.picture ? source : undefined;
  useEffect(() => {
    if (!on || !pictured || known) return;
    const stop = new AbortController();
    let retry: ReturnType<typeof setTimeout> | undefined;
    currentMap(stop.signal).then(map => { fail(''); setSource(map); }, reason => {
      if (stop.signal.aborted) return;
      fail(reason instanceof MapReadError ? reason.message : msg('Не удалось прочитать карту. Пробуем ещё раз…'));
      retry = setTimeout(() => again(n => n + 1), 3000);
    });
    return () => { clearTimeout(retry); stop.abort(); };
  }, [on, view.locationId, view.picture, attempt]);

  const now = print ?? printOf(saved), result = known && scaleGrid({ ...known, initial: saved }, { cellPx: now.cellPx, offsetX: now.offsetX, offsetY: now.offsetY, color: saved.color, opacity: saved.opacity, thickness: saved.thickness }, now.feet);
  const blocked = result && !result.grid ? alignmentError(result, now.feet) : undefined, changed = !!print && !samePrint(print, printOf(saved));
  function reset() {
    search.current?.abort();
    look(false);
    tryOn(undefined);
    fit(false);
    leaveAt(undefined);
  }
  const pending = useRef(false);
  pending.current = changed;
  useEffect(() => {
    if (on) return;
    if (pending.current) say(msg('Сетка осталась прежней: вы не нажали «Готово».'));
    reset();
    file.cancel();
  }, [on]);
  // How the lines look has nothing to do with where they are going to lie.
  useEffect(reset, [view.locationId, view.picture, saved.cellPx, saved.offsetX, saved.offsetY, saved.printedFeet]);
  useEffect(() => () => search.current?.abort(), []);

  const latest = useRef(view);
  latest.current = view;
  /** make is asked again with trim when the table finds something beyond the new edge, or across the cells of another scale. next: the grid of the same picture. */
  function send(make: (trim: Trim, refused: Step['refused']) => Step, next?: Grid) {
    queue.push(make({}, reason => {
      if (reason !== 'edge') return false;
      const uneven = next && unevenOf(latest.current, next), go = () => queue.push(make({ trim: true }, undefined));
      ask(uneven ? { kind: 'scale', uneven, go } : { kind: 'edge', go });
      return true;
    }));
  }
  function apply() {
    if (closed) return say(closed);
    if (changed && known && result?.grid) {
      const { grid } = result, { id } = known;
      send((trim, refused) => gridStep(scene, id, grid, trim, refused), grid);
      setNote(undefined);
    }
    reset();
  }
  /** Another picture: what lies on the former one goes with it, and the GM hears it before. */
  function replace(next: 'file' | 'scene', go: () => void) {
    if (closed) return say(closed);
    const lost = mapLoss(view, next), change = () => { setNote(undefined); go(); };
    if (lost.length) ask({ kind: 'loss', lost, shown, go: change });
    else change();
  }
  const file = useMapFile(({ asset, grid, note }: NewMap) => {
    const lay = () => { send((trim, refused) => gridStep(scene, asset, grid, trim, refused)); setNote(note); };
    // The same file once more is the same map: its walls and its grid stay.
    if (known?.id === asset) say(msg('Это та же карта, она уже здесь.'));
    else replace('file', lay);
  });
  async function detect() {
    if (!known) return;
    search.current?.abort();
    const { signal } = search.current = new AbortController();
    look(true);
    try {
      const { grid, note } = await gridFor({ ...known, initial: undefined }, signal, saved);
      if (signal.aborted) return;
      const print = printOf(grid);
      tryOn({ ...print, found: { note, feet: print.feet } });
    } catch (reason) { if (!signal.aborted) say(reason instanceof MapReadError ? reason.message : msg('Не удалось подобрать сетку.')); }
    if (!signal.aborted) look(false);
  }

  // The words about the scale are true until another one is chosen. Those about the cells on trial go when the trial does.
  const said = print?.found ? print.found.feet === now.feet ? print.found.note : undefined : !saved.printedFeet || saved.printedFeet === now.feet ? note : undefined;
  const size = result?.grid ?? saved, large = file.large, question: MapAsk | undefined = large ? { kind: 'large', name: large.name, go: file.proceed } : asked;
  const locked = !pictured ? view.map ? msg('У этой карты сетку менять нельзя. Загрузите картинку ещё раз.') : msg('Поле без карты: клетка пять футов.')
    : !known ? failure ? msg('Сетка недоступна: карта не прочиталась.') : msg('Читаем карту…') : known.uvtt ? msg('Сетка из файла карты') : undefined;
  const limits = { cell: [4, maxCellPx], shift: [-maxCellPx, maxCellPx] } satisfies Record<string, [number, number]>;
  return {
    buttons: [{ id: 'grid', sign: 'grid', name: msg('Карта и сетка'), hotkey: 'M' }], at: 'grid',
    panel: <GridPanel className="prep-side" data-part="grid-panel" maps={[{ id: bare, name: msg('Без карты') }, ...maps]} map={pictured || view.map ? undefined : bare}
      onMap={id => { if (id !== bare) replace('scene', () => send((trim, refused) => takeStep(scene, id, trim, refused))); else if (pictured || view.map) replace('file', () => send((trim, refused) => bareStep(scene, trim, refused))); }}
      onFile={file.choose} accept={mapFiles} busy={file.busy ?? (looking && known ? { name: known.name, state: msg('Ищем клетки…'), onCancel() { search.current?.abort(); look(false); } } : undefined)}
      warning={[file.failure, failure, said].filter(Boolean).join(' ') || undefined}
      cell={now.cellPx} x={now.offsetX} y={now.offsetY} limits={limits} imported={locked}
      onGrid={({ cell = now.cellPx, x = now.offsetX, y = now.offsetY }) => tryOn({ ...now, cellPx: cell, offsetX: begins(x, cell), offsetY: begins(y, cell) })}
      feet={known && !known.uvtt ? { value: now.feet, options: scales, onChange: feet => tryOn({ ...now, feet }) } : undefined}
      lines={known ? { shown: saved.opacity > 0, opacity: saved.opacity, thickness: saved.thickness, color: { value: saved.color, options: lineColors }, onChange({ shown, ...style }) {
        if (closed) return say(closed);
        if (saved.opacity) opacity.current = saved.opacity;
        queue.push(lookStep(scene, known.id, { ...style, ...(shown !== undefined && { opacity: shown ? opacity.current : 0 }) }));
      } } : undefined}
      fitting={fitting} onFitting={next => { if (next) fit(true); else apply(); }} onAuto={() => void detect()}
      size={msg`${size.cols} × ${size.rows} клеток, ${size.cols * feetPerCell} × ${size.rows * feetPerCell} фт`}
      draft={changed || fitting ? { ...(blocked && { blocked }), onApply: apply, onReset: reset } : undefined} />,
    over: changed && result?.grid && <Tried saved={saved} next={result.grid} />,
    front: <>
      {fitting && known && <Fit stage={stage} saved={saved} print={now} source={known} corner={corner} onFit={(next, at) => { tryOn({ ...now, ...next }); leaveAt(at); }} />}
      {question && <MapQuestion asked={question} onClose={() => { ask(undefined); if (large) file.cancel(); }} />}
    </>,
    stop() {
      if (!changed && !fitting && !looking) return false;
      reset();
      return true;
    },
    key(key) {
      if (key !== 'Enter' || !(changed || fitting) || blocked) return false;
      apply();
      return true;
    },
  };
}
