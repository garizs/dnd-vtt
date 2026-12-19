import { damageName } from './damage-type.ts';
import { useState } from 'react';
import { ChevronRight, EyeOff, History, LockKeyhole, Pencil, Shield, Undo2 } from 'lucide-react';
import type { CombatEvent, CombatRoll } from '@vtt/shared/table/combat-result.ts';
import type { Token, View } from '@vtt/shared/table/protocol.ts';
import { CastActions, CastDetails } from './Casts.tsx';
import type { Send } from './connection.ts';
import { combatFeed } from './DisplayFeed.ts';
import { msg } from './i18n.ts';
import { Modal } from './Modal.tsx';
import './combat-log.css';

type Props = { view: View; send: Send; disabled: boolean; error: string; edit: (token: Token) => void };
type Row = CombatEvent['results'][number];

// The game may still be running while the GM prepares another scene. Names
// and hidden flags belong to the event, never to the draft or TV projection.
function participant(event: CombatEvent, id: string, view: View) {
  return event.participants?.find(t => t.id === id) ??
    (view.activeId === view.locationId ? view.tokens.find(t => t.id === id) : undefined);
}

function heading(event: CombatEvent, view: View) {
  const actor = participant(event, event.actor, view);
  return (actor?.name ?? msg('Участник')) + ' · ' + event.label;
}

function outcome(row: Row) {
  if (row.critical) return msg('Критическое попадание');
  if (row.hit != null) return row.hit ? msg('Попадание') : msg('Промах');
  if (row.saved != null) return row.saved ? msg('Спасбросок успешен') : msg('Спасбросок провален');
}

function change(row: Row) {
  if (row.pending) return msg('Вручную');
  if (row.applied) return (row.healing ? '+' : '−') + row.applied;
  if (row.absorbed) return msg('Временные хиты −') + row.absorbed;
  if (row.applied === 0 || row.amount === 0) return msg('Без изменения хитов');
}

function summary(event: CombatEvent, view: View) {
  if (event.undone) return msg('Отменено');
  if (event.pending) return msg('Решение мастера');
  if (!event.results.length) return msg('Нет затронутых целей');
  const first = event.results[0]!;
  if (event.results.length === 1) return [
    participant(event, first.id, view)?.name ?? msg('Цель'), outcome(first),
    first.hit === false ? undefined : change(first),
  ].filter(Boolean).join(' · ');
  const pending = event.results.filter(t => t.pending).length;
  const loss = event.results.reduce((n, t) => n + (t.healing ? 0 : t.applied ?? 0), 0);
  const gain = event.results.reduce((n, t) => n + (t.healing ? t.applied ?? 0 : 0), 0);
  return [
    msg('Цели · ') + event.results.length, loss && msg('Хиты −') + loss, gain && msg('Хиты +') + gain,
    pending && msg('Вручную · ') + pending,
  ].filter(Boolean).join(' · ');
}

function RollLine({ label, roll }: { label: string; roll: CombatRoll }) {
  const digital = roll.kind === 'digital';
  return <div className="gm-log-roll">
    <div><span>{label}</span> <small>{digital ? roll.formula.replaceAll('d', msg('к')) :
      roll.kind === 'physical' ? msg('Физический бросок') : msg('Без броска')}</small>
      {digital && roll.mode !== 'normal' && <small>{roll.mode === 'advantage' ? msg(' · Преимущество') : msg(' · Помеха')}</small>}
      {digital && <div className="gm-log-faces">
        {roll.groups.map((g, index) => <span key={index}>
          {g.sign < 0 ? ' − ' : index > 0 && ' + '}
          {g.values.length > 1 && '['}
          {g.values.map((face, i) => <span key={i}>{i > 0 && ', '}
            {g.dropped === i ? <s title={msg('Не учитывается')}>{face}</s> : face}</span>)}
          {g.values.length > 1 && ']'}
        </span>)}
      </div>}
    </div>
    <strong>{roll.total}</strong>
  </div>;
}

