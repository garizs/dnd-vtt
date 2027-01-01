import { msg } from './i18n.ts';
import { memo, useLayoutEffect, useRef } from 'react';
import { HeroSymbol } from './HeroSymbol.tsx';
import { CircleSlash2 } from 'lucide-react';
import type { Grid, Token } from '../../../shared/src/table/protocol.ts';
import { paint } from './landscape.ts';
import { testId } from '../../../shared/src/table/test-ids.ts';

// Reuse the generated artwork across the board, TV preview and returns from a pause.
let background: HTMLCanvasElement | undefined;
export const Landscape = memo(function Landscape() {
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
  return <canvas ref={canvas} width="1600" height="900" data-testid={testId('map-default')} />;
});

/** The portrait of a hero without a sheet beside the way to his look. */
export function Avatar({ token, images }: { token: Token; images: Map<string, string> }) {
  return <span data-testid={testId('portrait')} className={'avatar ' + token.kind + (token.defeated ? ' defeated' : '')} style={{ color: token.color, borderColor: token.color }}>
    {token.portrait ? <img alt="" src={images.get(token.portrait)} /> : token.name[0]?.toUpperCase()}
    {token.defeated && <CircleSlash2 aria-label={msg("Повержен")} className="defeated-mark" data-testid={testId('figure-defeated')} />}
    <HeroSymbol token={token} />
  </span>;
}

// SVG keeps fractional cell boundaries aligned with tokens even on a dense grid.
export function GridLines({ cols, rows, color, opacity, thickness }: Grid) {
  const vertical = Array.from({ length: cols + 1 }, (_, x) => `M${x} 0V${rows}`).join('');
  const horizontal = Array.from({ length: rows + 1 }, (_, y) => `M0 ${y}H${cols}`).join('');
  return <svg className="grid" viewBox={`0 0 ${cols} ${rows}`} preserveAspectRatio="none" aria-hidden="true"
    data-testid={testId('map-grid')} data-cols={cols} data-rows={rows} data-opacity={opacity}>
    <path d={vertical + horizontal} stroke={color} strokeWidth={thickness} opacity={opacity} vectorEffect="non-scaling-stroke" />
  </svg>;
}
