import { no } from '@garizs/dnd-core/refusals';
import { installTableRolls, type TableRollResult, formatMod, useStore } from '@garizs/sheet-host';
import { msg } from '../src/table/i18n.ts';
import { useModal } from '@garizs/dnd-ui/Sheet';
import { useEffect, useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef } from 'react';
import { parseFormula, physicalLimit, type RollMode } from '../../shared/src/table/dice.ts';
import { testId } from '../../shared/src/table/test-ids.ts';
import { useSession } from './Session.tsx';
import './Rolls.css';

type Request = {
  /** Which request this is: each one has a window of its own, so a new one is shown even if the former is put aside. */
  no: number;
  formula: string;
  mode: RollMode;
  /** Название с листа. Дальше этого телефона не уходит: стол получает только формулу. */
  title?: string;
  /** Бросок только про самого героя, цель выбирать незачем. */
  self?: boolean;
  /** Преимущество и помеха бывают только у к20. PHB 2014, с. 173. */
  hasMode: boolean;
  resolve: (result: TableRollResult) => void;
  locationId?: string;
  targetId?: string;
  input: ReturnType<typeof physicalInput>;
  amount?: string;
  /** Сумма костей эффектов: «Благословение», «Порча». */
  rest?: string;
  receipt?: { id: string; visibility: 'public' | 'gm'; total?: number; natural?: number };
};
const modes = { normal: msg('Обычный бросок'), advantage: msg('С преимуществом'), disadvantage: msg('С помехой') };

type Term = NonNullable<ReturnType<typeof parseFormula>>['terms'][number];
const range = (terms: Term[]) => terms.reduce<[number, number]>(([lo, hi], { sign, count, sides = 1 }) =>
  sign > 0 ? [lo + count, hi + count * sides] : [lo - count * sides, hi - count], [0, 0]);
const words = (terms: Term[]) => terms.map(({ sign, count, sides }, i) => (sign < 0 ? '−' : i ? '+' : '') + count + msg('к') + sides).join(' ');

// PHB 2014 pp. 7, 173, 194. Ask for the retained face only when its modifier is fixed. Dice of effects
// on the same d20 are entered as their own sum, otherwise a natural 1 or 20 would be lost.
function physicalInput(formula: string) {
  const { terms } = parseFormula(formula)!, dice = terms.filter(t => t.sides), [first, ...others] = dice;
  const fixed = terms.reduce((n, t) => t.sides ? n : n + t.sign * t.count, 0);
  const d20 = first!.sides === 20 && first!.count === 1 && first!.sign === 1 && others.every(t => t.sides !== 20);
  const [min, max] = d20 ? [1, 20] : range(dice).map(n => n + fixed) as [number, number];
  return { d20, bonus: d20 ? fixed : 0, min: Math.max(-physicalLimit, min), max: Math.min(physicalLimit, max),
    ...(d20 && others.length ? { extra: { text: words(others), range: range(others) } } : {}) };
}

