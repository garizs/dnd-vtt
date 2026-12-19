import { sideOf } from '../../shared/src/table/footprint.ts';
import type { Cell, Grid, Token } from '../../shared/src/table/protocol.ts';
import { originDistance, targetDistance } from './spellTargets.ts';
import type { SpellRange } from '../../shared/src/table/casting.ts';

// This layer takes the filtered UI roster only. The server independently
// resolves the complete geometry. Never derive names/counts from an outcome.
export function friendlyFire(actor: Token, hits: Token[]) {
  const side = sideOf(actor);
  return hits.filter(t => t.id === actor.id || (side !== 'neutral' && sideOf(t) === side));
}

type Props = {
  actor: Token; targets: Token[]; origin?: Cell; grid: Grid; range?: SpellRange;
  alternating?: boolean; center: (token: Token, at: Cell) => Cell;
};

/** Use the exact centres that Board renders (including tiny pieces sharing
 * a square), but evaluate range using occupied cells and grid intersections. */
export function AimLayer({ actor, targets, origin, grid, range, alternating, center }: Props) {
  const start = center(actor, actor);
  const rays = origin ? [{ id: 'point', to: origin, ...originDistance(actor, origin, range, alternating) }]
    : targets.filter(t => t.id !== actor.id).map(t => ({
      id: t.id, to: center(t, t), ...targetDistance(actor, t, range, alternating),
    }));
  if (!rays.length) return null;
  return <svg className="aim-rays" viewBox={`0 0 ${grid.cols} ${grid.rows}`} preserveAspectRatio="none"
    data-testid="aim-rays" aria-hidden="true">
    {rays.map(({ id, to, distant }) => <g key={id} data-distant={distant}>
      <line x1={start.x} y1={start.y} x2={to.x} y2={to.y} />
      <line x1={start.x} y1={start.y} x2={to.x} y2={to.y} />
      {origin && <circle cx={to.x} cy={to.y} r=".13" />}
    </g>)}
  </svg>;
}
