import { memo, useEffect, useId, useRef, useState, type CSSProperties } from 'react';
import type { RestKind } from '../../../shared/src/table/rest.ts';
import { useStill, useUpright } from './media.ts';
import longTall from './camp-long-tall.webp';
import longWide from './camp-long-wide.webp';
import shortTall from './camp-short-tall.webp';
import shortWide from './camp-short-wide.webp';
import './camp.css';

type Frame = 'wide' | 'tall';
type Point = readonly [x: number, y: number];

/* The pictures are painted by tools/camp and hold everything that stands still. Here is only what lives: the
 * fire with its light, the sparks, the smoke and a few stars. */
const pictures: Record<RestKind, Record<Frame, string>> = { long: { wide: longWide, tall: longTall }, short: { wide: shortWide, tall: shortTall } };
/** Size of a picture, the place of the fire on it and one metre at that place. The camera is in tools/camp/paint.js. */
const places = { wide: { w: 1920, h: 1080, x: 960, y: 1030.9, u: 165.5 }, tall: { w: 900, h: 1950, x: 450, y: 1600.5, u: 207.8 } };
const { sin, PI } = Math, turn = 2 * PI;
/** Milliseconds of one shape of the flame. Twenty in a second look alive, and a weak phone has time for the rest. */
const flicker = 50;

/** Always the same row of numbers: a camp opened again looks the same. */
function dice(seed: number) {
  return (from = 0, to = 1) => {
    seed = seed * 16807 % 2147483647;
    return from + (to - from) * seed / 2147483647;
  };
}

/** A smooth closed line through points. */
function outline(points: readonly Point[]): string {
  const at = (i: number) => points[(i + points.length) % points.length]!, tenth = (n: number) => +n.toFixed(1);
  return 'M' + at(0).map(tenth).join(' ') + points.map((b, i) => {
    const [a, c, d] = [at(i - 1), at(i + 1), at(i + 2)], k = .15;
    return 'C' + [b[0] + (c[0] - a[0]) * k, b[1] + (c[1] - a[1]) * k, c[0] - (d[0] - b[0]) * k, c[1] - (d[1] - b[1]) * k, ...c].map(tenth).join(' ');
  }).join('') + 'z';
}

/** One tongue of the flame from shape to shape. Waves run up along it and return to the start: the circle has no seam. */
function tongue({ x, y, w, h, phase, sway }: { x: number; y: number; w: number; h: number; phase: number; sway: number }): string[] {
  return Array.from({ length: 10 }, (_, step) => {
    const t = step / 10 * turn, high = h * (1 + .13 * sin(t + phase * 2.3) + .06 * sin(2 * t + phase)), left: Point[] = [], right: Point[] = [];
    for (let i = 0; i <= 9; i++) {
      const s = i / 9, up = y - high * s, half = w * 1.55 * (s + .05) ** .42 * (1 - s) ** .92;
      const middle = x + sway * h * (s ** 1.4 * sin(t - s * 4.6 + phase) + .4 * s * s * sin(2 * t - s * 7 + phase * 1.7));
      left.push([middle - half * (1 + .28 * s * sin(2 * t - s * 9 + phase * 1.3)), up]);
      right.unshift([middle + half * (1 + .28 * s * sin(2 * t - s * 8 + phase * 3.1)), up]);
    }
    return outline([...left, ...right.slice(1)]);
  });
}

/** From the outer flame to the inner one. Every tongue: aside, width, height, seconds of its circle, how far it bends. */
const layers = [
  { fill: 'outer', blur: .022, opacity: .8, tongues: [[-.16, .1, .42, 1.7, .1], [.02, .17, .74, 2.1, .09], [.17, .1, .46, 1.5, .11], [-.06, .13, .6, 1.9, .1]] },
  { fill: 'middle', blur: .009, opacity: .92, tongues: [[-.1, .075, .38, 1.3, .1], [.03, .11, .56, 1.7, .09], [.13, .065, .32, 1.2, .12]] },
  { fill: 'inner', blur: .009, opacity: .95, tongues: [[-.03, .06, .28, 1.1, .09], [.05, .06, .36, 1.4, .09]] },
] as const;

function kindle(rest: RestKind, frame: Frame) {
  const { w, h, x, y, u } = places[frame], night = rest === 'long', small = frame === 'tall', size = night ? 1 : .5, r = dice(31);
  const place = (left: number, top: number, more: object = {}) => ({ left: left / w * 100 + '%', top: top / h * 100 + '%', ...more }) as CSSProperties;
  const many = (count: number, make: (i: number) => CSSProperties) => Array.from({ length: count }, (_, i) => make(i));
  const seconds = (from: number, to: number) => r(from, to).toFixed(1) + 's';
  return {
    flames: layers.map(({ tongues, ...layer }) => ({ ...layer, tongues: tongues.map(([aside, wide, high, lasts, sway]) => ({
      lasts, shift: r(0, 3), shapes: tongue({ x: x + aside * u * size, y: y - r(.04, .09) * u, w: wide * u * size, h: high * u * size, phase: r(0, turn), sway }),
    })) })),
    // The flame has a small canvas of its own, so only a small piece of the screen is painted again.
    canvas: [x - u * .75, y - u * 1.25, u * 1.5, u * 1.5] as const,
    ember: { cx: x, cy: y - u * .05, rx: u * .36 * size, ry: u * .12 * size },
    glow: place(x, y - u * .3),
    stars: many(night ? small ? 8 : 14 : 0, () => place(w * r(.24, .8), h * r(.015, .21), { '--size': r(2.2, 4.2), '--lasts': seconds(3.5, 8), '--shift': '-' + seconds(0, 8) })),
    smoke: many(small ? 3 : 5, i => place(x + r(-8, 8), y - u * .7, { '--x': r(40, 150), '--turn': r(-40, 40) + 'deg', '--shift': -i * (small ? 4.6 : 2.8) + 's' })),
    sparks: many(night ? small ? 9 : 16 : 5, () => place(x + r(-.18, .18) * u, y - r(.2, .45) * u, {
      '--size': r(2.4, 5), '--x': r(-60, 80), '--y': -r(150, night ? 430 : 170), '--bend': r(-26, 26), '--lasts': seconds(2.6, 5.4), '--shift': '-' + seconds(0, 6),
    })),
  };
}
const kindled = new Map<string, ReturnType<typeof kindle>>();
function lifeOf(rest: RestKind, frame: Frame) {
  const key = rest + frame, life = kindled.get(key) ?? kindle(rest, frame);
  kindled.set(key, life);
  return life;
}

