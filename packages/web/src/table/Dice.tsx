import { msg } from './i18n.ts';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { Dices, Eye, LockKeyhole, PenLine } from 'lucide-react';
import { formulaLimit, parseFormula, physicalLimit, type Roll, type RollMode } from '@vtt/shared/table/dice.ts';
import type { View } from '@vtt/shared/table/protocol.ts';
import type { Send } from './connection.ts';
import { Modal } from './Editor.tsx';
import { DisplayImpacts } from './DisplayImpacts.tsx';
import './dice.css';

type Props = { view: View; send: Send; disabled: boolean; error: string };
const modes = { normal: msg('Обычно'), advantage: msg('Преимущество'), disadvantage: msg('Помеха') };
const quickDice = [4, 6, 8, 10, 12, 20, 100];

function description(roll: Roll) {
  if (roll.kind === 'physical') return msg('Физический бросок');
  return roll.formula + (roll.mode === 'normal' ? '' : ' · ' + modes[roll.mode]);
}

function naturalClass(roll: Roll) {
  // Highlight the retained face only, without adjudicating success or failure.
  if (roll.kind !== 'digital') return '';
  if (roll.natural === 20) return ' natural-high';
  if (roll.natural === 1) return ' natural-low';
  return '';
}

function participant(view: View, roll: Roll) {
  const target = roll.targetId && view.tokens.find(t => t.id === roll.targetId);
  return target ? roll.author + ' → ' + target.name : roll.author;
}

