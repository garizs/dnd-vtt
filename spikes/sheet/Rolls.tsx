import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { installTableRolls, type TableRollResult } from '@sheet/table/rolls';
import { useStore } from '@sheet/state/store';
import { parseFormula } from '../src/table/dice.ts';
import { useSession } from './Session.tsx';

type Request = {
  formula: string;
  mode: TableRollResult['mode'];
  resolve: (result: TableRollResult) => void;
  locationId?: string;
  id?: string;
};
const modes = { normal: 'Обычный бросок', advantage: 'С преимуществом', disadvantage: 'С помехой' };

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
      if (!latest.current.ready || !latest.current.view?.sheet) throw Error('Дождитесь ответа стола.');
      if (!parseFormula(formula, mode)) throw Error('Стол не поддерживает эту формулу.');
      setPending({ formula, mode, resolve, locationId: latest.current.view.locationId });
    },
  }), []);
  useLayoutEffect(() => {
    if (pending && !dialog.current?.open) dialog.current?.showModal();
  }, [pending]);
  useEffect(() => {
    if (!pending) return;
    if (!ready || pending.locationId !== view?.locationId || !view?.sheet) {
      setPending(undefined);
      useStore.getState().notify({ text: 'Связь или сцена изменились. Проверьте историю бросков за столом.' });
      return;
    }
    if (!pending.id) return;
    const roll = view.rolls?.find(r => r.id === pending.id && r.authorId === view.self);
    if (roll?.kind !== 'digital') return;
    setPending(undefined);
    pending.resolve(roll);
  }, [pending, ready, view]);
  if (!pending) return null;
  function roll(visibility: 'gm' | 'public') {
    if (!pending || disabled || pending.id) return;
    const { formula, mode } = pending;
    send({ type: 'roll', roll: { kind: 'digital', formula, mode }, visibility }, id => {
      setPending(p => p && { ...p, id });
    });
  }
  return <dialog ref={dialog} className="session-roll" aria-label="Бросок за столом" data-testid="sheet-roll"
    onCancel={event => { if (busy) event.preventDefault(); else setPending(undefined); }}>
    <div>{modes[pending.mode]}</div>
    <strong>{pending.formula.replaceAll('d', 'к')}</strong>
    {error && <p role="alert">{error}</p>}
    <button className="primary" data-testid="sheet-roll-public" disabled={disabled || !!pending.id}
      onClick={() => roll('public')}>Бросить для всех</button>
    <button data-testid="sheet-roll-private" disabled={disabled || !!pending.id}
      onClick={() => roll('gm')}>Только мне и мастеру</button>
    <button className="ghost" disabled={busy} onClick={() => setPending(undefined)}>Отмена</button>
  </dialog>;
}
