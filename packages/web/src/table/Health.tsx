import { msg } from './i18n.ts';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { ArrowRight, Heart, Minus, Pencil, Plus, RefreshCw, Shield, X } from 'lucide-react';
import type { Token } from '@vtt/shared/table/protocol.ts';
import { changeHealth, healthLimit, type Health, type HealthChange } from '@vtt/shared/table/health.ts';
import { Modal } from './Editor.tsx';
import type { Send } from './connection.ts';
import './health.css';

type Operation = 'damage' | 'heal' | 'temp';
type Initial = { digit: string; heal: boolean };

const operations = {
  damage: { label: msg('Урон'), icon: Minus },
  heal: { label: msg('Лечение'), icon: Plus },
  temp: { label: msg('Временные'), icon: Shield },
};

function integer(value: string, min: number, max = healthLimit) {
  if (!/^\d+$/.test(value)) return undefined;
  const number = Number(value);
  return Number.isInteger(number) && number >= min && number <= max ? number : undefined;
}

function draft(token: Token, firstDigit = '') {
  return {
    id: token.id, revision: token.healthRevision ?? 0, health: token.health,
    max: token.health?.max ? String(token.health.max) : firstDigit,
    current: token.health ? String(token.health.current) : '',
    temp: String(token.health?.temp ?? 0),
  };
}

export function HealthButton({ token, disabled, open }: { token: Token; disabled: boolean; open: () => void }) {
  const health = token.health;
  const label = health
    ? msg`Хиты · ${token.name} · ${health.current}${health.max ? msg` из ${health.max}` : ''}${health.temp ? msg`, временные ${health.temp}` : ''}`
    : msg`Задать хиты · ${token.name}`;
  return <button type="button" className={'health-button' + (health?.current === 0 ? ' health-empty' : '')}
    data-testid="health-button" data-token-id={token.id} disabled={disabled} onClick={open} aria-label={label} title={label}>
    <Heart aria-hidden="true" />
    {health ? <span className="health-button-values">
      <span>{!health.max && msg('Хиты ')}<strong>{health.current}</strong>{!!health.max && <span className="health-button-max">/{health.max}</span>}</span>
      {!!health.temp && <span className="health-button-temp"><Shield aria-hidden="true" />+{health.temp}</span>}
    </span> : <span>{msg('Задать хиты')}</span>}
    {!!health?.max && <span aria-hidden="true" className="health-mini-bar">
      <span style={{ width: (100 * health.current / health.max) + '%' }} />
    </span>}
  </button>;
}

function HealthValue({ health }: { health: Health }) {
  return <span className="health-value">{!health.max && <span>{msg('Хиты')}</span>}<strong>{health.current}</strong>{!!health.max && <span> / {health.max}</span>}
    {!!health.temp && <small><Shield aria-hidden="true" />+{health.temp}{msg(' врем.')}</small>}
  </span>;
}

