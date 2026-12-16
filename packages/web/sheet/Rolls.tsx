import { msg } from '../src/table/i18n.ts';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { installTableRolls, type TableRollResult } from '@sheet/table/rolls';
import { formatMod, maximum, minimum, parseDice } from '@sheet/rules/dice';
import { useStore } from '@sheet/state/store';
import { parseFormula, physicalLimit, type RollMode } from '@vtt/shared/table/dice.ts';
import { useSession } from './Session.tsx';
import { SpellMap } from './TableMap.tsx';
import './Rolls.css';

type Request = {
  formula: string;
  mode: RollMode;
  resolve: (result: TableRollResult) => void;
  locationId?: string;
  targetId?: string;
  input: ReturnType<typeof physicalInput>;
  amount?: string;
  receipt?: { id: string; visibility: 'public' | 'gm'; total?: number; natural?: number };
};
const modes = { normal: msg('Обычный бросок'), advantage: msg('С преимуществом'), disadvantage: msg('С помехой') };

// PHB 2014 pp. 7, 173, 194. Ask for the retained face only when its modifier is fixed.
function physicalInput(formula: string) {
  const expr = parseDice(formula);
  const d20 = expr.dice.length === 1 && expr.dice[0]!.n === 1 && expr.dice[0]!.d === 20;
  const bonus = d20 ? expr.flat : 0;
  return {
    d20, bonus,
    min: Math.max(-physicalLimit, minimum(expr)) - bonus,
    max: Math.min(physicalLimit, maximum(expr)) - bonus,
  };
}

/** A local attack may have just submitted an action. Wait for that reply before offering the dice. */
export function Rolls() {
  const session = useSession();
  const latest = useRef(session);
  const [pending, setPending] = useState<Request>();
  const dialog = useRef<HTMLDialogElement>(null);
  const { view, disabled, busy, error, send, ready } = session;
  useLayoutEffect(() => { latest.current = session; });
  useLayoutEffect(() => installTableRolls({
    request(formula, mode, resolve) {
      if (!latest.current.ready || !latest.current.view?.sheet) throw Error(msg('Дождитесь ответа стола.'));
      if (!parseFormula(formula, mode)) throw Error(msg('Стол не поддерживает эту формулу.'));
      setPending({ formula, mode, resolve, locationId: latest.current.view.locationId, input: physicalInput(formula) });
    },
  }), []);
  useLayoutEffect(() => {
    if (pending && !dialog.current?.open) dialog.current?.showModal();
  }, [pending]);
  useEffect(() => {
    if (!pending) return;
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
  }, [pending, ready, view]);
  if (!pending) return null;
  const { amount, input: { min, max, bonus, d20 } } = pending;
  const manual = amount !== undefined;
  const value = Number(amount);
  const valid = !manual || (/^[+-]?\d+$/.test(amount) && value >= min && value <= max);
  const locked = disabled || !!pending.receipt;
  const target = view?.tokens.find(t => t.id === pending.targetId);
  const invalid = !!pending.targetId && !target;
  const blocked = locked || invalid || !valid;
  function roll(visibility: 'gm' | 'public') {
    if (!pending || blocked) return;
    const { formula, mode } = pending;
    const total = manual ? value + bonus : undefined;
    const natural = manual && d20 ? value : undefined;
    send({ type: 'roll', visibility, targetId: pending.targetId,
      roll: total === undefined ? { kind: 'digital', formula, mode } : { kind: 'physical', total },
    }, id => {
      if (id) setPending(p => p === pending ? { ...p, receipt: { id, visibility, total, natural } } : p);
    });
  }
  return <dialog ref={dialog} className="session-roll" aria-label={msg("Бросок за столом")} data-testid="sheet-roll"
    onCancel={event => { if (busy) event.preventDefault(); else setPending(undefined); }}>
    <div>{modes[pending.mode]}</div>
    <strong>{pending.formula.replaceAll('d', msg('к'))}</strong>
    <div className="seg roll-method" role="group" aria-label={msg("Способ броска")}>
      <button type="button" disabled={locked} aria-pressed={!manual} className={manual ? '' : 'on'}
        onClick={() => setPending({ ...pending, amount: undefined })}>{msg('По формуле')}</button>
      <button type="button" disabled={locked || min > max} aria-pressed={manual} className={manual ? 'on' : ''}
        data-testid="sheet-roll-physical" onClick={() => setPending({ ...pending, amount: amount ?? '' })}>{msg('Вручную')}</button>
    </div>
    {manual && <div className="roll-entry">
      <label htmlFor="sheet-roll-input">{!d20 ? msg('Итог с учётом всех бонусов')
        : pending.mode === 'advantage' ? msg('Большее значение к20 без бонусов')
        : pending.mode === 'disadvantage' ? msg('Меньшее значение к20 без бонусов')
        : msg('Значение к20 без бонусов')}</label>
      <div className="row">
        <input id="sheet-roll-input" data-testid="sheet-roll-input" inputMode="numeric" autoFocus disabled={locked}
          autoComplete="off" placeholder={min + '…' + max} value={amount} aria-invalid={!!amount && !valid}
          onChange={event => setPending({ ...pending, amount: event.target.value.replace('−', '-') })} />
        {min < 0 && <button type="button" disabled={locked} aria-label={msg("Сменить знак результата")}
          onClick={() => setPending({ ...pending, amount: amount.startsWith('-') ? amount.slice(1) : '-' + amount.replace(/^\+/, '') })}>±</button>}
      </div>
      {valid && d20 && <output htmlFor="sheet-roll-input">{msg('Итог ')}{value} {formatMod(bonus)} = {value + bonus}</output>}
      {amount && amount !== '-' && !valid && <small role="alert">{msg('Введите целое число от ')}{min}{msg(' до ')}{max}.</small>}
    </div>}
    {view && <details className="roll-target">
      <summary data-testid="roll-target">{target ? msg('Цель · ') + target.name : msg('Выбрать цель на карте')}</summary>
      <SpellMap view={view} images={session.images} disabled={locked}
        value={{ targets: pending.targetId ? [pending.targetId] : [] }}
        onChange={({ targets }) => setPending({ ...pending, targetId: targets.at(-1) })} />
    </details>}
    {invalid && <p role="alert">{msg('Цель скрыта. Измените или снимите выбор.')}</p>}
    {error && <p role="alert">{error}</p>}
    <button className="primary" data-testid="sheet-roll-public" disabled={blocked}
      onClick={() => roll('public')}>{manual ? msg('Записать для всех') : msg('Бросить для всех')}</button>
    <button data-testid="sheet-roll-private" disabled={blocked}
      onClick={() => roll('gm')}>{msg('Только мне и мастеру')}</button>
    <button className="ghost" disabled={busy} onClick={() => setPending(undefined)}>{msg('Отмена')}</button>
  </dialog>;
}
