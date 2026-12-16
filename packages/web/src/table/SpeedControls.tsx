import { useEffect, useRef, useState } from 'react';
import { BookOpen, ChevronDown, SlidersHorizontal } from 'lucide-react';
import { actionsOf, movementBudget } from '@vtt/shared/table/actions.ts';
import { sizeNames } from '@vtt/shared/table/bestiary.ts';
import { figure } from '@vtt/shared/table/footprint.ts';
import { immobilizingConditions as effects } from '@vtt/shared/table/reveal.ts';
import {
  canUseMode, effectiveSpeed, modeOf, movementMode, movementRate, movementSpeeds, speedsOf, spentByMode,
  type MovementConditions, type MovementMode,
} from '@vtt/shared/table/movement-speed.ts';
import { coord, type Token, type View } from '@vtt/shared/table/protocol.ts';
import type { Send } from './connection.ts';
import { Modal } from './Modal.tsx';
import { MovementGuide } from './MovementGuide.tsx';
import { ru } from './ru.ts';
import './speed-controls.css';

type Props = { actor: Token; view: View; send: Send; disabled: boolean; error?: string };
const names = { walk: 'Ходьба', fly: 'Полёт', swim: 'Плавание', climb: 'Лазание', burrow: 'Копание' };
const extraModes = movementMode.options.filter(mode => mode !== 'walk');
const initiativeOf = (view: View) => view.initiative?.revision ?? view.initiativeRevision ?? 0;

export function MovementModeSelect({ actor, view, send, disabled }: Props) {
  const current = modeOf(actor);
  const free = !view.initiative;
  const locked = disabled || actor.defeated || view.paused || !!view.pendingMove || (!free && view.turn !== actor.id);
  const rate = (mode: MovementMode) => free ? 1 : movementRate(actor, mode);
  const label = (mode: MovementMode) => names[mode] + (rate(mode) > 1 ? ' ×' + rate(mode) : '');
  return <div className="movement-mode">
    <span aria-hidden="true">{label(current)}<ChevronDown /></span>
    <select aria-label="Вид движения" data-testid="movement-mode" disabled={locked} value={current}
      onChange={event => {
        const mode = movementMode.parse(event.target.value);
        if (!locked && mode !== current) send({ type: 'action', id: actor.id, revision: actionsOf(actor).revision,
          initiativeRevision: initiativeOf(view), change: { kind: 'mode', mode } });
      }}>
      {movementMode.options.filter(mode => canUseMode(actor, mode)).map(mode => {
        const available = free ? effectiveSpeed(actor, mode) : Math.max(0, movementBudget(actor, mode) - actor.movement!.spent);
        return <option key={mode} value={mode}>{label(mode)} · {free ? '' : 'осталось '}{available} фт</option>;
      })}
    </select>
  </div>;
}

// Use only the current view. A hidden source of fear must not be named on the phone.
export function MovementNotes({ actor, view }: Pick<Props, 'actor' | 'view'>) {
  const c = actor.movement?.conditions;
  const notes: string[] = effects.flatMap(([key, title]) => c?.[key] ? [title] : []);
  if (c?.exhaustion) notes.push('Истощение ' + c.exhaustion);
  if (c?.dragging) notes.push('Тащит (' + sizeNames[c.dragging].toLowerCase() + ')');
  const source = view.tokens.find(t => t.id === actor.fearSource);
  if (source) notes.push('Источник страха — ' + source.name + ' · ' + coord(source));
  if (view.turn && actionsOf(actor).prone) notes.push(view.turn === actor.id ? 'Ползком' : 'Лёжа');
  if (view.turn === actor.id) {
    const rate = movementRate(actor);
    if (rate > 1) notes.push('Расход ' + rate + ' фт за фут');
    const spent = spentByMode(actor);
    if (movementMode.options.some(mode => mode !== modeOf(actor) && spent[mode])) {
      notes.push('За ход · ' + movementMode.options.filter(mode => spent[mode])
        .map(mode => names[mode].toLowerCase() + ' ' + spent[mode] + ' фт').join(', '));
    }
  }
  return notes.length > 0 && <small className="movement-notes" aria-live="polite">{notes.join(' · ')}</small>;
}

