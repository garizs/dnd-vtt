import { msg } from './i18n.ts';
import { useEffect, useState } from 'react';
import { Undo2 } from 'lucide-react';
import type { Token, View } from '@vtt/shared/table/protocol.ts';
import type { HealthChange } from '@vtt/shared/table/health.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import type { Send } from './connection.ts';
import { HealthDialog } from './Health.tsx';

type Edit = { id: string; rolled?: number; initial?: { digit: string; heal: boolean } };
export type HealthPanel = ReturnType<typeof useHealthPanel>;
type Undo = { id: string; revision: number; change: HealthChange };

export function useHealthPanel(view: View, send: Send, disabled: boolean, error: string) {
  const [edit, setEdit] = useState<Edit>();
  const [undo, setUndo] = useState<Undo>();
  const target = view.tokens.find(t => t.id === edit?.id);
  const updated = undo && view.tokens.find(t => t.id === undo.id && t.healthRevision === undo.revision);

  useEffect(() => {
    setEdit(undefined);
    setUndo(undefined);
  }, [view.locationId, view.paused]);
  useEffect(() => {
    if (!undo) return;
    const timer = setTimeout(() => setUndo(undefined), 10_000);
    return () => clearTimeout(timer);
  }, [undo]);

  // Reuse the server's optimistic check: never undo someone else's newer HP change.
  const save: Send = (cmd, done) => {
    if (!target || cmd.type !== 'health' || cmd.id !== target.id) return;
    const previous = target.health;
    send(cmd, id => {
      if (cmd.change.kind === 'deathSave') {
        setEdit(current => current?.id === target.id ? { id: target.id, rolled: cmd.revision + 1 } : current);
      }
      const needsSnapshot = target.kind === 'hero' && (previous?.current === 0 || cmd.change.kind === 'deathSave');
      setUndo(previous?.max === 0 || needsSnapshot ? undefined : {
        id: target.id, revision: cmd.revision + 1,
        change: previous ? { kind: 'set', ...previous } : { kind: 'clear' },
      });
      done?.(id);
    });
  };
  const open = (token: Token, initial?: Edit['initial']) => setEdit({ id: token.id, initial });
  // The ack and the authoritative view are separate WebSocket frames. Only
  // reopen with our own result once the matching revision has arrived.
  const result = edit?.rolled && (target?.healthRevision ?? 0) >= edit.rolled ? edit.rolled : 0;
  const dialog = target && !view.paused && <HealthDialog key={target.id + ':' + result} token={target}
    canSave={!view.initiative || (view.turn === target.id && !target.deathWait)}
    initial={edit?.initial} send={save} disabled={disabled} error={error} close={() => setEdit(undefined)} />;
  const revert = updated && undo && { type: 'health' as const, id: undo.id, revision: undo.revision, change: undo.change };
  const undoButton = updated && revert && <button type="button" className="plain hp-undo" disabled={disabled}
    data-testid={testId('health-undo')} title={msg('Отменить последнее изменение хитов · ') + updated.name}
    onClick={() => send(revert, () => setUndo(undefined))}>
    <Undo2 />{msg('Отменить изменение хитов')}
  </button>;
  return { open, close: () => setEdit(undefined), dialog, undoButton };
}
