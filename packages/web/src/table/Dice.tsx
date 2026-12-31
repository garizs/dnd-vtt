import { msg } from './i18n.ts';
import { useEffect, useRef, useState } from 'react';
import { Dices, Eye, LockKeyhole, PenLine } from 'lucide-react';
import { formulaBounds, formulaLimit, parseFormula, type Roll, type RollMode } from '@vtt/shared/table/dice.ts';
import type { CombatRoll } from '@vtt/shared/table/combat-result.ts';
import type { View } from '@vtt/shared/table/protocol.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import type { Send } from './connection.ts';
import { GuestWindow } from './GuestWindow.tsx';
import './dice.css';

type Props = { view: View; send: Send; disabled: boolean; error: string };
export const rollModes = { normal: msg('Обычно'), advantage: msg('Преимущество'), disadvantage: msg('Помеха') };
export const quickDice = [4, 6, 8, 10, 12, 20, 100];

export function description(roll: CombatRoll, die = msg('к')) {
  if (roll.kind === 'sum') return '';
  if (roll.kind !== 'digital') return roll.kind === 'physical' ? msg('Физический бросок') : msg('Без броска');
  return roll.formula.replaceAll('d', die) + (roll.mode === 'normal' ? '' : ' · ' + rollModes[roll.mode]);
}

export function naturalClass(roll: Roll) {
  // Highlight the retained face only, without adjudicating success or failure.
  if (roll.kind !== 'digital') return '';
  if (roll.natural === 20) return ' natural-high';
  if (roll.natural === 1) return ' natural-low';
  return '';
}

export function participant(view: View, roll: Roll) {
  const target = roll.targetId && view.tokens.find(t => t.id === roll.targetId);
  return target ? roll.author + ' → ' + target.name : roll.author;
}

function History({ view }: { view: View }) {
  const rolls = view.rolls ?? [];
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => { list.current?.scrollTo(0, 0); }, [rolls[0]?.id]);
  return <ol ref={list} className="dice-history" data-testid={testId('dice-history')} aria-label={msg("Последние броски")}
    aria-live="polite" aria-relevant="additions">
    {rolls.map(roll => <li className={'dice-result' + naturalClass(roll)} key={roll.id} data-testid={testId('dice-result')}>
      <strong className="dice-value" data-testid={testId('dice-value')}>{roll.total}</strong>
      <div>
        <div className="dice-author">
          <strong data-testid={testId('dice-author')}>{participant(view, roll)}</strong>
          {roll.visibility === 'gm' && <small data-testid={testId('dice-secret')}><LockKeyhole />{msg('Тайно')}</small>}
        </div>
        <small data-testid={testId('dice-details')}>{description(roll)}</small>
        {roll.kind === 'digital' && <div className="dice-breakdown">
          {roll.groups.map(({ sign, values, dropped }, i) => <span key={i}>
            {sign < 0 ? ' − ' : i > 0 && ' + '}
            {values.length > 1 && '['}
            {values.map((n, j) => <span key={j}>{j > 0 && ', '}
              {dropped === j ? <s title={msg("Не учитывается")}>{n}</s> : n}</span>)}
            {values.length > 1 && ']'}
          </span>)}
        </div>}
      </div>
    </li>)}
  </ol>;
}

