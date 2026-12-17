import { useEffect, useRef, useState } from 'react';
import { ArchiveRestore, Check, ChevronRight, Folder, History, RefreshCw } from 'lucide-react';
import { campaignBackups, type BackupAction, type BackupInfo } from './connection.ts';
import { msg } from './i18n.ts';
import './campaign-backups.css';

const date = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'short', timeStyle: 'medium' });
const number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });
const when = (time: string) => date.format(new Date(time));
const size = (n: number) => n < 1024 * 1024
  ? msg`${number.format(Math.ceil(n / 1024))} КиБ` : msg`${number.format(n / 1024 / 1024)} МиБ`;

type Result = { version: number; data?: BackupInfo; error?: string };
function problem(err: unknown) {
  return err instanceof Error && !(err instanceof TypeError || err instanceof DOMException)
    ? err.message : msg('Не удалось связаться со столом. Проверьте подключение и повторите попытку.');
}

// Keep the last known good point visible while refreshing. Never apply a response
// to a different campaign, or let a pre-action GET erase a newer response.
export function useBackups(version: number | undefined, open: boolean) {
  const [result, setResult] = useState<Result>();
  const [writing, setWriting] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const request = useRef(0);
  const current = version !== undefined && result?.version === version ? result : undefined;
  const data = current?.data;
  const delay = data?.busy ? 2000 : open ? 12_000 : 60_000;
  useEffect(() => {
    if (version === undefined || writing) return;
    let timeout: number | undefined;
    const cancel = new AbortController();
    const read = async () => {
      const id = ++request.current;
      try {
        const data = await campaignBackups(version, undefined, AbortSignal.any([cancel.signal, AbortSignal.timeout(12_000)]));
        if (!cancel.signal.aborted && id === request.current) setResult({ version, data });
      } catch (err) {
        if (!cancel.signal.aborted && id === request.current) setResult(last => ({
          version, data: last?.version === version ? last.data : undefined, error: problem(err),
        }));
      } finally {
        if (!cancel.signal.aborted && id === request.current) timeout = window.setTimeout(read, delay);
      }
    };
    void read();
    return () => { clearTimeout(timeout); cancel.abort(); };
  }, [version, open, delay, writing, refresh]);
  async function run(action: BackupAction) {
    if (version === undefined || writing || data?.busy) return;
    const id = ++request.current;
    setWriting(true);
    try {
      const info = await campaignBackups(version, action);
      if (id === request.current) setResult({ version, data: info });
      return info;
    } finally { setWriting(false); }
  }
  return { data, error: current?.error, writing, run, reload: () => setRefresh(n => n + 1) };
}
type Copies = ReturnType<typeof useBackups>;

export function BackupSummary({ copies, disabled, show }: { copies: Copies; disabled: boolean; show: () => void }) {
  const last = copies.data?.points[0];
  const warning = copies.error || copies.data?.warning;
  return <section className="backup-summary">
    <button type="button" disabled={disabled} data-testid="campaign-backups" onClick={show}>
      <History /><span>{msg('Резервные копии')}</span><ChevronRight />
    </button>
    {warning ? <p className="campaign-warning" role="alert">{warning}</p> :
      <small>{last ? msg`Последняя копия · ${when(last.time)}` : msg('Автоматическое копирование во время игры')}</small>}
  </section>;
}

