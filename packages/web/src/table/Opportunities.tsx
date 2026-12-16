import { msg } from './i18n.ts';
import { useState, type ReactNode } from 'react';
import { Check, Hourglass, TriangleAlert, X } from 'lucide-react';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import { incapacitated } from '@vtt/shared/table/movement-speed.ts';
import { coord, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { Avatar } from './Board.tsx';
import type { Send } from './connection.ts';
import './opportunities.css';

type Pending = NonNullable<View['pendingMove']>;
type Props = { pending: Pending; actor: Token; send: Send; disabled: boolean };

function Route({ actor, pending }: Pick<Props, 'actor' | 'pending'>) {
  return <strong>{coord(actor)} → {coord(pending.at)} · {pending.cost}{msg(' фт')}</strong>;
}

function CancelMove({ pending, send, disabled }: Omit<Props, 'actor'>) {
  return <button disabled={disabled} data-testid="move-cancel"
    onClick={() => send({ type: 'cancelMove', request: pending.request, id: pending.id })}>
    <X />{msg('Отменить перемещение')}
  </button>;
}

export function PendingMove({ actor, pending, send, disabled }: Props) {
  return <section className="move-pending" data-testid="move-pending">
    <div role="status">
      <span><Hourglass />{msg('Ждём решения мастера')}</span>
      <Route actor={actor} pending={pending} />
      <small>{msg('Движение пока не списано.')}</small>
    </div>
    <CancelMove pending={pending} send={send} disabled={disabled} />
  </section>;
}

export function MoveDecision({ actor, pending, tokens, images, send, disabled, children }: Props & {
  tokens: Token[]; images: Map<string, string>; children: ReactNode;
}) {
  // A change in a participant's actions or conditions invalidates that choice.
  const [choices, setChoices] = useState(new Map<string, number>());
  const exits = (pending.exits ?? []).map(exit => {
    const enemy = tokens.find(t => t.id === exit.id)!;
    const { reaction, revision } = actionsOf(enemy);
    const reason = reaction ? msg('Реакция потрачена') : incapacitated(enemy.movement?.conditions)
      ? msg('Состояние не позволяет реагировать') : null;
    return { ...exit, enemy, reason, revision };
  });
  const reactions = exits.filter(exit => !exit.reason && choices.get(exit.id) === exit.revision).map(exit => exit.id);
  return <section className="move-decision" data-testid="move-decision">
    <div role="status">
      <h3><TriangleAlert />{msg('Атаки по возможности')}</h3>
      <div className="move-route">
        <span>{actor.name}</span>
        <Route actor={actor} pending={pending} />
      </div>
    </div>
    <div className="actions">{children}</div>
    <p>{msg('Отметьте, кто тратит реакцию. Разыграйте атаки за столом до подтверждения пути.')}</p>
    <div className="move-exits" role="group" aria-label={msg("Реакции противников")}>
      {exits.map(({ id, enemy, from, to, reason, revision }) => <label className="check" key={id}>
        <Avatar token={enemy} images={images} />
        <span>
          <strong>{enemy.name}</strong>
          <small>{msg('Выход ')}{coord(from)} → {coord(to)}</small>
          {reason && <small>{reason}</small>}
        </span>
        <input type="checkbox" data-testid="move-reaction" disabled={disabled || !!reason} checked={reactions.includes(id)}
          onChange={event => {
            const next = new Map(choices);
            if (event.target.checked) next.set(id, revision);
            else next.delete(id);
            setChoices(next);
          }} />
      </label>)}
    </div>
    <button className="primary" data-testid="move-resolve" disabled={disabled}
      onClick={() => send({ type: 'resolveMove', request: pending.request, reactions })}>
      <Check />{reactions.length === 0 ? msg('Переместить без реакций')
        : reactions.length === 1 ? msg('Списать реакцию и переместить') : msg('Списать реакции и переместить')}
    </button>
    <CancelMove pending={pending} send={send} disabled={disabled} />
  </section>;
}
