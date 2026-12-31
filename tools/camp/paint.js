/* The camp behind a rest of the group: a night by the fire and a halt in the evening light. Everything is
   painted by this code, there are no pictures of others in it. Every shape is computed, and every colour comes
   from one model of light (sky, moon or sun, fire), so shadows and warm edges agree with each other.
   Metres on the ground, one camera, SVG on the way out. bake.mjs turns it into the files of the table; the
   flame, the sparks and the smoke are alive and drawn by packages/web/src/table/Camp.tsx. */
(() => {
'use strict';
const { min, max, abs, sin, cos, sqrt, floor, round, hypot, atan2, exp, PI } = Math, TAU = PI * 2;
const clamp = (v, a = 0, b = 1) => v < a ? a : v > b ? b : v, lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, v) => { v = clamp((v - a) / (b - a)); return v * v * (3 - 2 * v); };
const n1 = v => { const s = v.toFixed(1); return s.endsWith('.0') ? s.slice(0, -2) : s; };

function dice(seed) {
  let a = seed >>> 0;
  const r = () => { a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  r.in = (lo, hi) => lo + (hi - lo) * r(); r.pick = list => list[floor(r() * list.length)]; r.sign = () => r() < .5 ? -1 : 1;
  return r;
}
const hash = (x, y) => { let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) | 0; h = Math.imul(h ^ h >>> 13, 1274126177); return ((h ^ h >>> 16) >>> 0) / 4294967296; };
function noise(x, y) {
  const i = floor(x), j = floor(y), u = x - i, v = y - j, s = u * u * (3 - 2 * u), t = v * v * (3 - 2 * v);
  return lerp(lerp(hash(i, j), hash(i + 1, j), s), lerp(hash(i, j + 1), hash(i + 1, j + 1), s), t);
}
const fbm = (x, y) => noise(x, y) * .55 + noise(x * 2.1 + 7, y * 2.1 + 3) * .3 + noise(x * 4.3 + 1, y * 4.3 + 9) * .15;

/* ---- colour: light is added in linear space, the way light really adds */
const toLin = c => c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4, toS = c => c <= .0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - .055;
const hex = s => [1, 3, 5].map(i => toLin(parseInt(s.slice(i, i + 2), 16) / 255));
const mix = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const css = (c, step = 4) => '#' + c.map(v => { const q = min(255, round(toS(clamp(v)) * 255 / step) * step); return q.toString(16).padStart(2, '0'); }).join('');

/* ---- vectors */
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = a => { const l = hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** Shapes of one colour are written as one path. The order of colours is the order of their first use. */
class Brush {
  constructor(attrs = '') { this.map = new Map(); this.attrs = attrs; }
  put(color, d) { const had = this.map.get(color); if (had) had.push(d); else this.map.set(color, [d]); return this; }
  fill(extra = '') { let s = ''; for (const [c, d] of this.map) s += `<path fill="${c}" d="${d.join('')}"${extra}/>`; this.map.clear(); return s; }
  seam(w = .8) { let s = ''; for (const [c, d] of this.map) s += `<path fill="${c}" stroke="${c}" stroke-width="${w}" d="${d.join('')}"/>`; this.map.clear(); return s; }
  line(w) { let s = ''; for (const [c, d] of this.map) s += `<path stroke="${c}" stroke-width="${n1(w)}" d="${d.join('')}"/>`; this.map.clear(); return `<g fill="none" stroke-linecap="round">${s}</g>`; }
}
/** A smooth closed line through points. */
function loop(pts, round = 1) {
  const n = pts.length; let d = 'M' + n1(pts[0][0]) + ' ' + n1(pts[0][1]);
  for (let i = 0; i < n; i++) {
    const a = pts[(i - 1 + n) % n], b = pts[i], c = pts[(i + 1) % n], e = pts[(i + 2) % n], k = round / 6;
    d += 'C' + [b[0] + (c[0] - a[0]) * k, b[1] + (c[1] - a[1]) * k, c[0] - (e[0] - b[0]) * k, c[1] - (e[1] - b[1]) * k, c[0], c[1]].map(n1).join(' ');
  }
  return d + 'z';
}
const poly = pts => 'M' + pts.map(p => n1(p[0]) + ' ' + n1(p[1])).join('L') + 'z';

/* ==================================================================================== the two hours of the day */
const looks = {
  long: {
    amb: [.09, .15, .31], key: { dir: unit([-.5, .62, .35]), col: [.07, .14, .26] },
    fire: { col: [11.5, 4.3, .95], reach: 1.55, high: .55 }, haze: hex('#1d3a57'), expo: 1,
    grass: [hex('#3f5a2c'), hex('#5b6b30'), hex('#77703a')], soil: hex('#6b5236'), fir: hex('#2b4a35'), leaf: hex('#3d5a34'), bark: hex('#5d4634'),
  },
  short: {
    amb: [.31, .40, .42], key: { dir: unit([-.6, .47, .6]), col: [4.3, 2.75, 1.05] },
    fire: { col: [2.2, .8, .2], reach: .55, high: .3 }, haze: hex('#9aa172'), expo: 1,
    grass: [hex('#4f7a2e'), hex('#76923a'), hex('#a39a4a')], soil: hex('#8c6c48'), fir: hex('#2f5a3c'), leaf: hex('#5a8a38'), bark: hex('#6d543d'),
  },
};
/* Where things stand. hy is the height of the eyes, f the lens; the fire is in the middle for both. */
const frames = {
  wide: { W: 1920, H: 1080, cx: 960, hy: 766, f: 985, eye: 1.6, fireZ: 5.95 },
  tall: { W: 900, H: 1950, cx: 450, hy: 1268, f: 1060, eye: 1.6, fireZ: 5.1 },
};

function paint(rest, frame, seed = 7) {
  const L = looks[rest], F = frames[frame], { W, H, cx, hy, f, eye } = F, night = rest === 'long', tall = frame === 'tall';
  const fire = [0, L.fire.high, F.fireZ], r = dice(seed), out = [], defs = [];
  const at = P => { const k = f / max(.6, P[2]); return [cx + P[0] * k, hy + (eye - P[1]) * k]; };
  const px = Z => f / Z, groundZ = y => f * eye / (y - hy), groundX = (x, Z) => (x - cx) * Z / f;

  /* ---- light */
  const shades = [];                       // what stops the light near the ground: [x, z, radius, strength]
  function shade(P) {
    let k = 1;
    for (const [x, z, rad, much] of shades) {
      let dx, dz, far;
      if (night) { dx = P[0]; dz = P[2] - fire[2]; far = hypot(dx, dz); } else { dx = -L.key.dir[0]; dz = -L.key.dir[2]; far = 1e9; const l = hypot(dx, dz); dx /= l; dz /= l; }
      const ox = night ? x : P[0] - x, oz = night ? z - fire[2] : P[2] - z;
      let along, off;
      if (night && hypot(P[0] - x, P[2] - z) < rad * .9) { k *= 1 - much; continue; }
      if (night) { if (far < .01) continue; along = (ox * dx + oz * dz) / far; off = abs(ox * dz - oz * dx) / far; if (along < 0 || along > far - rad * .3) continue; }
      else { along = ox * dx + oz * dz; off = abs(ox * dz - oz * dx); if (along < -rad * .3 || along > much[1]) continue; }
      const m = night ? much : much[0];
      k *= 1 - m * (1 - smooth(rad * .55, rad * 1.25, off));
    }
    return k;
  }
  // The sun comes through the leaves in patches.
  const dapple = P => smooth(.42, .6, fbm(P[0] * .5 + 3.1, P[2] * .34 + 11));
  function light(P, N, { block = 1, sun = 1, through = 0 } = {}) {
    const up = N ? .62 + .38 * N[1] : .85, e = mul(L.amb, up);
    const k = L.key, kd = (N ? max(0, dot(N, k.dir)) + through * max(0, -dot(N, k.dir)) : .55) * sun;
    const to = sub(fire, P), d = hypot(...to), fd = N ? max(0, (dot(N, to) / d + .22) / 1.22) + through * max(0, -dot(N, to) / d) : .7;
    const att = 1 / (1 + (d / L.fire.reach) ** 2) * fd * block, c = L.fire.col;
    return [e[0] + k.col[0] * kd + c[0] * att, e[1] + k.col[1] * kd + c[1] * att, e[2] + k.col[2] * kd + c[2] * att];
  }
  const tone = (alb, e, fog = 0) => { const c = [0, 1, 2].map(i => 1 - exp(-alb[i] * e[i] * L.expo)); return fog ? mix(c, L.haze, fog) : c; };
  const fogAt = Z => night ? .62 * (1 - exp(-max(0, Z - 7) / 30)) : .7 * (1 - exp(-max(0, Z - 7) / 26));

  /** A curved surface: a grid of points in metres, painted square by square. */
  function mesh(P, alb, { nu, nv, both = false, sun = () => 1, block = 1, through = 0, flip = 1, blur = .7, core }) {
    const g = [], b = new Brush();
    for (let i = 0; i <= nu; i++) { g.push([]); for (let j = 0; j <= nv; j++) g[i].push(P(i / nu, j / nv)); }
    const quads = [];
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      const q = [g[i][j], g[i + 1][j], g[i + 1][j + 1], g[i][j + 1]], c = mul(q.reduce((s, p) => add(s, p), [0, 0, 0]), .25);
      let N = unit(cross(sub(q[2], q[0]), sub(q[3], q[1]))); if (core ? dot(N, sub(c, core(c))) < 0 : flip < 0) N = mul(N, -1);
      const seen = dot(N, sub([0, eye, 0], c)) > 0;
      if (!seen) { if (!both) continue; N = mul(N, -1); }
      quads.push([c[2], css(tone(alb((i + .5) / nu, (j + .5) / nv, c), light(c, N, { block, sun: sun(c), through }), fogAt(c[2])), 3), poly(q.map(at))]);
    }
    quads.sort((a, c) => c[0] - a[0]);
    // Colours are kept in the order of depth only where a surface can cover itself.
    let s = ''; if (both) { for (const [, c, d] of quads) { b.put(c, d); if (b.map.size > 12) s += b.seam(); } } else for (const [, c, d] of quads) b.put(c, d);
    return `<g${blur ? ` filter="url(#soft${blur > 1 ? 2 : 1})"` : ''}>${s + b.seam()}</g>`;
  }
  const grain = r() * 99, wood = alb => (u, v) => { const f = noise(u * 7 + 1.5 * noise(u * 9, v * 9) + grain, v * 17), g = noise(u * 26, v * 40 + grain); return mul(alb, .4 + .95 * f ** 1.2 + .25 * (g - .5)); };
  const weave = alb => (u, v) => mul(alb, .85 + .25 * noise(u * 26 + grain, v * 8) - .2 * smooth(.42, .5, abs(((u * 1) % 1) - .5)));
  /** A round log from A to B. */
  function log(A, B, rad, alb = L.bark, { sun, cut = 1, block, cloth = false } = {}) {
    const ax = unit(sub(B, A)), up = unit(cross(ax, abs(ax[1]) > .9 ? [1, 0, 0] : [0, 1, 0])), si = cross(up, ax), bend = r.in(-.03, .03), id = r() * 99;
    const body = mesh((u, v) => { const a = v * TAU, R = rad * (1 + .07 * noise(u * 9 + id, v * 7) - .05); return add(add(add(A, sub(B, A), u), up, cos(a) * R + bend * sin(u * PI)), si, sin(a) * R); },
      cloth ? weave(alb) : wood(alb), { nu: cloth ? 14 : rad < .06 ? 10 : 64, nv: cloth ? 22 : rad < .06 ? 12 : 44, blur: rad < .06 ? .7 : 1.1, sun, block, core: c => add(A, ax, dot(sub(c, A), ax)) });
    let ends = '';
    for (const [E, N] of [[A, mul(ax, -1)], [B, ax]]) if (cut && dot(N, sub([0, eye, 0], E)) > 0) {
      const ring = k => loop(Array.from({ length: 14 }, (_, i) => at(add(add(E, up, cos(i / 14 * TAU) * rad * k), si, sin(i / 14 * TAU) * rad * k))));
      const e = light(E, N, { block, sun: sun ? sun(E) : 1 }), c = cloth ? mul(alb, 1.25) : hex('#b98d5a');
      if (cloth) {                                                 // a rolled blanket ends in a spiral
        const turns = Array.from({ length: 44 }, (_, i) => { const a = i / 44 * TAU * 2.6, q = rad * (.12 + .8 * i / 44); return at(add(add(E, up, cos(a) * q), si, sin(a) * q)).map(n1).join(' '); });
        ends += `<path d="${ring(1)}" fill="${css(tone(c, e))}"/><path d="M${turns.join('L')}" fill="none" stroke="${css(tone(mul(alb, .35), e))}" stroke-width="${n1(max(1, rad * .13 * px(E[2])))}"/>`; continue;
      }
      ends += `<path d="${ring(1.02)}" fill="${css(tone(mul(alb, .7), e))}"/><path d="${ring(.86)}" fill="${css(tone(c, e))}"/><path d="${ring(.55)}" fill="none" stroke="${css(tone(mul(c, .55), e))}" stroke-width="1.4"/><path d="${ring(.26)}" fill="${css(tone(mul(c, .6), e))}"/>`;
    }
    return body + ends;
  }
  /** A stone, a pack, a roll: a ball pulled into shape. */
  function lump(C, [a, b, c], alb, { power = 2, rough = .16, turn = 0, sun, block, low = -.25, n = [26, 14] } = {}) {
    const id = r() * 99, pw = (v, p) => Math.sign(v) * abs(v) ** p, e = 2 / power;
    return mesh((u, v) => {
      const t = u * TAU, p = lerp(low, 1, v) * PI / 2, k = 1 + rough * (fbm(cos(t) * 1.4 + id, sin(t) * 1.4 + p * 1.6) - .5) * 2;
      const x = pw(cos(p), e) * pw(cos(t), e) * a * k, z = pw(cos(p), e) * pw(sin(t), e) * c * k, y = pw(sin(p), e) * b * k;
      return [C[0] + x * cos(turn) - z * sin(turn), C[1] + y, C[2] + x * sin(turn) + z * cos(turn)];
    }, typeof alb === 'function' ? alb : (u, v) => mul(alb, .75 + .5 * fbm(u * 9 + id, v * 5)), { nu: n[0], nv: n[1], sun, block, core: () => C });
  }
  const strap = (pts, w, alb, N = [0, .3, -1], opt) => { const m = pts[floor(pts.length / 2)]; return `<path fill="none" stroke-linecap="round" stroke-linejoin="round" stroke-width="${n1(w * px(m[2]))}" stroke="${css(tone(alb, light(m, unit(N), opt)))}" d="M${pts.map(p => at(p).map(n1).join(' ')).join('L')}"/>`; };
  const contact = (x, z, rx, rz = rx * .5, k = .7) => { const p = at([x, 0, z]), s = px(z); return `<ellipse cx="${n1(p[0])}" cy="${n1(p[1])}" rx="${n1(rx * s)}" ry="${n1(max(3, rz * s * eye / z * 1.1))}" fill="${night ? '#02060c' : '#14200f'}" opacity="${k}" filter="url(#soft3)"/>`; };

  /* ================================================================================ sky and what is far away */
  const gradient = (id, stops, box = 'x1="0" y1="0" x2="0" y2="1"') => defs.push(`<linearGradient id="${id}" ${box}>${stops.map(([o, c, a = 1]) => `<stop offset="${o}" stop-color="${c}" stop-opacity="${a}"/>`).join('')}</linearGradient>`);
  const radial = (id, stops, box = '') => defs.push(`<radialGradient id="${id}" ${box}>${stops.map(([o, c, a = 1]) => `<stop offset="${o}" stop-color="${c}" stop-opacity="${a}"/>`).join('')}</radialGradient>`);
  const soft = (id, d) => defs.push(`<filter id="${id}" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="${d}"/></filter>`);
  soft('soft1', .7); soft('soft2', 1.6); soft('soft3', 7); soft('soft4', 26); soft('soft5', 3.2);
  defs.push(`<filter id="hand" x="0" y="0" width="100%" height="100%" filterUnits="userSpaceOnUse" primitiveUnits="userSpaceOnUse"><feTurbulence type="fractalNoise" baseFrequency=".035" numOctaves="2" seed="4"/><feDisplacementMap in="SourceGraphic" scale="5" xChannelSelector="R" yChannelSelector="G"/></filter>`);
  const top0 = hy * (tall ? .84 : .85), glade = hy + eye * px(24);         // the far edge of the glade

  if (night) {
    gradient('sky', [[0, '#070d1f'], [.3, '#0d1b38'], [.58, '#173354'], [.78, '#2b5069'], [1, '#3b6272']]);
    out.push(`<rect width="${W}" height="${glade + 20}" fill="url(#sky)"/>`);
    // The Milky Way: two noises, one torn by the other.
    defs.push(`<filter id="milk" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".006 .011" numOctaves="5" seed="11"/><feColorMatrix values="0 0 0 0 .62  0 0 0 0 .74  0 0 0 0 .95  1.9 .9 0 0 -1.12"/><feComposite in2="SourceAlpha" operator="in"/></filter>`);
    radial('milkm', [[0, '#fff', .9], [.5, '#fff', .45], [1, '#fff', 0]]);
    defs.push(`<mask id="band"><ellipse cx="0" cy="0" rx="${W * .75}" ry="${H * .16}" fill="url(#milkm)"/></mask>`);
    out.push(`<g transform="translate(${W * .56} ${hy * .34}) rotate(-24)" opacity=".5"><g mask="url(#band)"><rect x="${-W * .8}" y="${-H * .2}" width="${W * 1.6}" height="${H * .4}" fill="#fff" filter="url(#milk)"/></g></g>`);
    const star = new Brush();
    for (let i = 0; i < 560; i++) {
      const x = r() * W, y = r() ** 1.25 * hy * .8, s = r() ** 5, R = .55 + s * 1.7, dim = clamp(1 - y / (hy * .85)) * r.in(.35, 1);
      star.put(css(mix(hex('#1b3558'), r.pick([hex('#ffffff'), hex('#dfeaff'), hex('#fff0d8'), hex('#bcd4ff')]), .25 + .75 * dim * (.4 + s)), 12), `M${n1(x - R)} ${n1(y)}a${n1(R)} ${n1(R)} 0 1 0 ${n1(R * 2)} 0a${n1(R)} ${n1(R)} 0 1 0 ${n1(-R * 2)} 0z`);
    }
    out.push(star.fill());
    defs.push(`<filter id="grain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".85" numOctaves="1" seed="2"/><feColorMatrix values="0 0 0 0 .55  0 0 0 0 .7  0 0 0 0 .9  1.6 0 0 0 -.62"/></filter>`);
    out.push(`<rect width="${W}" height="${glade}" filter="url(#grain)" opacity=".09"/>`);
  } else {
    gradient('sky', [[0, '#86aeb6'], [.2, '#bcc9a8'], [.5, '#f0d796'], [1, '#e2c581']]);
    out.push(`<rect width="${W}" height="${glade + 20}" fill="url(#sky)"/>`);
    radial('sun', [[0, '#fffbe2', 1], [.12, '#fff0bd', .95], [.4, '#ffdf98', .5], [1, '#ffd98a', 0]]);
    out.push(`<circle cx="${W * .07}" cy="${hy * .09}" r="${H * .8}" fill="url(#sun)"/>`);
    const deep = glade - top0;
    gradient('deep', [[0, '#fff', 0], [.1, '#fff', .28], [.2, '#fff', .72], [.32, '#fff', .95], [1, '#fff']]); gradient('deeper', [[0, '#c9bd76'], [.22, '#8f9a62'], [.42, '#536b4c'], [.7, '#486551'], [1, '#6b8565']], 'x1="0" y1="0" x2="1" y2="0"');
    defs.push(`<mask id="deepm"><rect y="${n1(deep)}" width="${W}" height="${n1(top0 + 10)}" fill="url(#deep)"/></mask>`);
    out.push(`<rect y="${n1(deep)}" width="${W}" height="${n1(top0 + 10)}" fill="url(#deeper)" mask="url(#deepm)"/>`);
  }

  /* ---- mountains: a ridge, then its lit slopes */
  function ridge(base, high, rough, seedX, color, lit, fade) {
    const pts = [], step = 9, peak = x => fbm(x / rough + seedX, 1.7) ** 1.5;
    for (let x = -20; x <= W + 20; x += step) pts.push([x, base - high * (peak(x) * 1.9 + .06 * noise(x / 23, seedX) + .035 * noise(x / 9, seedX))]);
    const id = 'm' + round(seedX * 10), low = max(...pts.map(p => p[1]));
    gradient(id, [[0, color], [1, fade]]); gradient(id + 'l', [[0, lit, .95], [.7, lit, .25], [1, lit, 0]]);
    let s = `<path fill="url(#${id})" d="M-20 ${base + 40}L${pts.map(p => p.map(n1).join(' ')).join('L')}L${W + 20} ${base + 40}z"/>`, d = '';
    for (let i = 2; i < pts.length - 2; i++) {
      // A spur runs down from every local top. The side towards the light is painted.
      if (!(pts[i][1] < pts[i - 1][1] && pts[i][1] <= pts[i + 1][1])) continue;
      let j = i; while (j > 1 && pts[j - 1][1] >= pts[j][1] - 3 && i - j < 26) j--;
      if (i - j < 2) continue;
      const fall = (pts[j][1] - pts[i][1]) * 1.5 + 16; let [x, y] = pts[i]; const spur = [];
      for (let k = 1; k <= 7; k++) { x += r.in(-.35, .55) * fall / 9; y += fall / 7; spur.push([x, y]); x -= r.in(0, .5) * fall / 9; spur.push([x, y + fall / 20]); }
      d += 'M' + pts.slice(j, i + 1).map(p => p.map(n1).join(' ')).join('L') + 'L' + spur.map(p => p.map(n1).join(' ')).join('L') + 'z';
    }
    return s + `<path fill="url(#${id}l)" d="${d}"/>`;
  }
  if (night) {
    out.push(`<g filter="url(#soft2)">${ridge(glade - 60, tall ? 300 : 250, 330, 2.3, '#24425f', '#3f6480', '#34596e')}</g>`);
    out.push(`<g filter="url(#soft1)">${ridge(glade - 20, tall ? 200 : 165, 240, 8.1, '#1a3550', '#2b5069', '#2c5064')}</g>`);
  }

  /* ---- mist between the layers */
  function mist(y, h, color, a, seed) {
    const id = 'mist' + seed;
    defs.push(`<filter id="${id}" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".0022 .013" numOctaves="4" seed="${seed}"/><feColorMatrix values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 1.7 0 0 -.42"/><feComposite in="SourceGraphic" operator="in"/></filter>`);
    gradient(id + 'g', [[0, color, 0], [.55, color, a], [1, color, 0]]);
    return `<rect x="0" y="${n1(y - h / 2)}" width="${W}" height="${n1(h)}" fill="url(#${id}g)"/><rect x="0" y="${n1(y - h * .8)}" width="${W}" height="${n1(h * 1.6)}" fill="url(#${id}g)" filter="url(#${id})"/>`;
  }

  /* ================================================================================ trees */
  /** A fir, from the lowest bough to the top: a dark body with torn edges, then the light on its upper side. */
  function fir(b, x, base, h, w, { body, top, warm, n = clamp(round(h / 17), 8, 34), fine = 1 }) {
    const tier = h * .96 / n;
    b.put(css(body(0, 0), 3), poly([[x - w * .035, base], [x - w * .012, base - h * .7], [x + w * .012, base - h * .7], [x + w * .035, base]]));
    for (let i = n - 1; i >= 0; i--) {
      const t = (i + .4) / n, y = base - h + h * .96 * t, half = w * .5 * (.04 + .96 * t ** .82) * r.in(.8, 1.1);
      for (const s of i % 2 ? [-1, 1] : [1, -1]) {
        const len = half * r.in(.72, 1.12), drop = tier * r.in(.55, 1.15) + len * .16, teeth = max(2, round(len / (fine ? 8 : 13)));
        let d = `M${n1(x - s * w * .02)} ${n1(y - tier * .75)}Q${n1(x + s * len * .45)} ${n1(y + drop * .1)} ${n1(x + s * len)} ${n1(y + drop)}`;
        for (let k = teeth - 1; k >= 0; k--) {
          const u = k / teeth, X = x + s * len * u, Y = y + drop * (u * u * .8 + .12) + tier * .5;
          d += `L${n1(X + s * len / teeth * r.in(.1, .7))} ${n1(Y + tier * r.in(.45, 1.05) * (1 - u * .35))}L${n1(X)} ${n1(Y - tier * r.in(0, .15))}`;
        }
        b.put(css(body(t, s), 3), d + 'z');
        if (!top) continue;
        const m = max(2, round(len / (fine ? 9 : 16)));
        for (let k = 0; k < m; k++) {
          const u = (k + r.in(.1, .9)) / m, X = x + s * len * u, Y = y - tier * .75 + (drop + tier * .75) * u * (.55 + .45 * u) + tier * r.in(.02, .3), l = min(len * .5, tier * r.in(.6, 1.2)), c = top(t, s, u);
          if (c) b.put(css(c, 5), `M${n1(X)} ${n1(Y)}q${n1(s * l * .5)} ${n1(l * .02)} ${n1(s * l)} ${n1(l * .5)}q${n1(-s * l * .55)} ${n1(-l * .08)} ${n1(-s * l)} ${n1(-l * .5 + tier * .2)}z`);
        }
      }
    }
  }
  /** A fir close by: sprays of needles hang from every bough, dark below and light above. */
  function spruce(b, x, base, h, w, body, top, n = 34) {
    const tier = h * .97 / n, spray = (X, Y, a, l, c) => { const dx = cos(a) * l, dy = sin(a) * l, ox = -dy * .17, oy = dx * .17; b.put(css(c, 5), `M${n1(X)} ${n1(Y)}q${n1(dx * .4 + ox)} ${n1(dy * .4 + oy)} ${n1(dx)} ${n1(dy)}q${n1(-dx * .6 - ox)} ${n1(-dy * .6 - oy)} ${n1(-dx)} ${n1(-dy)}z`); };
    const side = s => { const p = []; for (let i = 0; i <= n * 2; i++) { const t = i / n / 2; p.push([x + s * w * .5 * (.01 + .36 * t ** .85) * r.in(.7, 1.1) * (t > .96 ? .3 : 1), base - h * .985 + h * .94 * t]); } return p; };
    b.put(css(mul(body(.6, 0), .72), 3), poly([...side(-1), ...side(1).reverse()]));
    for (let i = n - 1; i >= 0; i--) {
      const t = (i + .5) / n, y = base - h + h * .97 * t; if (y < -tier * 4) break;
      const half = w * .5 * (.05 + .95 * t ** .85);
      for (let q = 0; q < 7; q++) { const u = r.in(-1, 1), m = u < 0 ? -1 : 1; spray(x + u * half * .42, y - tier * r.in(.2, 1.1), PI / 2 - u * 1.1 + r.in(-.35, .35), tier * r.in(.7, 1.2), q < 5 ? body(t, m, .2) : mix(body(t, m, .6), top(t, m, .3) ?? body(t, m, .6), .4)); }
      for (const s of i % 2 ? [-1, 1] : [1, -1]) {
        const len = half * (r() < .16 ? r.in(.5, .75) : r.in(.78, 1.16)), drop = len * r.in(.1, .3) + tier * .3, y0 = y - tier * .6, m = max(4, round(len / (tier * .19))), root = r.in(-.09, .12) * half, line = u => [x + s * (root + len * u), y0 + drop * u ** 1.5 - tier * .25 * sin(PI * u)];
        const deep = [], bright = [];
        for (let k = 0; k <= m; k++) {
          const u = clamp((k + r.in(-.4, .4)) / m), [X, Y] = line(u), l = tier * r.in(.8, 1.7) * (1 - .4 * u) * (.8 + .2 * smooth(0, .25, u)), a = lerp(1.35, .42, u ** .8) + r.in(-.3, .3);
          deep.push([X, Y, s > 0 ? a : PI - a, l, body(t, s, u)]);
          for (let q = 0; q < 2; q++) { const c = top(t, s, u); if (c) { const a2 = lerp(.85, .15, u) + r.in(-.35, .35); bright.push([X + r.in(-.2, .2) * tier, Y - tier * r.in(-.05, .16), s > 0 ? a2 : PI - a2, l * r.in(.35, .7), c]); } }
        }
        for (const p of deep) spray(...p); for (const p of bright) spray(...p);
      }
    }
  }
  /** Leaves are dabs of a brush over a ball: dark ones first, the sunny side last. */
  function leaves(b, X, Y, R, size, count, colorOf) {
    const dabs = [];
    for (let i = 0; i < count; i++) {
      const a = r() * TAU, q = sqrt(r()) * 1.04, dx = cos(a) * q, dy = sin(a) * q, nz = sqrt(max(0, 1 - q * q)), N = [dx, -dy, -nz];
      dabs.push([dot(N, L.key.dir) + r.in(-.3, .3), X + dx * R, Y + dy * R * .82, N]);
    }
    dabs.sort((p, q) => p[0] - q[0]);
    for (const [k, x, y, N] of dabs) {
      const s = size * r.in(.6, 1.35), a = r() * TAU, dx = cos(a) * s, dy = sin(a) * s * .8, ox = -dy * .5, oy = dx * .5;
      b.put(css(colorOf(k, N, x, y), 7), `M${n1(x - dx)} ${n1(y - dy)}q${n1(dx + ox)} ${n1(dy + oy)} ${n1(dx * 2)} ${n1(dy * 2)}q${n1(-dx - ox)} ${n1(-dy - oy)} ${n1(-dx * 2)} ${n1(-dy * 2)}z`);
    }
  }
  function broad(x, base, h, w, dab, colorOf, barkOf) {
    // Trunk with two or three boughs, then the crown from the back to the front.
    const b = new Brush(), tw = w * .055;
    b.put(css(barkOf(0)), poly([[x - tw * 1.7, base], [x - tw, base - h * .12], [x - tw * .7, base - h * .6], [x + tw * .5, base - h * .6], [x + tw * .9, base - h * .12], [x + tw * 1.9, base]]));
    b.put(css(barkOf(1)), poly([[x - tw * 1.5, base], [x - tw * .95, base - h * .12], [x - tw * .7, base - h * .6], [x - tw * .3, base - h * .6], [x - tw * .4, base - h * .12], [x - tw * .5, base]]));
    let s = b.seam(.5); const balls = [];
    for (let i = 0; i < 13; i++) { const a = r() * TAU, q = sqrt(r()); balls.push([x + cos(a) * q * w * .36, base - h * .66 + sin(a) * q * h * .24, w * r.in(.15, .25)]); }
    balls.sort((p, q) => p[1] - q[1]);
    for (const [X, Y, R] of balls) { leaves(b, X, Y, R, dab, round(clamp(R * R / (dab * dab) * 2.6, 30, 420)), (k, N, px_, py) => colorOf(k, py, px_)); s += b.fill(); }
    return s;
  }

  const edge = x => abs(x - cx) / (W / 2);
  if (night) {
    // Far away the forest is only a torn edge; closer it gets needles.
    const row = (base, low, high, step, wide, color, id, blur, gap = 0) => {
      const b = new Brush();
      for (let x = -40; x < W + 40; x += step * r.in(.55, 1.35)) {
        const e = edge(x); if (e < gap) continue;
        const h = lerp(low, high, smooth(gap, 1.05, e)) * r.in(.72, 1.15);
        fir(b, x, base + r.in(-4, 5), h, h * wide * r.in(.85, 1.15), { body: t => mul(color, r.in(.86, 1.1) * lerp(1.12, .85, t)), fine: 0 });
      }
      return `<g filter="url(#${blur})">${b.fill()}</g>`;
    };
    out.push(mist(glade - 40, 150, '#5b8796', .5, 3));
    out.push(row(glade, tall ? 90 : 84, tall ? 200 : 190, 19, .42, hex('#234557'), 1, 'soft2'));
    out.push(mist(glade - 8, 110, '#5f8b98', .5, 5));
    out.push(row(glade + 4, tall ? 100 : 92, tall ? 330 : 330, 34, .42, hex('#163142'), 2, 'soft1', .1));
    out.push(mist(glade + 2, 84, '#54808e', .42, 9));
  } else {
    const wall = (base, low, high, step, dab, fog, dark, blur, gap = 0) => {
      let s = ''; const list = [], gold = hex('#d8bf74'), cool = hex('#4f7d6b');
      for (let x = -80; x < W + 80; x += step * r.in(.6, 1.3)) if (edge(x) >= gap) list.push(x);
      for (const x of list.sort(() => r() - .5)) {
        const h = lerp(low, high, smooth(gap, 1, edge(x))) * r.in(.8, 1.12), sunny = clamp(1.1 - x / W * .7), haze = mix(gold, cool, smooth(-.1, .62, x / W));
        if (r() < .42) {
          const b = new Brush(), c = t => mix(tone(mul(L.fir, dark), mul(L.amb, 1.3 - t * .6)), haze, fog);
          if (dab < 9) { spruce(b, x, base + 6, h * 1.12, h * .4, (t, s_, u = .5) => mul(c(t), r.in(.72, .95) * (.8 + .35 * u)), (t, s_, u) => r() < .5 ? mix(c(0), mix(tone(L.leaf, L.key.col), haze, fog * .7), (s_ < 0 ? .5 : .12) * sunny * (1 - t * .5)) : null, 22); s += b.fill(); continue; }
          fir(b, x, base, h * 1.12, h * .42, { body: (t, s_) => mul(c(t), r.in(.9, 1.1)), top: (t, s_, u) => s_ < 0 && r() < .8 ? mix(c(0), mix(tone(L.leaf, L.key.col), haze, fog * .7), .6 * sunny * (1 - t * .5)) : null, fine: dab < 7 });
          s += b.fill();
        } else s += broad(x, base, h, h * r.in(.62, .85), dab, (k, y) => {
          const v = clamp(.5 + .6 * k), hi = clamp((base - y) / h), e = add(mul(L.amb, .4 + .6 * v), L.key.col, v ** 3 * .95 * sunny * smooth(.2, .85, hi));
          return mix(tone(mul(L.leaf, dark * r.in(.85, 1.15)), e), haze, fog);
        }, k => mix(tone(mul(L.bark, .5 + k * .9 * sunny), L.amb), haze, fog));
      }
      return blur ? `<g filter="url(#${blur})">${s}</g>` : s;
    };
    const top = glade - hy * .2;
    out.push(wall(glade, top * .95, top * 1.02, 66, 11, .52, .9, 'soft5'));
    out.push(mist(glade - 110, 380, '#c9c07c', .2, 3));
    out.push(wall(glade + 4, top * .5, top * .95, 92, 8.5, .24, .8, 'soft2', .05));
    out.push(mist(glade - 24, 150, '#d9ca86', .24, 5));
  }

  /* ================================================================================ the glade: grass and everything that stands in it */
  gradient('soil', night ? [[0, '#16303a'], [.35, '#12262c'], [1, '#0a1518']] : [[0, '#8d9a4e'], [.4, '#5d7434'], [1, '#33491f']]);
  const rim = []; for (let x = -20; x <= W + 20; x += 34) rim.push([x, glade - 5 + 9 * noise(x / 90, 4) - 14 * edge(x) ** 2]);
  out.push(`<path fill="url(#soil)" d="M-20 ${H}L${rim.map(p => p.map(n1).join(' ')).join('L')}L${W + 20} ${H}z"/>`);

  {
    // Trodden earth under everything, so that no grass shines through it.
    const p = at([0, 0, F.fireZ]), s = px(F.fireZ), stops = [0, .25, .5, .75, 1].map(t => [t, css(tone(mul(L.soil, .95), light([1.9 * t, 0, F.fireZ - .1], [0, 1, 0], { sun: .55 })), 1), t < .6 ? .95 : t < .9 ? .6 : 0]);
    radial('earth', stops); out.push(`<ellipse cx="${n1(p[0])}" cy="${n1(p[1] + s * .03)}" rx="${n1(s * 1.9)}" ry="${n1(s * 1.9 * eye / F.fireZ * 1.25)}" fill="url(#earth)"/>`);
  }
  const things = [];                                             // [depth, () => svg]
  const put = (z, draw) => things.push([z, draw]);
  const sunAt = P => night ? 1 : (.12 + .88 * dapple(P)) * shade(P);

  camp({ spruce, dapple, put, shades, log, lump, mesh, strap, contact, at, px, light, tone, r, L, F, night, tall, fire, fir, css, sunAt, shade, fogAt, broad, leaves, defs, gradient, radial, out, edge, W, H, cx, hy, glade });

  things.sort((a, b) => b[0] - a[0]);
  const rows = [], ratio = 1.036;
  for (let y = glade - 4 - hy; y < (H - hy) * 1.12; y = max(y + 1.6, y * ratio)) rows.push(y + hy);
  const bare = P => {                                            // trodden ground round the fire and a path to it
    const d = hypot(P[0] * .92, P[2] - fire[2]), way = abs(P[0] - .5 - .9 * sin(P[2] * .38)) / (.3 + .015 * P[2]);
    return max(1 - smooth(.8, 1.75, d + .7 * (noise(P[0] * 2.3, P[2] * 2.3) - .5)), P[2] > fire[2] ? .75 * (1 - smooth(.5, 1.2, way + .4 * noise(P[0] * 3, P[2] * 2))) * (1 - smooth(9, 16, P[2])) : 0);
  };
  const back = [], front = [];
  rows.forEach((y, i) => {
    const Z = groundZ(y), s = px(Z), next = rows[i + 1] ?? y * 1.03, fog = fogAt(Z), target = back;
    while (things.length && things[0][0] > Z) target.push(things.shift()[1]());
    const soil = new Brush(), blade = new Brush(), stem = clamp(s * .0105, .9, 3.4);
    // The earth under the grass, with flat strokes.
    const wide = max(7, s * .1);
    for (let x = -20 + r() * wide; x < W + 20; x += wide * r.in(.3, .7)) {
      const P = [groundX(x, Z), 0, Z], b = bare(P), dry = fbm(P[0] * .45, P[2] * .45), alb = mix(mul(mix(L.grass[0], L.grass[1], dry), .62), mul(L.soil, (.72 + .5 * fbm(P[0] * 2.6, P[2] * 2.6)) * r.in(.93, 1.07)), b);
      const e = light(P, [0, 1, 0], { block: night ? shade(P) : 1, sun: sunAt(P) }), l = wide * r.in(.3, 1.3);
      soil.put(css(tone(alb, e, fog), 5), `M${n1(x)} ${n1(y + r.in(-1.3, 1.3) * (next - y))}l${n1(l)} ${n1(r.in(-.03, .03) * l)}`);
    }
    target.push(`<g filter="url(#soft${Z < 11 ? 2 : 1})" opacity=".72">${soil.line(max(2.6, (next - y) * 1.15))}</g>`);
    const gap = max(3.2, s * .031), tuft = new Map();
    for (let x = -10 + r() * gap; x < W + 10; x += gap * r.in(.4, 1.6)) {
      const P = [groundX(x, Z), .06, Z], b = bare(P); if (r() < b * 1.15) continue;
      const patch = fbm(P[0] * .6 + 5, P[2] * .6), dry = fbm(P[0] * .45, P[2] * .45), h = s * (.05 + .15 * patch * patch * 2.2) * r.in(.6, 1.25) * (1 - b * .6) * (Z < 4 ? 1.1 : 1), lean = (noise(P[0] * .8, P[2] * .8) - .5) * 1.3 + r.in(-.32, .32);
      const alb = mix(mix(L.grass[0], L.grass[1], clamp(dry * 1.6 - .3)), L.grass[2], r() ** 3 * .8);
      const e = light(P, null, { block: night ? shade(P) : 1, sun: sunAt(P) }), c = css(tone(mul(alb, r.in(.7, 1.3)), e, fog), 7);
      blade.put(c, `M${n1(x)} ${n1(y + 1)}q${n1(lean * h * .15)} ${n1(-h * .6)} ${n1(lean * h)} ${n1(-h)}`);
      if (!night && r() < .012 && Z < 13 && patch > .42) { const c2 = r.pick(['#f4ecd0', '#f0cf5a', '#c9a6e8', '#f4ecd0']), X = x + lean * h, Y = y - h, R = max(1.2, s * .017); tuft.set(c2, (tuft.get(c2) ?? '') + `M${n1(X - R)} ${n1(Y)}a${n1(R)} ${n1(R * .8)} 0 1 0 ${n1(R * 2)} 0a${n1(R)} ${n1(R * .8)} 0 1 0 ${n1(-R * 2)} 0z`); }
    }
    target.push(blade.line(stem));
    for (const [c, d] of tuft) target.push(`<path fill="${css(tone(hex(c), light([0, .1, Z], null, { sun: .55 })), 3)}" d="${d}"/>`);
  });
  while (things.length) back.push(things.shift()[1]());
  out.push(back.join(''), front.join(''));

  return { W, H, defs, out, fireAt: at([0, 0, F.fireZ]), unit: px(F.fireZ), near: nearby(), rays: night ? '' : rays(), hy, glade, tall, night, dice: r };

  /* ---- the sun between the leaves */
  function rays() {
    const X = W * .07, Y = -hy * .06, far = hypot(W, H) * 1.05, list = tall ? [[52, 3, .5], [60, 2.2, .7], [68, 3.4, .5], [77, 2, .6]] : [[16, 2.2, .45], [22, 3, .7], [29, 1.6, .55], [35, 3.4, .8], [43, 2, .5], [50, 2.8, .7], [59, 2, .5]];
    const fan = (from, to) => list.slice(from, to).map(([a, w, o]) => { const p = t => { const q = (a + t) * PI / 180; return n1(X + cos(q) * far) + ' ' + n1(Y + sin(q) * far); }; return `<path opacity="${o}" d="M${X} ${n1(Y)}L${p(-w / 2)}L${p(w / 2)}z"/>`; }).join('');
    return `<defs><radialGradient id="ray" gradientUnits="userSpaceOnUse" cx="${X}" cy="${n1(Y)}" r="${n1(far)}"><stop offset="0" stop-color="#fff2c0" stop-opacity=".6"/><stop offset=".35" stop-color="#ffe6a0" stop-opacity=".3"/><stop offset=".8" stop-color="#ffdf90" stop-opacity=".07"/><stop offset="1" stop-color="#ffdf90" stop-opacity="0"/></radialGradient><radialGradient id="bloom"><stop offset="0" stop-color="#fff3c8" stop-opacity=".85"/><stop offset=".25" stop-color="#ffe7a4" stop-opacity=".42"/><stop offset=".6" stop-color="#ffd987" stop-opacity=".13"/><stop offset="1" stop-color="#ffd987" stop-opacity="0"/></radialGradient><filter id="rb" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="9"/></filter></defs>
      <circle cx="${X}" cy="${n1(hy * .09)}" r="${n1(H * (tall ? .45 : .72))}" fill="url(#bloom)"/><g fill="url(#ray)" filter="url(#rb)">${fan(0, 99)}</g>`;
  }
  /** Leaves over our heads, with the sun behind them. */
  function canopy() {
    const b = new Brush(), all = [], n = tall ? 17 : 26, low = hex('#0f2110'), mid = hex('#3c6a24'), hot = hex('#d6cf5c'), sx = W * .07, sy = hy * .09;
    for (const side of [-1, 1]) for (let i = 0; i < n; i++) {
      const u = r() ** 1.2, reach = tall ? .46 : side < 0 ? .36 : .32, X = side < 0 ? lerp(-.03, reach, u) * W : W - lerp(-.03, reach, u) * W, hang = (tall ? 150 : side < 0 ? 185 : 165) * (1 - u) ** .8;
      all.push([X, r.in(-70, hang) - 10, r.in(52, 98) * (1 - u * .35)]);
    }
    let s = '';
    for (const [X, Y, R] of all.sort((p, q) => q[1] - p[1])) {
      leaves(b, X, Y, R, 15, 90, (k, N, x, y) => { const v = clamp(.5 + .55 * k), g = exp(-hypot(x - sx, y - sy) / (W * (tall ? .5 : .2))); return mix(mix(low, mid, v * (.5 + .7 * g + .25)), hot, clamp(v * v * (g * 1.25 + .04))); });
      s += b.fill();
    }
    return `<g filter="url(#nb)">${s}</g>`;
  }
  /* ---- what stands between us and the camp: dark grass, ferns, a bough above */
  function nearby() {
    const g = new Brush(), dark = night ? ['#04090d', '#060d12', '#081218', '#0b181d'] : ['#0f1c0d', '#152610', '#1c3014', '#263c19'];
    const s = tall ? .8 : 1;
    for (let i = 0; i < (tall ? 150 : 330); i++) {
      const x = r.in(-20, W + 20), e = edge(x), h = s * lerp(30, 125, e ** 1.8) * r.in(.35, 1) * (.45 + 1.1 * noise(x / 70, 3)), lean = r.in(-.5, .5) - (x - cx) / W * .5, w = s * r.in(2, 4.4);
      g.put(r.pick(dark), `M${n1(x - w)} ${H + 6}Q${n1(x + lean * h * .2)} ${n1(H - h * .6)} ${n1(x + lean * h)} ${n1(H - h)}Q${n1(x + lean * h * .3 + w)} ${n1(H - h * .5)} ${n1(x + w)} ${H + 6}z`);
    }
    for (const [x, dir, k] of tall ? [[20, 1, .8], [W - 30, -1, .9]] : [[70, 1, 1.15], [210, .4, .8], [W - 60, -1, 1.2], [W - 230, -.5, .75]]) for (let j = 0; j < 6; j++) {
      // One frond: a bent stem with leaflets that get shorter to the tip.
      const a = -PI / 2 + dir * .35 + (j - 2.5) * .33, len = 190 * k * s * r.in(.75, 1.1), c = r.pick(dark); let X = x, Y = H + 14, t = a, d = '';
      for (let q = 0; q < 22; q++) {
        const u = q / 22, st = len / 22; X += cos(t) * st; Y += sin(t) * st; t += (cos(a) >= 0 ? 1 : -1) * .055;
        const l = len * .24 * sin(PI * min(1, u * .86 + .16)) * (1 - u * .4);
        for (const m of [-1, 1]) { const b = t + m * 1.12, ex = X + cos(b) * l, ey = Y + sin(b) * l, ox = cos(t) * st * .55, oy = sin(t) * st * .55; d += `M${n1(X - ox)} ${n1(Y - oy)}Q${n1((X + ex) / 2 + ox)} ${n1((Y + ey) / 2 + oy)} ${n1(ex)} ${n1(ey)}Q${n1((X + ex) / 2 - ox)} ${n1((Y + ey) / 2 - oy)} ${n1(X + ox)} ${n1(Y + oy)}z`; }
      }
      g.put(c, d);
    }
    return `<defs><filter id="nb" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation="1.5"/></filter></defs><g filter="url(#nb)">${g.fill()}</g>` + (night ? '' : canopy());
  }
}

/* ======================================================================================== what the travellers have brought */
function camp(k) {
  const { put, shades, log, lump, mesh, strap, contact, at, px, light, tone, r, L, F, night, tall, fire, fir, sunAt, fogAt, broad, defs, W, H, cx, hy, edge, spruce } = k, Zf = F.fireZ;
  const canvas = hex('#d9c7a0'), red = hex('#a8553c'), blue = hex('#5f7f94'), leather = hex('#7d5334'), iron = hex('#4a4c50'), rope = hex('#c7a878');
  const lit = P => ({ sun: sunAt(P) });
  const S = { sun: sunAt };

  /** A ridge tent. The front looks along -dir; cloth hangs between the pegs. */
  function tent({ x, z, turn, w = 1.15, h = 1.75, len = 2.9, cloth, open = .42, lamp = 0 }) {
    const dir = [sin(turn), 0, cos(turn)], side = [cos(turn), 0, -sin(turn)], O = [x, 0, z];
    const p = (s, y, u) => add(add([O[0], y, O[2]], side, s), dir, u * len), ridge = u => h - .09 * sin(PI * u);
    const id = r() * 50, dirt = (a, b) => .8 + .32 * fbm(a * 3 + id, b * 3) - .22 * smooth(.8, 1, b);
    const wall = s => mesh((u, v) => {
      const sag = .085 * sin(PI * v) * (.65 + .35 * cos(TAU * u * 3)) + .03 * sin(PI * v) * sin(u * 23 + v * 2), y = ridge(u) * (1 - v) + .05 + .07 * v ** 5 * abs(sin(3 * PI * u));
      return p(s * (w * v - sag * .8), y - sag * .35, u + .012 * sin(v * 5));
    }, (u, v) => mul(cloth, dirt(u, v) * (abs(u - .333) < .012 || abs(u - .667) < .012 ? .62 : 1) * (v < .035 ? .8 : 1)), { nu: 42, nv: 20, sun: P => night ? 1 : .25 + .75 * k.shade(P), through: night ? 0 : .35, flip: s, blur: 1 });
    const flap = s => mesh((u, v) => {
      const inner = lerp(open * smooth(0, .5, v), 1, u), wave = .06 * v * sin(u * 11 + s) + .13 * v * (1 - u) ** 3, X = s * w * v * inner;
      return add(p(X, (h - .04) * (1 - v) + .03, 0), dir, -.02 - wave);
    }, (u, v) => mul(cloth, dirt(u + 5, v) * (u < .06 ? 1.25 : 1)), { nu: 16, nv: 22, both: true, sun: P => night ? 1 : .2, flip: s, blur: 1 });
    const P = [O, p(0, h, 0), p(0, h, 1)];
    shades.push([O[0] + dir[0] * len * .5, O[2] + dir[2] * len * .5, w * 1.15, night ? .93 : [.8, 5]]);
    put(z - w * abs(side[2]) * .92, () => {
      const gid = 'in' + round(id * 100), a = at(p(0, h, 0)), b = at(p(0, 0, 0)), glow = lamp ? '#ffb95a' : night ? '#5a3216' : '#4a3a26';
      defs.push(`<linearGradient id="${gid}" gradientUnits="userSpaceOnUse" x1="${n1(a[0])}" y1="${n1(a[1])}" x2="${n1(b[0])}" y2="${n1(b[1])}"><stop offset="0" stop-color="${lamp ? '#7a3d12' : '#0a0705'}"/><stop offset=".55" stop-color="${lamp ? '#d9832f' : '#170e08'}"/><stop offset="1" stop-color="${glow}"/></linearGradient>`);
      const hole = poly([at(p(0, h - .06, .02)), at(p(-w * .98, .03, .02)), at(p(w * .98, .03, .02))]);
      const pole = (A, B, w2 = .05) => strap([A, B], w2, hex('#8a6a45'), [0, .3, -1], lit(A));
      const ropes = [], peg = (A, B) => { ropes.push(strap([A, B], .013, rope, [0, .6, -.6], { sun: .7 })); };
      peg(p(0, h, 0), add(p(0, 0, 0), dir, -1.25)); for (const s of [-1, 1]) for (const u of [0, .5, 1]) peg(p(s * w * .62, ridge(u) * .38, u), p(s * (w + .5), 0, u + (u - .5) * .1));
      const view = [0, F.eye, 0], sees = s => dot(mul(side, s), sub(view, p(s * w * .5, h * .5, .5))) > -.35;
      let s = contact(O[0] + dir[0] * len * .45, O[2] + dir[2] * len * .45, w * 1.7, w * 1.5, .75);
      s += pole(p(0, h * .7, 1), p(0, h + .16, 1));
      for (const m of [-1, 1]) if (sees(m)) s += wall(m);
      s += `<path d="${hole}" fill="url(#${gid})"/>`;
      // A bed inside, seen through the open flaps.
      s += lump(p(.1, .09, .16), [w * .34, .13, .5], red, { power: 3, rough: .1, turn: -turn, n: [28, 14], block: .45 });
      s += flap(-1) + flap(1) + pole(p(-.13, -.0 + h * .93, 0), p(.12, h + .2, -.01)) + pole(p(.13, h * .93, 0), p(-.12, h + .2, -.01)) + ropes.join('');
      return s;
    });
  }

  const seat = (A, B, rad, opt) => { const m = mul(add(A, B), .5); shades.push([m[0], m[2], hypot(B[0] - A[0], B[2] - A[2]) * .5, night ? .75 : [.5, .8]]);
    put(min(A[2], B[2]) - rad * .4, () => contact(m[0], m[2], hypot(B[0] - A[0], B[2] - A[2]) * .62, .32, .8) + log(A, B, rad, L.bark, { sun: sunAt, ...opt })); };
  function pack(x, z, turn, cloth, scale = 1, roll = blue) {
    const q = scale; shades.push([x, z, .24 * q, night ? .7 : [.6, 1]]);
    put(z, () => {
      const c = cos(turn), s = sin(turn), P = (a, b, d) => [x + (a * c - d * s) * q, b * q, z + (a * s + d * c) * q];
      return contact(x, z, .36 * q, .3, .8) + lump([x, .27 * q, z], [.23 * q, .29 * q, .16 * q], cloth, { power: 3.2, rough: .08, turn, low: -.95, sun: sunAt, n: [20, 14] })
        + lump(P(0, .16, -.17), [.14 * q, .11 * q, .06 * q], mul(cloth, .9), { power: 3.4, rough: .05, turn, low: -.95, sun: sunAt })
        + strap([P(-.1, .52, -.1), P(-.1, .4, -.175), P(-.1, .28, -.17)], .03 * q, mul(leather, .7), [0, .3, -1], lit([x, 0, z])) + strap([P(.1, .52, -.1), P(.1, .4, -.175), P(.1, .28, -.17)], .03 * q, mul(leather, .7), [0, .3, -1], lit([x, 0, z]))
        + log(P(-.3, .64, 0), P(.3, .64, 0), .105 * q, roll, { sun: sunAt, cloth: true })
        + strap([P(-.14, .54, -.09), P(-.14, .66, -.11), P(-.14, .755, 0)], .03 * q, mul(leather, .7), [0, .5, -1], lit([x, 0, z])) + strap([P(.14, .54, -.09), P(.14, .66, -.11), P(.14, .755, 0)], .03 * q, mul(leather, .7), [0, .5, -1], lit([x, 0, z]));
    });
  }
  /** A round wooden shield that leans on something. */
  function shield(x, z, rad, turn, lean, cloth) {
    shades.push([x, z, rad * .8, night ? .7 : [.6, .9]]);
    put(z - .02, () => {
      const N = unit([sin(turn) * cos(lean), sin(lean), -cos(turn) * cos(lean)]), si = unit(cross([0, 1, 0], N)), up = cross(N, si), C = [x, rad * cos(lean) + .02, z];
      const disk = (r0, r1, dome, alb) => mesh((u, v) => { const a = u * TAU, R = lerp(r0, r1, v) * rad; return add(add(add(C, si, cos(a) * R), up, sin(a) * R), N, dome * (1 - (R / rad) ** 2)); }, alb, { nu: 32, nv: 5, both: true, sun: sunAt, blur: .5 });
      const face = (u, v) => floor(u * 4) % 2 ? mul(cloth, .85 + .3 * noise(u * 30, v * 4)) : mul(canvas, .72 + .3 * noise(u * 30, v * 4));
      return contact(x, z, rad * .9, .2, .8) + disk(.25, .9, .07, face) + disk(.88, 1.02, .09, () => mul(iron, 1.7)) + disk(0, .27, .16, () => mul(iron, 2));
    });
  }
  function sword(x, z, dx, dz, len = 1.02) {
    put(z - .03, () => { const A = [x, .02, z], B = [x + dx, len, z + dz], P = t => add(A, sub(B, A), t), s = unit(sub(B, A)), side = unit(cross(s, [0, 0, 1]));
      return strap([P(0), P(.74)], .055, hex('#8f9aa6'), [-.2, .3, -1], lit(A)) + strap([P(.02), P(.74)], .016, hex('#e8eef4'), [-.4, .6, -.6], lit(A)) + strap([add(P(.75), side, -.13), add(P(.75), side, .13)], .045, hex('#c49a4a'), [0, .4, -1], lit(A)) + strap([P(.77), P(.95)], .04, leather, [0, .2, -1], lit(A)) + strap([P(.98), P(.985)], .075, hex('#c49a4a'), [0, .4, -1], lit(A)); });
  }
  function hearth(R, count) {
    for (let i = 0; i < count; i++) {
      const a = i / count * TAU + r.in(-.08, .08), x = cos(a) * R, z = Zf + sin(a) * R, q = r.in(.09, .13);
      shades.push([x, z, q * .8, night ? .45 : [.4, .25]]);
      put(z - q * .8, () => contact(x, z, q * 1.5, .12, .7) + lump([x, q * .45, z], [q * r.in(1, 1.3), q * r.in(.75, 1), q], hex('#7b776f'), { rough: .3, turn: r() * 3, sun: sunAt, n: [38, 22] }));
    }
  }
  /** Boughs of a big tree that frame the picture. */
  function trunk(x, z, rad, tilt = 0, tallness = 9) {
    shades.push([x, z, rad * 1.2, night ? .9 : [.9, 9]]);
    put(z - rad * 1.7, () => contact(x, z - rad * .6, rad * 3.1, rad * 2.6, .8) + mesh((u, v) => { const a = u * TAU, R = rad * (1 + 1.1 * exp(-v * tallness * 2.4) * (1 + .5 * sin(a * 5)) - .25 * v + .1 * (noise(cos(a) * 3 + 9, sin(a) * 3 + v * 3) - .5)); return [x + cos(a) * R + tilt * v * v * 9, v * tallness, z + sin(a) * R]; },
      (u, v) => { const f = noise(u * 46 + 3 * noise(u * 8, v * tallness * .7), v * tallness * .85), g = noise(u * 130, v * tallness * 1.6); return mul(L.bark, .24 + 1.3 * f ** 1.5 + .32 * (g - .4)); }, { nu: 150, nv: tallness * 6, sun: P => night ? 1 : .35 + .65 * smooth(.35, .6, noise(P[1] * .9 + x, P[0] * 1.5)), core: c => [x + tilt * (c[1] / tallness) ** 2 * 9, c[1], z], blur: 1.2 }));
  }

  if (night) {
    const near = tall ? [[-3.9, 10.5, 15], [4.2, 11.5, 16], [-6, 13, 17], [6.3, 14, 17]] : [[-9.6, 10.2, 15], [-7.6, 12.6, 15.5], [-11.4, 13, 17], [-6.2, 15.5, 13], [9.3, 10, 15], [7.7, 13, 16], [11.6, 12.4, 17], [6.3, 16.5, 13], [-5.6, 20, 10], [5.4, 20, 10.5]];
    for (const [x, z, h] of near) put(z, () => {
      const b = new Brush(), p = at([x, 0, z]), s = px(z), base = p[1] + 4, high = h * s * .8, bot = base - s * .28;
      const where = (t, m) => [x + m * h * .13 * t, (1 - t) * h * .8 + .5, z - .6], fog = fogAt(z) * .75;
      const body = (t, m, u = .5) => tone(mul(L.fir, r.in(.4, .62) * (.7 + .5 * u)), light(where(t, m || 1), m ? unit([m, -.1, -.55]) : [0, 0, -1], { block: 2.2 }), fog);
      const top = (t, m, u) => { const P = where(t, m); P[0] = x + m * h * .2 * t * u; const e = light(P, unit([m * .75, .45, -.6]), { block: 4.2 }); return r() < .3 + .6 * u ? tone(mul(L.fir, r.in(.9, 1.9)), e, fog) : null; };
      spruce(b, p[0], bot, high, high * .42, body, top, round(clamp(h * 2, 18, 30)));
      return contact(x, z, 1.6, 1.4, .6) + log([x, 0, z], [x, 1.6, z], .17, mul(L.bark, .5), { cut: 0, block: .3 }) + b.fill();
    });
    if (tall) {
      tent({ x: -1.62, z: 7.5, turn: -.62, cloth: canvas });
      tent({ x: 1.95, z: 9.4, turn: .72, cloth: blue, w: 1.05, h: 1.6, lamp: 1 });
      seat([-1.55, .17, 5.75], [-.95, .17, 6.55], .17); seat([1.02, .16, 6.3], [1.65, .16, 5.6], .16);
      pack(1.28, 6.75, .3, leather); shield(-1.42, 5.35, .33, .5, .35, red);
    } else {
      tent({ x: -3.42, z: 7.45, turn: -.74, cloth: canvas, w: 1.28, h: 1.85, len: 3 });
      tent({ x: 3.75, z: 8.4, turn: .8, cloth: red, w: 1.2, h: 1.78 });
      tent({ x: -3.3, z: 14.6, turn: -.3, cloth: blue, w: 1.15, h: 1.65, lamp: 1 });
      seat([-2.1, .19, 5.45], [-1.35, .19, 6.6], .19); seat([1.3, .18, 6.7], [2.2, .18, 5.75], .18);
      pack(1.8, 7.0, .35, leather); pack(-1.85, 7.1, -.5, hex('#6b7048'), .92, red);
      shield(2.62, 5.75, .36, -.55, .4, blue); sword(2.2, 5.55, .3, .3);
    }
    hearth(.44, 13);
  } else {
    if (tall) {
      trunk(-2.75, 8.2, .42, -.05, 15);
      seat([-1.6, .18, 5.7], [-.95, .18, 6.5], .18); seat([1.0, .17, 6.3], [1.75, .17, 5.6], .17);
      pack(-1.15, 6.9, -.3, leather); shield(1.45, 5.35, .33, -.5, .35, blue);
    } else {
      trunk(-6.1, 9, .5, -.03); trunk(6.9, 10, .46, .03);
      seat([-2.1, .19, 5.45], [-1.35, .19, 6.6], .19); seat([1.3, .18, 6.7], [2.3, .18, 5.85], .18);
      pack(-2.5, 6.8, -.45, leather); pack(-3.2, 7.2, .3, hex('#6b7048'), .92, red);
      shield(2.68, 5.9, .37, -.5, .4, blue); sword(2.28, 5.65, .3, .3);
    }
    hearth(.36, 11);
    // Three poles, a chain and the pot.
    const high = tall ? 1.32 : 1.03, top = [0, high, Zf], pole = (x, z) => log([x, 0, Zf + z], add(top, [-x * .14, .1, -z * .14]), .026, hex('#8a6a45'), { sun: () => .9 });
    put(Zf + .4, () => pole(.1, .62)); put(Zf - .36, () => pole(-.62, -.3) + pole(.6, -.32));
    put(Zf - .02, () => {
      const y0 = tall ? .3 : .2, R = tall ? .235 : .215, prof = v => [R * (v < .8 ? sin(PI * (.06 + v * .62)) ** .62 : .93 + (v - .8) * .55), y0 + v * .36];
      const P = (a, v) => { const [q, y] = prof(v); return [cos(a) * q, y, Zf + sin(a) * q]; }, mouth = q => loop(Array.from({ length: 16 }, (_, i) => at([cos(i / 16 * TAU) * R * q, y0 + .36, Zf + sin(i / 16 * TAU) * R * q])));
      const arc = Array.from({ length: 13 }, (_, i) => { const a = PI * i / 12; return [cos(a) * R * 1.02, y0 + .33 + sin(a) * .24, Zf]; });
      return strap([[0, high - .02, Zf], [0, y0 + .55, Zf]], .018, mul(iron, 1.2)) + mesh((u, v) => P(u * TAU, v), (u, v) => mul(iron, .8 + .5 * noise(u * 20, v * 9)), { nu: 36, nv: 14, sun: () => .8, core: c => [0, c[1] < y0 + .12 ? y0 + .2 : c[1], Zf] })
        + `<path d="${mouth(1.02)}" fill="${css(tone(mul(iron, 2), light([0, .7, Zf], [0, 1, 0], { sun: .8 })))}"/><path d="${mouth(.9)}" fill="#3a1c0c"/><path d="${mouth(.78)}" fill="#8a4a1c" opacity=".85"/>` + strap(arc, .02, mul(iron, 1.6), [-.5, .6, -.6], { sun: .8 });
    });
  }
  // Wood that burns.
  put(Zf - (night ? .2 : .1), () => {
    const c = hex('#6b4a33'); let s = contact(0, Zf, .36, .34, .8);
    for (const [a, l, y] of night ? [[2.6, .36, .2], [.55, .36, .22], [3.75, .4, .16], [5.65, .4, .17], [4.75, .36, .12]] : [[2.5, .27, .09], [.6, .27, .1], [3.7, .3, .08], [5.6, .3, .09]]) s += log([cos(a) * l, .06, Zf + sin(a) * l * .8], [cos(a) * -.06, y + .07, Zf - sin(a) * .04], night ? .055 : .045, c, { block: night ? .5 : 1 });
    return s;
  });
}

/** Everything that stands still, as one SVG. */
function still(rest, frame) {
  const { W, H } = frames[frame], p = paint(rest, frame);
  return `<svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg"><defs>${p.defs.join('')}</defs>${p.out.join('')}${p.rays}${p.near}</svg>`;
}
window.camp = { frames, still };
})();
