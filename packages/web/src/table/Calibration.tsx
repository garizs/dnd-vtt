import { msg } from './i18n.ts';
import { useEffect, useState, type PointerEvent } from 'react';
import { Check, Grid2X2, RotateCcw, TriangleAlert, ZoomIn, ZoomOut } from 'lucide-react';
import type { GridGuess } from '@vtt/shared/grid/detect.ts';
import { fitGrid, measureSquare, suggestAlignment, type Alignment } from '@vtt/shared/table/calibration.ts';
import { defaultGrid, maxAxis, type Grid } from '@vtt/shared/table/protocol.ts';
import { Modal } from './Editor.tsx';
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
  divisor: msg('Линии не найдены. Проверьте размер клетки.'),
  none: msg('Разметьте участок или задайте размер клетки.'),
};

export function Calibration({ source, disabled, error, notice, close, save }: Props) {
  const { initial, uvtt, width, height } = source;
  const guess = useDetection(source);
  const pending = !initial && guess === undefined;
  const automatic = suggestAlignment(source, guess ?? undefined);
  const [draft, edit] = useState<ReturnType<typeof fields>>();
  const values = draft ?? fields(initial ?? automatic);
  const [style, setStyle] = useState(initial ?? defaultGrid);
  const [hidden, hide] = useState(style.opacity === 0);
  const opacity = style.opacity || defaultGrid.opacity;
  const grid = pending ? null : fitGrid(source, {
    color: style.color, thickness: style.thickness, opacity: hidden ? 0 : opacity,
    cellPx: Number(values.cellPx || NaN), offsetX: Number(values.offsetX || NaN), offsetY: Number(values.offsetY || NaN),
  });
  const status = pending ? msg('Ищем линии…') : draft ? msg('Ручная настройка')
    : uvtt ? msg('Сетка из Universal VTT') : initial ? msg('Сохранённая сетка') : captions[automatic.method];
  const warnings = [...source.warnings ?? []];
  if (!draft && !initial && guess?.method === 'filename') warnings.push(...guess.notes);
  if (!draft && !initial && guess === null) warnings.push(msg('Анализ изображения недоступен. Проверьте сетку вручную.'));
  const trimmed = grid && (grid.offsetX > 0.5 || grid.offsetY > 0.5 ||
    width - grid.cols * grid.cellPx - grid.offsetX > 0.5 || height - grid.rows * grid.cellPx - grid.offsetY > 0.5);

  function field(key: keyof Alignment, id: string, label: string) {
    const min = key === 'cellPx' ? 1 : 0;
    return <label>{label}
      <input type="number" min={min} max={32768} step="any" value={pending ? '' : values[key]} placeholder="—"
        data-testid={'calibration-' + id} readOnly={uvtt} disabled={pending}
        aria-invalid={!pending && (!values[key] || Number(values[key]) < min || Number(values[key]) > 32768)}
        onChange={event => edit({ ...values, [key]: event.target.value })} />
    </label>;
  }

  return <Modal title={msg("Сетка карты")} close={close}>
    <div className="calibration" data-testid="calibration" aria-busy={pending}>
      <Preview source={source} grid={grid} locked={pending || !!uvtt} change={alignment => edit(fields(alignment))} />
      <section className="calibration-settings">
        <div className="calibration-result" role="status">
          <div><Grid2X2 /><strong>{grid ? msg`Поле ${grid.cols} × ${grid.rows}` : msg('Игровое поле')}</strong></div>
          <small>{status}</small>
        </div>
        <div className="calibration-fields">
          {field('cellPx', 'cell', msg('Клетка, px'))}
          {field('offsetX', 'x', msg('Сдвиг X, px'))}
          {field('offsetY', 'y', msg('Сдвиг Y, px'))}
        </div>
        {!grid && !pending && <small role="alert">{msg('Проверьте размер и сдвиг. На каждой стороне должно поместиться от 1 до ')}{maxAxis}{msg(' полных клеток.')}</small>}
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
          <span>{msg('Толщина линий ')}<output>{style.thickness.toLocaleString('ru')} px</output></span>
          <input type="range" min={0.5} max={5} step={0.5} value={style.thickness} disabled={hidden}
            onChange={e => setStyle({ ...style, thickness: Number(e.target.value) })} />
        </label>
        {warnings.map((message, i) => <small key={i} className="calibration-warning"><TriangleAlert />{message}</small>)}
        <div className="calibration-submit">
          {notice && <small>{notice}</small>}
          {error && <small role="alert">{error}</small>}
          <div className="calibration-actions">
            <button type="button" title={msg("Вернуть исходную сетку")} aria-label={msg("Вернуть исходную сетку")} disabled={pending}
              onClick={() => { edit(undefined); setStyle(initial ?? defaultGrid); hide(initial?.opacity === 0); }}><RotateCcw /></button>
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

function Preview({ source, grid, locked, change }: {
  source: CalibrationSource;
  grid: Grid | null;
  locked: boolean;
  change: (alignment: Alignment) => void;
}) {
  const { width, height, preview, name } = source;
  const [cells, setCells] = useState<1 | 3>(3);
  const [zoom, setZoom] = useState(1);
  const [start, setStart] = useState<{ x: number; y: number }>();
  const [square, setSquare] = useState<ReturnType<typeof measureSquare>>(null);
  function point(e: PointerEvent<SVGSVGElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    return { x: (e.clientX - rect.left) * width / rect.width, y: (e.clientY - rect.top) * height / rect.height };
  }
  function measure(e: PointerEvent<SVGSVGElement>) {
    if (!start || !e.currentTarget.hasPointerCapture(e.pointerId)) return null;
    const end = point(e);
    // A slight shift while clicking or tapping should not replace the grid.
    if (Math.hypot(start.x - end.x, start.y - end.y) * e.currentTarget.clientWidth / width < 3) return null;
    return measureSquare(source, start, end, cells);
  }

  return <section className="calibration-map">
    <div className="calibration-file">
      <span title={name}>{name}</span><small>{width} × {height} px</small>
      <button type="button" className="icon" aria-label={msg("Уменьшить карту")} disabled={zoom === 1}
        onClick={() => setZoom(zoom / 2)}><ZoomOut /></button>
      <button type="button" className="icon" aria-label={msg("Увеличить карту")} disabled={zoom === 8}
        onClick={() => setZoom(zoom * 2)}><ZoomIn /></button>
    </div>
    <div className="calibration-stage">
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" data-testid="calibration-preview"
        style={{ width: `min(${100 * zoom}cqw, ${100 * zoom * width / height}cqh)`, aspectRatio: width / height }}
        aria-label={msg("Предпросмотр сетки")} className={locked ? '' : 'measurable'}
        onPointerDown={e => {
          if (locked || !e.isPrimary || e.button !== 0) return;
          e.currentTarget.setPointerCapture(e.pointerId);
          setStart(point(e));
        }}
        onPointerMove={e => { if (start) setSquare(measure(e)); }}
        onPointerUp={e => {
          const result = measure(e);
          if (result && !locked) change(result.alignment);
        }}
        onLostPointerCapture={() => { setStart(undefined); setSquare(null); }}>
        <image href={preview} width={width} height={height} preserveAspectRatio="none" />
        {grid && !square && <>
          <path fill="#0009" fillRule="evenodd"
            d={`M0 0H${width}V${height}H0Z M${grid.offsetX} ${grid.offsetY}h${grid.cols * grid.cellPx}v${grid.rows * grid.cellPx}h${-grid.cols * grid.cellPx}Z`} />
          <path stroke={grid.color} strokeWidth={grid.thickness} opacity={grid.opacity} vectorEffect="non-scaling-stroke" d={lines(grid)} />
        </>}
        {square && <g>
          <rect x={square.x} y={square.y} width={square.side} height={square.side} fill="#f0c57c40" />
          <path stroke="#ffdc8d" strokeWidth={2} vectorEffect="non-scaling-stroke"
            d={lines({ cols: cells, rows: cells, offsetX: square.x, offsetY: square.y, cellPx: square.side / cells })} />
        </g>}
      </svg>
    </div>
    {!source.uvtt && <div className="calibration-mark">
      {([1, 3] as const).map(n => <button type="button" key={n} disabled={locked}
        aria-pressed={n === cells} onClick={() => setCells(n)}>{n} × {n}</button>)}
      <small>{msg('Протяните диагональ ')}{cells === 1 ? msg('одной клетки') : msg('квадрата 3 × 3')}{msg(' на карте.')}</small>
    </div>}
  </section>;
}