/** The camp behind a rest: a night by the fire or a halt in the evening light. It covers its parent and keeps
 * the fire at the bottom. Until the picture has come, and if it never does, there is a dark warm evening. */
export const Camp = memo(function Camp({ rest, frame, quiet }: {
  rest: RestKind;
  /** The shared screen is always wide, a phone as it is held. */
  frame?: Frame;
  /** Numbers are read and chosen over it: darker, and nothing moves. */
  quiet?: boolean;
}) {
  const id = useId(), upright = useUpright(), still = useStill() || !!quiet, [shown, show] = useState('');
  const shape = frame ?? (upright ? 'tall' : 'wide'), src = pictures[rest][shape], { w, h } = places[shape];
  const fire = useRef<SVGSVGElement>(null);
  useEffect(() => {
    const flame = fire.current;
    if (still || !flame) return;
    flame.pauseAnimations();
    const timer = window.setInterval(() => flame.setCurrentTime(flame.getCurrentTime() + flicker / 1000), flicker);
    return () => window.clearInterval(timer);
  }, [still]);
  const { flames, canvas, ember, glow, stars, smoke, sparks } = lifeOf(rest, shape), percent = (n: number, whole: number) => n / whole * 100 + '%';
  return <div className="camp" data-part="camp" data-rest={rest} data-frame={shape} data-ready={shown === src || undefined}
    data-still={still || undefined} data-quiet={quiet || undefined} style={{ '--w': w, '--h': h } as CSSProperties} aria-hidden="true">
    <div className="camp-stage">
      <img key={src} src={src} alt="" decoding="sync" draggable={false} ref={img => { if (img?.complete && img.naturalWidth) show(src); }}
        onLoad={({ currentTarget }) => { const ready = () => show(src); currentTarget.decode().then(ready, ready); }} />
      {stars.map((style, i) => <i key={i} className="camp-star" style={style} />)}
      <i className="camp-glow" style={glow} />
      {smoke.map((style, i) => <i key={i} className="camp-smoke" style={style} />)}
      <svg ref={fire} className="camp-fire" viewBox={canvas.join(' ')} style={{ left: percent(canvas[0], w), top: percent(canvas[1], h), width: percent(canvas[2], w), height: percent(canvas[3], h) }}>
        <defs>
          <linearGradient id={id + 'outer'} x1="0" y1="1" x2="0" y2="0"><stop offset="0" stopColor="#ff8a1e" /><stop offset=".45" stopColor="#f7630f" /><stop offset="1" stopColor="#c22a08" stopOpacity=".25" /></linearGradient>
          <linearGradient id={id + 'middle'} x1="0" y1="1" x2="0" y2="0"><stop offset="0" stopColor="#ffc24a" /><stop offset=".6" stopColor="#ff9a24" /><stop offset="1" stopColor="#ff6d10" stopOpacity=".4" /></linearGradient>
          <linearGradient id={id + 'inner'} x1="0" y1="1" x2="0" y2="0"><stop offset="0" stopColor="#fff3c4" /><stop offset=".55" stopColor="#ffdd72" /><stop offset="1" stopColor="#ffb02e" stopOpacity=".5" /></linearGradient>
          <radialGradient id={id + 'ember'}><stop offset="0" stopColor="#ffe9a8" /><stop offset=".3" stopColor="#ff9a2e" stopOpacity=".85" /><stop offset="1" stopColor="#ff5a10" stopOpacity="0" /></radialGradient>
          {flames.map(({ fill, blur }) => <filter key={fill} id={id + 'soft-' + fill} x="-40%" y="-40%" width="180%" height="180%"><feGaussianBlur stdDeviation={blur * places[shape].u} /></filter>)}
        </defs>
        <ellipse {...ember} fill={`url(#${id}ember)`} />
        {flames.map(({ fill, opacity, tongues }) => <g key={fill} fill={`url(#${id}${fill})`} opacity={opacity} filter={`url(#${id}soft-${fill})`}>
          {tongues.map(({ shapes, lasts, shift }, i) => <path key={i} d={shapes[0]}>
            {!still && <animate attributeName="d" dur={lasts + 's'} begin={-shift + 's'} repeatCount="indefinite" values={[...shapes, shapes[0]].join(';')} />}
          </path>)}
        </g>)}
      </svg>
      {sparks.map((style, i) => <i key={i} className="camp-spark" style={style} />)}
    </div>
    <div className="camp-shade" />
  </div>;
});
