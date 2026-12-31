import type { Cell, Token, View } from '@vtt/shared/table/protocol.ts';
import type { MovePlan } from '@vtt/shared/table/movement.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { RouteInk } from './RouteInk.tsx';

export type Trial = {
  from?: Cell; to?: Cell; side: number; cells?: Cell[]; hit?: string;
  player?: { plan: MovePlan; view: View; actor: Token };
};

export function TrialPath({ from, to, cells, side, player }: Trial) {
  if (!from) return null;
  const center = (at: Cell) => (at.x + side / 2) + ',' + (at.y + side / 2);
  const line = cells?.map(center).join(' ');
  const route = player && cells?.map(at => ({ x: at.x + side / 2, y: at.y + side / 2 }));
  return <g className="trial-path" data-testid={testId('relief-trial')}>
    {player && route ? <g transform="scale(.01)" stroke="none">
      <RouteInk {...player} route={route} points={route.map(p => p.x * 100 + ',' + p.y * 100).join(' ')} />
    </g> : line && <>
      <polyline stroke="#162827" strokeWidth=".19" points={line} />
      <polyline stroke="#91ffdc" strokeWidth=".09" strokeDasharray=".14 .16" points={line} />
    </>}
    <rect x={from.x} y={from.y} width={side} height={side} rx=".22" stroke="#a7ffe7" fill="#14524766" />
    {to && <rect x={to.x} y={to.y} width={side} height={side} rx=".19" stroke={line ? '#fff3a5' : '#ffa37c'} />}
    {to && !line && <path stroke="#ff7449"
      d={'M' + to.x + ' ' + to.y + 'l' + side + ' ' + side + 'm-' + side + ' 0l' + side + ' -' + side} />}
  </g>;
}