/** A window of the sheet's one stack: the fight puts it aside, and the sheet knows when it is gone. */
function RollWindow({ close, ...props }: ComponentPropsWithoutRef<'dialog'> & { close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  useModal(dialog, close);
  return <dialog ref={dialog} {...props} onCancel={event => { event.preventDefault(); close(); }} />;
}

/** A local attack may have just submitted an action. Wait for that reply before offering the dice. */
export function Rolls() {
  const session = useSession();
  const latest = useRef(session);
  const [pending, setPending] = useState<Request>();
  const asked = useRef(0);
  const { view, disabled, busy, resending, error, send, ready, aimAt, unaimed } = session;
  useLayoutEffect(() => { latest.current = session; });
  useLayoutEffect(() => installTableRolls({
    request(formula, mode, resolve, { title, self }) {
      if (!latest.current.ready || !latest.current.view?.sheet) throw Error(msg(no.wait));
      const parsed = parseFormula(formula, mode);
      if (!parsed) throw Error(msg('Стол не поддерживает эту формулу.'));
      setPending({ no: ++asked.current, formula, mode, title, self, hasMode: parsed.terms.some(t => t.sides === 20), resolve, locationId: latest.current.view.locationId, input: physicalInput(formula) });
    },
  }), []);
  useEffect(() => {
    if (!pending) return;
    if (!ready && resending) return;
    if (!ready || pending.locationId !== view?.locationId || !view?.sheet) {
      setPending(undefined);
      useStore.getState().notify({ text: msg('Связь или сцена изменились. Проверьте историю бросков за столом.') });
      return;
    }
    const { receipt } = pending;
    if (!receipt) return;
    const roll = view.rolls?.find(r => r.id === receipt.id && r.authorId === view.self);
    if (!roll) return;
    setPending(undefined);
    if (roll.visibility !== receipt.visibility ||
        (roll.kind === 'physical' ? roll.total !== receipt.total : receipt.total !== undefined)) {
      useStore.getState().notify({ text: msg('Ответ стола не совпадает с броском. Проверьте историю у мастера.') });
      return;
    }
    pending.resolve(roll.kind === 'physical' ? { kind: 'physical', total: roll.total, natural: receipt.natural } : roll);
  }, [pending, ready, resending, view]);
  if (!pending || session.aiming?.state === 'on') return null;
  const { amount, rest = '', input: { min, max, bonus, d20, extra } } = pending;
  const manual = amount !== undefined;
  const value = Number(amount);
  const known = !extra || (/^[+-]?\d+$/.test(rest) && Number(rest) >= extra.range[0] && Number(rest) <= extra.range[1]);
  const added = extra ? Number(rest) : 0;
  const entered = !manual || (/^[+-]?\d+$/.test(amount) && value >= min && value <= max), valid = entered && (!manual || known);
  const locked = disabled || !!pending.receipt;
  const target = view?.tokens.find(t => t.id === pending.targetId);
  const invalid = !!pending.targetId && !target;
  const blocked = locked || invalid || !valid;
  function roll(visibility: 'gm' | 'public') {
    if (!pending || blocked) return;
    const { formula, mode } = pending;
    const total = manual ? value + added + bonus : undefined;
    const natural = manual && d20 ? value : undefined;
    send({ type: 'roll', visibility, targetId: pending.targetId,
      roll: total === undefined ? { kind: 'digital', formula, mode } : { kind: 'physical', total, formula, mode },
    }, id => {
      if (id) setPending(p => p === pending ? { ...p, receipt: { id, visibility, total, natural } } : p);
    });
  }
  return <RollWindow key={pending.no} className="session-roll" aria-labelledby="sheet-roll-title" data-testid={testId('sheet-roll')}
    close={() => { if (!busy) setPending(undefined); }}>
    <h2 id="sheet-roll-title" data-testid={testId('sheet-roll-title')}>{pending.title ?? msg('Бросок за столом')}</h2>
    {pending.hasMode && <div data-testid={testId('sheet-roll-mode')}>{modes[pending.mode]}</div>}
    <strong data-testid={testId('sheet-roll-formula')}>{pending.formula.replaceAll('d', msg('к'))}</strong>
    <div className="seg roll-method" role="group" aria-label={msg("Способ броска")}>
      <button type="button" disabled={locked} aria-pressed={!manual} className={manual ? '' : 'on'}
        onClick={() => setPending({ ...pending, amount: undefined })}>{msg('По формуле')}</button>
      <button type="button" disabled={locked || min > max} aria-pressed={manual} className={manual ? 'on' : ''}
        data-testid={testId('sheet-roll-physical')} onClick={() => setPending({ ...pending, amount: amount ?? '' })}>{msg('Вручную')}</button>
    </div>
    {manual && <div className="roll-entry">
      <label htmlFor="sheet-roll-input">{!d20 ? msg('Итог с учётом всех бонусов')
        : pending.mode === 'advantage' ? msg('Большее значение к20 без бонусов')
        : pending.mode === 'disadvantage' ? msg('Меньшее значение к20 без бонусов')
        : msg('Значение к20 без бонусов')}</label>
      <div className="row">
        <input id="sheet-roll-input" data-testid={testId('sheet-roll-input')} inputMode="numeric" autoFocus disabled={locked}
          autoComplete="off" placeholder={min + '…' + max} value={amount} aria-invalid={!!amount && !valid}
          onChange={event => setPending({ ...pending, amount: event.target.value.replace('−', '-') })} />
        {min < 0 && <button type="button" data-testid={testId('sheet-roll-sign')} disabled={locked} aria-label={msg("Сменить знак результата")}
          onClick={() => setPending({ ...pending, amount: amount.startsWith('-') ? amount.slice(1) : '-' + amount.replace(/^\+/, '') })}>±</button>}
      </div>
      {extra && <label>{msg('Кости эффектов · ')}{extra.text}
        <input data-testid={testId('sheet-roll-extra')} inputMode={extra.range[0] < 0 ? 'text' : 'numeric'} disabled={locked} autoComplete="off"
          placeholder={extra.range.join('…')} value={rest} aria-invalid={!!rest && !known}
          onChange={event => setPending({ ...pending, rest: event.target.value.replace('−', '-') })} /></label>}
      {valid && d20 && <output htmlFor="sheet-roll-input" data-testid={testId('sheet-roll-sum')}>{msg('Итог ')}{value} {extra ? formatMod(added) + ' ' : ''}{formatMod(bonus)} = {value + added + bonus}</output>}
      {extra && rest && rest !== '-' && !known && <small role="alert">{msg('Введите целое число от ')}{extra.range[0]}{msg(' до ')}{extra.range[1]}.</small>}
      {amount && amount !== '-' && !entered && <small role="alert">{msg('Введите целое число от ')}{min}{msg(' до ')}{max}.</small>}
    </div>}
    {view && !pending.self && <div className="row roll-target">
      <button type="button" className="grow" data-testid={testId('roll-target')} disabled={locked || !!unaimed}
        onClick={() => aimAt({ title: pending.title ?? msg('Бросок за столом'), pick: targetId => setPending(p => p && { ...p, targetId }) })}>
        {target ? msg('Цель · ') + target.name : msg('Выбрать цель на карте')}</button>
      {pending.targetId && <button type="button" data-testid={testId('roll-no-target')} disabled={locked} onClick={() => setPending({ ...pending, targetId: undefined })}>{msg('Без цели')}</button>}
    </div>}
    {invalid && <p role="alert">{msg('Цель скрыта. Измените или снимите выбор.')}</p>}
    {error && <p role="alert">{error}</p>}
    <button className="primary" data-testid={testId('sheet-roll-public')} disabled={blocked}
      onClick={() => roll('public')}>{manual ? msg('Записать для всех') : msg('Бросить для всех')}</button>
    <button data-testid={testId('sheet-roll-private')} disabled={blocked}
      onClick={() => roll('gm')}>{msg('Только мне и мастеру')}</button>
    <button className="ghost" disabled={busy} onClick={() => setPending(undefined)}>{msg('Отмена')}</button>
  </RollWindow>;
}
