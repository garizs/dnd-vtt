import { fogPath } from '../../../shared/src/table/fog.ts';
import { defaultGrid, type View } from '../../../shared/src/table/protocol.ts';
import { testId } from '../../../shared/src/table/test-ids.ts';

export function SightLayer({ view }: { view: View }) {
  const { sightMask, brightMask } = view;
  if (!sightMask && !brightMask) return null;
  const grid = view.grid ?? defaultGrid;
  return <svg className="sight-layer" data-testid={testId('sight-layer')} aria-hidden="true"
    style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none' }}
    viewBox={`0 0 ${grid.cols} ${grid.rows}`} preserveAspectRatio="none" shapeRendering="crispEdges">
    {brightMask && <path d={fogPath(brightMask, grid)} fill="#15132e" opacity=".24" />}
    {sightMask && <path d={fogPath(sightMask, grid)} fill="#0b1522" opacity=".55" />}
  </svg>;
}
