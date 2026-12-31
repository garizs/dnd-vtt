import { LogFeed, type LogView } from '@garizs/dnd-ui/table/LogFeed';
import { memo, useCallback, useMemo, useRef, useState } from 'react';
import type { LogEntry } from '@vtt/shared/table/game-log.ts';
import { logPage } from '../table/connection.ts';
import { msg } from '../table/i18n.ts';
import type { Part } from './GmTurn.tsx';
import { journalOf, mergeLog } from './journal.ts';

/** Every command of the table sends the view anew. Entries that say the same keep their object, and the feed does not draw them again. */
function useSteady(entries: readonly LogView[]): readonly LogView[] {
  const before = useRef(new Map<string, { text: string; entry: LogView }>());
  return useMemo(() => {
    const now = new Map(entries.map(entry => {
      const text = JSON.stringify(entry), old = before.current.get(entry.id);
      return [entry.id, old?.text === text ? old : { text, entry }];
    }));
    before.current = now;
    return entries.map(({ id }) => now.get(id)!.entry);
  }, [entries]);
}

const key = 'vtt.gm-journal';
/** Folded until the GM opens it. This computer remembers the choice. */
function useOpen() {
  const [open, setOpen] = useState(() => {
    // Storage can be disabled, and tests run without a page.
    try { return localStorage.getItem(key) === 'open'; } catch { return false; }
  });
  return [open, useCallback((next: boolean) => {
    setOpen(next);
    try { localStorage.setItem(key, next ? 'open' : 'folded'); } catch { /* Until the page is closed. */ }
  }, [])] as const;
}

/** The journal of the fight with an undo at every entry. The view brings the last ones, older ones come when asked for. */
export const GmLog = memo(function GmLog({ view, images, send, disabled, onTarget }: Part & { /** Whoever is named in an entry is wanted for an edit. */ onTarget?(id: string): void }) {
  const fresh = view.log ?? none;
  const [log, setLog] = useState<readonly LogEntry[]>(fresh), [seen, see] = useState(fresh);
  if (seen !== fresh) {
    see(fresh);
    setLog(mergeLog(log, fresh));
  }
  // In a fight only the fight, until the GM asks for more. The next fight begins the same way.
  const fighting = !!view.initiative, [choice, choose] = useState<{ fighting: boolean; filter: Filter }>();
  const filter: Filter = choice?.fighting === fighting ? choice.filter : fighting ? 'fight' : 'all';
  const [open, setOpen] = useOpen();
  const [loading, load] = useState(false), [failed, fail] = useState(false);
  /** Nothing is kept before this entry. */
  const [bottom, setBottom] = useState(1), first = log[0]?.n;
  const latest = useRef({ send, disabled, onTarget });
  latest.current = { send, disabled, onTarget };
  const undo = useCallback((id: string) => { if (!latest.current.disabled) latest.current.send({ type: 'undo', id }); }, []);
  const target = useCallback((_entry: string, id: string) => latest.current.onTarget?.(id), []);
  async function older() {
    load(true);
    fail(false);
    try {
      const page = await logPage(first), end = page.at(-1);
      if (!end) setBottom(first ?? 1);
      // The list could have begun anew while the page was on its way.
      else setLog(now => now[0]?.n === first ? [...page, ...now] : now);
    } catch { fail(true); }
    load(false);
  }
  const entries = useSteady(useMemo(() => journalOf(view, images, log), [view, images, log]));
  return <div className="gm-journal" data-open={open || undefined}>
    <LogFeed entries={entries} filter={filter} onFilter={filter => choose({ fighting, filter })} onUndo={undo} onTarget={onTarget && target} loading={loading} open={open} onOpen={setOpen}
      onOlder={first !== undefined && first !== bottom && first > 1 ? older : undefined} />
    {open && failed && <p role="alert">{msg('Не загрузилось. Ещё раз?')}</p>}
  </div>;
});
type Filter = 'all' | 'fight';
const none: readonly LogEntry[] = [];
