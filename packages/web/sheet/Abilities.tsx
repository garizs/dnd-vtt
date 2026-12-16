import { msg } from '../src/table/i18n.ts';
import { useEffect, useLayoutEffect, useRef } from 'react';
import { installTableActs, type TableActResult } from '@sheet/table/bridge';
import { useStore } from '@sheet/state/store';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import { incapacitated } from '@vtt/shared/table/movement-speed.ts';
import { ru } from '../src/table/ru.ts';
import { operationId } from './operation.ts';
import { useSession } from './Session.tsx';

type Pending = {
  operation: string;
  location?: string;
  pool: number;
  resolve: (result: TableActResult) => void;
};

/** Acknowledging a write is not the same as seeing its updated counters.
 * Wait for the matching private view before opening dice or the next choice. */
export function Abilities() {
  const session = useSession();
  const latest = useRef(session);
  const pending = useRef<Pending | undefined>(undefined);
  useLayoutEffect(() => { latest.current = session; });
  useLayoutEffect(() => installTableActs((request, resolve) => {
    const { view, error, disabled, send } = latest.current;
    const me = view?.tokens.find(t => t.id === view.self);
    if (disabled || pending.current || !view?.sheet || !me?.slots) throw Error(error || msg('Дождитесь ответа стола.'));
    if (view.pendingMove?.id === me.id) throw Error(msg('Сначала завершите перемещение.'));
    if (incapacitated(me.movement?.conditions)) throw Error(ru.incapacitated);
    const operation = operationId();
    pending.current = { operation, resolve, location: view.locationId, pool: view.sheet.turnActs?.pool?.left ?? 0 };
    send({
      type: 'act', id: me.id, operation, request, revision: view.sheet.revision,
      initiativeRevision: view.initiative?.revision ?? null, slotRevision: me.slots.revision,
      actionRevision: actionsOf(me).revision,
    });
  }), []);
  const { view, ready, error, busy } = session;
  useEffect(() => {
    const p = pending.current;
    if (!p) return;
    if (!ready || !view?.sheet || p.location !== view.locationId || (error && !busy)) {
      pending.current = undefined;
      useStore.getState().notify({ text: error || msg('Стол изменился. Проверьте расход ресурсов перед повтором.') });
    } else if (p.operation === view.sheet.operation && !busy) {
      pending.current = undefined;
      const state = view.sheet.turnActs;
      p.resolve(!view.initiative ? {} : p.pool > (state?.pool?.left ?? 0)
        ? { from: 'pool' } : { from: 'action', n: state?.attacks });
    }
  }, [view, ready, error, busy]);
  return null;
}
