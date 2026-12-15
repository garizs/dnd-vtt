import { useEffect, useState, type FormEvent } from 'react';
import { ArrowDown, ArrowRight, ArrowUp, Check, ListOrdered, Swords, X } from 'lucide-react';
import type { Token, View } from '../../src/table/protocol.ts';
import { advanceInitiative, sortInitiative } from '../../src/table/initiative.ts';
import { Avatar } from './Board.tsx';
import { Modal } from './Editor.tsx';
import type { Send } from './connection.ts';
import './initiative.css';

const text = {
  round: 'Раунд', current: 'Ходит', next: 'Следующий', nextTurn: 'Следующий ход',
  initiative: 'Инициатива', endCombat: 'Завершить бой', yourTurn: 'Ваш ход',
  endTurn: 'Завершить ход', youNext: 'Вы следующий', save: 'Сохранить',
  sort: 'По результатам', score: 'Результат', up: 'Выше', down: 'Ниже',
  hint: 'Введите результаты и нажмите «По результатам». При ничьей используйте стрелки. Текущий ход сохранится.',
  invalid: 'Результат должен быть целым числом от −999 до 999.',
  conflict: 'Очередь или текущий ход изменились. Загрузите текущую очередь и повторите изменения.',
  reload: 'Загрузить текущую очередь',
  skipped: 'Повержен · ход пропускается',
};

type PublicProps = { view: View; images: Map<string, string> };
type Props = PublicProps & { send: Send; disabled: boolean };
type Initiative = NonNullable<View['initiative']>;

function participants(view: View) {
  const active = view.tokens.find(t => t.id === view.turn);
  const initiative = view.initiative;
  let next: Token | undefined;
  if (initiative && view.turn && initiative.order.includes(view.turn)) {
    const available = new Set(view.tokens.filter(t => !t.defeated && !t.hidden).map(t => t.id));
    const skipped = new Set(initiative.order.filter(id => !available.has(id)));
    const result = advanceInitiative({ ...initiative, scores: initiative.scores ?? {} }, view.turn, skipped);
    next = view.tokens.find(t => t.id === result.turn);
  }
  return { active, next };
}

function Person({ token, images, label, role }: {
  token: Token; images: Map<string, string>; label: string; role: 'current' | 'next';
}) {
  return <div className={'initiative-person initiative-' + role} data-initiative-role={role}>
    <Avatar token={token} images={images} />
    <div><small>{label}</small><strong title={token.name}>{token.name}</strong></div>
  </div>;
}

function draft(initiative: Initiative) {
  return {
    order: [...initiative.order],
    values: Object.fromEntries(initiative.order.map(id => [id, initiative.scores?.[id]?.toString() ?? ''])),
    revision: initiative.revision,
  };
}

function readScores(values: Record<string, string>, order: string[]) {
  const scores: Record<string, number> = {};
  const invalid = new Set<string>();
  for (const id of order) {
    const value = values[id]?.trim() ?? '';
    if (!value) continue;
    const score = Number(value);
    if (!Number.isInteger(score) || score < -999 || score > 999) invalid.add(id);
    else scores[id] = score;
  }
  return { scores, invalid };
}

function InitiativeEditor({ view, initiative, images, send, disabled, close }: Props & {
  initiative: Initiative; close: () => void;
}) {
  const [editing, setEditing] = useState(() => draft(initiative));
  const conflict = initiative.revision !== editing.revision;
  const { scores, invalid } = readScores(editing.values, editing.order);
  function move(index: number, by: number) {
    setEditing(previous => {
      const order = [...previous.order];
      const other = index + by;
      if (!order[index] || !order[other]) return previous;
      [order[index], order[other]] = [order[other]!, order[index]!];
      return { ...previous, order };
    });
  }
  function save(event: FormEvent) {
    event.preventDefault();
    if (disabled || conflict || invalid.size) return;
    send({ type: 'initiative', order: editing.order, scores, revision: editing.revision }, close);
  }
  return <Modal title={text.initiative} close={close}>
    <form className="initiative-editor" onSubmit={save}>
      <label className="check initiative-opportunities">
        {/* Preserve keyboard focus while waiting for the server so Escape can still dismiss the dialog. */}
        <input type="checkbox" data-testid="opportunities-enabled" disabled={!!view.pendingMove || !!view.awaitingLocation}
          aria-disabled={disabled || !!view.pendingMove || !!view.awaitingLocation}
          checked={view.opportunities !== false}
          onChange={event => { if (!disabled) send({ type: 'opportunities', enabled: event.target.checked }); }} />
        <span>Атаки по возможности<small>Предупреждать о выходе из досягаемости. Настройка применяется сразу.</small></span>
      </label>
      <p>{text.hint}</p>
      {conflict && <div className="initiative-conflict">
        <p role="alert">{text.conflict}</p>
        <button type="button" onClick={() => setEditing(draft(initiative))}>{text.reload}</button>
      </div>}
      <button type="button" disabled={disabled || conflict || !!invalid.size} onClick={() => {
        setEditing(previous => ({ ...previous, order: sortInitiative(previous.order, scores) }));
      }}><ListOrdered />{text.sort}</button>
      <ol className="initiative-queue">
        {editing.order.map((id, index) => {
          const token = view.tokens.find(t => t.id === id);
          if (!token) return null;
          return <li key={id} data-token-id={id}
            className={[id === view.turn && 'is-current', token.defeated && 'is-skipped'].filter(Boolean).join(' ')}>
            <span className="initiative-position">{index + 1}</span>
            <Avatar token={token} images={images} />
            <label><span>{token.name}</span>
              {token.defeated && <small className="initiative-skipped">{text.skipped}</small>}
              <input type="number" min={-999} max={999} step={1} placeholder="—"
                aria-label={text.score + ' · ' + token.name} aria-invalid={invalid.has(id)}
                value={editing.values[id] ?? ''} disabled={disabled || conflict}
                onChange={event => {
                  const value = event.target.value;
                  setEditing(previous => ({ ...previous, values: { ...previous.values, [id]: value } }));
                }} />
            </label>
            <div className="initiative-reorder">
              <button className="icon" type="button" title={text.up + ' · ' + token.name}
                disabled={disabled || conflict || index === 0} onClick={() => move(index, -1)}><ArrowUp /></button>
              <button className="icon" type="button" title={text.down + ' · ' + token.name}
                disabled={disabled || conflict || index === editing.order.length - 1} onClick={() => move(index, 1)}><ArrowDown /></button>
            </div>
          </li>;
        })}
      </ol>
      {!!invalid.size && <small role="alert">{text.invalid}</small>}
      <button className="primary wide" type="submit" disabled={disabled || conflict || !!invalid.size}>
        <Check />{text.save}</button>
    </form>
  </Modal>;
}

