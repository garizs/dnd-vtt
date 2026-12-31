import { msg } from './i18n.ts';
import { useEffect, useRef, useState } from 'react';
import { Button } from '@garizs/dnd-ui/Button';
import { SearchField, TextAreaField, TextField } from '@garizs/dnd-ui/Fields';
import { TableWindow, ToolButton } from '@garizs/dnd-ui/table/controls';
import { Sign } from '@garizs/dnd-ui/table/Sign';
import {
  libraryClient, type LibraryInput, type LibraryItem, type LibrarySummary,
} from '@vtt/shared/table/library.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { libraryFetch } from './connection.ts';
import { GmUi } from './Ui.tsx';
import './library.css';

const library = libraryClient(libraryFetch);
const sections = { handout: msg('Раздатки'), portrait: msg('Портреты') };
type Handout = Extract<LibraryInput, { kind: 'handout' }>;
type Props = { disabled: boolean; draft?: () => Handout; choose: (item: Exclude<LibraryItem, { kind: 'mob' }>) => void };

function message(error: unknown) {
  return error instanceof Error && !(error instanceof TypeError) ? error.message : msg('Проверьте связь со столом и попробуйте ещё раз.');
}

/** Pictures for the television out of the library of the GM and back into it. Private titles and notes stay out of the outer form and its submit event. */
export function Library({ disabled, draft, choose }: Props) {
  const [open, setOpen] = useState<'browse' | Handout>();
  const [saved, setSaved] = useState(false);
  const trigger = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!open) trigger.current?.focus();
  }, [open]);
  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(false), 2400);
    return () => window.clearTimeout(timer);
  }, [saved]);
  const close = () => setOpen(undefined);
  return <GmUi className="library-tools">
    <Button data-testid={testId('library-open')} aria-haspopup="dialog" disabled={disabled}
      onClick={event => { trigger.current = event.currentTarget; setOpen('browse'); }}>
      <Sign id="book" size={18} />{msg('Из библиотеки')}
    </Button>
    <Button data-testid={testId('library-save')} aria-haspopup="dialog" disabled={disabled || !draft}
      onClick={event => { trigger.current = event.currentTarget; setSaved(false); setOpen(draft?.()); }}>
      <Sign id={saved ? 'check' : 'plus'} size={18} /><span role="status">{saved ? msg('Сохранено') : msg('В библиотеку')}</span>
    </Button>
    {open && (open === 'browse'
      ? <Picker {...{ disabled, choose, close }} />
      : <Save handout={open} disabled={disabled} close={close} saved={() => { setSaved(true); close(); }} />)}
  </GmUi>;
}

function Preview({ entry }: { entry: Handout | LibrarySummary }) {
  const image = 'preview' in entry ? entry.preview : entry.image;
  return <>
    <span className={'library-image ' + entry.kind}>
      {image ? <img src={image} alt="" /> : entry.name.trim()[0]?.toUpperCase() || '?'}
    </span>
    <div className="library-info">
      <strong>{entry.name || msg('Раздатка')}</strong>
      {'preview' in entry && entry.note && <small title={entry.note}>{entry.note}</small>}
    </div>
  </>;
}

function Save({ handout, disabled, close, saved }: { handout: Handout; disabled: boolean; close: () => void; saved: () => void }) {
  const [draft, setDraft] = useState(handout);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function save() {
    if (!draft.name.trim() || busy || disabled) return;
    setError('');
    setBusy(true);
    try {
      await library.create(draft);
      saved();
    } catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }
  return <TableWindow open className="library-window" title={msg("Сохранить в библиотеку")} onClose={() => { if (!busy) close(); }}>
    <form className="library-panel" data-testid={testId('library-form')} onSubmit={event => {
      event.stopPropagation();
      event.preventDefault();
      void save();
    }}>
      <div className="library-row"><Preview entry={draft} /></div>
      <TextField label={msg('Название в библиотеке')} data-testid={testId('library-name')} required maxLength={80} autoComplete="off" disabled={busy}
        value={draft.name} onValueChange={name => setDraft({ ...draft, name })} />
      <TextAreaField label={msg('Заметка мастера')} data-testid={testId('library-note')} maxLength={400} rows={3} disabled={busy} value={draft.note}
        onValueChange={note => setDraft({ ...draft, note })} />
      <small>{msg('Запись будет доступна только мастеру во всех кампаниях. Текущая сцена не изменится.')}</small>
      {error && <small role="alert">{error}</small>}
      <Button variant="primary" type="submit" data-testid={testId('library-create')} disabled={disabled || busy || !draft.name.trim()}>
        {busy ? msg('Сохраняем…') : msg('Добавить в библиотеку')}
      </Button>
    </form>
  </TableWindow>;
}

