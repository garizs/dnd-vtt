import { msg } from './i18n.ts';
import { useEffect, useState } from 'react';
import { Check, Undo2 } from 'lucide-react';
import { actionsOf, canStandUp, spentLimit, standCost, type ActionChange } from '@vtt/shared/table/actions.ts';
import type { MovePlan } from '@vtt/shared/table/movement.ts';
import { effectiveSpeed, incapacitated } from '@vtt/shared/table/movement-speed.ts';
import type { Token, View } from '@vtt/shared/table/protocol.ts';
import type { Send } from './connection.ts';
import { Modal } from './Modal.tsx';
import { Meter } from './Movement.tsx';
import { ru } from './ru.ts';
import './turn-controls.css';

type Props = {
  actor: Token; view: View; plan: MovePlan; send: Send; disabled: boolean; gm?: boolean; error?: string;
};

const resources = [
  { kind: 'action', restore: 'restoreAction', title: msg('Действие'), name: msg('действие') },
  { kind: 'bonus', restore: 'restoreBonus', title: msg('Бонусное'), name: msg('бонусное действие') },
  { kind: 'reaction', restore: 'restoreReaction', title: msg('Реакция'), name: msg('реакцию') },
] as const;

const maneuvers = [
  { kind: 'dash', title: msg('Рывок') },
  { kind: 'disengage', title: msg('Отход') },
] as const;

export function TurnControls({ actor, view, plan, send, disabled, gm, error }: Props) {
  const [editing, setEditing] = useState(false);
  const { mine } = plan;
  useEffect(() => {
    if (!mine || view.paused) setEditing(false);
  }, [mine, view.paused]);
  const meter = <Meter {...{ actor, plan, view, send, disabled }} edit={gm && mine ? () => setEditing(true) : undefined} />;
  if (!view.initiative || !view.turn) return meter;
  if (!gm && incapacitated(actor.movement?.conditions)) return <>{meter}<p role="status">{ru.incapacitated}</p></>;
  const state = actionsOf(actor);
  const initiativeRevision = view.initiative.revision;
  const speed = effectiveSpeed(actor);
  const cost = standCost(speed);
  const canStand = canStandUp(actor);

  function spend(change: ActionChange, done?: () => void) {
    send({ type: 'action', id: actor.id, revision: state.revision, initiativeRevision, change }, done);
  }

  return <>
    {meter}
    <div className="turn-controls" role="group" aria-label={msg("Действия в бою")}>
      {resources.map(({ kind, restore, title, name }) => {
        const used = !!state[kind];
        const undo = gm && used;
        const reaction = kind === 'reaction';
        const available = mine || reaction;
        const command = undo ? restore : kind;
        const move = kind === 'action' && maneuvers.find(item => item.kind === state.action);
        const ready = available ? (reaction ? msg('Доступна') : msg('Доступно')) : msg('В свой ход');
        const spent = move ? move.title : reaction ? msg('Потрачена') : msg('Потрачено');
        const status = used ? spent : ready;
        const hint = undo ? msg('Вернуть ') + name : used || !available ? title + ' · ' + status : msg('Потратить ') + name;
        return <button key={kind} data-testid={'action-' + command} aria-pressed={used}
          title={hint} disabled={disabled || (used ? !gm : !available)} onClick={() => spend({ kind: command })}>
          {title}
          <small>{undo ? <Undo2 /> : used && <Check />}{undo ? msg('Вернуть') : status}</small>
        </button>;
      })}
      {mine && maneuvers.map(({ kind, title }) => {
        const chosen = state.action === kind;
        const hint = kind === 'dash' ? msg('Потратить действие и добавить ') + speed + msg(' фт движения')
          : msg('Потратить действие на отход до конца хода');
        return <button key={kind} className="maneuver" data-testid={'action-' + kind} title={hint}
          disabled={disabled || !!state.action} aria-pressed={chosen} onClick={() => spend({ kind })}>
          {title}<small>{chosen && <Check />}{chosen ? msg('Применён') : msg('Действие')}</small>
        </button>;
      })}
      {mine && (state.prone ?
        <button className="maneuver" data-testid="action-stand" disabled={disabled || !canStand}
          onClick={() => spend({ kind: 'stand' })}>
          {msg('Встать')}<small>{speed ? (canStand ? '−' : msg('Нужно ')) + cost + msg(' фт') : msg('Скорость 0')}</small>
        </button> :
        <button className="maneuver" data-testid="action-prone" disabled={disabled} onClick={() => spend({ kind: 'prone' })}>
          {msg('Лечь')}<small>{msg('Бесплатно')}</small>
        </button>)}
      {(mine || (gm && state.interaction)) && <button className="maneuver"
        data-testid={gm && state.interaction ? 'action-restoreInteract' : 'action-interact'}
        title={gm && state.interaction ? ru.restoreInteract : ru.interact}
        disabled={disabled || (!gm && !!state.interaction)} aria-pressed={!!state.interaction}
        onClick={() => spend({ kind: gm && state.interaction ? 'restoreInteract' : 'interact' })}>
        {ru.object}<small>{state.interaction ? (gm ? msg('Вернуть') : msg('Потрачено')) : ru.freeInteraction}</small>
      </button>}
      {state.ready ? <button className="maneuver prepared" data-testid="action-release" title={ru.releaseHint}
        disabled={disabled || state.reaction || state.ready === 'released'} onClick={() => spend({ kind: 'release' })}>
        {ru.readyAction}<small>{state.ready === 'released' ? ru.released : state.reaction ? ru.noReaction : ru.releaseAction}</small>
      </button> : mine && <button className="maneuver prepared" data-testid="action-ready" title={ru.readyHint}
        disabled={disabled || (!!state.action && !actor.turnActs?.extraActions)} onClick={() => spend({ kind: 'ready' })}>
        {ru.readyAction}<small>{msg('Действие')}</small>
      </button>}
      {!mine && gm && <button className="maneuver posture" disabled={disabled}
        data-testid={state.prone ? 'action-upright' : 'action-prone'}
        onClick={() => spend({ kind: state.prone ? 'upright' : 'prone' })}>
        {state.prone ? msg('Снять «Лёжа»') : msg('Отметить «Лёжа»')}
      </button>}
    </div>
    {gm && mine && editing && !view.paused && <MovementEditor actor={actor} plan={plan}
      initiativeRevision={initiativeRevision} spend={spend} disabled={disabled} error={error} close={() => setEditing(false)} />}
  </>;
}