function ConditionEditor({ actor, view, send, disabled, error, close }: Props & { close: () => void }) {
  const sheet = !!view.lobby?.sheetHeroes.includes(actor.id);
  const editableSpeeds = actor.kind === 'hero' && !sheet;
  const [initial] = useState({ revision: actionsOf(actor).revision, initiativeRevision: initiativeOf(view), sheet });
  const [conditions, setConditions] = useState<MovementConditions>(actor.movement?.conditions ?? {});
  const [fearSource, setFearSource] = useState(actor.fearSource ?? '');
  const [speeds, setSpeeds] = useState(() => speedsOf(actor));
  const sources = view.tokens.filter(t => t.id !== actor.id);
  const conflict = initial.revision !== actionsOf(actor).revision || initial.initiativeRevision !== initiativeOf(view)
    || initial.sheet !== sheet || (!!fearSource && !sources.some(t => t.id === fearSource));
  const locked = disabled || conflict || !!view.pendingMove;
  const changedSpeed = editableSpeeds && extraModes.some(mode => speeds[mode] !== speedsOf(actor)[mode]);
  const valid = movementSpeeds.safeParse(speeds).success;
  const changed = changedSpeed || fearSource !== (actor.fearSource ?? '')
    || conditions.exhaustion !== actor.movement?.conditions?.exhaustion
    || conditions.dragging !== actor.movement?.conditions?.dragging
    || effects.some(([key]) => !!conditions[key] !== !!actor.movement?.conditions?.[key]);
  const preview = { ...actor, movement: { ...actor.movement!, conditions, speeds } };
  function update(patch: MovementConditions) {
    // Omit cleared effects so an empty set clears the stored condition block.
    setConditions(Object.fromEntries(Object.entries({ ...conditions, ...patch }).filter(([, value]) => value)));
  }

  return <Modal title="Скорости и состояния" close={close}>
    <form className="editor speed-editor" onSubmit={event => {
      event.preventDefault();
      if (locked || !valid || !changed) return;
      send({ type: 'action', id: actor.id, revision: initial.revision, initiativeRevision: initial.initiativeRevision,
        change: { kind: 'conditions', conditions, fearSource: fearSource || null, ...(changedSpeed ? { speeds } : {}) } }, close);
    }}>
      <strong>{actor.name} · Ходьба {actor.movement!.speed} фт</strong>
      <div className="speed-values" role="group" aria-label="Дополнительные скорости">
        {extraModes.map(mode => <label key={mode}>{names[mode]}, фт
          <input type="number" min="0" max="999" inputMode="numeric" placeholder="—" data-testid={'speed-' + mode}
            disabled={locked || !editableSpeeds} value={speeds[mode] ?? ''}
            onChange={event => setSpeeds({ ...speeds, [mode]: event.target.value === '' ? undefined : event.target.valueAsNumber })} />
        </label>)}
      </div>
      {!editableSpeeds && <small>{sheet ? 'Скорости берутся из листа героя.' : 'Изменить скорости можно в разделе «Характеристики и атаки».'}</small>}
      {!valid && <small role="alert">Введите целое расстояние от 0 до 999 фт.</small>}
      <div className="speed-effects" role="group" aria-label="Состояния, обнуляющие скорость">
        {effects.map(([key, title]) => <label key={key} className="check">
          <input type="checkbox" data-testid={'condition-' + key} disabled={locked} checked={!!conditions[key]}
            onChange={event => update({ [key]: event.target.checked })} />{title}
        </label>)}
      </div>
      <div className="speed-limits">
        <label>Истощение
          <select data-testid="condition-exhaustion" value={conditions.exhaustion ?? 0} disabled={locked}
            onChange={event => update({ exhaustion: Number(event.target.value) })}>
            {/* PHB 2014 p. 291. */}
            {[0, 1, 2, 3, 4, 5, 6].map(n => <option key={n} value={n}>{n ? 'Уровень ' + n : 'Нет'}</option>)}
          </select>
        </label>
        <label>Тащит существо
          <select data-testid="condition-dragging" disabled={locked} value={conditions.dragging ?? ''}
            onChange={event => update({ dragging: event.target.value ? figure.shape.size.parse(event.target.value) : undefined })}>
            <option value="">Нет</option>
            {figure.shape.size.options.map(key => <option key={key} value={key}>{sizeNames[key]}</option>)}
          </select>
        </label>
      </div>
      <label>Источник страха
        <select data-testid="condition-fear" disabled={locked} value={fearSource} onChange={event => setFearSource(event.target.value)}>
          <option value="">Нет</option>
          {sources.map(token => <option key={token.id} value={token.id}>
            {token.name} · {coord(token)}{token.hidden && ' · Скрыт'}
          </option>)}
        </select>
      </label>
      {fearSource && <small>Мастер отмечает испуг, если существо знает об угрозе. Пока источник виден игроку, подходить ближе нельзя.</small>}
      {conflict ? <small role="alert">{ru.stale} Откройте окно заново.</small> : error && <small role="alert">{error}</small>}
      {valid && !conflict && <output aria-live="polite">{names[modeOf(preview)]} с учётом состояний · {effectiveSpeed(preview)} фт</output>}
      <div className="speed-footer">
        <button type="button" disabled={locked || (!fearSource && !Object.keys(conditions).length)}
          onClick={() => { setConditions({}); setFearSource(''); }}>Снять состояния</button>
        <button type="submit" data-testid="speed-save" className="primary" disabled={locked || !valid || !changed}>{ru.save}</button>
      </div>
    </form>
  </Modal>;
}

export function SpeedControls(props: Props) {
  const [open, setOpen] = useState<'conditions' | 'guide'>();
  const guide = useRef<HTMLButtonElement>(null);
  const mode = modeOf(props.actor);
  useEffect(() => {
    if (open === 'guide') return () => guide.current?.focus({ preventScroll: true });
  }, [open]);
  return <>
    <div className="speed-buttons">
      <button type="button" className="speed-open" data-testid="speed-open" aria-haspopup="dialog"
        disabled={props.disabled || !!props.view.pendingMove} onClick={() => setOpen('conditions')}>
        <SlidersHorizontal />Скорости и состояния
      </button>
      <button type="button" ref={guide} data-testid="movement-guide" aria-haspopup="dialog"
        title="Памятка мастера" onClick={() => setOpen('guide')}>
        <BookOpen />Памятка
      </button>
    </div>
    {open === 'conditions' && !props.view.paused && <ConditionEditor {...props} close={() => setOpen(undefined)} />}
    {open === 'guide' && !props.view.paused && <MovementGuide mode={mode} label={names[mode]} close={() => setOpen(undefined)} />}
  </>;
}
