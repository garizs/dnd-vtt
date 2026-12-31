import { useEffect, useState } from 'react';
import type { Command, View } from '../../../shared/src/table/protocol.ts';
import type { Send } from './connection.ts';

type CheckRoute = Extract<Command, { type: 'checkRoute' }>;

/** Whether this way of the player's own hero is struck at: the reach of the enemies is known to the table alone. */
export function useRouteCheck(cmd: CheckRoute | undefined, view: View, send: Send, disabled: boolean) {
  // Coordinates alone miss a change of path, the GM toggling opportunities,
  // or an opponent moving beside the route. Ignore unrelated view updates.
  const key = cmd && JSON.stringify([cmd, view.locationId, view.strictness, view.alternating,
    view.riskyCells, view.tokens.map(t => [t.id, t.x, t.y, t.defeated])]);
  const [attempt, setAttempt] = useState<{ key: string; risk?: boolean }>();
  const current = attempt?.key === key ? attempt : undefined;
  function check() {
    if (!cmd || !key || disabled) return;
    setAttempt({ key });
    send(cmd, id => {
      if (id === 'risk' || id === 'clear') {
        setAttempt(last => last?.key === key ? { key, risk: id === 'risk' } : last);
      }
    });
  }
  useEffect(() => {
    if (current) return;
    if (cmd && !disabled) check();
    else if (attempt) setAttempt(undefined);
  });
  // The socket only calls back on success. Once it is idle, leave a rejected
  // check available for manual retry instead of re-sending on every render.
  const waiting = !!cmd && current?.risk == null;
  return {
    risk: current?.risk === true, waiting, retry: waiting && current && !disabled ? check : undefined,
    invalidate: () => { if (key) setAttempt({ key }); },
  };
}
