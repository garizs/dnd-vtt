import { msg } from './i18n.ts';
import { useState, type ReactNode } from 'react';
import { Check, Hourglass, TriangleAlert, X } from 'lucide-react';
import { actionsOf } from '@vtt/shared/table/actions.ts';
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
  const [choices, setChoices] = useState<string[]>([]);
  const exits = (pending.exits ?? []).map(exit => {
    const enemy = tokens.find(t => t.id === exit.id)!;
    return { ...exit, enemy, spent: actionsOf(enemy).reaction };
  });
  const reactions = exits.filter(exit => !exit.spent && choices.includes(exit.id)).map(exit => exit.id);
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
      {exits.map(({ id, enemy, from, to, spent }) => <label className="check" key={id}>
        <Avatar token={enemy} images={images} />
        <span>
          <strong>{enemy.name}</strong>
          <small>{msg('Выход ')}{coord(from)} → {coord(to)}</small>
          {spent && <small>{msg('Реакция потрачена')}</small>}
        </span>
        <input type="checkbox" data-testid="move-reaction" disabled={disabled || spent} checked={reactions.includes(id)}
          onChange={event => setChoices(event.target.checked ? [...choices, id] : choices.filter(value => value !== id))} />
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
