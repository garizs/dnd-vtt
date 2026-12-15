import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Camera, Check, Minus, Plus, X } from 'lucide-react';
import { colors, coord, defaultReach, exampleSpeed, maxGroup, type Cell, type Token, type Look } from '../../src/table/protocol.ts';
import { healthLimit } from '../../src/table/health.ts';
import { mode, type Send } from './connection.ts';
import { ru } from './ru.ts';

export function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return <dialog ref={ref} onCancel={event => { event.preventDefault(); close(); }} aria-label={title}>
    <header><h2>{title}</h2><button className="icon" aria-label={ru.close} onClick={close}><X /></button></header>
    {children}
  </dialog>;
}

export async function loadImage(file: File) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 20 * 1024 * 1024) throw Error();
  const img = new Image();
  img.src = URL.createObjectURL(file);
  try {
    await img.decode();
    return img;
  } finally { URL.revokeObjectURL(img.src); }
}

function crop(img: HTMLImageElement, canvas: HTMLCanvasElement, zoom = 1, x = 0, y = 0) {
  const scale = zoom * Math.max(canvas.width / img.width, canvas.height / img.height);
  const w = img.width * scale, h = img.height * scale;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#172526';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, (canvas.width - w)/2 + x, (canvas.height - h)/2 + y, w, h);
}

export async function mapImage(file: File) {
  const img = await loadImage(file);
  const canvas = document.createElement('canvas');
  canvas.width = 1920;
  canvas.height = 1080;
  crop(img, canvas);
  for (const quality of [.84, .74, .62]) {
    const data = canvas.toDataURL('image/jpeg', quality);
    if (data.length <= 3_500_000 && data.startsWith('data:image/jpeg;')) return data;
  }
  throw Error('Map too large');
}

export function MapEditor({ img, send, close, preparing }: { img: HTMLImageElement; send: Send; close: () => void; preparing: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => { crop(img, canvas.current!); }, [img]);
  return <Modal title={ru.map} close={close}>
    <canvas className="mapPreview" ref={canvas} width="1920" height="1080" />
    <p>{preparing ? ru.draftMap : ru.mapHint}</p>
    <button className="primary wide" onClick={() => send({ type: 'map', image: canvas.current!.toDataURL('image/jpeg', .84) }, close)}>
      {preparing ? 'Сохранить карту' : ru.useMap}
    </button>
  </Modal>;
}