export function HealthDialog({ token, gm, bound, onScreen, send, disabled, error, close, initial }: {
  bound: boolean; onScreen: boolean;
  token: Token; gm: boolean; send: Send; disabled: boolean; error: string; close: () => void; initial?: Initial;
}) {
  const [editing, setEditing] = useState(() => draft(token, initial?.digit));
  const [manual, setManual] = useState(!token.health?.max);
  const [kind, setKind] = useState<Operation>(initial?.heal ? 'heal' : 'damage');
  const [amount, setAmount] = useState(token.health?.max ? initial?.digit ?? '' : '');
  const [confirmClear, setConfirmClear] = useState(false);
  const [critical, setCritical] = useState(false);
  const [broadcast, setBroadcast] = useState(false);
  const amountInput = useRef<HTMLInputElement>(null);
  const maxInput = useRef<HTMLInputElement>(null);
  const conflict = token.id !== editing.id || (token.healthRevision ?? 0) !== editing.revision;
  const locked = disabled || conflict;
  const max = integer(editing.max, 1);
  const current = editing.current === '' ? max : integer(editing.current, 0, max ?? 0);
  const temp = integer(editing.temp, 0);
  const value = integer(amount, kind === 'temp' ? 0 : 1);
  const manualChange: HealthChange | undefined = max !== undefined && current !== undefined && temp !== undefined
    ? { kind: 'set', max, current, temp } : undefined;
  const quickChange: HealthChange | undefined = editing.health && value !== undefined ? { kind, amount: value } : undefined;
  const change = manual ? manualChange : quickChange;
  const preview = change ? changeHealth(editing.health, change) : undefined;
  const atZero = token.kind === 'hero' && !!editing.health?.max && editing.health.current === 0;
  const saves = token.deathSaves ?? { ok: 0, fail: 0 };
  const finished = saves.fail >= 3 ? msg('Герой погиб')
    : saves.stable || saves.ok >= 3 ? msg('Герой стабилен') : '';
  const canBroadcast = gm && onScreen && !manual && kind === 'damage' && !conflict;
  useEffect(() => { if (!canBroadcast) setBroadcast(false); }, [canBroadcast]);

  useEffect(() => {
    const input = manual ? maxInput.current : amountInput.current;
    input?.focus();
    if (input) input.setSelectionRange(input.value.length, input.value.length);
  }, [manual]);

  function submit(next: HealthChange | undefined) {
    if (locked || !next) return;
    const change = atZero && critical && next.kind === 'damage' ? { ...next, critical: true as const } : next;
    const showDamage = canBroadcast && broadcast && next.kind === 'damage' ? true : undefined;
    send({ type: 'health', id: editing.id, revision: editing.revision, change, showDamage }, close);
  }

  function save(event: FormEvent) {
    event.preventDefault();
    submit(change);
  }

  function key(event: KeyboardEvent<HTMLInputElement>) {
    if (event.ctrlKey || event.metaKey || event.altKey || locked) return;
    // With Shift held, physical digit keys produce symbols on desktop layouts.
    const digit = /^(?:Digit|Numpad)(\d)$/.exec(event.code)?.[1];
    if (event.shiftKey && digit && !/^\d$/.test(event.key)) {
      event.preventDefault();
      const input = event.currentTarget;
      const start = input.selectionStart ?? amount.length;
      const end = input.selectionEnd ?? start;
      const next = amount.slice(0, start) + digit + amount.slice(end);
      if (next.length > 4) return;
      setAmount(next);
      requestAnimationFrame(() => input.setSelectionRange(start + 1, start + 1));
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const operation = event.shiftKey ? 'heal' : kind;
      const number = integer(amount, operation === 'temp' ? 0 : 1);
      if (number !== undefined && editing.health) submit({ kind: operation, amount: number });
    }
  }

  function reload() {
    setCritical(false);
    setBroadcast(false);
    setEditing(draft(token));
    setManual(!token.health?.max);
    setConfirmClear(false);
    setAmount('');
    requestAnimationFrame(() => (token.health?.max ? amountInput.current : maxInput.current)?.focus());
  }

  const action = manual ? editing.health ? msg('Сохранить здоровье') : msg('Задать хиты')
    : kind === 'damage' ? msg('Нанести урон') : kind === 'heal' ? msg('Восстановить хиты') : msg('Задать временные хиты');
  return <Modal title={msg("Здоровье")} close={close}>
    <form className="health-editor" data-testid="health-dialog" onSubmit={save}>
      <div className="health-person"><Heart aria-hidden="true" /><strong>{token.name}</strong>
        <small>{gm ? token.kind === 'mob' ? msg('Противник') : msg('Герой') : msg('Ваш герой')}</small></div>
      {conflict && <div className="health-conflict" data-testid="health-conflict">
        <p role="alert">{msg('Здоровье изменилось с другого устройства. Обновите данные и повторите действие.')}</p>
        <button type="button" onClick={reload} disabled={disabled} data-testid="health-reload"><RefreshCw />{msg('Обновить данные')}</button>
      </div>}
      {editing.health && <div className="health-summary">
        <div><span>{msg('Сейчас')}</span><HealthValue health={editing.health} /></div>
        <div className="health-track" aria-hidden="true"><span style={{ width: `${editing.health.max ? 100 * editing.health.current / editing.health.max : 0}%` }} /></div>
      </div>}
      {!conflict && (atZero || token.deathRoll) && <div className="health-death" role="status" data-testid="death-status">
        <strong>{msg('Спасброски от смерти')}</strong>
        {token.deathRoll && <span>{msg('к20 · ')}{token.deathRoll} · {token.deathRoll === 20 ? msg('Восстановлен 1 хит')
          : token.deathRoll === 1 ? msg('Два провала') : token.deathRoll >= 10 ? msg('Успех') : msg('Провал')}</span>}
        {atZero && (finished ? <b>{finished}</b> : <>
          <span>{msg('Успехи ')}{saves.ok}/3 · {msg('Провалы ')}{saves.fail}/3</span>
          <button type="button" data-testid="death-roll" disabled={locked}
            onClick={() => send({ type: 'health', id: token.id, revision: editing.revision, change: { kind: 'deathSave' } })}>
            {msg('Спасбросок от смерти · к20')}
          </button>
          <small>{msg('В начале хода. Бросок без модификаторов. Если игрок уже бросил на листе, повторять не нужно.')}</small>
        </>)}
      </div>}
      {manual ? <>
        {!editing.health?.max && <p>{editing.health ? msg('Укажите максимум хитов, чтобы учитывать урон и лечение.') : msg('Укажите максимум хитов. Текущие по умолчанию будут равны максимуму.')}</p>}
        <div className="health-fields">
          <label>{msg('Максимум')}<input ref={maxInput} data-testid="health-max" type="text" inputMode="numeric" pattern="[0-9]+" maxLength={4}
            required value={editing.max} disabled={locked} placeholder={msg("Например, 24")}
            onChange={event => setEditing(previous => ({ ...previous, max: event.target.value }))} /></label>
          <label>{msg('Текущие')}<input data-testid="health-current" type="text" inputMode="numeric" pattern="[0-9]*" maxLength={4}
            value={editing.current} disabled={locked} placeholder={max?.toString() ?? msg('Как максимум')}
            onChange={event => setEditing(previous => ({ ...previous, current: event.target.value }))} /></label>
          <label>{msg('Временные')}<input data-testid="health-temp" type="text" inputMode="numeric" pattern="[0-9]+" maxLength={4}
            required value={editing.temp} disabled={locked}
            onChange={event => setEditing(previous => ({ ...previous, temp: event.target.value }))} /></label>
        </div>
        {editing.current && max !== undefined && current === undefined
          ? <small role="alert">{msg('Текущие хиты должны быть от 0 до ')}{max}.</small>
          : <small>{msg('Максимум от 1 до ')}{healthLimit}{msg('. Текущие хиты не могут превышать максимум.')}</small>}
      </> : <>
        <div className="health-operations" role="group" aria-label={msg("Изменение здоровья")}>
          {(Object.keys(operations) as Operation[]).map(operation => {
            const Icon = operations[operation].icon;
            return <button key={operation} type="button" data-testid={'health-kind-' + operation}
              className={'health-kind health-kind-' + operation} aria-pressed={kind === operation} disabled={locked}
              onClick={() => { setKind(operation); setCritical(false); amountInput.current?.focus(); }}><Icon />{operations[operation].label}</button>;
          })}
        </div>
        <label className="health-amount">{kind === 'temp' ? msg('Новое количество временных хитов') : kind === 'heal' ? msg('Сколько восстановить') : msg('Сколько урона')}
          <input ref={amountInput} data-testid="health-amount" type="text" inputMode="numeric" pattern="[0-9]+"
            maxLength={4} autoComplete="off" required value={amount} disabled={locked} placeholder="0" onKeyDown={key}
            onChange={event => { if (/^\d{0,4}$/.test(event.target.value)) setAmount(event.target.value); }} />
        </label>
        {atZero && kind === 'damage' && <label className="health-critical">
          <input type="checkbox" checked={critical} disabled={locked} data-testid="health-critical"
            onChange={event => setCritical(event.target.checked)} />
          {msg('Критическое попадание при 0 хитов')}
        </label>}
        <small>{atZero && !finished && kind === 'damage'
          ? value && value >= editing.health!.max ? msg('Урон достиг максимума хитов. В листе будут отмечены три провала.')
            : critical ? msg('Введите итоговый урон. Герой получит два провала спасброска от смерти.')
            : msg('Герой получит один провал спасброска от смерти, даже если урон поглотят временные хиты.')
          : kind === 'temp' ? msg('Заменяют прежние без сложения. 0 снимает временные хиты.')
          : kind === 'heal' ? msg('Лечение до максимума. Временные хиты сохранятся.') : msg('Сначала расходуются временные хиты, затем текущие.')}</small>
      </>}
      {preview && <div className={'health-preview health-preview-' + (manual ? 'set' : kind)} data-testid="health-preview" aria-live="polite">
        <span><ArrowRight aria-hidden="true" />{msg('После ')}{manual ? msg('сохранения') : kind === 'damage' ? msg('урона') : kind === 'heal' ? msg('лечения') : msg('изменения')}</span>
        <HealthValue health={preview} />
        {editing.health && editing.health.temp > 0 && preview.temp === 0 && <small>{msg('Временных хитов не останется')}</small>}
      </div>}
      {canBroadcast && <label className="health-critical health-broadcast">
        <input type="checkbox" checked={broadcast} disabled={locked} data-testid="health-broadcast"
          onChange={event => setBroadcast(event.target.checked)} />
        <span>{msg('Показать этот урон на ТВ')}
          <small>{msg('Зрители увидят, сколько обычных и временных хитов списано.')}</small>
        </span>
      </label>}
      {error && <small role="alert" data-testid="health-error">{error}</small>}
      <button type="submit" className="primary wide health-save" data-testid="health-apply" disabled={locked || !change}>
        {manual ? <Heart /> : kind === 'damage' ? <Minus /> : kind === 'heal' ? <Plus /> : <Shield />}{action}
      </button>
      {gm && !manual && <small className="health-shortcut">Enter — {kind === 'heal' ? msg('лечение') : kind === 'temp' ? msg('временные хиты') : msg('урон')}{msg(' · Shift + Enter — лечение')}</small>}
      {editing.health && <div className="health-management">
        {!!editing.health.max && <button type="button" className="plain" disabled={locked} data-testid="health-manual"
          onClick={() => { setManual(!manual); setConfirmClear(false); setCritical(false); }}>
          {manual ? <ArrowRight /> : <Pencil />}{manual ? msg('К урону и лечению') : msg('Исправить вручную')}
        </button>}
        {!bound && !confirmClear && <button type="button" className="plain health-disable" disabled={locked}
          data-testid="health-clear" onClick={() => setConfirmClear(true)}>{msg('Отключить учёт хитов')}</button>}
      </div>}
      {!bound && confirmClear && <div className="health-clear-confirm">
        <p>{msg('Убрать текущие, максимальные и временные хиты? Их можно будет задать заново.')}</p>
        <div><button type="button" className="danger" data-testid="health-clear-confirm" disabled={locked}
          onClick={() => submit({ kind: 'clear' })}><X />{msg('Отключить')}</button>
          <button type="button" className="plain" onClick={() => setConfirmClear(false)}>{msg('Отмена')}</button></div>
      </div>}
    </form>
  </Modal>;
}
