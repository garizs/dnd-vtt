import { msg } from './i18n.ts';
import { useEffect, useRef, useState } from 'react';
import { Check, Footprints, MapPinPlus, Move, Pencil, RotateCw, TriangleAlert, Undo2, X } from 'lucide-react';
import { coord, sameCell, type Cell, type Command, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import { fearLimit } from '@vtt/shared/table/fear.ts';
import { type MovePlan } from '@vtt/shared/table/movement.ts';
import { maxWaypoints } from '@vtt/shared/table/terrain.ts';
import type { Send } from './connection.ts';
import { MovementModeSelect, MovementNotes } from './SpeedControls.tsx';
import { ReliefNote } from './ReliefInk.tsx';
import { ru } from './ru.ts';
import './waypoints.css';

export function Meter({ actor, plan, view, send, edit, disabled }: {
  actor: Token; plan: MovePlan; view: View; send: Send; edit?: () => void; disabled: boolean;
}) {
  const label = plan.mine ? ru.left : ru.speedShort;
  const cost = plan.path?.cost ?? 0;
  const percentage = (value: number) => 100 * value / Math.max(1, plan.budget) + '%';
  return <div className="meter">
    <header>
      {!view.initiative || view.turn === actor.id ? <MovementModeSelect {...{ actor, view, send, disabled }} />
        : <span><Footprints />{label}</span>}
      <strong aria-live="polite" title={label}>{plan.mine ? plan.remaining + ' / ' : ''}{plan.budget} {ru.feet}</strong>
      {edit && <button type="button" className="icon" data-testid="action-correct" title={msg("Исправить расход движения")}
        disabled={disabled} onClick={edit}><Pencil /></button>}
    </header>
    {plan.mine && <div className="track">
      <i style={{ width: percentage(Math.max(0, plan.remaining - cost)) }} />
      <i className={plan.reason ? 'short' : 'planned'} style={{ width: percentage(Math.min(plan.remaining, cost)) }} />
    </div>}
    <MovementNotes actor={actor} view={view} />
  </div>;
}

type Props = {
  actor: Token; view: View; plan: MovePlan; at: Cell; gm?: boolean;
  setWaypoints: (cells: Cell[]) => void;
  send: Send; disabled: boolean; cancel: () => void;
};

type CheckRoute = Extract<Command, { type: 'checkRoute' }>;

function useRouteCheck(cmd: CheckRoute | undefined, view: View, send: Send, disabled: boolean) {
  // Coordinates alone miss a change of path, the GM toggling opportunities,
  // or an opponent moving beside the route. Ignore unrelated view updates.
  const key = cmd && JSON.stringify([cmd, view.locationId, view.strictness, view.alternating,
    view.riskyCells, view.tokens.map(t => [t.id, t.x, t.y, t.defeated])]);
  const [attempt, setAttempt] = useState<{ key: string; risk?: boolean }>();
  const current = attempt?.key === key ? attempt : undefined;
  function check() {
    if (!cmd || !key || disabled) return;
    setAttempt({ key });
    send(cmd, id => {
      if (id === 'risk' || id === 'clear') {
        setAttempt(last => last?.key === key ? { key, risk: id === 'risk' } : last);
      }
    });
  }
  useEffect(() => {
    if (current) return;
    if (cmd && !disabled) check();
    else if (attempt) setAttempt(undefined);
  });
  // The socket only calls back on success. Once it is idle, leave a rejected
  // check available for manual retry instead of re-sending on every render.
  const waiting = !!cmd && current?.risk == null;
  return {
    risk: current?.risk === true, waiting, retry: waiting && current && !disabled ? check : undefined,
    invalidate: () => { if (key) setAttempt({ key }); },
  };
}

export function MovePreview({ actor, view, plan, at, gm, send, disabled, cancel, setWaypoints }: Props) {
  const preview = useRef<HTMLDivElement>(null);
  const { path, remaining, reason, waypoints = [] } = plan;
  const last = waypoints.at(-1);
  const pinned = last && sameCell(last, at);
  const full = waypoints.length >= maxWaypoints;
  const override = gm && !!reason && reason !== 'occupied';
  const warn = !gm && reason === 'range' && view.strictness === 'warn';
  const custom = !gm && plan.mine && !!path && (!reason || warn) && (waypoints.length > 0 || warn);
  const revision = actionsOf(actor).revision;
  const initiativeRevision = view.initiative?.revision;
  const check = useRouteCheck(custom ? {
    type: 'checkRoute', id: actor.id, at, waypoints, revision, initiativeRevision: initiativeRevision!,
    preview: { path: path.cells, cost: path.cost },
  } : undefined, view, send, disabled);
  // The phone does not know an opponent's reach or remaining reactions.
  const risk = plan.mine && (gm
    ? view.opportunities !== false && plan.exits.length > 0
    : custom ? check.risk : !reason && !!view.riskyCells?.includes(coord(at)));
  // In the sheet the map is in a shadow root above two sticky bottom bars.
  // Keep the board in place unless those bars would cover the route controls.
  useEffect(() => {
    const panel = preview.current;
    if (!panel || !(panel.getRootNode() instanceof ShadowRoot)) return;
    // Wait for the tap's click before moving a toolbar under the same finger.
    const frame = requestAnimationFrame(() => panel.scrollIntoView({ block: 'nearest' }));
    return () => cancelAnimationFrame(frame);
  }, [at.x, at.y, pinned, risk, reason]);
  const fear = reason === 'blocked' && plan.strictness !== 'off' &&
    fearLimit(actor, view.tokens, plan.alternating)?.(actor, at) === false;
  const details = fear ? msg('Нельзя приближаться к источнику страха.')
    : reason === 'range' ? [ru.missing, path!.cost - remaining, ru.feet].join(' ')
    : reason === 'access' ? ru.waiting : reason ? ru[reason]
    : plan.free ? ru.freeHint : [ru.after, Math.max(0, remaining - path!.cost), ru.feet].join(' ');
  function confirm(relocate = false) {
    if (disabled || check.waiting) return;
    check.invalidate();
    send({
      type: 'move', id: actor.id, from: { x: actor.x, y: actor.y }, at,
      turn: view.turn, ...(relocate ? { relocate: true } : { override }),
      ...(!relocate && waypoints.length ? { waypoints } : {}),
      ...(warn ? { confirmRange: true } : {}),
      revision, initiativeRevision,
      preview: !relocate && path ? { path: path.cells, cost: path.cost, risk } : undefined,
    }, cancel);
  }
  const addLabel = full ? msg('Достигнут предел точек маршрута') : msg('Добавить точку маршрута · ') + coord(at);
  const undoLabel = last && msg('Убрать последнюю точку маршрута · ') + coord(last);
  return <div ref={preview} className={'preview route-preview' + (warn ? ' overrun' : reason ? ' refused' : '')}>
    <div aria-live="polite">
      <strong>{coord(actor)} → {coord(at)}{path && ' · ' + path.cost + ' ' + ru.feet}</strong>
      <span>{details}</span>
      <ReliefNote {...{ actor, view, at }} path={path?.cells} />
      {pinned && <small>{full ? msg('Выберите конечную клетку') : msg('Выберите следующую клетку')}</small>}
      {risk && <span className="move-risk" data-testid="move-risk"><TriangleAlert />{msg('Риск атаки по возможности')}</span>}
    </div>
    <div className="actions">
      <button type="button" data-testid="waypoint-add" className="waypoint-add" title={addLabel} aria-label={addLabel}
        disabled={disabled || !path || pinned || full} onClick={() => setWaypoints([...waypoints, at])}>
        <MapPinPlus />{last ? waypoints.length + '/' + maxWaypoints : msg('Точка')}
      </button>
      {last && <button type="button" data-testid="waypoint-undo" className="icon" title={undoLabel} aria-label={undoLabel}
        disabled={disabled} onClick={() => setWaypoints(waypoints.slice(0, -1))}><Undo2 /></button>}
      {check.retry ? <button type="button" className="primary" data-testid="route-retry" onClick={check.retry}>
        <RotateCw />{msg('Повторить проверку')}
      </button> : (!reason || override || warn) && <button type="button" data-testid="move-confirm"
        className={override ? 'danger' : 'primary'} disabled={disabled || check.waiting} onClick={() => confirm()}>
        <Check />{check.waiting ? msg('Проверяем путь…') : warn ? msg('Идти сверх лимита') : override ? ru.override : ru.move + ' · ' + coord(at)}
      </button>}
      {gm && reason !== 'occupied' && <button type="button" data-testid="move-relocate" disabled={disabled}
        title={msg("Телепортация или вынужденное перемещение без расхода движения и атак по возможности")}
        onClick={() => confirm(true)}><Move />{msg('Перенести без затрат')}</button>}
      <button type="button" className="icon" aria-label={ru.cancel} title={ru.cancel} onClick={cancel}><X /></button>
    </div>
  </div>;
}
