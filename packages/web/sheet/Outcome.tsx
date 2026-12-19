import { useState } from 'react';
import type { CombatEvent } from '../../shared/src/table/combat-result.ts';
import type { View } from '../../shared/src/table/protocol.ts';
import { combatFeed } from '../src/table/DisplayFeed.ts';
import { msg } from '../src/table/i18n.ts';
import { visibleSpellTokens } from './spellTargets.ts';
import './Outcome.css';

const pending = msg('Последствия определит мастер');

function resultText(effect: CombatEvent['results'][number]) {
  const parts: string[] = [];
  if (effect.critical) parts.push(msg('Критическое попадание'));
  else if (effect.hit != null) parts.push(effect.hit ? msg('Попадание') : msg('Промах'));
  if (effect.saved != null) parts.push(effect.saved ? msg('Спасбросок успешен') : msg('Спасбросок провален'));
  const amount = effect.applied ?? effect.amount;
  if (amount != null && effect.hit !== false) {
    parts.push(effect.healing ? msg`Лечение ${amount}` : msg`Урон ${amount}`);
  }
  if (effect.absorbed) parts.push(msg`Поглощено ${effect.absorbed}`);
  if (effect.pending || !parts.length) parts.push(pending);
  return parts.join(' · ');
}

/** The socket keeps the last few frames, pruned even when React batches
 * updates. Remember only a dismissed key, never a name or a stale roster. */
export function Outcome({ view }: { view: View }) {
  const [dismissed, setDismissed] = useState<{ session: object; key: string }>();
  const { events, session } = combatFeed(view);
  const last = events.findLast(event => event.actor === view.self);
  if (!last || view.paused || view.curtain || view.sessionFinished) return null;
  const key = last.id + (last.undone ? '-undo' : '');
  if (dismissed?.session === session && dismissed.key === key) return null;
  const names = new Map(visibleSpellTokens(view).map(token => [token.id, token.name]));
  if (!names.has(last.actor)) return null;
  const effects = last.results.filter(r => names.has(r.id));
  if (!effects.length && last.results.length) return null;
  return <div className="table-outcome" data-testid="aim-outcome">
    <div role="status">
      <strong>{last.label}{last.private && msg(' · Лично')}</strong>
      {last.undone ? <p>{msg('Мастер отменил результат')}</p> : <>
        {effects.map((r, i) => <p key={i}>{names.get(r.id)} · {resultText(r)}</p>)}
        {last.pending && <p>{pending}</p>}
        {!last.pending && !effects.length && <p>{msg('Действие подтверждено')}</p>}
      </>}
    </div>
    <button type="button" aria-label={msg('Закрыть результат')} onClick={() => setDismissed({ session, key })}>×</button>
  </div>;
}
