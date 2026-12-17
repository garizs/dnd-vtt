import { msg } from './i18n.ts';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, ChevronDown, ChevronRight, Download, Pencil, Plus, Upload } from 'lucide-react';
import type { View } from '@vtt/shared/table/protocol.ts';
import { campaignAction } from './connection.ts';
import { BackupPanel, BackupSummary, useBackups } from './CampaignBackups.tsx';
import { Modal } from './Editor.tsx';
import './campaigns.css';

type Props = { view: View; disabled: boolean };
type Campaign = NonNullable<View['campaign']>;
type Action = Parameters<typeof campaignAction>[1];
type Screen = { kind: 'list' } | { kind: 'copies'; version: number } | { kind: 'create' } | { kind: 'edit'; version: number }
  | { kind: 'select'; id: string; name: string; version: number };

const edition = 'D&D 5e · 2014';
const warning = <p className="campaign-warning">
  {msg('Телефоны и ТВ отключатся. Заново откройте «Экран стола» и пригласите игроков. Карта останется за заставкой до нажатия «Открыть игрокам».')}
</p>;

export function Campaigns({ view, disabled }: Props) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (open) return () => trigger.current?.focus();
  }, [open]);
  const current = view.campaign;
  const copies = useBackups(current?.backups && !disabled ? current.version : undefined, open);
  const warning = copies.error || copies.data?.warning;
  if (!current || !view.campaigns) return null;
  return <>
    <button type="button" className="campaign-trigger" data-testid="campaign-open" ref={trigger}
      aria-label={msg('Кампании · ') + current.name} aria-haspopup="dialog" title={warning || msg('Кампании · ') + current.name}
      disabled={disabled} onClick={() => setOpen(true)}>
      <BookOpen /><span>{current.name}</span>{warning && <strong className="backup-issue" role="alert"
        aria-label={msg('Проверьте резервные копии')}>!</strong>}<ChevronDown />
    </button>
    {open && createPortal(<CampaignDialog {...{ current, view, disabled, copies }} close={() => { if (!copies.writing) setOpen(false); }} />, document.body)}
  </>;
}

