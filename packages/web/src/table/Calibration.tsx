import { msg } from './i18n.ts';
import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { Check, Grid2X2, Maximize, MoveDownRight, MoveUpLeft, RotateCcw, TriangleAlert, ZoomIn, ZoomOut } from 'lucide-react';
import type { GridGuess } from '../../../shared/src/grid/detect.ts';
import { adjustAlignment, measureSquare, printedStep, scaleGrid, suggestAlignment, suggestedFeet, type Alignment } from '../../../shared/src/table/calibration.ts';
import { feetPerCell } from '../../../shared/src/table/distance.ts';
import { defaultGrid, maxAxis, maxCellPx, type Grid } from '../../../shared/src/table/protocol.ts';
import { Modal } from './Modal.tsx';
import './calibration.css';

export type CalibrationSource = {
  name: string;
  width: number;
  height: number;
  preview: string;
  initial?: Grid;
  warnings?: string[];
  uvtt?: boolean;
};

type Props = {
  source: CalibrationSource;
  disabled: boolean;
  error?: string;
  notice?: string;
  close: () => void;
  save: (grid: Grid) => void;
};

function useDetection({ name, width, height, preview, initial }: CalibrationSource) {
  const [guess, setGuess] = useState<GridGuess | null>();
  useEffect(() => {
    if (initial) return;
    const controller = new AbortController();
    const { signal } = controller;
    let worker: Worker | undefined;
    function finish(value: GridGuess | null) {
      worker?.terminate();
      if (!signal.aborted) setGuess(value);
    }
    async function detect() {
      const blob = await (await fetch(preview, { signal })).blob();
      if (signal.aborted) return;
      worker = new Worker(new URL('../grid-worker.ts', import.meta.url), { type: 'module' });
      worker.onmessage = ({ data }) => finish(data.ok ? data.guess : null);
      worker.onerror = () => finish(null);
      worker.postMessage({ id: 1, file: new File([blob], name, { type: blob.type }), original: { width, height } });
    }
    setGuess(undefined);
    void detect().catch(() => finish(null));
    return () => { controller.abort(); worker?.terminate(); };
  }, [name, width, height, preview, initial]);
  return guess;
}

function fields({ cellPx, offsetX, offsetY }: Alignment) {
  return { cellPx: String(cellPx), offsetX: String(offsetX), offsetY: String(offsetY) };
}

const captions = {
  filename: msg('Размер из имени файла'),
  image: msg('Сетка найдена на изображении'),
  divisor: msg('Шаг приблизительный. Измерьте по пересечениям 1 × 1 или 3 × 3 клетки.'),
  none: msg('Измерьте по пересечениям 1 × 1 или 3 × 3 клетки либо введите шаг.'),
};

// Printed scale presets from docs/terrain.md. The game step stays fixed at
// 5 ft (PHB 2014 p. 192), irrespective of scale or grid visibility.
const presets = [5, 10, 15, 20];
const number = new Intl.NumberFormat('ru', { maximumFractionDigits: 3 });

function Scale({ value, choose, pending, locked, cellPx }: {
  value: number | string; choose: (value: number | string) => void;
  pending: boolean; locked: boolean; cellPx?: number;
}) {
  const ratio = Number(value) / feetPerCell;
  const custom = typeof value === 'string';
  return <div className="calibration-scale">
    {!locked && <>
      <span>{msg('Сторона печатной клетки, фт')}</span>
      <div className="calibration-presets" role="group" aria-label={msg("Сторона печатной клетки, фт")}>
        {presets.map(feet => <button type="button" key={feet} disabled={pending} data-testid={'calibration-scale-' + feet}
          aria-pressed={!pending && value === feet} onClick={() => choose(feet)}>{feet}</button>)}
        <button type="button" disabled={pending} data-testid="calibration-scale-custom" aria-pressed={custom}
          onClick={() => choose(String(value))}>{msg('Своя')}</button>
      </div>
      {custom && <label>{msg('Сторона, фт')}
        <input data-testid="calibration-feet" type="number" min={0} step="any" inputMode="decimal" autoFocus
          value={value} aria-invalid={!Number.isFinite(ratio) || ratio <= 0}
          onChange={event => choose(event.target.value)} />
      </label>}
    </>}
    {cellPx != null && <small data-testid="calibration-step">
      {ratio > 1 && Number.isInteger(ratio) ? msg`${ratio} × ${ratio} по ${feetPerCell} фт` : msg`Игровой шаг ${feetPerCell} фт`}
      {' · '}{number.format(cellPx)}{msg(' пкс')}
    </small>}
  </div>;
}

