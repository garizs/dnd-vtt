import { msg } from './i18n.ts';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowDown, ArrowRight, ArrowUp, Check, ClockArrowDown, ListOrdered, Swords, Trash2 } from 'lucide-react';
import { coord, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { advanceInitiative, sortInitiative } from '@vtt/shared/table/initiative.ts';
import { Avatar } from './Board.tsx';
import { classNameOf } from './HeroSymbol.tsx';
import { DisplayPortrait } from './DisplayLobby.tsx';
import { EnemyStrip } from './EnemyCard.tsx';
import { Modal } from './Modal.tsx';
import { ToolButton } from './GMHints.tsx';
import type { Send } from './connection.ts';
import './initiative.css';

const text = {
  round: msg('Раунд'), current: msg('Ходит'), next: msg('Следующий'), nextTurn: msg('Следующий ход'),
  initiative: msg('Инициатива'), endCombat: msg('Завершить бой'), yourTurn: msg('Ваш ход'),
  endTurn: msg('Завершить ход'), youNext: msg('Вы следующий'), save: msg('Сохранить'),
  sort: msg('По результатам'), score: msg('Результат'), up: msg('Выше'), down: msg('Ниже'),
  hint: msg('Введите результаты и нажмите «По результатам». При ничьей используйте стрелки. Текущий ход сохранится.'),
  invalid: msg('Результат должен быть целым числом от −999 до 999.'),
  conflict: msg('Очередь или текущий ход изменились. Загрузите текущую очередь и повторите изменения.'),
  reload: msg('Загрузить текущую очередь'),
  skipped: msg('Повержен · ход пропускается'),
  upcoming: msg('Дальше по очереди'),
};

type PublicProps = { view: View; images: Map<string, string> };
type Props = PublicProps & { send: Send; disabled: boolean };
type Initiative = NonNullable<View['initiative']>;

export function participants(view: View) {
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

function Person({ token, images, view, label, role, display }: PublicProps & {
  token: Token; label: string; role: 'current' | 'next'; display?: boolean;
}) {
  return <div className={'initiative-person initiative-' + role} data-initiative-role={role}
    aria-current={role === 'current' ? 'step' : undefined}>
    {display ? <DisplayPortrait {...{ token, view, images }} /> : <Avatar {...{ token, view, images }} />}
    <div><small>{label}{display && classNameOf(token) && <span className="initiative-class">{' · ' + classNameOf(token)}</span>}</small><strong title={[token.name, classNameOf(token)].filter(Boolean).join(' · ')} data-long={token.name.length > 12}>{token.name}</strong></div>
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
        <span>{msg('Атаки по возможности')}<small>{msg('Предупреждать о выходе из досягаемости. Настройка применяется сразу.')}</small></span>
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
            <Avatar token={token} images={images} view={view} />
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

function EndCombat({ view, initiative, images, send, disabled, close }: Props & {
  initiative: Initiative; close: () => void;
}) {
  const [revision, setRevision] = useState(initiative.revision);
  const [remove, setRemove] = useState<string[]>([]);
  const mobs = view.tokens.filter(t => t.kind === 'mob');
  // Hidden mobs are not in the queue. Removing one elsewhere need not change its revision.
  const conflict = revision !== initiative.revision || remove.some(id => !mobs.some(t => t.id === id));
  const blocked = disabled || conflict || !!view.pendingMove || !view.locationId;
  return <Modal title={text.endCombat} close={close}>
    <div className="initiative-editor">
      <p>{msg('Игроки вернутся к листам. Игра продолжится без очереди. Позиции, хиты и отметки «Повержен» сохранятся, движение и действия обновятся.')}</p>
      <small>{msg('Для окончания встречи откройте «Пригласить» → «Завершить сессию». Это отдельное действие.')}</small>
      {mobs.length > 0 && <div>
        <strong>{msg('Убрать с карты только отмеченных')}</strong>
        <div className="end-combat-list" role="group" aria-label={msg("Убрать с карты")}>
          {mobs.map(token => <label key={token.id} className="check">
            <input type="checkbox" checked={remove.includes(token.id)} disabled={blocked}
              onChange={event => setRemove(event.target.checked
                ? [...remove, token.id] : remove.filter(id => id !== token.id))} />
            <span aria-hidden="true"><Avatar token={token} images={images} /></span>
            <span>{token.name}<small>{coord(token)}{token.hidden && msg(' · Скрыт')}{token.defeated && msg(' · Повержен')}</small></span>
          </label>)}
        </div>
      </div>}
      {conflict && <div className="initiative-conflict">
        <p role="alert">{msg('Состав участников или ход изменился. Обновите список и выберите мобов заново.')}</p>
        <button onClick={() => { setRevision(initiative.revision); setRemove([]); }}>{msg('Обновить список')}</button>
      </div>}
      <div className="actions">
        <button onClick={close}>{msg('Отмена')}</button>
        <button className={remove.length ? 'danger wide' : 'primary wide'} disabled={blocked}
          onClick={() => send({ type: 'turn', id: null, revision, remove }, close)}>
          {remove.length ? <><Trash2 />{msg('Завершить бой и убрать · ')}{remove.length}</> : <><Check />{text.endCombat}</>}
        </button>
      </div>
    </div>
  </Modal>;
}

function DelayTurn({ view, initiative, active, images, send, disabled, close }: Props & {
  initiative: Initiative; active: Token; close: () => void;
}) {
  const eligible = new Map(view.tokens.filter(t => !t.hidden && !t.defeated).map(t => [t.id, t]));
  const later = initiative.order.slice(initiative.order.indexOf(active.id) + 1)
    .map(id => eligible.get(id)).filter(token => token !== undefined);
  return <Modal title={msg("Задержать ход")} close={close}>
    <div className="initiative-editor delay-turn">
      <p><strong>{active.name}</strong>{msg(' переместится в очереди сразу за выбранным участником. Ход получит ')}{later[0]?.name}{msg('. Задержать ход можно один раз за раунд.')}</p>
      <div className="delay-list" role="group" aria-label={msg("После кого ходить")}>
        {later.map(token =>
          <button key={token.id} type="button" disabled={disabled} data-testid="delay-after" data-token-id={token.id}
            onClick={() => {
              send({ type: 'delay', id: active.id, revision: initiative.revision, after: token.id });
              close();
            }}>
            <Avatar token={token} images={images} view={view} />
            <span>{token.name}<small>{coord(token)}</small></span>
            <ArrowRight />
          </button>)}
      </div>
    </div>
  </Modal>;
}

export function GMInitiative({ view, images, send, disabled }: Props) {
  const [editing, setEditing] = useState<'initiative' | 'end' | 'delay'>();
  const delayButton = useRef<HTMLButtonElement>(null);
  const { active, next } = participants(view);
  const initiative = view.initiative;
  const canDelay = initiative?.canDelay && !view.paused;
  useEffect(() => { setEditing(undefined); }, [view.locationId]);
  useEffect(() => {
    if (editing !== 'delay') return;
    if (!canDelay) setEditing(undefined);
    return () => delayButton.current?.focus();
  }, [editing, canDelay]);
  useEffect(() => { setEditing(current => current === 'delay' ? undefined : current); }, [initiative?.revision]);
  useEffect(() => {
    if (editing === 'end' && (view.pendingMove || view.paused)) setEditing(undefined);
  }, [editing, view.pendingMove, view.paused]);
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
        <ToolButton className="combat-end" title={text.endCombat} disabled={disabled}
          data-testid="combat-end" data-hint={view.pendingMove ? msg('Сначала решите запрос на перемещение.')
            : msg('Выбрать, кого убрать, и закончить бой. Сессия продолжится.')}
          onClick={() => setEditing('end')}>{text.endCombat}</ToolButton></header>
      <div className="initiative-pair">
        <Person token={active} {...{ images, view }} label={text.current} role="current" />
        {next && <Person token={next} {...{ images, view }} label={text.next} role="next" />}
      </div>
      <div className="actions">
        <ToolButton className="primary wide" title={text.nextTurn + msg(' · Пробел')} disabled={disabled}
          data-hint={view.pendingMove ? msg('Сначала решите запрос на перемещение.')
            : msg`Передать ход участнику «${next?.name ?? active.name}» · Пробел`}
          onClick={() => send({ type: 'advance', id: active.id, revision: initiative.revision })}>
          <ArrowRight />{text.nextTurn}</ToolButton>
        <ToolButton className="icon" ref={delayButton} disabled={disabled || !canDelay} data-testid="delay-open" aria-label={msg("Задержать ход")}
          title={msg("Задержать ход · Один раз за раунд до расхода движения и действий, пока есть следующие участники")}
          onClick={() => setEditing('delay')}><ClockArrowDown /></ToolButton>
        <ToolButton className="wide plain" disabled={disabled} title={view.pendingMove ? msg('Сначала решите запрос на перемещение.')
          : msg('Изменить результаты и порядок без сброса текущего хода.')}
          onClick={() => setEditing('initiative')}><ListOrdered />{text.initiative}</ToolButton>
      </div>
    </section>
    {editing === 'initiative' && <InitiativeEditor {...{ view, initiative, images, send, disabled }} close={() => setEditing(undefined)} />}
    {editing === 'end' && <EndCombat {...{ view, initiative, images, send, disabled }} close={() => setEditing(undefined)} />}
    {editing === 'delay' && canDelay && <DelayTurn {...{ view, initiative, active, images, send, disabled }} close={() => setEditing(undefined)} />}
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
      {!mine && <Person token={active} {...{ images, view }} label={text.current} role="current" />}
      {next && <Person token={next} {...{ images, view }} label={text.next} role="next" />}
      {mine && <button disabled={disabled}
        onClick={() => send({ type: 'advance', id: active.id, revision: initiative.revision })}>
        <Check />{text.endTurn}</button>}
    </div>
  </section>;
}

export function DisplayInitiative({ view: source, images }: PublicProps) {
  // A GM frame can contain names and portraits that have never been revealed.
  const view = source.preview ?? source;
  const initiative = view.initiative;
  if (view.activeId || view.curtain || view.paused || view.presentation || !view.turn || !initiative) return null;
  const { order } = initiative;
  const start = order.indexOf(view.turn);
  const available = new Map(view.tokens.filter(t => !t.hidden && !t.defeated).map(t => [t.id, t]));
  const active = available.get(view.turn);
  if (start < 0 || !active) return null;
  // Show each eligible portrait once, even when only the current actor can
  // take a turn. The overflow count must exclude absent and skipped actors.
  const [next, ...upcoming] = [...order.slice(start + 1), ...order.slice(0, start)]
    .map(id => available.get(id)).filter(token => token !== undefined);
  const limit = view.invite ? 4 : 8;
  const remaining = upcoming.length - limit;
  return <>
    <section className="banner initiative-display" data-initiative="display" aria-label={text.initiative}>
      <span className="initiative-round" data-initiative-role="round">{text.round}<strong>{initiative.round}</strong></span>
      <Person token={active} {...{ images, view }} label={text.current} role="current" display />
      {next && <Person token={next} {...{ images, view }} label={text.next} role="next" display />}
      {!!upcoming.length && <ol className="display-upcoming" data-initiative-role="upcoming" start={3} aria-label={text.upcoming}>
        {upcoming.slice(0, limit).map(token => <li key={token.id} aria-label={token.name}>
          <DisplayPortrait {...{ token, view, images }} />
        </li>)}
        {remaining > 0 && <li aria-label={msg`Ещё участников в очереди — ${remaining}`}>+{remaining}</li>}
      </ol>}
    </section>
    <EnemyStrip key={active.id} view={view} images={images} />
  </>;
}
