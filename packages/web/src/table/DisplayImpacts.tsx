import { useLayoutEffect, useRef } from 'react';
import { Shield } from 'lucide-react';
import type { DisplayImpact, Token } from '@vtt/shared/table/protocol.ts';
import { msg } from './i18n.ts';
import './display-impacts.css';

type Box = { x: number; y: number; width: number; height: number };
const cx = (b: Box) => b.x + b.width / 2;
const cy = (b: Box) => b.y + b.height / 2;
function overlap(a: Box, b: Box) {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return Math.max(0, width) * Math.max(0, height);
}

// Work in the camera viewport's CSS pixels, including in the scaled GM preview.
// Measure actual pieces so tiny quarters, large miniatures and zoom all agree.
function place(layer: HTMLElement, stage: HTMLElement) {
  const bounds = stage.getBoundingClientRect();
  const { width, height } = bounds;
  const gap = Math.max(4, height * .012);
  const pieces = new Map<string, Box>();
  const figures: Box[] = [];
  for (const piece of stage.querySelectorAll<HTMLElement>('.piece[data-id], .piece .tag')) {
    const p = piece.getBoundingClientRect();
    if (!overlap(p, bounds)) continue;
    const box = { x: p.x - bounds.x, y: p.y - bounds.y, width: p.width, height: p.height };
    if (piece.dataset.id) pieces.set(piece.dataset.id, box);
    figures.push(box);
  }
  const pins = [...layer.querySelectorAll<HTMLElement>('.tv-pin')];
  const occupied: Box[] = [];
  // Reserve room for the landing animation and fractional CSS pixels on
  // scaled boards. An exact fit can otherwise clip a neighbouring name.
  const pad = gap * .65;
  function covered(box: Box, others: Box[]) {
    const area = { x: box.x - pad, y: box.y - pad, width: box.width + pad * 2, height: box.height + pad * 2 };
    return others.reduce((n, other) => n + overlap(area, other), 0);
  }
  const banner = layer.parentElement!.querySelector<HTMLElement>('.dice-display');
  if (banner) {
    const w = banner.offsetWidth, h = banner.offsetHeight;
    const focus = pins.flatMap(pin => pieces.get(pin.dataset.piece!) ?? []);
    const choices = [height - h - gap, gap].flatMap(y => [gap, width - w - gap].map(x => {
      const box = { x, y, width: w, height: h };
      return { ...box, cost: covered(box, focus) * 1000 + covered(box, figures) };
    }));
    const best = choices.sort((a, b) => a.cost - b.cost)[0]!;
    banner.style.left = best.x + 'px';
    banner.style.top = best.y + 'px';
    occupied.push(best);
  }
  for (const pin of pins) {
    const p = pieces.get(pin.dataset.piece!);
    pin.hidden = !p;
    if (!p) continue;
    Object.assign(pin.style, { left: p.x + 'px', top: p.y + 'px', width: p.width + 'px', height: p.height + 'px' });
    const badge = pin.querySelector<HTMLElement>('.tv-impact');
    if (!badge) continue;
    const w = badge.offsetWidth, h = badge.offsetHeight;
    // Prefer directly above, then adjacent free space. Already placed numbers
    // and the dice result take precedence over nearby portrait edges.
    const dx = (p.width + w) / 2 + gap, dy = (p.height + h) / 2 + gap;
    // A target with temporary HP has a much wider label. Try the exact
    // free edge of the previous label before moving it over the next token.
    const adjacent = occupied.slice(-3).flatMap(other => [
      other.x - gap - w / 2 - cx(p), other.x + other.width + gap + w / 2 - cx(p),
    ]);
    const choices = [-dy, 0, dy, -dy - h - gap, dy + h + gap].flatMap(y =>
      [0, -dx / 4, dx / 4, -dx, dx, -dx - w - gap, dx + w + gap, ...adjacent].map(x => {
        const box = {
          x: Math.max(gap, Math.min(width - w - gap, cx(p) - w / 2 + x)),
          y: Math.max(gap, Math.min(height - h - gap, cy(p) - h / 2 + y)),
          width: w, height: h,
        };
        // Favour two labels side by side. Stacking can send the upper
        // label's leader line behind the lower label in a tight group.
        const leader = Math.hypot(cx(box) - cx(p), (cy(box) - cy(p) + dy) * 3);
        return { ...box, cost: (covered(box, occupied) + overlap(p, box)) * 1000
          + covered(box, figures) + leader };
      }));
    const best = choices.sort((a, b) => a.cost - b.cost)[0]!;
    occupied.push(best);
    badge.style.left = best.x - p.x + 'px';
    badge.style.top = best.y - p.y + 'px';
    const link = pin.querySelector<HTMLElement>('.tv-impact-link')!;
    const x = cx(best) - cx(p), y = cy(best) - cy(p);
    const distance = Math.hypot(x, y);
    const rim = distance / Math.max(1, 2 * Math.abs(x) / p.width, 2 * Math.abs(y) / p.height);
    link.style.width = distance - rim + 'px';
    link.style.transform = 'rotate(' + Math.atan2(y, x) + 'rad) translateX(' + rim + 'px)';
  }
}

export type Impact = DisplayImpact | { id: string; token: string; healed: number };
type Props = {
  impacts: Impact[];
  tokens: Token[];
  actor?: string;
  targets: string[];
  afterRoll?: boolean;
};
export function DisplayImpacts({ impacts, tokens, actor, targets, afterRoll }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const layer = ref.current!;
    const stage = layer.parentElement!.querySelector<HTMLElement>('.camera-stage')!;
    const position = () => place(layer, stage);
    position();
    const size = new ResizeObserver(position);
    size.observe(layer);
    size.observe(stage.firstElementChild!);
    stage.addEventListener('scroll', position, { passive: true });
    stage.addEventListener('transitionend', position);
    return () => {
      size.disconnect();
      stage.removeEventListener('scroll', position);
      stage.removeEventListener('transitionend', position);
    };
  }, [tokens, impacts, actor, targets]);
  const byId = new Map(impacts.map(i => [i.token, i]));
  return <div className="tv-impact-layer" ref={ref}>
    {tokens.map(token => {
      const hit = byId.get(token.id);
      const focus = targets.includes(token.id) ? 'target' : token.id === actor ? 'actor' : undefined;
      if (token.hidden || (!hit && !focus)) return null;
      return <div key={token.id} className="tv-pin" data-piece={token.id} data-focus={focus}
        data-impact={hit ? 'corrected' in hit ? 'correction' : 'healed' in hit ? 'healing' : 'damage' : undefined}
        data-after-roll={afterRoll && hit && focus === 'target' || undefined}>
        {hit && <>
          <span className="tv-impact-link" />
          <div className="tv-impact" key={hit.id} data-testid="tv-impact" role="status">
            <span className="sr-only">{token.name} · </span>
            {'corrected' in hit ? <strong>{msg('Отменено')}</strong>
              : 'healed' in hit ? <strong data-testid="tv-gain">{'+' + hit.healed}</strong> : <>
              <strong data-testid="tv-loss">{hit.lost ? '−' + hit.lost : '0'}</strong>
              {hit.absorbed > 0 && <span data-testid="tv-absorbed"><Shield aria-label={msg('Временные хиты')} />−{hit.absorbed}</span>}
            </>}
          </div>
        </>}
      </div>;
    })}
  </div>;
}
