import { msg } from './i18n.ts';
import { useEffect, useRef, useState, type Ref } from 'react';
import { BookOpen, ChevronDown, SlidersHorizontal } from 'lucide-react';
import { actionsOf, movementBudget } from '../../../shared/src/table/actions.ts';
import { sizeNames } from '../../../shared/src/table/bestiary.ts';
import { figure } from '../../../shared/src/table/footprint.ts';
import { immobilizingConditions as effects } from '../../../shared/src/table/reveal.ts';
import {
  canUseMode, effectiveSpeed, incapacitated, modeOf, movementMode, movementRate, movementSpeeds, speedsOf, spentByMode,
  type MovementConditions, type MovementMode,
} from '../../../shared/src/table/movement-speed.ts';
import { coord, type Token, type View } from '../../../shared/src/table/protocol.ts';
import type { Send } from './connection.ts';
import { Modal } from './Modal.tsx';
import { MovementGuide } from './MovementGuide.tsx';
import { ru } from './ru.ts';


type Props = { actor: Token; view: View; send: Send; disabled: boolean; error?: string };
const names = { walk: msg('Ходьба'), fly: msg('Полёт'), swim: msg('Плавание'), climb: msg('Лазание'), burrow: msg('Копание') };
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
    <select aria-label={msg("Вид движения")} data-testid="movement-mode" disabled={locked} value={current}
      onChange={event => {
        const mode = movementMode.parse(event.target.value);
        if (!locked && mode !== current) send({ type: 'action', id: actor.id, revision: actionsOf(actor).revision,
          initiativeRevision: initiativeOf(view), change: { kind: 'mode', mode } });
      }}>
      {movementMode.options.filter(mode => canUseMode(actor, mode)).map(mode => {
        const available = free ? effectiveSpeed(actor, mode) : Math.max(0, movementBudget(actor, mode) - actor.movement!.spent);
        return <option key={mode} value={mode}>{label(mode)} · {free ? '' : msg('осталось ')}{available}{msg(' фт')}</option>;
      })}
    </select>
  </div>;
}