function CampaignDialog({ current, view, disabled, close, copies }: Props & {
  current: Campaign; close: () => void; copies: ReturnType<typeof useBackups>;
}) {
  const [screen, setScreen] = useState<Screen>({ kind: 'list' });
  const [name, setName] = useState('');
  const [rules, setRules] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const first = useRef<HTMLButtonElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const resume = useRef<HTMLElement | null>(null);
  const others = view.campaigns?.filter(c => c.id !== current.id) ?? [];
  const stale = !busy && 'version' in screen && current.version !== screen.version;
  const blocked = disabled || busy || stale;
  useEffect(() => {
    if (busy) return;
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
  async function run(action: Action) {
    if (blocked) return;
    if (document.activeElement instanceof HTMLElement) resume.current = document.activeElement;
    setBusy(true);
    setError('');
    setStatus('');
    try {
      await campaignAction(view, action);
      if (action.kind === 'import') setStatus(msg('Копия добавлена в список. Текущая игра продолжается.'));
      else if (action.kind === 'export') setStatus(msg('Архив передан браузеру для скачивания.'));
      else close();
    } catch (err) {
      setError(err instanceof Error && !(err instanceof TypeError) ? err.message : msg('Проверьте связь со столом и попробуйте ещё раз.'));
    } finally {
      setBusy(false);
    }
  }
  const title = { copies: msg('Резервные копии'), list: msg('Кампании'), create: msg('Новая кампания'), edit: msg('Настройки кампании'), select: msg('Сменить кампанию?') };
  const back = <button type="button" disabled={busy || copies.writing} ref={first} onClick={() => show({ kind: 'list' })}>{msg('Назад')}</button>;
  return <Modal title={title[screen.kind]} close={() => { if (!busy) close(); }}>
    <div className="campaigns">
      {screen.kind === 'list' ? <>
        <section className="campaign-current">
          <div><small>{msg('Текущая кампания · ')}{edition}</small><h3>{current.name}</h3></div>
          <button type="button" ref={first} disabled={blocked} data-testid="campaign-edit"
            onClick={() => show({ kind: 'edit', version: current.version })}><Pencil />{msg('Настройки')}</button>
        </section>
        <p className="campaign-location-hint">{msg('Для другой карты в этой игре откройте «Локации». В новой кампании свой набор локаций и героев.')}</p>
        <div className="campaign-actions">
          <button type="button" className="primary" disabled={blocked} data-testid="campaign-create"
            onClick={() => show({ kind: 'create' })}><Plus />{msg('Новая кампания')}</button>
        </div>
        {others.length > 0 && <section aria-label={msg("Другие кампании")} className="campaign-list">
          {others.map(c => <button type="button" key={c.id} data-testid="campaign-select" disabled={blocked}
            onClick={() => show({ kind: 'select', id: c.id, name: c.name, version: current.version })}>
            <span>{c.name}</span><ChevronRight />
          </button>)}
        </section>}
        {current.backups && <BackupSummary copies={copies} disabled={blocked}
          show={() => show({ kind: 'copies', version: current.version })} />}
        <section className="campaign-archive">
          <h3>{msg('Архив кампании')}</h3>
          <p>{msg('ZIP содержит файлы и секреты мастера. Храните его у себя. При импорте появится отдельная копия. В ней нужно заново привязать телефоны.')}</p>
          <div className="campaign-actions">
            <button type="button" disabled={blocked} data-testid="campaign-export"
              onClick={() => run({ kind: 'export' })}><Download />{msg('Скачать ZIP')}</button>
            <label className="button upload"><Upload />{msg('Импорт ZIP')}
              <input type="file" accept=".zip,application/zip" aria-label={msg("Импорт ZIP")} data-testid="campaign-import"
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
        </section>
      </> : screen.kind === 'copies' ? <>
        <div className="campaign-actions">{back}<h3>{current.name}</h3></div>
        {!stale && <BackupPanel copies={copies} disabled={blocked} />}
      </> : screen.kind === 'select' ? <>
        <h3>{screen.name}</h3>
        {warning}
        <div className="campaign-actions">
          {back}
          <button type="button" className="primary" disabled={blocked} data-testid="campaign-confirm"
            onClick={() => run({ kind: 'select', id: screen.id })}>{msg('Открыть кампанию')}</button>
        </div>
      </> : <form onSubmit={event => {
        event.preventDefault();
        if (name.trim()) void run({ kind: screen.kind, name: name.trim(), rules });
      }}>
        <small>{msg('Редакция · ')}{edition}</small>
        <label>{msg('Название')}
          <input ref={field} data-testid="campaign-name" value={name} required maxLength={80}
            disabled={busy} onChange={event => setName(event.target.value)} />
        </label>
        <label>{msg('Домашние правила')}
          <textarea data-testid="campaign-rules" rows={5} maxLength={2000} value={rules} disabled={busy}
            onChange={event => setRules(event.target.value)} />
          <span aria-hidden="true" className="campaign-count">{rules.length} / 2000</span>
        </label>
        {screen.kind === 'create' && warning}
        <div className="campaign-actions">
          {back}
          <button type="submit" className="primary" data-testid="campaign-save" disabled={blocked || !name.trim()}>
            {screen.kind === 'create' ? msg('Создать и открыть') : msg('Сохранить')}
          </button>
        </div>
      </form>}
      {stale ? <small role="alert">{msg('Данные изменились. Вернитесь к списку и откройте кампанию заново.')}</small>
        : error && <small role="alert">{error}</small>}
      {(busy || status) && <small role="status">{busy ? msg('Подождите…') : status}</small>}
    </div>
  </Modal>;
}
