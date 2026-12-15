import { Check, Footprints, Move, Pencil, TriangleAlert, X } from 'lucide-react';
import { coord, type Cell, type Token, type View } from '../../src/table/protocol.ts';
import { actionsOf } from '../../src/table/actions.ts';
import { type MovePlan } from '../../src/table/movement.ts';
import type { Send } from './connection.ts';
import { ru } from './ru.ts';

export function Meter({ actor, plan, edit, disabled }: {
  actor: Token; plan: MovePlan; edit?: () => void; disabled?: boolean;
}) {
  const label = plan.mine ? ru.left : ru.speedShort;
  const prone = !plan.free && actionsOf(actor).prone;
  const cost = plan.path?.cost ?? 0;
  const percentage = (value: number) => 100 * value / Math.max(1, plan.budget) + '%';
  return <div className="meter">
    <header><span><Footprints />{prone ? (plan.mine ? 'Ползком' : 'Лёжа') : label}</span>
      <strong aria-live="polite">{plan.mine ? plan.remaining + ' / ' : ''}{plan.budget} {ru.feet}</strong>
      {edit && <button className="icon" data-testid="action-correct" title="Исправить расход движения"
        disabled={disabled} onClick={edit}><Pencil /></button>}
    </header>
    {plan.mine && <div className="track">
      <i style={{ width: percentage(Math.max(0, plan.remaining - cost)) }} />
      <i className={plan.reason ? 'short' : 'planned'} style={{ width: percentage(Math.min(plan.remaining, cost)) }} />
    </div>}
  </div>;
}

type Props = {
  actor: Token; view: View; plan: MovePlan; at: Cell; gm?: boolean;
  send: Send; disabled: boolean; cancel: () => void;
};
export function MovePreview({ actor, view, plan, at, gm, send, disabled, cancel }: Props) {
  const { path, remaining, reason } = plan;
  const override = gm && !!reason && reason !== 'occupied';
  // The phone does not know an opponent's reach or remaining reactions.
  const risk = plan.mine && (gm
    ? view.opportunities !== false && plan.exits.length > 0
    : !!view.riskyCells?.includes(coord(at)));
  const details = reason === 'range' ? [ru.missing, path!.cost - remaining, ru.feet].join(' ')
    : reason === 'access' ? ru.waiting : reason ? ru[reason]
    : plan.free ? ru.freeHint : [ru.after, remaining - path!.cost, ru.feet].join(' ');
  function confirm(relocate = false) {
    send({
      type: 'move', id: actor.id, from: { x: actor.x, y: actor.y }, at,
      turn: view.turn, ...(relocate ? { relocate: true } : { override }),
      revision: actionsOf(actor).revision, initiativeRevision: view.initiative?.revision,
      preview: !relocate && path ? { path: path.cells, cost: path.cost, risk } : undefined,
    }, cancel);
  }
  return <div className={'preview' + (reason ? ' refused' : '')}>
    <div aria-live="polite">
      <strong>{coord(actor)} → {coord(at)}{path && ' · ' + path.cost + ' ' + ru.feet}</strong>
      <span>{details}</span>
      {risk && <span className="move-risk" data-testid="move-risk"><TriangleAlert />Риск атаки по возможности</span>}
    </div>
    <div className="actions">
      {(!reason || override) && <button className={override ? 'danger' : 'primary'} disabled={disabled} onClick={() => confirm()}>
        <Check />{override ? ru.override : ru.move + ' · ' + coord(at)}
      </button>}
      {gm && reason !== 'occupied' && <button data-testid="move-relocate" disabled={disabled}
        title="Телепортация или вынужденное перемещение без расхода движения и атак по возможности"
        onClick={() => confirm(true)}><Move />Перенести без затрат</button>}
      <button className="icon" title={ru.cancel} onClick={cancel}><X /></button>
    </div>
  </div>;
}