function MovementEditor({ actor, plan, initiativeRevision, spend, disabled, error, close }: {
  actor: Token; plan: MovePlan; initiativeRevision: number; spend: (change: ActionChange, done: () => void) => void;
  disabled: boolean; error?: string; close: () => void;
}) {
  const state = actionsOf(actor);
  const [initial] = useState({ revision: state.revision, initiativeRevision });
  const [value, setValue] = useState(String(actor.movement!.spent));
  const spent = Number(value);
  const valid = value !== '' && Number.isInteger(spent) && spent >= 0 && spent <= spentLimit;
  const conflict = initial.revision !== state.revision || initial.initiativeRevision !== initiativeRevision;
  return <Modal title={msg("Исправить движение")} close={close}>
    <form className="editor" onSubmit={event => {
      event.preventDefault();
      if (valid && !conflict && !disabled) spend({ kind: 'movement', spent }, close);
    }}>
      <strong>{actor.name}</strong>
      <label>{msg('Потрачено за ход, фт')}
        <input autoFocus data-testid="action-spent" type="number" min={0} max={spentLimit} step={1} required
          value={value} onChange={event => setValue(event.target.value)} disabled={disabled || conflict} />
      </label>
      {conflict ? <small role="alert">{ru.stale}</small> : valid &&
        <span>{msg('Останется ')}{Math.max(0, plan.budget - spent)}{msg(' из ')}{plan.budget}{msg(' фт. Позиция сохранится.')}</span>}
      {error && !conflict && <small role="alert">{error}</small>}
      <button className="primary" data-testid="action-movement" disabled={!valid || disabled || conflict}>
        <Check />{ru.save}
      </button>
      {state.prone && <button type="button" data-testid="action-upright" disabled={disabled || conflict}
        onClick={() => spend({ kind: 'upright' }, close)}>{msg('Снять «Лёжа» без расхода движения')}</button>}
    </form>
  </Modal>;
}