export function CombatLogEntry({ view, event, disabled, send, edit, error, close }: Props & {
  event: CombatEvent; close: () => void;
}) {
  if (!view.activeId || view.self) return null;
  const preparing = view.activeId !== view.locationId;
  const scene = view.locations?.find(l => l.id === view.activeId);
  const locked = disabled || !!view.paused || !!view.pendingMove;
  const cast = !preparing && !event.undone && view.casts?.find(c => c.outcomeId === event.id);
  const canUndo = !preparing && !event.undone && (view.undo?.id === event.id || view.combatUndo === event.id);
  const manual = cast && !event.results.length
    ? (cast.snapshot?.targets.map(t => t.id) ?? cast.targets) : [];
  function adjust(token: Token) {
    close();
    edit(token);
  }
  return <section className="gm-log-entry" data-testid="gm-result" data-undone={!!event.undone}>
    <div className="gm-log-title">
      <h3>{heading(event, view)}</h3>
      {participant(event, event.actor, view)?.hidden && <small><EyeOff />{msg('Источник скрыт')}</small>}
      {event.private && <small><LockKeyhole />{msg('Только игрок и мастер')}</small>}
    </div>
    {event.undone && <strong role="status">{msg('Отменено. Ниже расчёт до отмены.')}</strong>}
    {preparing && <button disabled={locked} onClick={() => send({ type: 'selectScene', id: view.activeId! })}
      data-testid="gm-result-scene">{msg('Перейти к бою')}{scene && ' · ' + scene.name}<ChevronRight /></button>}
    {event.pending && <div className="gm-log-ruling">{event.pending}</div>}
    {event.rider && !event.undone && <div className="gm-log-ruling">{event.rider}</div>}
    {event.shared && <RollLine label={msg('Общий урон')} roll={event.shared} />}
    {!event.pending && !event.results.length && <small>{msg('Нет затронутых целей.')}</small>}
    {event.results.map(row => {
      const person = participant(event, row.id, view);
      const token = !preparing && !event.undone && view.tokens.find(t => t.id === row.id);
      return <article key={row.id} className="gm-log-target" data-testid="gm-result-target">
        <div className="gm-log-name">
          <strong>{person?.name ?? msg('Цель')}</strong>
          {person?.hidden && <small><EyeOff />{msg('Скрыто')}</small>}
          <span>{outcome(row)}</span>
        </div>
        {row.attack && <RollLine label={msg('Атака')} roll={row.attack} />}
        {row.save && <RollLine label={msg('Спасбросок')} roll={row.save} />}
        {row.damageParts?.length ? row.damageParts.map(({ type, roll }, index) =>
          <RollLine key={index} label={damageName(type)} roll={roll} />)
          : row.damage && <RollLine label={msg('Урон')} roll={row.damage} />}
        {row.healing && <RollLine label={msg('Лечение')} roll={row.healing} />}
        {row.pending ? <div className="gm-log-ruling">
          <strong>{msg('Вручную · хиты автоматически не менялись')}</strong><div>{row.pending}</div>
        </div> : <>
          {row.amount != null && row.hit !== false &&
            <small>{row.healing ? msg('Лечение после расчёта · ') : msg('Урон после расчёта · ')}{row.amount}</small>}
          {!!row.absorbed && <small><Shield />{msg('Поглощено временными хитами · ')}{row.absorbed}</small>}
        </>}
        <div className="gm-log-effect">
          {!row.pending && <strong className={row.healing ? 'gm-log-gain' : 'gm-log-loss'}>
            {row.applied ? msg('Хиты ') + change(row) : msg('Хиты без изменений')}
          </strong>}
          {token && <button type="button" disabled={locked} data-testid="gm-result-edit"
            onClick={() => adjust(token)}>
            <Pencil />{row.pending ? msg('Указать хиты') : msg('Изменить хиты')}
          </button>}
        </div>
      </article>;
    })}
    {cast && <div className="gm-log-manual">
      <details open={!event.results.length}><summary>{msg('Цели и условия применения')}</summary>
        <CastDetails cast={cast} view={view} />
      </details>
      {manual.map(id => {
        const token = view.tokens.find(t => t.id === id);
        return token && <button key={id} type="button" disabled={locked} data-testid="gm-result-edit"
          onClick={() => adjust(token)}><Pencil />{msg('Указать хиты · ')}{token.name}</button>;
      })}
      <small>{msg('«Принято» закрывает запрос. Введите изменения хитов отдельно.')}</small>
      <CastActions cast={cast} view={view} send={send} disabled={locked} done={close} />
    </div>}
    {error && <small role="alert">{error}</small>}
    {!event.undone && !preparing && <>
      {canUndo ? <div className="gm-log-undo">
        <button className="danger" disabled={locked} data-testid="gm-result-undo"
          onClick={() => send({ type: 'undo', id: event.id })}>
          <Undo2 />{msg('Отменить всё применение')}
        </button>
        <small>{msg('Вернутся потраченные ресурсы и хиты всех целей. Ручная правка хитов меняет только выбранную цель.')}</small>
      </div> : <small>{msg('Отмена недоступна. Проверьте последующие изменения хитов, ресурсов и хода.')}</small>}
    </>}
  </section>;
}

export function CombatLog(props: Props) {
  const { view } = props;
  const [selected, select] = useState<{ session: object; id: string }>();
  if (!view.activeId || view.self) return null;
  const { events, session, received } = combatFeed(view);
  const latest = events.at(-1);
  if (!latest) return null;
  const current = selected?.session === session && events.find(e => e.id === selected.id);
  const close = () => select(undefined);
  return <>
    <button className="gm-log-open" data-testid="gm-combat-log" aria-label={msg('Журнал боя') + ' · ' + heading(latest, view) + ' · ' + summary(latest, view)}
      onClick={() => select({ session, id: latest.id })} aria-haspopup="dialog" title={msg('Журнал боя')}>
      {latest.private ? <LockKeyhole /> : <History />}
      <span aria-live="polite" aria-atomic="true">
        <strong>{heading(latest, view)}</strong>
        <small>{summary(latest, view)}</small>
      </span>
      <ChevronRight />
    </button>
    {current && <Modal title={msg('Журнал боя')} close={close}>
      <div className="gm-log">
        <select aria-label={msg('Недавние результаты боя')} value={current.id}
          onChange={e => select({ session, id: e.currentTarget.value })}>
          {[...events].reverse().map(item => {
            const time = received.get(item.id);
            return <option key={item.id} value={item.id}>
              {time && new Date(time).toLocaleTimeString('ru-RU')}{' · '}{heading(item, view)}{' · '}{summary(item, view)}
            </option>;
          })}
        </select>
        <CombatLogEntry key={current.id} {...props} event={current} close={close} />
      </div>
    </Modal>}
  </>;
}
