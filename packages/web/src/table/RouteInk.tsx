import type { CSSProperties } from 'react';
import { Mountain } from 'lucide-react';
import { span } from '@vtt/shared/table/footprint.ts';
import type { MovePlan } from '@vtt/shared/table/movement.ts';
import { coord, defaultGrid, type Cell, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { atHeight } from './relief-draft.ts';
import { signedFeet } from './ReliefInk.tsx';
import { routePortion } from './route-portion.ts';
import './route-preview.css';

type Preview = { plan: MovePlan; actor: Token; view: View };
const point = (p: Cell) => `${p.x * 100},${p.y * 100}`;

/** Render the actual step centres, with a continuous light casing for
 * readability on dark art. Dots are in budget, dashes need another move. */
export function RouteInk({ plan, actor, view, route, points }: Preview & { route: Cell[]; points: string }) {
  const portion = routePortion(plan, view, actor);
  const split = portion ? portion.cells.length - 1 : 0;
  const stop = portion && route[split];
  const end = route.at(-1)!, prior = route.at(-2);
  const angle = prior ? Math.atan2(end.y - prior.y, end.x - prior.x) * 180 / Math.PI : 0;
  const short = plan.reason === 'range';
  const path = (cells: Cell[]) => 'M' + cells.map(point).join('L');
  return <g className="route-ink" strokeLinejoin="round" strokeLinecap="round" fill="none" data-testid="player-route">
    <polyline points={points} stroke="#22132f" strokeOpacity=".75" strokeWidth="22" />
    <polyline points={points} stroke="#fff8e7" strokeWidth="17" />
    {short && <path d={path(route.slice(split))} stroke="#924013" strokeWidth="9" strokeDasharray="22 20"
      data-testid="route-beyond" />}
    {(!short || stop) && <path d={path(short ? route.slice(0, split + 1) : route)} stroke="#5c1876" strokeWidth="12"
      strokeDasharray=".01 26" data-testid="route-available" />}
    {stop && <g data-testid="route-stop" transform={'translate(' + point(stop) + ')'}>
      <circle r="21" fill="#5c1876" stroke="#fff8e7" strokeWidth="6" />
      <path d="M-5 -7V7M5 -7V7" stroke="white" strokeWidth="5" />
    </g>}
    {prior && <g transform={`translate(${point(end)}) rotate(${angle})`} data-testid="route-arrow">
      <path d="M-57 -15L-39 0L-57 15" stroke="#fff8e7" strokeWidth="18" />
      <path d="M-57 -15L-39 0L-57 15" stroke={short ? '#924013' : '#5c1876'} strokeWidth="9" />
    </g>}
  </g>;
}

export function RouteTarget({ plan, actor, view, at, style }: Preview & { at: Cell; style: CSSProperties }) {
  const terrain = view.ground?.relief;
  const grid = view.grid ?? defaultGrid;
  const size = span(actor);
  const height = terrain && plan.isRevealed({ ...actor, x: at.x, y: at.y }) ? atHeight(terrain, at) : undefined;
  const showHeight = height !== undefined && (height !== 0 || !!atHeight(terrain!, actor));
  const denied = !!plan.reason;
  const short = plan.reason === 'range';
  // At the end of a wide detour, tuck the badge towards the route so it
  // doesn't cost another two cells of zoom at the edge of the phone.
  const turn = short && plan.path?.cells.find(p => Math.abs(p.x - at.x) >= 3);
  const left = turn ? turn.x < at.x : at.x + size / 2 > grid.cols / 2;
  const above = at.y + size >= grid.rows - 1 || (actor.y > at.y && actor.y <= at.y + size + 1 && at.y > 0);
  return <div className={'spot route-target' + (denied ? ' denied' : '')} style={style} data-over-budget={short || undefined}>
    <span>{denied && !short ? '×' : coord(at)}</span>
    {showHeight && <small className="route-height" data-testid="route-height"
      data-left={left || undefined} data-above={above || undefined}>
      <Mountain aria-hidden="true" />{signedFeet(height)}
    </small>}
  </div>;
}
