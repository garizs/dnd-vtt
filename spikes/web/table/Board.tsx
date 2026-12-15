import { memo, useEffect, useLayoutEffect, useRef, type PointerEvent, type DragEvent } from 'react';
import { CircleSlash2, EyeOff } from 'lucide-react';
import { cols, rows, coord, type Token, type View, type Cell } from '../../src/table/protocol.ts';
import type { MovePlan } from '../../src/table/movement.ts';
import { paint } from './landscape.ts';
import { mode } from './connection.ts';
import { areaCells } from '../../src/table/areas.ts';
import { AimArea, AreaLayer, type AreaPlacement } from './Areas.tsx';

// Reuse the generated artwork across the board, TV preview and returns from a pause.
let background: HTMLCanvasElement | undefined;
const Landscape = memo(function Landscape() {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const target = canvas.current!;
    if (!background) {
      background = document.createElement('canvas');
      background.width = target.width;
      background.height = target.height;
      paint(background);
    }
    target.getContext('2d')!.drawImage(background, 0, 0);
  }, []);
  return <canvas ref={canvas} width="1600" height="900" />;
});

export function Avatar({ token, images }: { token: Token; images: Map<string, string> }) {
  const number = token.kind === 'mob' && / (\d{1,3})$/.exec(token.name)?.[1];
  return <span className={'avatar ' + token.kind + (token.defeated ? ' defeated' : '')} style={{ color: token.color, borderColor: token.color }}>
    {token.portrait ? <img alt="" src={images.get(token.portrait)} /> : token.name[0]?.toUpperCase()}
    {number && <span className="badge">{number}</span>}
    {token.defeated && <CircleSlash2 aria-label="Повержен" className="defeated-mark" />}
    {token.hidden && <EyeOff className="eye" />}
  </span>;
}

type Props = {
  view: View;
  images: Map<string, string>;
  selected?: string;
  at?: Cell;
  select?: (id: string) => void;
  target?: (cell: Cell, dragged?: string) => void;
  zoom?: boolean;
  plan?: MovePlan;
  drop?: (file: File, dest: Cell) => void;
  placement?: AreaPlacement;
};
function position(p: Cell) {
  return { left: p.x * 100 / cols + '%', top: p.y * 100 / rows + '%' };
}
export function Board({ view, images, selected, at, select, target, zoom, drop, plan, placement }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const start = useRef<Cell | null>(null);
  const self = view.tokens.find(t => t.id === view.self);
  // The phone gives up some board height to show the active hero's controls.
  const myTurn = view.turn === view.self;
  useEffect(() => {
    const board = ref.current;
    if (!zoom || !board || !self) return;
    const scroller = board.parentElement!;
    scroller.scrollTo({
      left: (self.x+.5)*board.clientWidth/cols - scroller.clientWidth/2,
      top: (self.y+.5)*board.clientHeight/rows - scroller.clientHeight/2,
    });
  }, [zoom, self?.x, self?.y, myTurn]);
  const points = plan?.path?.cells.map(p => (p.x*100+50)+','+(p.y*100+50)).join(' ');
  const occupied = new Set(view.tokens.map(coord));
  const template = placement ? placement.preview : view.area;
  const cells = placement?.cells ?? (template ? areaCells(template) : []);
  const covered = new Set(cells.map(coord));
  function label(t: Token) {
    const left = occupied.has(coord({ x: t.x - 1, y: t.y }));
    const right = occupied.has(coord({ x: t.x + 1, y: t.y }));
    return {
      left: left || t.x === 0 ? 0 : undefined,
      right: right || t.x === cols - 1 ? 0 : undefined,
    };
  }
  function cell(e: PointerEvent | DragEvent): Cell | undefined {
    const rect = ref.current!.getBoundingClientRect();
    const x = Math.floor((e.clientX - rect.left) * cols / rect.width);
    const y = Math.floor((e.clientY - rect.top) * rows / rect.height);
    if (x >= 0 && y >= 0 && x < cols && y < rows) return { x, y };
  }
  return <div className={'board' + (zoom ? ' enlarged' : '')} ref={ref}
    onDragOver={e => { if (drop) e.preventDefault(); }}
    onDrop={e => {
      e.preventDefault();
      const file = e.dataTransfer.files[0];
      const dest = cell(e);
      if (!placement && file && dest) drop?.(file, dest);
    }}
    onPointerDown={e => { start.current = placement ? null : { x: e.clientX, y: e.clientY }; }}
    onPointerUp={e => {
      if (placement || !start.current || e.button !== 0 || !target) return;
      const dest = cell(e);
      if (!dest) return;
      const id = (e.target as HTMLElement).closest<HTMLElement>('[data-id]')?.dataset.id;
      if (Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) > 7) {
        if (id && mode === 'gm') target(dest, id);
      } else if (id && mode === 'gm') select?.(id);
      else target(dest);
      start.current = null;
    }}>
    {view.map ? <img src={images.get(view.map)} alt="" /> : view.blank ? null : <Landscape />}
    <div className="grid" />
    {plan?.mine && <svg className="path" viewBox={`0 0 ${cols * 100} ${rows * 100}`} aria-hidden="true">
      {Array.from({ length: cols*rows }, (_, i) => {
        const x = i % cols, y = Math.floor(i / cols);
        const path = plan.paths.get(coord({ x, y }));
        const reachable = path && path.cost <= plan.remaining;
        return <rect key={i} x={100*x+2} y={100*y+2} width="96" height="96"
          fill={reachable ? '#42edcc30' : '#07171c62'} stroke={reachable ? '#9af5d9aa' : 'none'} strokeWidth="2" />;
      })}
    </svg>}
    {template && <AreaLayer template={template} cells={cells} draft={!!placement} />}
    {plan?.path && <svg className="path" viewBox={`0 0 ${cols * 100} ${rows * 100}`} aria-hidden="true">
      <g fill={plan.reason ? '#ff977f' : '#ffde8e'} stroke="#192726">
        <polyline fill="none" strokeWidth="14" points={points} />
        <polyline fill="none" stroke={plan.reason ? '#ff977f' : '#ffde8e'} strokeWidth="7"
          strokeDasharray={plan.reason ? '14 8' : undefined}
          points={points} />
        {plan.path.cells.slice(1, -1).map(p => <circle key={coord(p)} cx={p.x*100+50} cy={p.y*100+50} r="10" strokeWidth="4" />)}
      </g>
    </svg>}
    {at && <div className={'spot' + (plan?.reason ? ' denied' : '')} style={position(at)}>
      <span>{plan?.reason ? '×' : coord(at)}</span>
    </div>}
    {view.tokens.map(t => <div key={t.id} data-id={t.id} title={t.name + ' · ' + coord(t)}
      className={['piece', t.id === selected ? 'selected' : '', t.hidden ? 'hidden' : '', t.id === view.turn ? 'active' : '',
        covered.has(coord(t)) ? 'area-hit' : ''].join(' ')}
      style={position(t)}
      onPointerDown={e => { if (mode === 'gm' && !placement) e.currentTarget.setPointerCapture(e.pointerId); }}
      onPointerMove={e => {
        const el = e.currentTarget;
        if (mode !== 'gm' || !start.current || !el.hasPointerCapture(e.pointerId)) return;
        el.style.transform = `translate(${e.clientX-start.current.x}px,${e.clientY-start.current.y}px)`;
      }}
      onLostPointerCapture={e => { e.currentTarget.style.transform = ''; }}>
      <Avatar token={t} images={images} />
      <span className="tag" style={label(t)}>{t.name}</span>
    </div>)}
    {placement && <AimArea {...placement} />}
  </div>;
}