function alignmentError(result: ReturnType<typeof scaleGrid>, feet: number) {
  if (!Number.isFinite(feet) || feet <= 0) return msg('Введите длину стороны больше нуля.');
  if (result.cellPx > 0 && result.cellPx < 1) return msg('На игровую клетку приходится меньше пикселя. Проверьте масштаб.');
  const { cols, rows } = result;
  if (Number.isFinite(cols) && Number.isFinite(rows) && cols > 0 && rows > 0 && (cols > maxAxis || rows > maxAxis)) {
    return msg`Поле ${cols} × ${rows} превышает предел ${maxAxis} × ${maxAxis}. Уменьшите игровую область сдвигом начала сетки или измените масштаб.`;
  }
  return msg('Проверьте шаг и сдвиг. На каждой стороне должна поместиться хотя бы одна игровая клетка.');
}

export function Calibration({ source, disabled, error, notice, close, save }: Props) {
  const { initial, uvtt, width, height } = source;
  const guess = useDetection(source);
  const pending = !initial && guess === undefined;
  const automatic = suggestAlignment(source, guess ?? undefined);
  const [draft, edit] = useState<ReturnType<typeof fields>>();
  const values = draft ?? fields(initial ? { ...initial, cellPx: printedStep(initial) } : automatic);
  const [choice, choose] = useState<number | string>();
  const proposed = suggestedFeet(initial, automatic.method);
  const scale = choice ?? (presets.includes(proposed) ? proposed : String(proposed));
  const [style, setStyle] = useState(initial ?? defaultGrid);
  const [hidden, hide] = useState(style.opacity === 0);
  const opacity = style.opacity || defaultGrid.opacity;
  const print = {
    cellPx: Number(values.cellPx || NaN), offsetX: Number(values.offsetX || NaN), offsetY: Number(values.offsetY || NaN),
  };
  const result = scaleGrid(source, {
    ...print, color: style.color, thickness: style.thickness, opacity: hidden ? 0 : opacity,
  }, Number(scale));
  const grid = pending ? null : result.grid;
  const status = pending ? msg('Ищем линии…') : draft ? msg('Ручная настройка')
    : uvtt ? msg('Сетка из Universal VTT') : initial ? msg('Сохранённая сетка') : captions[automatic.method];
  const warnings = [...source.warnings ?? []];
  if (!draft && !initial && guess) warnings.push(...guess.notes);
  if (!draft && !initial && guess === null) warnings.push(msg('Анализ изображения недоступен. Проверьте сетку вручную.'));
  if (initial && grid && (grid.cellPx !== initial.cellPx || grid.offsetX !== initial.offsetX || grid.offsetY !== initial.offsetY)) {
    warnings.push(msg('Сетка сместится относительно фигур. Проверьте расстановку. Если есть туман, он снова закроет поле.'));
  }
  const trimmed = grid && (grid.offsetX > 0.5 || grid.offsetY > 0.5 ||
    width - grid.cols * grid.cellPx - grid.offsetX > 0.5 || height - grid.rows * grid.cellPx - grid.offsetY > 0.5);

  function field(key: keyof Alignment, id: string, label: string) {
    const min = key === 'cellPx' ? 1 : 0;
    return <label>{label}
      <input type="number" min={min} max={maxCellPx} step="any" value={pending ? '' : values[key]} placeholder="—"
        data-testid={'calibration-' + id} readOnly={uvtt} disabled={pending}
        aria-invalid={!pending && (!values[key] || Number(values[key]) < min || Number(values[key]) > maxCellPx)}
        onChange={event => edit({ ...values, [key]: event.target.value })} />
    </label>;
  }

  return <Modal title={msg("Сетка карты")} close={close}>
    <div className="calibration" data-testid="calibration" aria-busy={pending}>
      <Preview source={source} grid={grid} print={print} locked={pending || !!uvtt} change={alignment => edit(fields(alignment))} />
      <section className="calibration-settings">
        <div className="calibration-result" role="status">
          <div><Grid2X2 /><strong>{grid ? msg`Поле ${grid.cols} × ${grid.rows}` : msg('Игровое поле')}</strong></div>
          <small>{status}</small>
        </div>
        <div className="calibration-fields">
          {field('cellPx', 'cell', msg('Шаг, пкс'))}
          {field('offsetX', 'x', msg('Сдвиг X, пкс'))}
          {field('offsetY', 'y', msg('Сдвиг Y, пкс'))}
        </div>
        <Scale value={scale} choose={choose} pending={pending} locked={!!uvtt} cellPx={grid?.cellPx} />
        {!grid && !pending && <small role="alert" data-testid="calibration-invalid">{alignmentError(result, Number(scale))}</small>}
        {trimmed && <small>{msg('Затемнённые края останутся за пределами игрового поля.')}</small>}
        <div className="calibration-look">
          <label className="check"><input type="checkbox" checked={!hidden} onChange={e => hide(!e.target.checked)}
            data-testid="calibration-visible" />{msg('Показывать сетку')}</label>
          <input aria-label={msg("Цвет линий")} type="color" value={style.color} disabled={hidden}
            onChange={e => setStyle({ ...style, color: e.target.value })} />
        </div>
        <label className="calibration-slider">
          <span>{msg('Непрозрачность ')}<output>{Math.round(opacity * 100)} %</output></span>
          <input type="range" min={1} max={100} value={Math.round(opacity * 100)} disabled={hidden}
            onChange={e => setStyle({ ...style, opacity: Number(e.target.value) / 100 })} />
        </label>
        <label className="calibration-slider">
          <span>{msg('Толщина линий ')}<output>{style.thickness.toLocaleString('ru')}{msg(' пкс')}</output></span>
          <input type="range" min={0.5} max={5} step={0.5} value={style.thickness} disabled={hidden}
            onChange={e => setStyle({ ...style, thickness: Number(e.target.value) })} />
        </label>
        {warnings.map((message, i) => <small key={i} className="calibration-warning"><TriangleAlert />{message}</small>)}
        <div className="calibration-submit">
          {notice && <small>{notice}</small>}
          {error && <small role="alert">{error}</small>}
          <div className="calibration-actions">
            <button type="button" title={msg("Вернуть исходную сетку")} aria-label={msg("Вернуть исходную сетку")} disabled={pending}
              onClick={() => { edit(undefined); choose(undefined); setStyle(initial ?? defaultGrid); hide(initial?.opacity === 0); }}><RotateCcw /></button>
            <button type="button" className="primary" data-testid="calibration-save" disabled={!grid || disabled}
              onClick={() => grid && save(grid)}><Check />{msg('Принять сетку')}</button>
          </div>
        </div>
      </section>
    </div>
  </Modal>;
}

