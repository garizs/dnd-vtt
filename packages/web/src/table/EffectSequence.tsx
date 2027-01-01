import { Button } from '@garizs/dnd-ui/Button';
import { ArrowUp } from 'lucide-react';
import type { Token, View } from '../../../shared/src/table/protocol.ts';
import type { Send } from './connection.ts';
import { msg } from './i18n.ts';
import './effect-sequence.css';

/** The GM has the whole list. The phone knows only the groups the server shows. */
export function EffectSequence({ view, token, gm, send, disabled }: {
  view: View; token: Token; gm?: boolean; send: Send; disabled: boolean;
}) {
  if (!view.initiative?.order.includes(token.id)) return null;
  const effects = gm ? view.tokens.flatMap(t => t.effects ?? []) : token.effects ?? [];
  const groups = token.effectOrder;
  if (!groups?.length) return null;
  const rows = new Map(effects.map(e => [e.uid, e]));
  return <details className="effect-sequence" data-part="effect-order">
    <summary>{msg('Порядок эффектов')}</summary>
    {groups.map(group => <section key={group.at + group.act}>
      <strong>{group.at === 'turnStart' ? msg('Начало хода') : msg('Конец хода')} · {group.act === 'tick'
        ? msg('Срабатывание') : group.act === 'retry' ? msg('Спасброски') : msg('Снятие')}</strong>
      <ol>{group.uids.map((uid, i) => {
        const e = rows.get(uid);
        if (!e) return null;
        const other = e.on !== token.id ? e.on : e.from;
        const by = other !== token.id && view.tokens.find(t => t.id === other)?.name;
        const name = by ? msg`${e.name} · ${by}` : e.name;
        return <li key={uid}><span>{name}</span>{i > 0 && <Button variant="secondary" disabled={disabled}
          aria-label={msg`Раньше · ${name}`} onClick={() => send({ type: 'effectOrder', id: token.id, before: group, earlier: uid })}>
          <ArrowUp size={18} aria-hidden="true" /></Button>}</li>;
      })}</ol>
    </section>)}
  </details>;
}