function History({ view }: { view: View }) {
  const rolls = view.rolls ?? [];
  const list = useRef<HTMLOListElement>(null);
  useEffect(() => { list.current?.scrollTo(0, 0); }, [rolls[0]?.id]);
  return <ol ref={list} className="dice-history" data-testid="dice-history" aria-label={msg("Последние броски")}
    aria-live="polite" aria-relevant="additions">
    {rolls.map(roll => <li className={'dice-result' + naturalClass(roll)} key={roll.id}>
      <strong className="dice-value">{roll.total}</strong>
      <div>
        <div className="dice-author">
          <strong>{participant(view, roll)}</strong>
          {roll.visibility === 'gm' && <small><LockKeyhole />{msg('Тайно')}</small>}
        </div>
        <small>{description(roll)}</small>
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

export function Dice({ view, send, disabled, error }: Props) {
  const [open, setOpen] = useState(false);
  const [manual, setManual] = useState(false);
  const [formula, setFormula] = useState('1d20');
  const [mode, setMode] = useState<RollMode>('normal');
  const [amount, setAmount] = useState('');
  const [privateRoll, setPrivateRoll] = useState(!view.self);
  const [seen, setSeen] = useState(view.rolls?.[0]?.id);
  const latest = view.rolls?.[0];
  const preparing = !!view.curtain || (!!view.activeId && view.activeId !== view.locationId);
  useEffect(() => { if (open) setSeen(latest?.id); }, [open, latest?.id]);
  useEffect(() => { if (preparing) setPrivateRoll(true); }, [preparing]);
  const secret = preparing || privateRoll;
  const parsed = parseFormula(formula);
  const total = Number(amount);
  const valid = manual ? /^[-+]?\d+$/.test(amount) && Math.abs(total) <= physicalLimit : !!parsed;
  const selected = parsed?.singleD20 ? mode : 'normal';
  const locked = disabled || !!view.paused;
  const action = manual ? msg('Записать') : msg('Бросить');
  return <>
    <button type="button" className="dice-open" aria-label={msg("Кубы")} title={msg("Кубы")} data-testid="dice-open"
      disabled={view.paused} onClick={() => setOpen(true)}>
      <Dices /><span>{msg('Кубы')}</span>
      {latest && latest.id !== seen && <i aria-label={msg("Новый бросок")} />}
    </button>
    {open && <Modal title={msg("Кубы")} close={() => setOpen(false)}>
      <form className="dice-form" onSubmit={event => {
        event.preventDefault();
        if (locked || !valid) return;
        send({
          type: 'roll', visibility: secret ? 'gm' : 'public',
          roll: manual ? { kind: 'physical', total } : { kind: 'digital', formula, mode: selected },
        }, () => { if (manual) setAmount(''); });
      }}>
        <div className="dice-options" role="group" aria-label={msg("Способ броска")}>
          <button type="button" aria-pressed={!manual} onClick={() => setManual(false)}>
            <Dices />{msg('По формуле')}</button>
          <button type="button" aria-pressed={manual} onClick={() => setManual(true)} data-testid="dice-physical">
            <PenLine />{msg('Вручную')}</button>
        </div>
        {manual ? <>
          <div className="dice-manual">
            <label>{msg('Итог с учётом всех бонусов')}
              <input value={amount} onChange={event => setAmount(event.target.value.replace('−', '-'))}
                data-testid="dice-total" inputMode="numeric" placeholder={msg("Например, 17")} aria-invalid={!!amount && !valid} />
            </label>
            <button type="button" aria-label={msg("Сменить знак результата")} title={msg("Сменить знак результата")}
              onClick={() => setAmount(amount.startsWith('-') ? amount.slice(1) : '-' + amount.replace(/^\+/, ''))}>
              ±
            </button>
          </div>
          {!!amount && amount !== '-' && !valid && <small role="alert">{msg('Введите целое число от −')}{physicalLimit}{msg(' до ')}{physicalLimit}.</small>}
        </> : <>
          <label>{msg('Формула')}
            <input value={formula} onChange={event => setFormula(event.target.value)}
              data-testid="dice-formula" maxLength={formulaLimit} autoComplete="off" spellCheck={false}
              autoCapitalize="none" placeholder={msg("1d20+5 или 2d6+1d4")} aria-invalid={!!formula && !valid} />
          </label>
          <div className="dice-options dice-quick" role="group" aria-label={msg("Выбрать куб")}>
            {quickDice.map(sides => <button key={sides} type="button" aria-pressed={parsed?.formula === '1d' + sides}
              onClick={() => { setFormula('1d' + sides); if (sides !== 20) setMode('normal'); }}>d{sides}</button>)}
          </div>
          {!!formula && !valid && <small role="alert">{msg('Проверьте формулу. Например, 1d20+5 или 2d6−1.')}</small>}
          <div className="dice-options" role="group" aria-label={msg("Режим броска d20")}>
            {(Object.keys(modes) as RollMode[]).map(value => <button key={value} type="button"
              data-testid={'dice-' + value} disabled={value !== 'normal' && !parsed?.singleD20}
              title={value !== 'normal' ? msg('Для формулы с одним d20') : undefined}
              aria-pressed={selected === value} onClick={() => setMode(value)}>{modes[value]}</button>)}
          </div>
        </>}
        <div className="dice-options" role="group" aria-label={msg("Кто увидит результат")}>
          <button type="button" disabled={preparing} aria-pressed={!secret} onClick={() => setPrivateRoll(false)}
            data-testid="dice-public"><Eye />{msg('Всем')}</button>
          <button type="button" aria-pressed={secret} onClick={() => setPrivateRoll(true)}
            data-testid="dice-gm"><LockKeyhole />{view.self ? msg('Мне и ГМу') : msg('Только мне')}</button>
        </div>
        {preparing && <small>{msg('При подготовке доступны только тайные броски.')}</small>}
        <button type="submit" className="primary" data-testid="dice-submit" disabled={locked || !valid}>
          {action}{secret ? msg(' тайно') : msg(' открыто')}</button>
        {error && <small role="alert">{error}</small>}
      </form>
      <History view={view} />
    </Modal>}
  </>;
}

// Only animate confirmed faces. The server has already chosen the retained
// d20, modifiers and total. A physical result never goes through this path.
function RolledFaces({ roll }: { roll: Extract<Roll, { kind: 'digital' }> }) {
  const terms = parseFormula(roll.formula)?.terms;
  const faces = roll.groups.flatMap((group, i) => group.values.map((value, j) => ({
    value, sides: terms?.[i]?.sides, sign: j === 0 ? group.sign : 0, dropped: group.dropped === j,
  })));
  // Bound the area of the map used by exceptional rolls (up to 50 dice).
  const shown = faces.slice(0, 8);
  return <div className="tv-faces" data-testid="tv-faces">
    {shown.map(({ value, sides, sign, dropped }, i) => <span className="tv-term" key={i}>
      {sign < 0 ? '−' : sign && i > 0 ? '+' : null}
      {sides ? <span className="tv-face" data-die={sides} data-dropped={dropped || undefined}
        style={{ '--order': i } as CSSProperties}>
        {dropped ? <s title={msg('Не учитывается')}>{value}</s> : value}
      </span> : <span className="tv-modifier">{value}</span>}
    </span>)}
    {faces.length > shown.length && <span className="tv-more">{msg('ещё ')}{faces.length - shown.length}</span>}
  </div>;
}

// The server sends live events only. A new snapshot can contain the same
// events, so always use their original deadlines and stable animation keys.
export function DisplayRoll({ view }: { view: View }) {
  const latest = view.rolls?.[0];
  const [, refresh] = useState(0);
  const now = Date.now();
  const roll = latest?.visibility === 'public' && latest.at + 5500 > now ? latest : undefined;
  const impacts = view.impacts?.filter(hit => hit.expiresAt > now) ?? [];
  const until = Math.min(roll ? roll.at + 5500 : Infinity, ...impacts.map(hit => hit.expiresAt));
  useEffect(() => {
    if (!Number.isFinite(until)) return;
    const timer = window.setTimeout(() => refresh(n => n + 1), Math.max(0, until - Date.now()) + 1);
    return () => window.clearTimeout(timer);
  }, [until]);
  if (!roll && !impacts.length) return null;
  return <>
    {roll && <div className={'dice-display' + naturalClass(roll)} key={roll.id}
      data-testid="dice-display" role="status">
      <div className="tv-sum"><small>{msg('Итог')}</small><strong className="dice-value">{roll.total}</strong></div>
      <div className="tv-caption"><strong>{participant(view, roll)}</strong><small>{description(roll)}</small></div>
      {roll.kind === 'digital' && (roll.natural === 1 || roll.natural === 20) &&
        <span className="dice-natural">{msg('На кубе ')}{roll.natural}</span>}
      {roll.kind === 'digital' && <RolledFaces roll={roll} />}
    </div>}
    <DisplayImpacts impacts={impacts} roll={roll} tokens={view.tokens} />
  </>;
}
