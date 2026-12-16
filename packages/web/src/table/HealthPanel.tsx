import { msg } from './i18n.ts';
import { useEffect, useState } from 'react';
import { Undo2 } from 'lucide-react';
import type { Token, View } from '@vtt/shared/table/protocol.ts';
import type { HealthChange } from '@vtt/shared/table/health.ts';
import type { Send } from './connection.ts';
import { HealthDialog } from './Health.tsx';

type Edit = { id: string; initial?: { digit: string; heal: boolean } };
type Undo = { id: string; revision: number; change: HealthChange };

export function useHealthPanel(view: View, gm: boolean, send: Send, disabled: boolean, error: string) {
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
      setUndo(previous?.max === 0 ? undefined : {
        id: target.id, revision: cmd.revision + 1,
        change: previous ? { kind: 'set', ...previous } : { kind: 'clear' },
      });
      done?.(id);
    });
  };
  const open = (token: Token, initial?: Edit['initial']) => setEdit({ id: token.id, initial });
  const dialog = target && !view.paused && <HealthDialog key={target.id} token={target} gm={gm}
    initial={edit?.initial} send={save} disabled={disabled} error={error} close={() => setEdit(undefined)} />;
  const undoButton = updated && undo && <button type="button" className="plain hp-undo" disabled={disabled}
    data-testid="health-undo" title={msg('Отменить последнее изменение HP · ') + updated.name}
    onClick={() => send({ type: 'health', ...undo }, () => setUndo(undefined))}>
    <Undo2 />{msg('Отменить изменение HP')}{gm && <span> · {updated.name}</span>}
  </button>;
  return { open, dialog, undoButton };
}
