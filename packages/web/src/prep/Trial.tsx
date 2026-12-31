import { Button } from '@garizs/dnd-ui/Button';
import { ToolButton } from '@garizs/dnd-ui/table/controls';
import { Sign } from '@garizs/dnd-ui/table/Sign';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { trialPath, type TrialStart } from '@vtt/shared/table/trial.ts';
import { masterFetch } from '../table/connection.ts';
import { msg } from '../table/i18n.ts';
import { explain } from './book-list.ts';
import { mobSaves } from './mob-saves.ts';

/* «Испытать»: the usual screen of the GM over the editor, on a table of its own. Nothing there reaches the library, the campaign,
 * the phones or the TV. The editor stays under it as it was, so the way back leads to the very same act. */

export const TryButton = ({ disabled, onClick, variant = 'primary' }: { disabled: boolean; onClick(): void; variant?: 'primary' | 'secondary' }) =>
  <ToolButton data-testid={testId('prep-try')} variant={variant} sign="forward" disabled={disabled}
    hint={disabled ? msg('Нет связи со столом') : msg('Бой с копией группы, в кампании ничего не изменится')} onClick={onClick}>{msg('Испытать')}</ToolButton>;

async function begin(mob: string): Promise<TrialStart> {
  // The table takes the mob from the library, so the last edit goes there first.
  await mobSaves.flush(mob);
  if (mobSaves.unsaved(mob)) throw Error(msg('Сначала нужно сохранить последнюю правку.'));
  const answer = await masterFetch('/api/table/trial', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mob }), signal: AbortSignal.timeout(20_000) });
  const said = await answer.json().catch(() => undefined) as TrialStart & { message?: string } | undefined;
  if (!answer.ok || !said?.key) throw Error(said?.message ?? msg('Не удалось начать пробу.'));
  return said;
}

export function Trial({ id, name, onClose }: { id: string; name: string; onClose(): void }) {
  const ref = useRef<HTMLDialogElement>(null), [fight, setFight] = useState<TrialStart & { n: number }>(), [error, setError] = useState(''), [attempt, again] = useState(0);
  useLayoutEffect(() => {
    const node = ref.current!;
    if (!node.open) node.showModal();
    return () => node.close();
  }, []);
  useEffect(() => {
    let live = true;
    setFight(undefined);
    setError('');
    begin(id).then(start => { if (live) setFight({ ...start, n: attempt }); }, problem => { if (live) setError(explain(problem)); });
    return () => { live = false; };
  }, [id, attempt]);
  const waits = !fight && !error;
  return <dialog className="prep-trial" ref={ref} aria-label={msg('Испытание моба')} data-testid={testId('prep-trial')}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); if (event.target === ref.current) onClose(); }} onKeyDown={event => event.stopPropagation()}>
    <header className="tb-editor">
      <ToolButton className="tb-editor-back" data-part="back" sign="back" hint={msg('К мобу')} onClick={onClose}>{msg('К мобу')}</ToolButton>
      <b className="prep-trial-name">{name}</b>
      <span className="prep-trial-about" role="status">{fight && (fight.twin ? msg('Группы нет, против моба его двойник') : msg('Против копии группы. В кампании ничего не меняется'))}</span>
      <ToolButton data-part="again" sign="refresh" hint={msg('Начать бой заново')} disabled={waits} onClick={() => again(n => n + 1)}>{msg('Заново')}</ToolButton>
    </header>
    {fight ? <iframe key={fight.n} title={msg('Пробный бой')} src={trialPath + '/gm#' + fight.key} onLoad={event => event.currentTarget.contentWindow?.focus()} />
      : <main className="prep-none">{error ? <><p role="alert"><Sign id="alert" size={18} /> {error}</p><Button variant="secondary" onClick={() => again(n => n + 1)}>{msg('Повторить')}</Button></>
        : <p role="status">{msg('Собираем бой…')}</p>}</main>}
  </dialog>;
}