function Picker({ disabled, choose, close }: Pick<Props, 'disabled' | 'choose'> & { close: () => void }) {
  const [section, setSection] = useState<keyof typeof sections>('handout');
  const [recent, setRecent] = useState(false);
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState<LibrarySummary[]>();
  const [confirm, setConfirm] = useState<LibrarySummary>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { if (!confirm) field.current?.focus(); }, [confirm]);
  useEffect(() => {
    let active = true;
    setRows(undefined);
    setError('');
    const timer = window.setTimeout(() => {
      library.list({ kind: section, recent, q: search }).then(results => {
        if (active) setRows(results);
      }).catch(err => { if (active) setError(message(err)); });
    }, search ? 180 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [section, search, recent, refresh]);

  async function run(entry: LibrarySummary, remove = false) {
    if (disabled || busy) return;
    setBusy(true);
    setError('');
    try {
      if (remove) {
        await library.remove(entry);
        setConfirm(undefined);
        setRefresh(n => n + 1);
      } else {
        const item = await library.use(entry.id);
        if (item.kind !== 'mob') choose(item);
        close();
      }
    } catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }
  const cancel = () => {
    if (busy) return;
    if (confirm) { setConfirm(undefined); setError(''); }
    else close();
  };
  return <TableWindow open className="library-window" title={confirm ? msg('Удалить из библиотеки?') : msg('Личная библиотека')} onClose={cancel}>
    <div className="library-panel" data-testid={testId('library-picker')}>
      {confirm ? <>
        <div className="library-row"><Preview entry={confirm} /></div>
        <small>{msg('Запись исчезнет из библиотеки всех кампаний. Копии на картах и текущий показ сохранятся.')}</small>
        <div className="library-switch">
          <Button data-testid={testId('library-cancel')} disabled={busy} onClick={cancel}>{msg('Отмена')}</Button>
          <Button variant="danger" data-testid={testId('library-confirm')} disabled={disabled || busy}
            onClick={() => void run(confirm, true)}>{msg('Удалить')}</Button>
        </div>
      </> : <>
        <div className="library-switch">
          {(['handout', 'portrait'] as const).map(key =>
            <Button key={key} data-testid={testId('library-section')} data-kind={key} disabled={busy} pressed={section === key}
              onClick={() => setSection(key)}>{sections[key]}</Button>)}
          <Button data-testid={testId('library-recent')} disabled={busy} pressed={recent}
            onClick={() => setRecent(!recent)}><Sign id="clock" size={18} />{msg('Недавние')}</Button>
        </div>
        <SearchField data-testid={testId('library-search')} aria-label={msg("Поиск в библиотеке")} placeholder={msg("Поиск по названию и заметке")} maxLength={80}
          ref={field} value={search} disabled={busy} onValueChange={setSearch} />
        <small>{msg('Проверьте кадр и добавьте публичную подпись перед показом.')}</small>
        <div className="library-list" aria-label={sections[section]}>
          {rows?.map(entry => <div key={entry.id} className="library-row" data-testid={testId('library-row')}>
            <Preview entry={entry} />
            <Button className="library-use" data-testid={testId('library-use')} disabled={disabled || busy}
              onClick={() => void run(entry)}>{msg('В предпросмотр')}</Button>
            <ToolButton data-testid={testId('library-delete')} sign="trash" hint={msg('Удалить')} label={msg('Удалить · ') + entry.name}
              disabled={disabled || busy} onClick={() => { setError(''); setConfirm(entry); }} />
          </div>)}
          {!error && !rows?.length && <small role="status" data-testid={testId('library-status')}>{!rows ? msg('Загружаем…')
            : search.trim() ? msg('Ничего не найдено. Измените запрос.')
            : recent ? msg('Здесь появятся недавно выбранные записи.')
            : msg('Пока пусто. Нажмите «В библиотеку» у картинки, чтобы добавить запись.')}</small>}
        </div>
      </>}
      {error && <div className="library-switch">
        <small role="alert">{error}</small>
        {!confirm && <Button onClick={() => setRefresh(n => n + 1)}>{msg('Обновить')}</Button>}
      </div>}
    </div>
  </TableWindow>;
}
