import { msg } from '../src/table/i18n.ts';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { installTableActs, type TableActRequest, type TableActResult } from '@sheet/table/bridge';
import { derive, type AttackInfo } from '@sheet/rules/derive';
import type { WeaponAim } from '@vtt/shared/table/protocol.ts';
import { useStore } from '@sheet/state/store';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import { incapacitated } from '@vtt/shared/table/movement-speed.ts';
import { ru } from '../src/table/ru.ts';
import { operationId } from './operation.ts';
import { useSession } from './Session.tsx';
import { AttackDialog } from './AimDialog.tsx';
import { Outcome } from './Outcome.tsx';

type Pending = {
  operation: string;
  location?: string;
  pool: number;
  resolve: (result: TableActResult) => void;
};
type Draft = {
  attack: AttackInfo;
  request: TableActRequest;
  resolve: Pending['resolve'];
  location?: string;
  revision: number;
  turn?: number;
};

/** Acknowledging a write is not the same as seeing its updated counters.
 * Wait for the matching private view before opening dice or the next choice. */
export function Abilities() {
  const session = useSession();
  const latest = useRef(session);
  const pending = useRef<Pending | undefined>(undefined);
  const [draft, setDraft] = useState<Draft>();
  useLayoutEffect(() => { latest.current = session; });
  function act(request: TableActRequest, resolve: Pending['resolve'], confirmed = false, aim?: WeaponAim) {
    const { view, error, disabled, send } = latest.current;
    const me = view?.tokens.find(t => t.id === view.self);
    if (disabled || pending.current || !view?.sheet || !me?.slots) throw Error(error || msg('Дождитесь ответа стола.'));
    if (view.pendingMove?.id === me.id) throw Error(msg('Сначала завершите перемещение.'));
    if (incapacitated(me.movement?.conditions)) throw Error(ru.incapacitated);
    if (request.kind === 'attack' && !confirmed) {
      const c = useStore.getState().chars[view.sheet.characterId];
      const attack = c && derive(c).attacks.find(a => a.uid === request.attackId);
      if (!attack) throw Error(msg('Проверьте оружие и обновите героя за столом.'));
      setDraft({ attack, request, resolve, location: view.locationId, revision: view.sheet.revision, turn: view.initiative?.revision });
      return;
    }
    const operation = operationId();
    // The automatic branch rolls on the server. Never reopen the local dice.
    pending.current = {
      operation, resolve: aim ? () => window.dispatchEvent(new Event('dnd:close-combat-panel')) : resolve,
      location: view.locationId, pool: view.sheet.turnActs?.pool?.left ?? 0,
    };
    send({
      type: 'act', id: me.id, operation, request, aim, revision: view.sheet.revision,
      initiativeRevision: view.initiative?.revision ?? null, slotRevision: me.slots.revision,
      actionRevision: actionsOf(me).revision,
    });
  }
  useLayoutEffect(() => installTableActs(act), []);
  const { view, ready, error, busy } = session;
  const actor = view?.tokens.find(t => t.id === view.self);
  const current = ready && view?.sheet && !view.paused && actor && draft
    && view.locationId === draft.location && view.sheet.revision === draft.revision && view.initiative?.revision === draft.turn;
  useEffect(() => {
    if (draft && !current) {
      setDraft(undefined);
      useStore.getState().notify({ text: msg('Стол изменился. Выберите атаку заново.') });
    }
  }, [draft, current]);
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
  return <>
    {ready && view && <Outcome view={view} />}
    {current && view && actor && draft && <AttackDialog attack={draft.attack} actor={actor} view={view}
      disabled={session.disabled} images={session.images} close={() => setDraft(undefined)}
      submit={aim => {
        setDraft(undefined);
        try { act(draft.request, draft.resolve, true, aim); }
        catch (e) { useStore.getState().notify({ text: e instanceof Error ? e.message : msg('Атака недоступна.') }); }
      }} />}
  </>;
}
