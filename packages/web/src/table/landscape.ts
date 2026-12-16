/** An original, deterministic map for the rehearsal. Draw once, independent of moves. */
export function paint(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext('2d')!;
  let seed = 732;
  function rand() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const pick = (colors: string[]) => colors[Math.floor(rand() * colors.length)]!;
  function oval(x: number, y: number, w: number, h: number, color: string, angle = 0) {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.ellipse(x, y, w, h, angle, 0, 2 * Math.PI);
    ctx.fill();
  }
  function line(path: Path2D, color: string, width: number) {
    ctx.lineWidth = width;
    ctx.strokeStyle = color;
    ctx.stroke(path);
  }
  function stone(x: number, y: number, w: number, h: number, angle: number, color: string) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle);
    for (const [offset, fill] of [[7, '#17232180'], [3, '#4a4c3e'], [0, '#c9b790'], [1.8, color]] as const) {
      ctx.beginPath();
      ctx.roundRect(-w/2, -h/2 + offset, w, h, 3);
      ctx.fillStyle = fill;
      ctx.fill();
    }
    ctx.restore();
  }
  ctx.fillStyle = '#556345';
  ctx.fillRect(0, 0, 1600, 900);
  for (let i = 0; i < 2600; i++) {
    oval(1600*rand(), 900*rand(), 10+rand()*85, rand()*52, pick(['#ad995420', '#283e3222', '#89975622']), rand()*6);
  }
  const trail = new Path2D('M-50 683 Q262 730 420 562 T815 450 C1044 440 1099 539 1269 369 T1680 268');
  const river = new Path2D('M539 -100 C492 155 862 155 810 436 S593 732 852 1000');
  line(trail, '#a69a6d44', 161);
  line(trail, '#aa906da6', 122);
  for (let i = 0; i < 20000; i++) {
    const x = rand()*1600, y = rand()*900;
    oval(x, y, rand()*6, rand()*3, pick(['#e9d29830','#2a352639','#efcb891f']), rand()*4);
  }
  line(river, '#2a3829b0', 234);
  line(river, '#b3a778', 198);
  line(river, '#254f4d', 183);
  line(river, '#336862', 148);
  line(river, '#326060', 112);
  for (let i = 0; i < 16000; i++) {
    const x = 400+rand()*600, y = rand()*900;
    ctx.lineWidth = 225;
    if (!ctx.isPointInStroke(river, x, y)) continue;
    ctx.lineWidth = 174;
    if (ctx.isPointInStroke(river, x, y)) {
      const s = rand()*20;
      line(new Path2D(`M${x} ${y}q${Math.sin((432-y)/125)*s} ${s} 0 ${s*1.3}`), pick(['#c5f2ca35', '#162b3826']), rand()*2);
    } else {
      const s = 2+rand()*9;
      oval(x, y+3, s, .72*s, '#1d2c2b91');
      oval(x, y, s, .7*s, pick(['#827e65', '#515d4a', '#b6a883']), rand());
    }
  }
  // Flagstone bridge and broken circular foundation on the east bank.
  ctx.save();
  ctx.translate(801, 450);
  ctx.rotate(.045);
  ctx.fillStyle = '#15242685';
  ctx.fillRect(-173, -71, 346, 181);
  const stones = ['#928971', '#a3967b', '#877f69', '#998f74'];
  for (let x = -4; x <= 4; x++) {
    for (let y = -1; y <= 1; y++) stone(x*38, y*40, 37, 39, rand()*.04, pick(stones));
    for (const y of [-74, 74]) stone(x*38, y, 37, 20, rand()*.07, '#afa182');
  }
  for (const x of [-156, 156]) for (const y of [-73, 73]) stone(x,y,35,34,0,'#bca984');
  ctx.restore();
  for (const radius of [180, 215]) for (let i = 0; i < 36; i++) {
    if (i > 15 && i < 21 || i > 29 && i < 35 || rand() < .23) continue;
    const a = i * Math.PI / 18;
    stone(1250+Math.cos(a)*radius, 460+Math.sin(a)*radius, radius*.159, 28, a+1.57+rand()*.08, pick(stones));
  }
  for (let i = 0; i < 13; i++) {
    const a = i * 2 * Math.PI / 13;
    stone(1250 + Math.cos(a)*70, 460+Math.sin(a)*70, 31, 19, a+1.57, pick(stones));
  }
  // Irregular crowns in layers, with a dark outline and a sunlit edge.
  function tree(x: number, y: number, r: number) {
    oval(x+12,y+20,r*1.1,r,'#0c191987');
    const tint = rand();
    for (let j = 0; j < 5; j++) {
      const size = r*(1-j*.17);
      const shape = new Path2D();
      for (let k = 0; k < 44; k++) {
        const a = k*Math.PI/22, d = size*(k%2 ? .57+rand()*.26 : .79+rand()*.31);
        shape.lineTo(x+Math.cos(a)*d-j*1.4, y+Math.sin(a)*d-j*2);
      }
      shape.closePath();
      ctx.fillStyle = `hsl(${101+tint*48} 26% ${13+j*5+tint*4}%)`;
      ctx.fill(shape);
      line(shape, '#13271fb0', 1.6);
    }
  }
  for (let i = 0; i < 560; i++) {
    const x = rand()*1660-30, y = rand()*960-30;
    ctx.lineWidth = 250;
    if (ctx.isPointInStroke(river,x,y) || ctx.isPointInStroke(trail,x,y)) continue;
    if (Math.hypot(x-1250,y-460) < 255) continue;
    if (Math.min(x, y, 1600-x, 900-y) > 120 && Math.hypot(x-280,y-220) > 120 && rand() < .84) continue;
    tree(x,y,19+rand()*50);
  }
  const pixels = ctx.getImageData(0,0,1600,900);
  for (let i=0; i<pixels.data.length; i+=4) {
    const noise = rand()*23-11;
    for (let j=0; j<3; j++) pixels.data[i+j] = pixels.data[i+j]! + noise;
  }
  ctx.putImageData(pixels,0,0);
}