function lines({ offsetX: x, offsetY: y, cols, rows, cellPx }: Alignment & Pick<Grid, 'cols' | 'rows'>) {
  let path = '';
  for (let i = 0; i <= cols; i++) path += `M${x + i * cellPx} ${y}v${rows * cellPx}`;
  for (let i = 0; i <= rows; i++) path += `M${x} ${y + i * cellPx}h${cols * cellPx}`;
  return path;
}

type Tool = 1 | 3 | 'shift' | 'stretch';
const instructions = {
  1: msg('Протяните диагональ одной печатной клетки.'),
  3: msg('Протяните диагональ квадрата 3 × 3 печатных клеток.'),
  shift: msg('Совместите золотые линии с печатными. Если фигуры попадают на перекрёстки, сдвиньте сетку на полклетки.'),
  stretch: msg('Потяните дальнюю линию к печатной. Начало сетки останется на месте.'),
};

function Preview({ source, grid, print, locked, change }: {
  source: CalibrationSource;
  grid: Grid | null;
  print: Alignment;
  locked: boolean;
  change: (alignment: Alignment) => void;
}) {
  const { width, height, preview, name } = source;
  const [tool, setTool] = useState<Tool>(3);
  const stage = useRef<HTMLDivElement>(null);
  const [camera, setCamera] = useState({ zoom: 1, x: 0.5, y: 0.5 });
  const { zoom } = camera;
  const [start, setStart] = useState<{ x: number; y: number }>();
  const [square, setSquare] = useState<ReturnType<typeof measureSquare>>(null);
  const [adjusted, setAdjusted] = useState<Alignment>();
  const validPrint = print.cellPx >= 1 && print.cellPx <= maxCellPx
    && print.offsetX >= 0 && print.offsetX < width && print.offsetY >= 0 && print.offsetY < height;
  const movable = !locked && (typeof tool === 'number' || validPrint);

  useLayoutEffect(() => {
    const box = stage.current!;
    box.scrollLeft = camera.x * box.scrollWidth - box.clientWidth / 2;
    box.scrollTop = camera.y * box.scrollHeight - box.clientHeight / 2;
  }, [camera]);

  function zoomTo(next: number) {
    const box = stage.current!;
    setCamera({ zoom: next, x: (box.scrollLeft + box.clientWidth / 2) / box.scrollWidth,
      y: (box.scrollTop + box.clientHeight / 2) / box.scrollHeight });
  }

  function point(e: PointerEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: (e.clientX - rect.left) * width / rect.width, y: (e.clientY - rect.top) * height / rect.height };
  }
  function drag(e: PointerEvent<SVGSVGElement>, commit: boolean) {
    if (!start || !movable || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const end = point(e);
    // A slight shift while clicking or tapping should not replace the grid.
    if (Math.hypot(start.x - end.x, start.y - end.y) * e.currentTarget.clientWidth / width < 3) {
      setAdjusted(undefined);
      setSquare(null);
      return;
    }
    if (typeof tool === 'number') {
      const measured = measureSquare(source, start, end, tool);
      if (commit && measured) change(measured.alignment);
      else setSquare(measured);
    } else {
      const next = adjustAlignment(print, tool, start, end);
      if (commit) change(next);
      else setAdjusted(next);
    }
  }

  // Show temporary printed guides only while aligning. They never replace
  // the saved visibility or color of the five-foot game grid.
  const guide = (movable && typeof tool !== 'number') ? adjusted ?? print : null;
  const guideCols = guide ? Math.ceil((width - guide.offsetX) / guide.cellPx) : 0;
  const guideRows = guide ? Math.ceil((height - guide.offsetY) / guide.cellPx) : 0;

  return <section className="calibration-map">
    <div className="calibration-file">
      <span title={name}>{name}</span><small>{width} × {height}{msg(' пкс')}</small>
      <button type="button" className="icon" data-testid="calibration-overview" disabled={zoom === 1}
        title={msg('Вся карта')} aria-label={msg('Вся карта')} onClick={() => zoomTo(1)}><Maximize /></button>
      <button type="button" className="icon" data-testid="calibration-near"
        title={msg('Ближний край')} aria-label={msg('Ближний край')}
        onClick={() => setCamera({ zoom: Math.max(4, zoom), x: 0, y: 0 })}><MoveUpLeft /></button>
      <button type="button" className="calibration-far" data-testid="calibration-far"
        onClick={() => setCamera({ zoom: Math.max(4, zoom), x: 1, y: 1 })}><MoveDownRight />{msg('Дальний край')}</button>
      <button type="button" className="icon" aria-label={msg("Уменьшить карту")} disabled={zoom === 1}
        onClick={() => zoomTo(zoom / 2)}><ZoomOut /></button>
      <button type="button" className="icon" aria-label={msg("Увеличить карту")} disabled={zoom === 8}
        onClick={() => zoomTo(zoom * 2)}><ZoomIn /></button>
    </div>
    <div className="calibration-stage" ref={stage} data-testid="calibration-stage">
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" data-testid="calibration-preview"
        style={{ width: `min(${100 * zoom}cqw, ${100 * zoom * width / height}cqh)`, aspectRatio: width / height }}
        aria-label={msg("Предпросмотр сетки")} className={movable ? 'measurable' : ''} data-tool={tool}
        onPointerDown={e => {
          if (!movable || !e.isPrimary || e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setStart(point(e));
        }}
        onPointerMove={e => drag(e, false)}
        onPointerUp={e => drag(e, true)}
        onLostPointerCapture={() => { setStart(undefined); setSquare(null); setAdjusted(undefined); }}>
        <image href={preview} width={width} height={height} preserveAspectRatio="none" />
        {grid && !square && <>
          <path fill="#0009" fillRule="evenodd"
            d={`M0 0H${width}V${height}H0Z M${grid.offsetX} ${grid.offsetY}h${grid.cols * grid.cellPx}v${grid.rows * grid.cellPx}h${-grid.cols * grid.cellPx}Z`} />
          <path data-testid="calibration-lines" stroke={grid.color} strokeWidth={grid.thickness}
            opacity={grid.opacity} vectorEffect="non-scaling-stroke" d={lines(grid)} />
        </>}
        {guide && guideCols > 0 && guideRows > 0 && guideCols + guideRows <= 8 * maxAxis &&
          <path className="calibration-guide" stroke="#ffcd72" strokeWidth={1.5} strokeDasharray="6 3" vectorEffect="non-scaling-stroke"
            d={lines({ ...guide, cols: guideCols, rows: guideRows })} />}
        {square && typeof tool === 'number' && <g>
          <rect x={square.x} y={square.y} width={square.side} height={square.side} fill="#f0c57c40" />
          <path stroke="#ffdc8d" strokeWidth={2} vectorEffect="non-scaling-stroke"
            d={lines({ cols: tool, rows: tool, offsetX: square.x, offsetY: square.y, cellPx: square.side / tool })} />
        </g>}
      </svg>
    </div>
    {!source.uvtt && <div className="calibration-mark">
      {([1, 3, 'shift', 'stretch'] as const).map(mode => <button type="button" key={mode} data-testid={'calibration-tool-' + mode}
        disabled={locked || (typeof mode !== 'number' && !validPrint)} aria-pressed={mode === tool} onClick={() => setTool(mode)}>
        {mode === 'shift' ? msg('Сдвинуть') : mode === 'stretch' ? msg('Натянуть') : <>{mode} × {mode}</>}
      </button>)}
      <small>{instructions[tool]}</small>
    </div>}
  </section>;
}
