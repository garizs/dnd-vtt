import { useEffect, useState } from 'react';
import { revealedCells } from '@vtt/shared/table/fog.ts';
import { fullyVisible } from '@vtt/shared/table/footprint.ts';
import { coord, defaultGrid, sameCell, type Cell, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { msg } from './i18n.ts';
import './move-trail.css';

type Props = {
  view: View;
  trail: NonNullable<View['trail']>;
  center: (token: Token, at: Cell) => Cell;
};

// The TV and preview share the host's clock. Opening the preview late must
// neither replay an old move nor restart the fade on another render.
const fadeMs = 300;
export function MoveTrail({ view, trail, center }: Props) {
  const { expiresAt, path } = trail;
  const [mounted] = useState(Date.now);
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setExpired(true), Math.max(0, expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [expiresAt]);

  if (expired || !(expiresAt > Date.now()) || view.paused || view.curtain || view.fogged || view.presentation) return null;
  const actor = view.tokens.find(t => t.id === trail.token);
  if (!actor || actor.hidden || path.length < 2 || !sameCell(path.at(-1)!, actor)) return null;
  const grid = view.grid ?? defaultGrid;
  const open = revealedCells(view.fog, grid);
  // The server sends every step. Never join disjoint fragments across fog,
  // even if both ends are clear. Check the entire footprint at each anchor.
  for (const [i, p] of path.entries()) {
    const prev = path[i - 1];
    if (prev && Math.max(Math.abs(prev.x - p.x), Math.abs(prev.y - p.y)) !== 1) return null;
    if (!fullyVisible({ ...actor, x: p.x, y: p.y }, grid, open)) return null;
  }
  const start = center(actor, path[0]!);
  const points = path.map(p => {
    const { x, y } = center(actor, p);
    return x + ',' + y;
  }).join(' ');
  return <svg className="move-trail" data-testid={testId('move-trail')} role="img"
    aria-label={msg`Путь · ${actor.name} · ${coord(path[0]!)} → ${coord(actor)}`}
    viewBox={`0 0 ${grid.cols} ${grid.rows}`} preserveAspectRatio="none"
    style={{ color: actor.color, animationDuration: fadeMs + 'ms', animationDelay: expiresAt - mounted - fadeMs + 'ms' }}>
    <polyline points={points} stroke="#10191e" />
    <polyline points={points} stroke="currentColor" />
    <circle cx={start.x} cy={start.y} r=".15" fill="currentColor" stroke="#10191e" strokeWidth=".045" />
    <circle cx={start.x} cy={start.y} r=".06" fill="#10191e" />
  </svg>;
}