export function GMInitiative({ view, images, send, disabled }: Props) {
  const [editing, setEditing] = useState(false);
  const { active, next } = participants(view);
  const initiative = view.initiative;
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (!active || !initiative || editing || disabled || event.defaultPrevented || event.repeat ||
        event.ctrlKey || event.altKey || event.metaKey || event.shiftKey ||
        (event.code !== 'Space' && event.key !== ' ')) return;
      if (document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]')) return;
      if (event.target instanceof Element && event.target.closest(
        'input, textarea, select, button, a, [contenteditable], [role="textbox"], [role="button"]',
      )) return;
      event.preventDefault();
      send({ type: 'advance', id: active.id, revision: initiative.revision });
    }
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [active, initiative, editing, disabled, send]);
  if (!view.turn || !initiative || !active) return null;
  return <>
    <section className="turn initiative-gm" data-initiative="gm" aria-label={text.initiative}>
      <header><span data-initiative-role="round"><Swords />{text.round} {initiative.round}</span>
        <button className="icon" title={text.endCombat} disabled={disabled}
          onClick={() => send({ type: 'turn', id: null, revision: initiative.revision })}><X /></button></header>
      <div className="initiative-pair">
        <Person token={active} images={images} label={text.current} role="current" />
        {next && <Person token={next} images={images} label={text.next} role="next" />}
      </div>
      <div className="actions">
        <button className="primary wide" title={text.nextTurn + ' · Пробел'} disabled={disabled}
          onClick={() => send({ type: 'advance', id: active.id, revision: initiative.revision })}>
          <ArrowRight />{text.nextTurn}</button>
        <button className="wide plain" disabled={disabled} onClick={() => setEditing(true)}><ListOrdered />{text.initiative}</button>
      </div>
    </section>
    {editing && <InitiativeEditor {...{ view, initiative, images, send, disabled }} close={() => setEditing(false)} />}
  </>;
}

export function PhoneInitiative({ view, images, send, disabled }: Props) {
  const { active, next } = participants(view);
  const initiative = view.initiative;
  if (!view.turn || !initiative || !active) return null;
  const mine = active.id === view.self;
  return <section className="turn initiative-phone" data-initiative="phone" aria-label={text.initiative}>
    <header><span data-initiative-role="round">{text.round} {initiative.round}</span>
      {mine ? <strong className="initiative-your-turn">{text.yourTurn}</strong>
        : next?.id === view.self && <span className="initiative-you-next">{text.youNext}</span>}</header>
    <div className="initiative-pair">
      {!mine && <Person token={active} images={images} label={text.current} role="current" />}
      {next && <Person token={next} images={images} label={text.next} role="next" />}
      {mine && <button disabled={disabled}
        onClick={() => send({ type: 'advance', id: active.id, revision: initiative.revision })}>
        <Check />{text.endTurn}</button>}
    </div>
  </section>;
}

export function DisplayInitiative({ view, images }: PublicProps) {
  const { active, next } = participants(view);
  const initiative = view.initiative;
  if (!view.turn || !initiative || !active) return null;
  return <div className="banner initiative-display" data-initiative="display" aria-label={text.initiative}>
    <span className="initiative-round" data-initiative-role="round">{text.round}<strong>{initiative.round}</strong></span>
    <Person token={active} images={images} label={text.current} role="current" />
    {next && <Person token={next} images={images} label={text.next} role="next" />}
  </div>;
}
