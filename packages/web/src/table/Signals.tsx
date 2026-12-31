import { msg } from './i18n.ts';
import { useLayoutEffect, useRef, useState, type CSSProperties } from 'react';
import { coord, defaultGrid, sameCell, type Cell, type View } from '../../../shared/src/table/protocol.ts';
import { clearLine, distance } from '../../../shared/src/table/distance.ts';
import { visibleToken } from '../../../shared/src/table/fog.ts';
import { testId } from '../../../shared/src/table/test-ids.ts';
import { arcReach, pagesReach, type Edges } from './battle-camera.ts';
import { captionSide } from './caption-side.ts';


// Only the GM has hidden tokens. Never derive points from token objects or
// include token IDs, labels or other private fields in a command.
export function canShare(view: View, points: Cell[]) {
  // The table shows a signal only to those who see all of it, so the darkness of a player counts like the fog.
  return clearLine(points, view.grid ?? defaultGrid, view.sightMask ?? view.fog) && points.every(p =>
    !view.tokens.some(t => t.hidden && sameCell(t, p)) || view.tokens.some(t => !t.hidden && sameCell(t, p)));
}

type Wish = { west: boolean; north: boolean };
/** What the panels cover of the frame, in points of the screen, and the corner with the arc of actions. */
type Covered = { edges?: Partial<Edges>; arc?: 'left' | 'right' };
type CaptionProps = Covered & { left: number; top: number; author?: string; label: string; wish?: Wish };
/** Puts a caption beside a point of the board, given in shares of it, where it is seen whole. A phone can be scrolled to
 * a different crop than the TV, and panels lie over the edges of the frame. Without a wish it takes the roomier side. */
function useCaption({ left, top, author = '', label, edges = {}, arc, wish }: CaptionProps) {
  const caption = useRef<HTMLSpanElement>(null);
  const [place, setPlace] = useState<Wish & { style?: CSSProperties }>(wish ?? { west: left >= 50, north: top >= 50 });
  const { top: over = 0, right = 0, bottom = 0, left: aside = 0 } = edges;
  useLayoutEffect(() => {
    const node = caption.current!, layer = node.closest<HTMLElement>('.signal-layer')!, frame = layer.closest('.scroller') ?? layer;
    function put() {
      const board = layer.getBoundingClientRect(), box = frame.getBoundingClientRect(), name = node.querySelector('span');
      if (!board.width || !board.height) return;
      // The caption lies in the scale of the map, the panels in that of the screen.
      const scale = board.width / layer.offsetWidth, css = getComputedStyle(node), high = node.offsetHeight * scale, gap = (parseFloat(css.marginTop) || 0) * scale;
      // The feet and some ten letters are enough to stay on the wished side: a whole long name would lie over the figures of the other.
      const long = (node.offsetWidth + (name ? Math.min(name.scrollWidth, 6 * parseFloat(css.fontSize)) - name.clientWidth : 0)) * scale;
      const at = { x: board.left + board.width * left / 100, y: board.top + board.height * top / 100 };
      const y = captionSide(at.y, Math.max(board.top, box.top + over), Math.min(board.bottom, box.bottom - bottom), wish ? high + gap : Infinity, wish?.north);
      const near = at.y + y.shift + (y.back ? -gap - high : gap), reach = arc ? arcReach(box.bottom - near - high, box.bottom - near) : 0;
      const x = captionSide(at.x, Math.max(board.left, box.left + Math.max(aside, arc === 'left' ? reach : 0)),
        // The feet end the caption, so for the left hand they would go under the pages.
        Math.min(board.right, box.right - Math.max(right, arc === 'right' ? reach : arc ? pagesReach : 0)), wish ? long : Infinity, wish?.west);
      const next = { west: x.back, north: y.back, style: { maxWidth: x.room / scale, translate: `${x.shift / scale}px ${y.shift / scale}px` } };
      setPlace(now => JSON.stringify(now) === JSON.stringify(next) ? now : next);
    }
    put();
    const observer = new ResizeObserver(put);
    observer.observe(frame);
    observer.observe(layer);
    frame.addEventListener('scroll', put);
    return () => { frame.removeEventListener('scroll', put); observer.disconnect(); };
  }, [left, top, author, label, over, right, bottom, aside, arc, wish?.west, wish?.north]);
  return { caption, ...place };
}

