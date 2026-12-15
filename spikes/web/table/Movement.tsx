import { Check, Footprints, X } from 'lucide-react';
import { coord, type Cell, type Token, type View } from '../../src/table/protocol.ts';
import { type MovePlan } from '../../src/table/movement.ts';
import type { Send } from './connection.ts';
import { ru } from './ru.ts';

export function Meter({ actor, plan }: { actor: Token; plan: MovePlan }) {
  const { speed } = actor.movement!;
  const cost = plan.path?.cost ?? 0;
  const percentage = (value: number) => 100 * value / Math.max(1, speed) + '%';
  return <div className="meter">
    <header><span><Footprints />{plan.mine ? ru.left : ru.speedShort}</span>
      <strong>{plan.mine ? plan.remaining + ' / ' : ''}{speed} {ru.feet}</strong>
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
  const details = reason === 'range' ? [ru.missing, path!.cost - remaining, ru.feet].join(' ')
    : reason === 'access' ? ru.waiting : reason ? ru[reason]
    : plan.free ? ru.freeHint : [ru.after, remaining - path!.cost, ru.feet].join(' ');
  function confirm() {
    send({
      type: 'move', id: actor.id, from: { x: actor.x, y: actor.y }, at,
      turn: view.turn, override,
    }, cancel);
  }
  return <div className={'preview' + (reason ? ' refused' : '')}>
    <div aria-live="polite">
      <strong>{coord(actor)} → {coord(at)}{path && ' · ' + path.cost + ' ' + ru.feet}</strong>
      <span>{details}</span>
    </div>
    <div className="actions">
      {(!reason || override) && <button className={override ? 'danger' : 'primary'} disabled={disabled} onClick={confirm}>
        <Check />{override ? ru.override : ru.move + ' · ' + coord(at)}
      </button>}
      <button className="icon" title={ru.cancel} onClick={cancel}><X /></button>
    </div>
  </div>;
}
