import { useLayoutEffect, useRef } from 'react';

type Point = [number, number, number];
type Mesh = { vertices: Point[]; faces: number[][] };

const tau = Math.PI * 2;
const adjust = (a: Point, b: Point, k = -1): Point => [a[0] + k * b[0], a[1] + k * b[1], a[2] + k * b[2]];
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
function unit([x, y, z]: Point): Point {
  const size = Math.hypot(x, y, z);
  return [x / size, y / size, z / size];
}
function cross([a, b, c]: Point, [x, y, z]: Point): Point {
  return [b * z - c * y, c * x - a * z, a * y - b * x];
}

function solid(sides: number): Mesh {
  const vertices: Point[] = [];
  const signs = [-1, 1];
  if ([4, 6, 12].includes(sides)) {
    for (const x of signs) for (const y of signs) for (const z of signs) {
      if (sides !== 4 || x * y * z > 0) vertices.push([x, y, z]);
    }
  }
  if (sides === 8) {
    for (const i of signs) vertices.push([i, 0, 0], [0, i, 0], [0, 0, i]);
  }
  if (sides === 10 || sides === 100) {
    // Pentagonal trapezohedron. Each pole and the three adjacent ring
    // points of one kite lie on a single plane.
    const height = 1.08;
    const tilt = height * Math.tan(tau / 20) ** 2;
    vertices.push([0, 0, height], [0, 0, -height]);
    for (let i = 0; i < 10; i++) vertices.push([Math.cos(i * tau / 10), Math.sin(i * tau / 10), i % 2 ? -tilt : tilt]);
  }
  if (sides === 12 || !vertices.length) {
    const phi = (1 + Math.sqrt(5)) / 2;
    for (const i of signs) for (const j of signs) {
      const a = i * (sides === 12 ? 1 / phi : 1), b = j * phi;
      vertices.push([0, a, b], [b, 0, a], [a, b, 0]);
    }
  }

  // Small convex hulls (at most twenty vertices), built once per die type.
  // Sort each coplanar set in winding order and aim one face at the viewer.
  const faces: number[][] = [];
  const seen = new Set<string>();
  let front: Point | undefined;
  for (const [i, p] of vertices.entries()) for (let j = i + 1; j < vertices.length; j++) {
    for (let k = j + 1; k < vertices.length; k++) {
      const x = unit(adjust(vertices[j]!, p));
      const normal = unit(cross(x, adjust(vertices[k]!, p)));
      const y = cross(normal, x);
      const distances = vertices.map(v => dot(normal, adjust(v, p)));
      if (Math.max(...distances) > 1e-5 && Math.min(...distances) < -1e-5) continue;
      const face = distances.flatMap((d, n) => Math.abs(d) < 1e-5 ? [n] : []);
      const key = face.join(',');
      if (seen.has(key)) continue;
      seen.add(key);
      const angle = (index: number) => Math.atan2(dot(vertices[index]!, y), dot(vertices[index]!, x));
      if (dot(p, normal) < 0) face.sort((a, b) => angle(b) - angle(a));
      else face.sort((a, b) => angle(a) - angle(b));
      faces.push(face);
      front ??= normal;
    }
  }
  const z = front!;
  const x = unit(adjust(vertices[faces[0]![1]!]!, vertices[faces[0]![0]!]!));
  const y = cross(z, x);
  return { faces, vertices: vertices.map(p => [dot(p, x), dot(p, y), dot(p, z)]) };
}

const shapes = new Map<number, Mesh>();
function paint(canvas: HTMLCanvasElement, sides: number, t: number, index: number, dropped: boolean) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  if (!shapes.has(sides)) shapes.set(sides, solid(sides));
  const { faces, vertices } = shapes.get(sides)!;
  const spin = (1 - t) ** 1.6 * tau * (1.2 + index % 3 * .16);
  const roll = spin * (index % 2 ? -.62 : .62) + (sides === 6 ? .23 : 0);
  const tilt = spin + (sides === 6 ? .21 : 0);
  const points = vertices.map(([x, y, z]): Point => {
    const a = Math.cos(roll) * x - Math.sin(roll) * z;
    const b = Math.sin(roll) * x + Math.cos(roll) * z;
    return [a, Math.cos(tilt) * y - Math.sin(tilt) * b, Math.sin(tilt) * y + Math.cos(tilt) * b];
  });
  const radius = Math.max(...points.flatMap(([x, y]) => [Math.abs(x), Math.abs(y)]));
  const scale = 90 / (radius * t ** 8 + Math.hypot(...points[0]!) * (1 - t ** 8));
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.translate(96, 96);
  ctx.scale(scale, scale);
  ctx.lineJoin = 'round';
  ctx.lineWidth = 3 / scale;
  ctx.strokeStyle = dropped ? '#567074' : '#976124';
  for (const face of faces) {
    const first = points[face[0]!]!;
    const normal = unit(cross(adjust(points[face[1]!]!, first), adjust(points[face[2]!]!, first)));
    if (normal[2] <= 0) continue;
    const light = Math.max(0, dot(normal, [-.3, -.36, .9]));
    ctx.fillStyle = dropped ? 'hsl(184 14% ' + (13 + 15 * light) + '%)'
      : 'hsl(' + (32 + 12 * light) + ' 97% ' + (39 + 51 * light) + '%)';
    ctx.beginPath();
    for (const n of face) ctx.lineTo(points[n]![0], points[n]![1]);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

/** Motion carries no alternative numbers. Only the server's final value is
 * placed over the resting facet. Match reduced motion even if changed mid-roll. */
export function DisplayDie({ sides, index, dropped }: { sides: number; index: number; dropped: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const canvas = ref.current!;
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const animation = canvas.parentElement!.getAnimations().find(a => a instanceof CSSAnimation && a.animationName === 'dice-land');
    let frame = 0;
    function draw() {
      const progress = media.matches || !animation ? 1 : animation.effect?.getComputedTiming().progress ?? 1;
      paint(canvas, sides, progress, index, dropped && progress >= .82);
      if (progress < 1 && animation?.playState !== 'finished') frame = requestAnimationFrame(draw);
    }
    draw();
    return () => cancelAnimationFrame(frame);
  }, [sides, index, dropped]);
  return <canvas ref={ref} width={192} height={192} aria-hidden="true" />;
}
