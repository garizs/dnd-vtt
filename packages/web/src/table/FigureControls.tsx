import { msg } from './i18n.ts';
import { useEffect, useId, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { ArrowUp, ChevronDown, RotateCcw, RotateCw } from 'lucide-react';
import { emblems } from './HeroSymbol.tsx';
import { sizeNames } from '@vtt/shared/table/bestiary.ts';
import { figureOf, sideNames, span, type Figure } from '@vtt/shared/table/footprint.ts';
import type { Token } from '@vtt/shared/table/protocol.ts';
import type { Send } from './connection.ts';
import './figure-controls.css';

type Props = { token: Token; send: Send; disabled: boolean; openRef?: Ref<HTMLButtonElement> };
type Draft = Pick<Figure, 'size' | 'side' | 'emblem'> & { revision: number; facing: string; space: string };

function Editor({ token, send, disabled, openRef }: Props) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>();
  const box = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useImperativeHandle(openRef, () => trigger.current!, []);
  const panel = useId();
  const saved = figureOf(token);
  const revision = token.figureRevision ?? 0;
  const current: Draft = draft ?? {
    revision, size: saved.size, side: saved.side, emblem: saved.emblem, facing: String(saved.facing), space: String(saved.space ?? 4),
  };
  const conflict = current.revision !== revision;
  const { size, side } = current;
  const facing = Number(current.facing);
  const space = Number(current.space);
  const big = size === 'gargantuan';
  const validAngle = current.facing !== '' && Number.isInteger(facing) && facing >= 0 && facing < 360;
  const validSpace = !big || (Number.isInteger(space) && space >= 4 && space <= 8);
  const figure: Figure = { size, side, facing, ...(current.emblem && { emblem: current.emblem }), ...(big ? { space } : {}) };
  const width = validSpace ? span({ figure }) : undefined;
  const changed = current.emblem !== saved.emblem || size !== saved.size || side !== saved.side || facing !== saved.facing || (big && space !== (saved.space ?? 4));
  const canSave = !disabled && !conflict && validAngle && validSpace && changed;
  useEffect(() => { if (open) box.current?.scrollIntoView({ block: 'nearest' }); }, [open, big, conflict]);

  function cancel() {
    setDraft(undefined);
    setOpen(false);
    trigger.current?.focus({ preventScroll: true });
  }

  return <div className="figure-controls" ref={box} onKeyDown={e => {
    if (open && e.key === 'Escape') { e.preventDefault(); cancel(); }
  }}>
    <button className="figure-toggle" type="button" data-testid="figure-toggle" ref={trigger}
      aria-controls={open ? panel : undefined} aria-expanded={open} onClick={() => setOpen(!open)}>
      <ChevronDown />{msg('Фигура')}
      <span>{draft && !open ? msg('Черновик') : sizeNames[saved.size] + ' · ' + sideNames[saved.side]}</span>
      <ArrowUp aria-hidden style={{ transform: 'rotate(' + saved.facing + 'deg)' }} />{saved.facing}°
    </button>
    {open && <form id={panel} onSubmit={e => {
      e.preventDefault();
      if (canSave) send({ type: 'figure', id: token.id, revision, figure }, cancel);
    }}>
      <label>{msg('Размер')}
        <select data-testid="figure-size" disabled={disabled || conflict} value={size}
          onChange={e => setDraft({ ...current, size: e.target.value as Figure['size'] })}>
          {Object.entries(sizeNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
      </label>
      <label>{msg('Сторона')}
        <select data-testid="figure-side" disabled={disabled || conflict} value={side}
          onChange={e => setDraft({ ...current, side: e.target.value as Figure['side'] })}>
          {Object.entries(sideNames).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
        </select>
      </label>
      <label className="figure-emblem">{msg('Эмблема класса на карте и в очереди')}
        <select data-testid="figure-emblem" disabled={disabled || conflict} value={current.emblem ?? ''}
          onChange={e => setDraft({ ...current, emblem: (e.target.value || undefined) as Figure['emblem'] })}>
          <option value="">{msg('Без эмблемы')}</option>
          {Object.entries(emblems).map(([id, [, name]]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
      <div className="figure-angle">
        <button type="button" title={msg("Повернуть на 90° влево")} aria-label={msg("Повернуть на 90° влево")}
          disabled={disabled || conflict || !validAngle}
          onClick={() => setDraft({ ...current, facing: String((facing + 270) % 360) })}><RotateCcw /></button>
        <label>{msg('Поворот, °')}
          <input data-testid="figure-facing" type="number" min="0" max="359" required inputMode="numeric"
            disabled={disabled || conflict} value={current.facing} aria-invalid={!validAngle}
            onChange={e => setDraft({ ...current, facing: e.target.value })} />
        </label>
        <button type="button" title={msg("Повернуть на 90° вправо")} aria-label={msg("Повернуть на 90° вправо")}
          disabled={disabled || conflict || !validAngle}
          onClick={() => setDraft({ ...current, facing: String((facing + 90) % 360) })}><RotateCw /></button>
      </div>
      {big ? <label>{msg('Ширина, 4–8 клеток')}
        <input data-testid="figure-space" type="number" min="4" max="8" required inputMode="numeric"
          value={current.space} disabled={disabled || conflict} aria-invalid={!validSpace}
          onChange={e => setDraft({ ...current, space: e.target.value })} />
      </label> : <span className="figure-width">{width} × {width}</span>}
      <small className="figure-direction">
        <ArrowUp aria-hidden style={{ transform: 'rotate(' + (validAngle ? facing : 0) + 'deg)' }} />
        {validAngle ? msg('0° вверх · 90° вправо') : msg('Введите целое число от 0 до 359°.')}
        {big && width && <strong>{width} × {width}</strong>}
      </small>
      {conflict && <small role="alert">{msg('Фигура изменилась в другом окне. Загрузите текущие параметры.')}</small>}
      <button type="button" onClick={cancel}>{msg('Отмена')}</button>
      {conflict ? <button type="button" onClick={() => setDraft(undefined)}>{msg('Загрузить')}</button>
        : <button className="primary" type="submit" data-testid="figure-save" disabled={!canSave}>{msg('Применить')}</button>}
    </form>}
  </div>;
}

export function FigureControls(props: Props) {
  return <Editor key={props.token.id} {...props} />;
}
