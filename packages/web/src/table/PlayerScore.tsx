import { msg } from './i18n.ts';
import { useState, type Ref } from 'react';
import type { InitiativeResult } from '../../../shared/src/table/collection.ts';
import type { RollMode } from '../../../shared/src/table/dice.ts';
import type { Command, View } from '../../../shared/src/table/protocol.ts';
import type { Send } from './connection.ts';
import './player-score.css';

type Roll = Extract<Command, { type: 'initiativeRoll' }>['roll'];
const modes = { normal: msg('Обычный'), advantage: msg('Преимущество'), disadvantage: msg('Помеха') };
const signed = (n: number) => (n >= 0 ? '+' : '') + n;
const valid = (value: string) => /^[+-]?\d+$/.test(value) && Math.abs(Number(value)) <= 999;

export function scoreDetail(result: InitiativeResult): string {
  if (result.kind === 'physical') return msg('Физический бросок');
  return modes[result.mode ?? 'normal'] + msg(' · к20 [') + result.faces?.join(', ') + '] ' + signed(result.bonus ?? 0);
}

// The sheet already has a selector for the next d20 and applies conditions to that choice.
type SheetMode = { selected: RollMode; set: (value: RollMode) => void; mode: RollMode; note?: string };

type InputProps = {
  prefix: string;
  bonus?: number;
  initial?: InitiativeResult;
  disabled: boolean;
  submit: (roll: Roll) => void;
  sheetMode?: SheetMode;
};

export function InitiativeInput({ prefix, bonus, initial, disabled, submit, sheetMode }: InputProps) {
  const [manual, setManual] = useState(initial?.kind === 'physical');
  const [total, setTotal] = useState(initial?.kind === 'physical' ? String(initial.total) : '');
  const [modifier, setModifier] = useState(String(initial?.bonus ?? 0));
  const [choice, setChoice] = useState<RollMode>(initial?.mode ?? 'normal');
  const mode = sheetMode?.mode ?? choice;
  const editable = manual || bonus === undefined;
  const value = manual ? total : modifier;
  const setValue = manual ? setTotal : setModifier;
  const invalid = editable && !valid(value);
  const showError = invalid && !!value && value !== '-' && value !== '+';
  return <form className="score-input" onSubmit={event => {
    event.preventDefault();
    if (disabled || invalid) return;
    if (manual) submit({ kind: 'physical', total: Number(total) });
    else if (bonus !== undefined) submit({ kind: 'digital', mode });
    else submit({ kind: 'digital', mode, bonus: Number(modifier) });
  }}>
    <div className="score-fields">
      {!manual && <select disabled={disabled} aria-label={msg("Режим броска инициативы")} data-testid={prefix + '-mode'}
        value={sheetMode?.selected ?? choice}
        onChange={event => (sheetMode?.set ?? setChoice)(event.target.value as RollMode)}>
        {(Object.keys(modes) as RollMode[]).map(key => <option key={key} value={key}>{modes[key]}</option>)}
      </select>}
      {editable ? <div className="score-number">
        <input inputMode="numeric" autoComplete="off" disabled={disabled} aria-invalid={showError}
          aria-label={manual ? msg('Итог с учётом всех бонусов') : msg('Поправка к инициативе')}
          placeholder={manual ? msg('Итог с бонусами') : '±0'} data-testid={prefix + (manual ? '-total' : '-bonus')}
          value={value} onChange={event => setValue(event.target.value.replace('−', '-'))} />
        <button type="button" disabled={disabled} aria-label={msg("Сменить знак")}
          onClick={() => setValue(value.startsWith('-') ? value.slice(1) : '-' + value.replace(/^\+/, ''))}>±</button>
      </div> : <span data-testid={prefix + '-fixed'}>{msg('Из листа ')}<strong>{signed(bonus)}</strong></span>}
    </div>
    {showError && <small role="alert">{msg('Введите целое число от −999 до 999.')}</small>}
    {!manual && sheetMode?.note && <small>{sheetMode.note}</small>}
    {manual && <small>{bonus !== undefined && msg('Из листа ') + signed(bonus) + '. '}{msg('Укажите итог с учётом всех бонусов.')}</small>}
    <button className="primary" type="submit" disabled={disabled || invalid} data-testid={prefix + (manual ? '-send' : '-roll')}>
      {manual ? msg('Записать инициативу') : msg('Бросить к20') + (invalid ? '' : ' ' + signed(bonus ?? Number(modifier)))}
    </button>
    <button type="button" className="score-switch" disabled={disabled}
      data-testid={prefix + (manual ? '-digital' : '-physical')} onClick={() => setManual(!manual)}>
      {manual ? msg('Бросить за столом') : msg('Ввести результат с кубика')}
    </button>
  </form>;
}

export function playerCall(view?: View) {
  if (!view?.initiativeCall || !view.self || view.paused || view.fogged) return;
  const me = view.tokens.find(t => t.id === view.self);
  if (me?.kind !== 'hero' || me.defeated || me.hidden) return;
  return { id: me.id, call: view.initiativeCall };
}

type Props = { view: View; send: Send; disabled: boolean; sheetMode?: SheetMode; ref?: Ref<HTMLElement> };
export function PlayerScore({ view, send, disabled, sheetMode, ref }: Props) {
  const request = playerCall(view);
  if (!request) return null;
  const { call, id } = request;
  const result = call.entries[id];
  return <section ref={ref} className="player-score" data-testid="player-score" tabIndex={-1} aria-label={msg("Инициатива")}>
    <div role="status" aria-atomic="true">
      {result ? <div data-testid="player-score-result">
        <strong>{msg('Инициатива принята · ')}<span data-testid="player-score-value">{result.total}</span></strong>
        <small>{scoreDetail(result)}</small>
      </div> : <strong>{msg('Мастер собирает инициативу')}</strong>}
    </div>
    {!result && <InitiativeInput key={call.id + id} prefix="player-score" bonus={call.bonuses[id]}
      disabled={disabled} sheetMode={sheetMode} submit={roll => send({
        type: 'initiativeRoll', call: call.id, id, previous: null, roll,
      }, () => { if (roll.kind === 'digital') sheetMode?.set('normal'); })} />}
  </section>;
}
