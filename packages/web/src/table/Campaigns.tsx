import { msg } from './i18n.ts';
import { useEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import { Button } from '@garizs/dnd-ui/Button';
import { TextAreaField, TextField } from '@garizs/dnd-ui/Fields';
import { TableWindow } from '@garizs/dnd-ui/table/controls';
import { Sign } from '@garizs/dnd-ui/table/Sign';
import type { View } from '@vtt/shared/table/protocol.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { act, gameOf } from '../gm/saves.ts';
import { campaignAction, RepairError } from './connection.ts';
import { OpenCopies } from './OpenCopies.tsx';
import './campaigns.css';

type Props = { view: View; disabled: boolean };
type Campaign = NonNullable<View['campaign']>;
type Action = Parameters<typeof campaignAction>[1];
type Screen = { kind: 'list' } | { kind: 'create' } | { kind: 'copies' } | { kind: 'edit'; version: number }
  | { kind: 'select'; id: string; name: string; version: number } | { kind: 'repair'; message: string; of: string; id: string; maybeWhole?: true };

const edition = 'D&D 5e · 2014';
/** What the players will see at once. Only a campaign that has never been open comes behind the curtain, one that has
 * been keeps it as it was. A device goes by itself wherever it has a place: a phone also into a copy of this table, and
 * the TV, whose key is of one campaign, only where it has been open. */
const warnings = {
  create: msg('Телефоны и ТВ подождут. Вернёте эту кампанию, и они продолжат сами. Новая откроется за заставкой.'),
  select: msg('Если карта там открыта, игроки увидят её сразу. Телефоны, чей герой есть и там, и ТВ, который там открывали, перейдут сами.'),
  copies: msg('Кампания откроется за заставкой. Эта останется в списке, и ТВ подождёт, пока вы её не вернёте.'),
};
const warning = (of: keyof typeof warnings) => <p className="campaign-warning">{warnings[of]}</p>;

/** Every campaign of this program, the archive and the way in from a folder with copies. Opens from the menu «Стол». Lives inside GmUi. */
export function CampaignsWindow({ view, disabled, onClose }: Props & { onClose(): void }): ReactNode {
  return view.campaign && view.campaigns ? <CampaignDialog {...{ current: view.campaign, view, disabled }} close={onClose} /> : null;
}

function CampaignDialog({ current, view, disabled, close }: Props & { current: Campaign; close: () => void }) {
  const [screen, setScreen] = useState<Screen>({ kind: 'list' });
  const [name, setName] = useState('');
  const [rules, setRules] = useState('');
  const [work, setWork] = useState<Action['kind'] | 'repair'>();
  const busy = !!work;
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const first = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const resume = useRef<HTMLElement | null>(null);
  const others = view.campaigns?.filter(c => c.id !== current.id) ?? [];
  const stale = !busy && 'version' in screen && current.version !== screen.version;
  const blocked = disabled || busy || stale;
  useEffect(() => {
    // The path has the focus there.
    if (busy || screen.kind === 'copies') return;
    (resume.current ?? field.current ?? first.current)?.focus();
    resume.current = null;
  }, [screen, busy]);
  function show(next: Screen) {
    setError('');
    setStatus('');
    setScreen(next);
    setName(next.kind === 'edit' ? current.name : '');
    setRules(next.kind === 'edit' ? current.rules : '');
  }
  async function run(action: Action | Extract<Screen, { kind: 'repair' }>) {
    if (blocked) return;
    if (document.activeElement instanceof HTMLElement) resume.current = document.activeElement;
    setWork(action.kind);
    setError('');
    setStatus('');
    try {
      if (action.kind === 'repair') {
        await act({ game: gameOf(view), kind: 'repair', of: action.of, id: action.id });
        return close();
      }
      await campaignAction(view, action);
      if (action.kind === 'import') setStatus(msg('Копия добавлена в список. Текущая игра продолжается.'));
      else if (action.kind === 'export') setStatus(msg('Архив передан браузеру для скачивания.'));
      else close();
    } catch (err) {
      if (err instanceof RepairError) {
        // The pressed button goes with its screen.
        resume.current = null;
        return show({ kind: 'repair', message: err.message, of: err.repair.of, id: err.repair.id, maybeWhole: err.repair.maybeWhole });
      }
      setError(err instanceof Error && !(err instanceof TypeError) ? err.message : msg('Проверьте связь со столом и попробуйте ещё раз.'));
    } finally {
      setWork(undefined);
    }
  }
  const title = { list: msg('Кампании'), create: msg('Новая кампания'), edit: msg('Настройки кампании'), select: msg('Сменить кампанию?'), repair: msg('Открыть копию?'), copies: msg('Открыть из папки с копиями') };
  const back = <Button data-testid={testId('campaign-back')} disabled={busy} ref={first} onClick={() => show({ kind: 'list' })}>{msg('Назад')}</Button>;
  return <TableWindow open className="campaigns-window" title={title[screen.kind]} onClose={() => { if (!busy) close(); }}>
    <div className="campaigns">
      {screen.kind === 'list' ? <>
        <section className="campaign-current">
          <div><small>{msg('Текущая кампания · ')}{edition}</small><h3>{current.name}</h3></div>
          <Button ref={first} disabled={blocked} data-testid={testId('campaign-edit')}
            onClick={() => show({ kind: 'edit', version: current.version })}>{msg('Настройки')}</Button>
        </section>
        <p>{msg('В новой кампании свой набор сцен и героев. Для другой карты в этой игре она не нужна.')}</p>
        <div className="campaign-actions">
          <Button variant="primary" disabled={blocked} data-testid={testId('campaign-create')}
            onClick={() => show({ kind: 'create' })}><Sign id="plus" size={18} />{msg('Новая кампания')}</Button>
          {/* A game kept in memory has no place for another file. */}
          {view.saved && <Button disabled={blocked} data-id="copies"
            onClick={() => show({ kind: 'copies' })}>{msg('Открыть из папки с копиями')}</Button>}
        </div>
        {others.length > 0 && <section aria-label={msg("Другие кампании")} className="campaign-list">
          {others.map(c => <Button key={c.id} data-testid={testId('campaign-select')} disabled={blocked}
            onClick={() => show({ kind: 'select', id: c.id, name: c.name, version: current.version })}>
            <span>{c.name}</span><Sign id="forward" size={18} />
          </Button>)}
        </section>}
        <section className="campaign-archive">
          <h3>{msg('Архив кампании')}</h3>
          <p>{msg('ZIP содержит файлы и секреты мастера. Храните его у себя. При импорте появится отдельная копия. В ней нужно заново привязать телефоны.')}</p>
          <div className="campaign-actions">
            <Button disabled={blocked} data-testid={testId('campaign-export')}
              onClick={() => run({ kind: 'export' })}>{msg('Скачать ZIP')}</Button>
            <label className="gm-file" data-disabled={blocked || undefined}>{msg('Импорт ZIP')}
              <input type="file" accept=".zip,application/zip" aria-label={msg("Импорт ZIP")} data-testid={testId('campaign-import')}
                disabled={blocked} onChange={event => {
                  const file = event.currentTarget.files?.[0];
                  event.currentTarget.value = '';
                  if (!file) return;
                  if (file.size > 256 * 1024 * 1024) {
                    setStatus('');
                    setError(msg('Архив больше 256 МиБ.'));
                    return;
                  }
                  void run({ kind: 'import', file });
                }} />
            </label>
            <small>{msg('до 256 МиБ')}</small>
          </div>
          <p>{msg('Незаконченный вопрос и идущий отдых в архив не войдут. Чтобы перенести игру целиком, откройте на другом компьютере папку с копиями.')}</p>
        </section>
      </> : screen.kind === 'copies' ? <>
        {warning('copies')}
        <div className="campaign-copies"><OpenCopies view={view} disabled={disabled} onOpened={close} focus /></div>
        <div className="campaign-actions">{back}</div>
      </> : screen.kind === 'repair' ? <RepairOffer {...screen} {...{ busy, blocked }} later={first}
        onLater={() => show({ kind: 'list' })} onRepair={() => run(screen)} onRetry={() => run({ kind: 'select', id: screen.of })} /> : screen.kind === 'select' ? <>
        <h3>{screen.name}</h3>
        {warning('select')}
        <div className="campaign-actions">
          {back}
          <Button variant="primary" disabled={blocked} data-testid={testId('campaign-confirm')}
            onClick={() => run({ kind: 'select', id: screen.id })}>{msg('Открыть кампанию')}</Button>
        </div>
      </> : <form onSubmit={event => {
        event.preventDefault();
        if (name.trim()) void run({ kind: screen.kind, name: name.trim(), rules });
      }}>
        <small>{msg('Редакция · ')}{edition}</small>
        <TextField label={msg('Название')} ref={field} data-testid={testId('campaign-name')} autoComplete="off" value={name} required maxLength={80} disabled={busy} onValueChange={setName} />
        <TextAreaField label={msg('Домашние правила')} data-testid={testId('campaign-rules')} rows={5} maxLength={2000} value={rules} disabled={busy} onValueChange={setRules}
          help={<span aria-hidden="true">{rules.length} / 2000</span>} />
        {screen.kind === 'create' && warning('create')}
        <div className="campaign-actions">
          {back}
          <Button type="submit" variant="primary" data-testid={testId('campaign-save')} disabled={blocked || !name.trim()}>
            {screen.kind === 'create' ? msg('Создать и открыть') : msg('Сохранить')}
          </Button>
        </div>
      </form>}
      {stale ? <small role="alert">{msg('Данные изменились. Вернитесь к списку и откройте кампанию заново.')}</small>
        : error && <small role="alert">{error}</small>}
      {(busy || status) && <small role="status" data-testid={testId('campaign-status')}>{busy ? work === 'repair' ? msg('Собираем копию…') : msg('Подождите…') : status}</small>}
    </div>
  </TableWindow>;
}

/** message: what has happened to the file and from when the copy is, in the words of the server. maybeWhole: another try comes before the copy. */
export function RepairOffer({ message, maybeWhole, busy, blocked, later, onLater, onRepair, onRetry }: {
  message: string; maybeWhole?: true; busy: boolean; blocked: boolean; later?: Ref<HTMLButtonElement>; onLater(): void; onRepair(): void; onRetry(): void;
}): ReactNode {
  return <>
    <p>{message} {msg('Открыть её?')}</p>
    {warning('select')}
    <div className="campaign-actions">
      <Button ref={later} disabled={busy} data-testid={testId('campaign-back')} onClick={onLater}>{msg('Не сейчас')}</Button>
      <Button variant={maybeWhole ? 'plain' : 'primary'} disabled={blocked} data-testid={testId('campaign-repair')} onClick={onRepair}>{msg('Открыть копию')}</Button>
      {maybeWhole && <Button variant="primary" disabled={blocked} data-testid={testId('campaign-confirm')} onClick={onRetry}>{msg('Попробовать ещё раз')}</Button>}
    </div>
  </>;
}
