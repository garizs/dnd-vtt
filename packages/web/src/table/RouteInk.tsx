import type { MovePlan } from '@vtt/shared/table/movement.ts';
import type { Cell, Token, View } from '@vtt/shared/table/protocol.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { routePortion } from './route-portion.ts';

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
  return <g className="route-ink" strokeLinejoin="round" strokeLinecap="round" fill="none" data-testid={testId('player-route')}>
    <polyline points={points} stroke="#22132f" strokeOpacity=".75" strokeWidth="22" />
    <polyline points={points} stroke="#fff8e7" strokeWidth="17" />
    {short && <path d={path(route.slice(split))} stroke="#924013" strokeWidth="9" strokeDasharray="22 20"
      data-testid={testId('route-beyond')} />}
    {(!short || stop) && <path d={path(short ? route.slice(0, split + 1) : route)} stroke="#5c1876" strokeWidth="12"
      strokeDasharray=".01 26" data-testid={testId('route-available')} />}
    {stop && <g data-testid={testId('route-stop')} transform={'translate(' + point(stop) + ')'}>
      <circle r="21" fill="#5c1876" stroke="#fff8e7" strokeWidth="6" />
      <path d="M-5 -7V7M5 -7V7" stroke="white" strokeWidth="5" />
    </g>}
    {prior && <g transform={`translate(${point(end)}) rotate(${angle})`} data-testid={testId('route-arrow')}>
      <path d="M-57 -15L-39 0L-57 15" stroke="#fff8e7" strokeWidth="18" />
      <path d="M-57 -15L-39 0L-57 15" stroke={short ? '#924013' : '#5c1876'} strokeWidth="9" />
    </g>}
  </g>;
}
