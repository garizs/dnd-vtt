import { useId, useMemo } from 'react';
import type { Grid } from '../../../shared/src/table/protocol.ts';
import { fogPath } from '../../../shared/src/table/fog.ts';
import { testId } from '../../../shared/src/table/test-ids.ts';


/** The GM sees through the fog what lies under it. */
export function FogLayer({ grid, mask, master }: { grid: Grid; mask?: string; master: boolean }) {
  const pattern = useId(), path = useMemo(() => fogPath(mask, grid), [mask, grid]);
  return <svg className={'fog-layer' + (master ? ' master' : '')} data-testid={testId('fog-shared')}
    viewBox={`0 0 ${grid.cols} ${grid.rows}`} preserveAspectRatio="none" aria-hidden="true">
    {master && <defs>
      <pattern id={pattern} width="1" height="1" patternUnits="userSpaceOnUse">
        <rect width="1" height="1" fill="#07131e" opacity=".55" />
        <path d="M0 .5L.5 0M0 1L1 0M.5 1L1 .5" stroke="#b0d0db" opacity=".25" strokeWidth=".022" />
      </pattern>
    </defs>}
    <path d={path} fill={master ? `url(#${pattern})` : '#101a20'} shapeRendering="crispEdges" />
  </svg>;
}