/** Neither the direction nor the tip needs a target ID. */
function PingPointer(props: CaptionProps) {
  const { left, top, author, label } = props, { caption, west, north, style } = useCaption(props);
  return <span className="signal-anchor" style={{ left: left + '%', top: top + '%' }} data-west={west} data-north={north}>
    <svg className="signal-arrow" data-testid={testId('signal-arrow')} viewBox="0 0 32 32" aria-hidden="true">
      <path d="M2 2 25 7 16 11 30 25 25 30 11 16 7 25Z" fill="currentColor" stroke="#0b1416" strokeWidth="2.6" />
    </svg>
    <span className="signal-label" ref={caption} data-testid={testId('signal-label')} style={style}><span>{author}</span> · {label}</span>
  </span>;
}
function RouteCaption(props: CaptionProps) {
  const { left, top, author, label } = props, { caption, west, north, style } = useCaption(props);
  return <span className="signal-label" ref={caption} data-testid={testId('signal-label')} style={{
    [west ? 'right' : 'left']: (west ? 100 - left : left) + '%', [north ? 'bottom' : 'top']: (north ? 100 - top : top) + '%', ...style,
  }}>{author && <><span>{author}</span> · </>}{label}</span>;
}

export function SignalLayer({ view, draft, edges, arc }: { view: View; draft?: Cell[] } & Covered) {
  const signal = view.signal;
  const points = draft ?? signal?.points;
  const grid = view.grid ?? defaultGrid;
  if (!points?.length || view.paused || view.curtain || view.fogged || !clearLine(points, grid, view.fog)) return null;
  const { cols, rows } = grid;
  const actor = !draft && signal?.from ? view.tokens.find(t => t.id === signal.from) : undefined;
  if (!draft && signal?.from && (!actor || !visibleToken(view.fog, grid, actor))) return null;
  const author = actor?.name ?? msg('Мастер');
  // Who measures himself knows his name, and with it the feet would go under his buttons.
  const own = !!actor && actor.id === view.self;
  const end = points.at(-1)!;
  const left = (end.x + .5) * 100 / cols;
  const top = (end.y + .5) * 100 / rows;
  // The caption keeps off the final segment while there is room for it.
  const previous = points.at(-2);
  const wish = { west: previous && previous.x !== end.x ? previous.x > end.x : left >= 50, north: previous && previous.y !== end.y ? previous.y > end.y : top >= 50 };
  const route = points.length > 1;
  const line = points.map(p => (p.x + .5) + ',' + (p.y + .5)).join(' ');
  const label = route ? distance(points, view.alternating) + msg(' фт') : coord(end);
  return <div className={'signal-layer' + (draft ? ' draft' : '')} style={{ color: actor?.color ?? (draft ? '#87f4de' : '#ffda7d') }}
    data-testid={testId(draft ? 'ruler-draft' : route ? 'signal-route' : 'signal-ping')}
    role="img" aria-label={(draft ? msg('Линейка') : author) + ' · ' + label}>
    {route && <svg viewBox={`0 0 ${cols} ${rows}`} preserveAspectRatio="none" aria-hidden="true">
      <polyline points={line} stroke="#10191e" strokeWidth=".145" />
      <polyline points={line} stroke="currentColor" strokeWidth=".078" />
      {points.slice(0, -1).map((p, i) => <circle key={i} cx={p.x + .5} cy={p.y + .5} r={i ? .11 : .17}
        fill="currentColor" stroke="#10191e" strokeWidth=".045" />)}
    </svg>}
    <span className={'signal-ring' + (draft || route ? '' : ' pulse')} style={{ left: left + '%', top: top + '%' }} />
    {!draft && !route && <PingPointer {...{ left, top, author, label, edges, arc }} />}
    {!draft && route && <RouteCaption {...{ left, top, label, edges, arc, wish }} author={own ? undefined : author} />}
  </div>;
}