type Props = {
  token?: Token;
  inCombat?: boolean;
  lockSpeed?: boolean;
  dropped?: { img: HTMLImageElement; name: string };
  at?: Cell;
  heroAt?: Cell;
  code?: string;
  src?: string;
  send: Send;
  disabled: boolean;
  done: (id?: string) => void;
};
export function Editor({ token, inCombat, lockSpeed, dropped, at, heroAt, code, src, send, disabled, done }: Props) {
  const mob = !!at || token?.kind === 'mob';
  const placement = at ?? heroAt;
  const [name, setName] = useState(dropped?.name ?? token?.name ?? '');
  const [color, setColor] = useState<Look['color']>(token?.color ?? colors[mob ? 4 : 0]);
  const [img, setImg] = useState<HTMLImageElement | undefined>(dropped?.img);
  const [removed, setRemoved] = useState(false);
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [start, setStart] = useState(false);
  const [count, setCount] = useState('1');
  // A copied mob starts fresh. Editing appearance must never overwrite combat HP.
  const hpId = useId();
  const [hp, setHP] = useState(String(token?.health?.max || ''));
  const canvas = useRef<HTMLCanvasElement>(null);
  const pointer = useRef({ x: 0, y: 0 });
  useEffect(() => {
    if (img && canvas.current) crop(img, canvas.current, zoom, offset.x, offset.y);
  }, [img, zoom, offset]);

  async function choose(file: File) {
    setLoading(true);
    try {
      setImg(await loadImage(file));
      setZoom(1);
      setOffset({ x: 0, y: 0 });
      setError(false);
    } catch { setError(true); }
    finally { setLoading(false); }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const look = {
      name: name.trim(), color, speed: lockSpeed ? token!.movement!.speed : Number(data.get('speed')),
      reach: data.has('reach') ? Number(data.get('reach')) : undefined,
      portrait: img ? canvas.current!.toDataURL('image/jpeg', .87) : removed ? null : at ? src : undefined,
    };
    const stats = mob ? {
      ac: data.get('ac') ? Number(data.get('ac')) : null,
      note: String(data.get('note') ?? ''),
    } : undefined;
    if (token && !at) send({ type: 'edit', id: token.id, ...look, stats }, done);
    else if (at && stats) send({ type: 'add', ...look, ...stats, hp: hp === '' ? null : Number(hp),
      at, count: Number(count), start, hidden: !start && data.has('secret') }, done);
    else if (heroAt) send({ type: 'addHero', ...look, at: heroAt }, done);
    else send({ type: 'join', ...look, code: String(data.get('code')) }, done);
  }
  return <form className="editor" onSubmit={submit}>
    {code !== undefined && <label>{ru.code}<input defaultValue={code} inputMode="numeric" pattern="[0-9]{4}" maxLength={4} required name="code" placeholder="0000" /></label>}
    <div className="portraitRow">
      <div className="avatar crop" style={{ borderColor: color, color }}>
        {img ? <canvas ref={canvas} width="256" height="256"
          onPointerDown={e => {
            pointer.current = { x: e.clientX, y: e.clientY };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={e => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
            const ratio = 256 / e.currentTarget.clientWidth;
            const scale = zoom * 256 / Math.min(img.width, img.height);
            const limit = (v: number, size: number) => {
              const edge = (size * scale - 256)/2;
              return Math.min(edge, Math.max(-edge, v));
            };
            const dx = e.clientX - pointer.current.x;
            const dy = e.clientY - pointer.current.y;
            pointer.current = { x: e.clientX, y: e.clientY };
            setOffset(p => ({ x: limit(p.x + dx*ratio, img.width), y: limit(p.y + dy*ratio, img.height) }));
          }} /> : src && !removed ? <img alt="" src={src} /> : name.trim()[0]?.toUpperCase() || '?'}
      </div>
      <div>
        <label className="button upload"><Camera />{img || src && !removed ? ru.change : ru.portrait}
          <input type="file" accept="image/png,image/jpeg,image/webp" disabled={loading}
            onChange={e => { const f = e.target.files?.[0]; if (f) void choose(f); e.target.value = ''; }} />
        </label>
        {(img || src && !removed) && <button className="plain" type="button" onClick={() => { setImg(undefined); setRemoved(true); }}>{ru.clear}</button>}
        {img && <small>{ru.crop}</small>}
      </div>
    </div>
    {error && <small role="alert">{ru.badImage}</small>}
    {img && <label>{ru.zoom}<input type="range" min="1" max="4" step=".02" value={zoom}
      onChange={e => { setZoom(Number(e.target.value)); setOffset({ x: 0, y: 0 }); }} /></label>}
    <label>{ru.name}<input required maxLength={32} value={name} autoComplete="off" onChange={e => setName(e.target.value)} /></label>
    <div className={mode === 'gm' ? 'pair' : ''}>
      <label>{ru.speed}<input name="speed" inputMode="numeric" type="number" min="0" max="999" required
        readOnly={lockSpeed} defaultValue={token?.movement?.speed ?? (mob ? exampleSpeed : '')} placeholder={String(exampleSpeed)} /></label>
      {at && <label>{ru.count}<input type="number" min="1" max={maxGroup} required value={count}
        onChange={e => setCount(e.target.value)} /></label>}
      {mode === 'gm' && !at && <ReachField token={token} />}
      {lockSpeed && <small>{ru.speedLock}</small>}
    </div>
    <div><small>{ru.color}</small><div className="colors">
      {colors.map((c, i) => <button key={c} type="button" title={ru.colors[i]} aria-pressed={c === color}
        style={{ color: c }} onClick={() => setColor(c)}><span>{c === color && <Check />}</span></button>)}
    </div></div>
    {mob && <>
      <details open={!at}><summary>{at ? ru.details : 'КД и заметка'}</summary>
      <div className={at ? 'pair mob-stats' : ''}>
        {at && <div className="initial-health"><label htmlFor={hpId}>Максимум HP</label><span className="counter">
          <button type="button" aria-label={'− ' + ru.hp} onClick={() => setHP(Number(hp) > 1 ? String(Number(hp)-1) : '')}><Minus /></button>
          <input id={hpId} type="number" min="1" max={healthLimit} value={hp} placeholder="—" onChange={e => setHP(e.target.value)} />
          <button type="button" aria-label={'+ ' + ru.hp} onClick={() => setHP(String(Math.min(healthLimit, Number(hp)+1)))}><Plus /></button>
        </span></div>}
        <label>{ru.ac}<input type="number" name="ac" min="0" max="999" defaultValue={token?.stats?.ac ?? ''} /></label>
        {at && <ReachField token={token} />}
      </div>
      <label>{ru.note}<textarea name="note" maxLength={400} rows={2} defaultValue={token?.stats?.note} /></label>
      </details>
      {at && !inCombat && <label className="check"><input type="checkbox" checked={start}
        onChange={e => setStart(e.target.checked)} />{ru.ambushStart}</label>}
      {at && (start ? <small>{ru.firstTurn}</small> :
        <label className="check"><input type="checkbox" name="secret" defaultChecked />{ru.ambush}</label>)}
    </>}
    <button className="primary wide" disabled={!name.trim() || disabled || loading}>
      {placement ? ru.create + ' · ' + coord(placement) : token ? ru.save : ru.enter}
    </button>
  </form>;
}

function ReachField({ token }: { token?: Token }) {
  return <label>Досягаемость, фт
    <input name="reach" type="number" inputMode="numeric" min={0} max={999} required
      defaultValue={token?.reach ?? defaultReach} />
  </label>;
}