// Use only the current view. A hidden source of fear must not be named on the phone.
export function MovementNotes({ actor, view }: Pick<Props, 'actor' | 'view'>) {
  const c = actor.movement?.conditions;
  const notes: string[] = effects.flatMap(([key, title]) => c?.[key] ? [title] : []);
  if (c?.exhaustion) notes.push(msg('Истощение ') + c.exhaustion);
  if (c?.dragging) notes.push(msg('Тащит (') + sizeNames[c.dragging].toLowerCase() + ')');
  const source = view.tokens.find(t => t.id === actor.fearSource);
  if (source) notes.push(msg('Источник страха — ') + source.name + ' · ' + coord(source));
  if (view.turn && actionsOf(actor).prone) notes.push(view.turn === actor.id ? msg('Ползком') : msg('Лёжа'));
  if (view.turn === actor.id) {
    const rate = movementRate(actor);
    if (rate > 1) notes.push(msg('Расход ') + rate + msg(' фт за фут'));
    const spent = spentByMode(actor);
    if (movementMode.options.some(mode => mode !== modeOf(actor) && spent[mode])) {
      notes.push(msg('За ход · ') + movementMode.options.filter(mode => spent[mode])
        .map(mode => names[mode].toLowerCase() + ' ' + spent[mode] + msg(' фт')).join(', '));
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

  return <Modal title={msg("Скорости и состояния")} close={close}>
    <form className="editor speed-editor" onSubmit={event => {
      event.preventDefault();
      if (locked || !valid || !changed) return;
      send({ type: 'action', id: actor.id, revision: initial.revision, initiativeRevision: initial.initiativeRevision,
        change: { kind: 'conditions', conditions, fearSource: fearSource || null, ...(changedSpeed ? { speeds } : {}) } }, close);
    }}>
      <strong>{actor.name}{msg(' · Ходьба ')}{actor.movement!.speed}{msg(' фт')}</strong>
      <div className="speed-values" role="group" aria-label={msg("Дополнительные скорости")}>
        {extraModes.map(mode => <label key={mode}>{names[mode]}{msg(', фт')}
          <input type="number" min="0" max="999" inputMode="numeric" placeholder="—" data-testid={'speed-' + mode}
            disabled={locked || !editableSpeeds} value={speeds[mode] ?? ''}
            onChange={event => setSpeeds({ ...speeds, [mode]: event.target.value === '' ? undefined : event.target.valueAsNumber })} />
        </label>)}
      </div>
      {!editableSpeeds && <small>{sheet ? msg('Скорости берутся из листа героя.') : msg('Изменить скорости можно в разделе «Характеристики и атаки».')}</small>}
      {!valid && <small role="alert">{msg('Введите целое расстояние от 0 до 999 фт.')}</small>}
      <div className="speed-effects" role="group" aria-label={msg("Состояния, обнуляющие скорость")}>
        {effects.map(([key, title]) => <label key={key} className="check">
          <input type="checkbox" data-testid={'condition-' + key} disabled={locked} checked={!!conditions[key]}
            onChange={event => update({ [key]: event.target.checked })} />{title}
        </label>)}
      </div>
      {sheet && <small>{msg('Эти шесть состояний сохраняются в листе. Истощение ниже влияет только на движение за столом.')}</small>}
      {sheet && incapacitated(conditions) && <small role="status">
        {conditions.unconscious ? msg('Без сознания герой потеряет концентрацию и выйдет из ярости.') :
          msg('Недееспособность прерывает концентрацию.')}
      </small>}
      <div className="speed-limits">
        <label>{msg('Истощение')}
          <select data-testid="condition-exhaustion" value={conditions.exhaustion ?? 0} disabled={locked}
            onChange={event => update({ exhaustion: Number(event.target.value) })}>
            {/* PHB 2014 p. 291. */}
            {[0, 1, 2, 3, 4, 5, 6].map(n => <option key={n} value={n}>{n ? msg('Уровень ') + n : msg('Нет')}</option>)}
          </select>
        </label>
        <label>{msg('Тащит существо')}
          <select data-testid="condition-dragging" disabled={locked} value={conditions.dragging ?? ''}
            onChange={event => update({ dragging: event.target.value ? figure.shape.size.parse(event.target.value) : undefined })}>
            <option value="">{msg('Нет')}</option>
            {figure.shape.size.options.map(key => <option key={key} value={key}>{sizeNames[key]}</option>)}
          </select>
        </label>
      </div>
      <label>{msg('Источник страха')}
        <select data-testid="condition-fear" disabled={locked} value={fearSource} onChange={event => setFearSource(event.target.value)}>
          <option value="">{msg('Нет')}</option>
          {sources.map(token => <option key={token.id} value={token.id}>
            {token.name} · {coord(token)}{token.hidden && msg(' · Скрыт')}
          </option>)}
        </select>
      </label>
      {fearSource && <small>{msg('Мастер отмечает испуг, если существо знает об угрозе. Пока источник виден игроку, подходить ближе нельзя.')}</small>}
      {conflict ? <small role="alert">{ru.stale}{msg(' Откройте окно заново.')}</small> : error && <small role="alert">{error}</small>}
      {valid && !conflict && <output aria-live="polite">{names[modeOf(preview)]}{msg(' с учётом состояний · ')}{effectiveSpeed(preview)}{msg(' фт')}</output>}
      <div className="speed-footer">
        <button type="button" disabled={locked || (!fearSource && !Object.keys(conditions).length)}
          onClick={() => { setConditions({}); setFearSource(''); }}>{msg('Снять состояния')}</button>
        <button type="submit" data-testid="speed-save" className="primary" disabled={locked || !valid || !changed}>{ru.save}</button>
      </div>
    </form>
  </Modal>;
}

export function SpeedControls(props: Props & { openRef?: Ref<HTMLButtonElement> }) {
  const [open, setOpen] = useState<'conditions' | 'guide'>();
  const guide = useRef<HTMLButtonElement>(null);
  const mode = modeOf(props.actor);
  useEffect(() => {
    if (open === 'guide') return () => guide.current?.focus({ preventScroll: true });
  }, [open]);
  return <>
    <div className="speed-buttons">
      <button type="button" ref={props.openRef} className="speed-open" data-testid="speed-open" aria-haspopup="dialog"
        disabled={props.disabled || !!props.view.pendingMove} onClick={() => setOpen('conditions')}>
        <SlidersHorizontal />{msg('Скорости и состояния')}
      </button>
      <button type="button" ref={guide} data-testid="movement-guide" aria-haspopup="dialog"
        title={msg("Памятка мастера")} onClick={() => setOpen('guide')}>
        <BookOpen />{msg('Памятка')}
      </button>
    </div>
    {open === 'conditions' && !props.view.paused && <ConditionEditor {...props} close={() => setOpen(undefined)} />}
    {open === 'guide' && !props.view.paused && <MovementGuide mode={mode} label={names[mode]} close={() => setOpen(undefined)} />}
  </>;
}
