import { msg } from './i18n.ts';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Camera, Check, Minus, Plus } from 'lucide-react';
import { colors, coord, defaultReach, exampleSpeed, maxGroup, type Cell, type Token, type Look } from '@vtt/shared/table/protocol.ts';
import type { LibraryInput, LibraryItem } from '@vtt/shared/table/library.ts';
import { creature, type Creature, type MobTemplate } from '@vtt/shared/table/bestiary.ts';
import { healthLimit } from '@vtt/shared/table/health.ts';
import { mode, type Send } from './connection.ts';
import { CreatureFields } from './CreatureFields.tsx';
import { Library, type LibraryOrigin } from './Library.tsx';
import { Modal } from './Modal.tsx';
import { ru } from './ru.ts';

export { Modal };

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
      {preparing ? msg('Сохранить карту') : ru.useMap}
    </button>
  </Modal>;
}

function personalTemplate(mob?: MobTemplate): mob is MobTemplate & LibraryOrigin {
  return !!mob && 'id' in mob && 'updatedAt' in mob && 'usedAt' in mob;
}

type Props = {
  token?: Token;
  template?: MobTemplate;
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
export function Editor({ token, template, inCombat, lockSpeed, dropped, at, heroAt, code, src, send, disabled, done }: Props) {
  const mob = !!at || token?.kind === 'mob';
  const placement = at ?? heroAt;
  const initial = at ? template : undefined;
  const [origin, setOrigin] = useState<LibraryOrigin | undefined>(personalTemplate(initial) ? initial : undefined);
  const [name, setName] = useState(initial?.name ?? dropped?.name ?? token?.name ?? '');
  const [color, setColor] = useState<Look['color']>(initial?.color ?? token?.color ?? colors[mob ? 4 : 0]);
  const [img, setImg] = useState<HTMLImageElement | undefined>(dropped?.img);
  // Undefined inherits the live portrait. Null explicitly removes it on edit.
  const [portrait, setPortrait] = useState<string | null | undefined>(initial?.image);
  const current = portrait === undefined ? src : portrait;
  const [speed, setSpeed] = useState(String(initial?.speed ?? token?.movement?.speed ?? (mob ? exampleSpeed : '')));
  const [reach, setReach] = useState(String(initial?.reach ?? token?.reach ?? defaultReach));
  const [ac, setAC] = useState(String((initial ?? token?.stats)?.ac ?? ''));
  const [note, setNote] = useState((initial ?? token?.stats)?.note ?? '');
  const [traits, setTraits] = useState<Creature | undefined>((initial ?? token?.stats)?.creature);
  const [figureRevision] = useState(token?.figureRevision);
  const checked = traits && creature.safeParse(traits);
  const invalid = checked?.success === false;
  const [error, setError] = useState(false);
  const [loading, setLoading] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [start, setStart] = useState(false);
  const [count, setCount] = useState('1');
  // A copied mob starts fresh. Editing appearance must never overwrite combat HP.
  const hpId = useId();
  const [hp, setHP] = useState(String((initial ? initial.hp : token?.health?.max) || ''));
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
  function selectedPortrait() {
    return img ? canvas.current!.toDataURL('image/jpeg', .87) : current;
  }
  const canSaveMob = mob && speed !== '' && reach !== '';
  function drafts() {
    const image = selectedPortrait() ?? null;
    const entries: LibraryInput[] = [];
    if (canSaveMob) entries.push({
      kind: 'mob', name, image, color, note, speed: Number(speed), reach: Number(reach),
      ac: ac === '' ? null : Number(ac), hp: hp === '' ? null : Number(hp),
      creature: checked?.data,
    });
    if (image) entries.push({ kind: 'portrait', name, image, note: '' });
    return entries;
  }
  function apply(item: LibraryItem) {
    if (item.kind === 'handout') return;
    setError(false);
    setImg(undefined);
    setPortrait(item.image);
    if (item.kind === 'mob' && mob) {
      setOrigin(item);
      setName(item.name);
      setColor(item.color);
      setSpeed(String(item.speed));
      setReach(String(item.reach));
      setAC(String(item.ac ?? ''));
      setNote(item.note);
      setTraits(item.creature);
      // Also retain the template HP when editing a placed token. This draft
      // value is only submitted on placement or library save, never on edit.
      setHP(String(item.hp ?? ''));
    }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (invalid) return;
    const data = new FormData(event.currentTarget);
    const look = {
      name: name.trim(), color, speed: lockSpeed ? token!.movement!.speed : Number(data.get('speed')),
      reach: data.has('reach') ? Number(data.get('reach')) : undefined,
      portrait: img || at ? selectedPortrait() : portrait,
    };
    const stats = mob ? {
      ac: data.get('ac') ? Number(data.get('ac')) : null,
      note: String(data.get('note') ?? ''),
      creature: checked?.data,
    } : undefined;
    if (token && !at) send({ type: 'edit', id: token.id, ...look, stats, figureRevision }, done);
    else if (at && stats) send({ type: 'add', ...look, ...stats, hp: hp === '' ? null : Number(hp),
      figure: token?.figure, reveal: data.has('unidentified') ? { name: false, portrait: false } : token?.reveal,
      dossier: token?.stats?.creature?.srd === stats.creature?.srd ? token?.dossier : undefined,
      at, count: Number(count), start, hidden: !start && data.has('secret') }, done);
    else if (heroAt) send({ type: 'addHero', ...look, at: heroAt }, done);
    else send({ type: 'join', ...look, code: String(data.get('code')) }, done);
  }
  return <form className="editor" onSubmit={submit}>
    {code !== undefined && <label>{ru.code}<input defaultValue={code} inputMode="numeric" pattern="[0-9]{4}" maxLength={4} required name="code" placeholder="0000" /></label>}
    {mode === 'gm' && <Library kind={mob ? 'mob' : 'portrait'} editing={!!token && !at}
      disabled={disabled || loading} choose={apply} origin={origin} updated={setOrigin}
      drafts={!invalid && (canSaveMob || img || current) ? drafts : undefined} />}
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
          }} /> : current ? <img alt="" src={current} /> : name.trim()[0]?.toUpperCase() || '?'}
      </div>
      <div>
        <label className="button upload"><Camera />{img || current ? ru.change : ru.portrait}
          <input type="file" accept="image/png,image/jpeg,image/webp" disabled={loading}
            onChange={e => { const f = e.target.files?.[0]; if (f) void choose(f); e.target.value = ''; }} />
        </label>
        {(img || current) && <button className="plain" type="button" onClick={() => { setImg(undefined); setPortrait(null); }}>{ru.clear}</button>}
        {img && <small>{ru.crop}</small>}
      </div>
    </div>
    {error && <small role="alert">{ru.badImage}</small>}
    {img && <label>{ru.zoom}<input type="range" min="1" max="4" step=".02" value={zoom}
      onChange={e => { setZoom(Number(e.target.value)); setOffset({ x: 0, y: 0 }); }} /></label>}
    <label className="editor-name">{ru.name}<input required maxLength={32} value={name} autoComplete="off" onChange={e => setName(e.target.value)} /></label>
    <div className={mode === 'gm' ? 'pair' : ''}>
      <label>{ru.speed}<input name="speed" inputMode="numeric" type="number" min="0" max="999" required
        readOnly={lockSpeed} placeholder={String(exampleSpeed)} {...(mode === 'gm'
          ? { value: speed, onChange: event => setSpeed(event.target.value) }
          : { defaultValue: token?.movement?.speed ?? '' })} /></label>
      {at && <label>{ru.count}<input type="number" min="1" max={maxGroup} required value={count}
        onChange={e => setCount(e.target.value)} /></label>}
      {mode === 'gm' && !at && <ReachField value={reach} change={setReach} />}
      {lockSpeed && <small>{ru.speedLock}</small>}
    </div>
    <div><small>{ru.color}</small><div className="colors">
      {colors.map((c, i) => <button key={c} type="button" title={ru.colors[i]} aria-pressed={c === color}
        style={{ color: c }} onClick={() => setColor(c)}><span>{c === color && <Check />}</span></button>)}
    </div></div>
    {mob && <>
      <details open={!at}><summary>{at ? ru.details : msg('КД и заметка')}</summary>
      <div className={at ? 'pair mob-stats' : ''}>
        {at && <div className="initial-health"><label htmlFor={hpId}>{msg('Максимум HP')}</label><span className="counter">
          <button type="button" aria-label={'− ' + ru.hp} onClick={() => setHP(Number(hp) > 1 ? String(Number(hp)-1) : '')}><Minus /></button>
          <input id={hpId} type="number" min="1" max={healthLimit} value={hp} placeholder="—" onChange={e => setHP(e.target.value)} />
          <button type="button" aria-label={'+ ' + ru.hp} onClick={() => setHP(String(Math.min(healthLimit, Number(hp)+1)))}><Plus /></button>
        </span></div>}
        <label>{ru.ac}<input type="number" name="ac" min="0" max="999" value={ac} onChange={event => setAC(event.target.value)} /></label>
        {at && <ReachField value={reach} change={setReach} />}
      </div>
      <label>{ru.note}<textarea name="note" maxLength={400} rows={2} value={note} onChange={event => setNote(event.target.value)} /></label>
      </details>
      <CreatureFields value={traits} onChange={setTraits} issues={checked?.error?.issues} />
      {at && !inCombat && <label className="check"><input type="checkbox" checked={start}
        onChange={e => setStart(e.target.checked)} />{ru.ambushStart}</label>}
      {at && (start ? <small>{ru.firstTurn}</small> :
        <label className="check"><input type="checkbox" name="secret" defaultChecked />{ru.ambush}</label>)}
      {at && <label className="check"><input type="checkbox" name="unidentified" />
        {msg('До опознания показывать «???» без портрета и свойств')}</label>}
    </>}
    <button className="primary wide" disabled={!name.trim() || disabled || loading || invalid}>
      {placement ? ru.create + ' · ' + coord(placement) : token ? ru.save : ru.enter}
    </button>
  </form>;
}

function ReachField({ value, change }: { value: string; change: (value: string) => void }) {
  return <label>{msg('Досягаемость, фт')}
    <input name="reach" type="number" inputMode="numeric" min={0} max={999} required
      value={value} onChange={event => change(event.target.value)} />
  </label>;
}