/** The free dice of a hero without a sheet. onClose: the window alone, opened by a button of the screen. */
export function Dice({ view, send, disabled, error, onClose }: Props & { onClose?(): void }) {
  const [open, setOpen] = useState(!!onClose);
  const [manual, setManual] = useState(false);
  const [formula, setFormula] = useState(msg('1к20'));
  const [mode, setMode] = useState<RollMode>('normal');
  const [amount, setAmount] = useState('');
  const [secret, keepSecret] = useState(false);
  const [seen, setSeen] = useState(view.rolls?.[0]?.id);
  const latest = view.rolls?.[0];
  useEffect(() => { if (open) setSeen(latest?.id); }, [open, latest?.id]);
  const parsed = parseFormula(formula);
  const total = Number(amount);
  const selected = parsed?.singleD20 ? mode : 'normal';
  // A player names the dice, and the total has to be one of theirs.
  const bounds = formulaBounds(formula, selected);
  const known = /^[-+]?\d+$/.test(amount) && !!bounds && total >= bounds.min && total <= bounds.max;
  const valid = manual ? known : !!parsed;
  const locked = disabled || !!view.paused;
  const action = manual ? msg('Записать') : msg('Бросить');
  return <>
    {!onClose && <button type="button" className="dice-open" aria-label={msg("Кубики")} title={msg("Кубики")} data-testid={testId('dice-open')}
      data-hint={view.paused ? msg('Верните карту, чтобы снова бросать кубы.') : msg('Бросить кубы или ввести результат. Вы сами выбираете, кому он виден.')}
      disabled={view.paused} onClick={() => setOpen(true)}>
      <Dices /><span>{msg('Кубики')}</span>
      {latest && latest.id !== seen && <i aria-label={msg("Новый бросок")} />}
    </button>}
    {open && <GuestWindow title={msg("Кубики")} close={onClose ?? (() => setOpen(false))}>
      <form className="dice-form" onSubmit={event => {
        event.preventDefault();
        if (locked || !valid) return;
        send({
          type: 'roll', visibility: secret ? 'gm' : 'public',
          roll: !manual ? { kind: 'digital', formula, mode: selected } : { kind: 'physical', total, formula, mode: selected },
        }, () => { if (manual) setAmount(''); });
      }}>
        <div className="dice-options" role="group" aria-label={msg("Способ броска")}>
          <button type="button" aria-pressed={!manual} onClick={() => setManual(false)}>
            <Dices />{msg('По формуле')}</button>
          <button type="button" aria-pressed={manual} onClick={() => setManual(true)} data-testid={testId('dice-physical')}>
            <PenLine />{msg('Вручную')}</button>
        </div>
        <label>{msg('Формула')}
          <input value={formula} onChange={event => setFormula(event.target.value)}
            data-testid={testId('dice-formula')} maxLength={formulaLimit} autoComplete="off" spellCheck={false}
            autoCapitalize="none" placeholder={msg("1к20+5 или 2к6+1к4")} aria-invalid={!!formula && !parsed} />
        </label>
        <div className="dice-options dice-quick" role="group" aria-label={msg("Выбрать куб")}>
          {quickDice.map(sides => <button key={sides} type="button" data-testid={testId('dice-quick')} data-sides={sides} aria-pressed={parsed?.formula === '1d' + sides}
            onClick={() => { setFormula(msg`1к${sides}`); if (sides !== 20) setMode('normal'); }}>{msg`к${sides}`}</button>)}
        </div>
        {!!formula && !parsed && <small role="alert">{msg('Проверьте формулу. Например, 1к20+5 или 2к6−1.')}</small>}
        <div className="dice-options" role="group" aria-label={msg("Режим броска к20")}>
          {(Object.keys(rollModes) as RollMode[]).map(value => <button key={value} type="button"
            data-testid={testId(`dice-${value}`)} disabled={value !== 'normal' && !parsed?.singleD20}
            title={value !== 'normal' ? msg('Для формулы с одним к20') : undefined}
            aria-pressed={selected === value} onClick={() => setMode(value)}>{rollModes[value]}</button>)}
        </div>
        {manual && <>
          <div className="dice-manual">
            <label>{msg('Итог с учётом всех бонусов')}
              <input value={amount} onChange={event => setAmount(event.target.value.replace('−', '-'))}
                data-testid={testId('dice-total')} inputMode="numeric" placeholder={msg("Например, 17")} aria-invalid={!!amount && !valid} />
            </label>
            <button type="button" aria-label={msg("Сменить знак результата")} title={msg("Сменить знак результата")}
              onClick={() => setAmount(amount.startsWith('-') ? amount.slice(1) : '-' + amount.replace(/^\+/, ''))}>
              ±
            </button>
          </div>
          {!!amount && amount !== '-' && !valid && bounds && <small role="alert">{msg('Введите целое число от ')}{bounds.min}{msg(' до ')}{bounds.max}.</small>}
        </>}
        <div className="dice-options" role="group" aria-label={msg("Кто увидит результат")}>
          <button type="button" aria-pressed={!secret} onClick={() => keepSecret(false)}
            title={msg('После броска результат увидят все за столом.')}
            data-testid={testId('dice-public')}><Eye />{msg('Всем')}</button>
          <button type="button" aria-pressed={secret} onClick={() => keepSecret(true)}
            data-testid={testId('dice-gm')}><LockKeyhole />{msg('Мне и мастеру')}</button>
        </div>
        <button type="submit" className="primary" data-testid={testId('dice-submit')} disabled={locked || !valid}>
          {action}{secret ? msg(' тайно') : msg(' открыто')}</button>
        {error && <small role="alert">{error}</small>}
      </form>
      <History view={view} />
    </GuestWindow>}
  </>;
}
