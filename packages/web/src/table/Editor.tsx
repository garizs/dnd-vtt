import { msg } from './i18n.ts';
import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Camera, Check } from 'lucide-react';
import { colors, exampleSpeed, type Look, type Token } from '@vtt/shared/table/protocol.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import type { Send } from './connection.ts';
import { ru } from './ru.ts';

export async function loadImage(file: File) {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 20 * 1024 * 1024) throw Error();
  const img = new Image();
  img.src = URL.createObjectURL(file);
  try {
    await img.decode();
    return img;
  } finally { URL.revokeObjectURL(img.src); }
}

export function crop(img: HTMLImageElement, canvas: HTMLCanvasElement, zoom = 1, x = 0, y = 0) {
  const scale = zoom * Math.max(canvas.width / img.width, canvas.height / img.height);
  const w = img.width * scale, h = img.height * scale;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#172526';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, (canvas.width - w)/2 + x, (canvas.height - h)/2 + y, w, h);
}

type Props = {
  token?: Token; lockSpeed?: boolean;
  /** The code of the table for a new hero. noCode: it is not written yet, and the page asks for it. */
  code?: string; noCode?: () => void;
  src?: string; send: Send; disabled: boolean; done: () => void;
};
/** Пятый цвет у врагов: вошедшему без листа он сам не выпадает. */
const guests = colors.filter(color => color !== colors[4]);

/** The name, the picture and the colour of a hero without a sheet: at the door and later from the table. */
export function Editor({ token, lockSpeed, code, noCode, src, send, disabled, done }: Props) {
  const [name, setName] = useState(token?.name ?? '');
  // A phone at the door does not know whose colours are taken: eight newcomers of one colour could not be told apart.
  const [color, setColor] = useState<Look['color']>(token?.color ?? guests[Math.floor(Math.random() * guests.length)]!);
  const [img, setImg] = useState<HTMLImageElement>();
  // Undefined inherits the live portrait. Null explicitly removes it on edit.
  const [portrait, setPortrait] = useState<null>();
  const current = portrait === undefined ? src : portrait;
  const [figureRevision] = useState(token?.figureRevision);
  const [error, setError] = useState(false);
  const [problem, setProblem] = useState<string>();
  const hint = useId();
  const [loading, setLoading] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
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
    const field = event.currentTarget.querySelector<HTMLInputElement>('input:invalid');
    if (field) {
      setProblem(field.name);
      field.focus();
      return;
    }
    if (code !== undefined && !/^\d{4}$/.test(code)) return noCode?.();
    const data = new FormData(event.currentTarget);
    const look = {
      name: name.trim(), color, speed: lockSpeed ? token!.movement!.speed : Number(data.get('speed')),
      portrait: img ? canvas.current!.toDataURL('image/jpeg', .87) : portrait,
    };
    if (token) send({ type: 'edit', id: token.id, ...look, figureRevision }, done);
    else send({ type: 'join', ...look, code: code! }, done);
  }
  return <form className="editor" data-testid={testId('figure-form')} onSubmit={submit} noValidate>
    <div className="portraitRow">
      <div className="avatar crop" style={{ borderColor: color, color }}>
        {img ? <canvas ref={canvas} data-testid={testId('figure-form-crop')} width="256" height="256"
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
          }} /> : current ? <img alt="" src={current} data-testid={testId('figure-form-picture')} /> : name.trim()[0]?.toUpperCase() || '?'}
      </div>
      <div>
        <label className="button upload"><Camera />{img || current ? ru.change : ru.portrait}
          <input type="file" data-testid={testId('figure-form-file')} accept="image/png,image/jpeg,image/webp" disabled={loading}
            onChange={e => { const f = e.target.files?.[0]; if (f) void choose(f); e.target.value = ''; }} />
        </label>
        {(img || current) && <button className="plain" type="button" onClick={() => { setImg(undefined); setPortrait(null); }}>{ru.clear}</button>}
        {img && <small>{ru.crop}</small>}
      </div>
    </div>
    {error && <small role="alert">{ru.badImage}</small>}
    {img && <label>{ru.zoom}<input type="range" min="1" max="4" step=".02" value={zoom}
      onChange={e => { setZoom(Number(e.target.value)); setOffset({ x: 0, y: 0 }); }} /></label>}
    <label className="editor-name">{ru.name}<input data-testid={testId('figure-form-name')} required maxLength={32} value={name} autoComplete="off" onChange={e => setName(e.target.value)} /></label>
    <div>
      <label>{ru.speed}<input data-testid={testId('figure-form-speed')} name="speed" inputMode="numeric" type="number" min="0" max="999" required
        readOnly={lockSpeed} placeholder={msg`Например, ${exampleSpeed}`} defaultValue={token?.movement?.speed ?? (code !== undefined ? exampleSpeed : '')}
        aria-invalid={problem === 'speed'} aria-describedby={problem === 'speed' ? hint : undefined} onInput={() => setProblem(undefined)} />
        {/* SRD 5.1 pp. 3, 5, 6: the dwarf, the halfling and the gnome walk 25 feet. */}
        {code !== undefined && problem !== 'speed' && <small>{msg('Обычно 30. У дварфа, полурослика и гнома 25')}</small>}</label>
      {problem === 'speed' && <small id={hint} role="alert">{msg('Укажите скорость героя в футах за ход. Введите целое число от 0 до 999.')}</small>}
      {lockSpeed && <small>{ru.speedLock}</small>}
    </div>
    <div><small>{ru.color}</small><div className="colors">
      {colors.map((c, i) => <button key={c} type="button" data-testid={testId('figure-form-color')} data-index={i} title={ru.colors[i]} aria-pressed={c === color}
        style={{ color: c }} onClick={() => setColor(c)}><span>{c === color && <Check />}</span></button>)}
    </div></div>
    <button className="primary wide" data-testid={testId('figure-form-save')} disabled={!name.trim() || disabled || loading}>
      {token ? ru.save : ru.enter}
    </button>
  </form>;
}