export function BackupPanel({ copies, disabled }: { copies: Copies; disabled: boolean }) {
  const { data, writing, run, reload } = copies;
  const [path, setPath] = useState('');
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [restored, setRestored] = useState('');
  const [selected, setSelected] = useState('');
  const destination = useRef<HTMLElement>(null);
  useEffect(() => {
    if (restored) destination.current?.focus();
  }, [restored]);
  const locked = !!(disabled || writing || data?.busy);
  const chosen = data?.points.find(point => point.id === selected);
  async function submit(action: BackupAction) {
    if (locked) return;
    setError('');
    setNotice('');
    try {
      const info = await run(action);
      if (!info) return;
      if (action.kind === 'restore' && info.restored) {
        setRestored(info.restored);
        setSelected('');
      } else if (action.kind === 'folder') {
        setPath('');
        setNotice(msg('Папка сохранена. Старые копии остались на прежнем месте.'));
      } else if (!info.warning) setNotice(msg('Копия актуальна.'));
    } catch (err) { setError(problem(err)); }
  }
  const warning = error || copies.error || data?.warning;
  return <section className="backup-panel" data-testid="backup-panel">
    <p>{msg('Стол сохраняет каждый подтверждённый ход. После изменений стол планирует копирование через четыре минуты. При завершении игры он запускает копирование без ожидания таймера.')}</p>
    <div className="campaign-actions">
      <button type="button" className="primary" disabled={locked || !data} data-testid="backup-now"
        onClick={() => void submit({ kind: 'copy' })}><Check />{msg('Создать копию')}</button>
      <button type="button" disabled={locked} onClick={() => { setError(''); reload(); }}><RefreshCw />{msg('Обновить')}</button>
    </div>
    {warning && <p className="campaign-warning" role="alert">{warning}</p>}
    {(writing || data?.busy || notice) && <p role="status">{writing || data?.busy ? msg('Проверяем файлы…') : notice}</p>}
    {data && <>
      <small>{msg`Занято ${size(data.bytes)} · до 12 копий и 1 ГиБ на кампанию`}</small>
      <details className="backup-folder">
        <summary><Folder />{msg('Папка хранения')}</summary>
        <p className="backup-path">{data.folder}</p>
        <form onSubmit={event => { event.preventDefault(); if (path.trim()) void submit({ kind: 'folder', path: path.trim() }); }}>
          <label>{msg('Другая папка на компьютере мастера')}
            <input placeholder={msg('Например, D:\\Копии')} value={path} disabled={locked} maxLength={1024}
              onChange={event => setPath(event.target.value)} data-testid="backup-folder" />
          </label>
          <div className="campaign-actions">
            <button type="submit" disabled={!path.trim() || locked}>{msg('Выбрать папку')}</button>
            <button type="button" disabled={locked} onClick={() => void submit({ kind: 'folder', path: '' })}>{msg('По умолчанию')}</button>
          </div>
        </form>
      </details>
      <div className="backup-points">
        <h3>{msg('Восстановление')}</h3>
        <p>{msg('Выберите момент игры. Стол проверит файлы и создаст отдельную папку. Ваша текущая игра продолжится без изменений.')}</p>
        {data.pending && data.points.length > 0 && <small>{msg('С последней копии появились изменения.')}</small>}
        {data.points.length ? <label>{msg('Дата, время и версия сохранения')}
          <select disabled={locked} value={chosen?.id ?? ''} data-testid="backup-point"
            onChange={event => { setSelected(event.target.value); setRestored(''); setError(''); setNotice(''); }}>
            <option value="">{msg('Выберите копию')}</option>
            {data.points.map(point => <option key={point.id} value={point.id}>
              {msg`${when(point.time)} · версия ${point.version} · ${size(point.bytes)}`}
            </option>)}
          </select>
        </label> : <small>{msg('Копий пока нет. Создайте первую или дождитесь автосохранения.')}</small>}
        {chosen && <button type="button" disabled={locked} data-testid="backup-restore"
          onClick={() => void submit({ kind: 'restore', id: chosen.id })}><ArchiveRestore />{msg('Восстановить в отдельную папку')}</button>}
        {restored && <section ref={destination} tabIndex={-1} className="backup-done" data-testid="backup-restored">
          <strong role="status">{msg('Кампания восстановлена отдельно')}</strong>
          <p className="backup-path">{restored}</p>
          <p>{msg('Скопируйте все файлы из этой папки в безопасное место. Для запуска копии остановите стол через Ctrl+C и выполните шаги «Восстановление» из памятки «Запуск.txt». Сохраните прежнюю папку данных с остальными кампаниями.')}</p>
        </section>}
      </div>
    </>}
  </section>;
}
