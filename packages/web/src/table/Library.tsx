import { msg } from './i18n.ts';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookMarked, BookmarkPlus, Check, History, Search, Trash2 } from 'lucide-react';
import {
  libraryClient, type LibraryInput, type LibraryItem, type LibraryKind, type LibrarySummary,
} from '@vtt/shared/table/library.ts';
import { libraryFetch, mode } from './connection.ts';
import { Modal } from './Modal.tsx';
import './library.css';

const library = libraryClient(libraryFetch);
const sections = { mob: msg('Существа'), portrait: msg('Портреты'), handout: msg('Раздатки') };
const labels = { mob: msg('Существо'), portrait: msg('Портрет'), handout: msg('Раздатка') };
export type LibraryOrigin = Pick<LibrarySummary, 'id' | 'name' | 'updatedAt' | 'usedAt'>;
type Props = {
  kind: LibraryKind;
  editing?: boolean;
  disabled: boolean;
  drafts?: () => LibraryInput[];
  choose: (item: LibraryItem) => void;
  origin?: LibraryOrigin;
  updated?: (entry: LibraryOrigin) => void;
};

function message(error: unknown) {
  return error instanceof Error && !(error instanceof TypeError) ? error.message : msg('Проверьте связь со столом и попробуйте ещё раз.');
}

// Keep private titles and notes out of the outer form and its submit event.
export function Library({ kind, editing, disabled, drafts, choose, origin, updated }: Props) {
  const [open, setOpen] = useState<'browse' | LibraryInput[]>();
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
  if (mode !== 'gm') return null;
  const close = () => setOpen(undefined);
  return <div className="library-tools">
    <button type="button" data-testid="library-open" aria-haspopup="dialog" disabled={disabled}
      onClick={event => { trigger.current = event.currentTarget; setOpen('browse'); }}>
      <BookMarked />{msg('Из библиотеки')}
    </button>
    <button type="button" data-testid="library-save" aria-haspopup="dialog" disabled={disabled || !drafts}
      onClick={event => { trigger.current = event.currentTarget; setSaved(false); setOpen(drafts?.()); }}>
      {saved ? <Check /> : <BookmarkPlus />}<span role="status">{saved ? msg('Сохранено') : msg('В библиотеку')}</span>
    </button>
    {open && createPortal(open === 'browse'
      ? <Picker {...{ kind, editing, disabled, choose, close }} />
      : <Save drafts={open} disabled={disabled} origin={origin} updated={updated}
          close={close} saved={() => { setSaved(true); close(); }} />,
    document.body)}
  </div>;
}

function Preview({ entry }: { entry: LibraryInput | LibrarySummary }) {
  const image = 'preview' in entry ? entry.preview : entry.image;
  return <>
    <span className={'library-image ' + entry.kind} style={{ borderColor: entry.kind === 'mob' ? entry.color : undefined }}>
      {image ? <img src={image} alt="" /> : entry.name.trim()[0]?.toUpperCase() || '?'}
    </span>
    <div className="library-info">
      <strong>{entry.name || labels[entry.kind]}</strong>
      {entry.kind === 'mob' && <small>
        {msg('Хиты')} {entry.hp ?? '—'}{msg(' · КД ')}{entry.ac ?? '—'}{msg(' · Скорость ')}{entry.speed}{msg(' фт · Досягаемость ')}{entry.reach}{msg(' фт')}
      </small>}
      {'preview' in entry && entry.note && <small title={entry.note}>{entry.note}</small>}
    </div>
  </>;
}

function Save({ drafts, disabled, close, saved, origin, updated }: Pick<Props, 'origin' | 'updated'> & {
  drafts: LibraryInput[]; disabled: boolean; close: () => void; saved: () => void;
}) {
  const [draft, setDraft] = useState(drafts[0]!);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function save(replace = false) {
    if (!draft.name.trim() || busy || disabled) return;
    setError('');
    setBusy(true);
    try {
      // Only an explicit click replaces a previously selected personal
      // template. Use its original revision so another GM tab wins a race.
      if (replace && origin && draft.kind === 'mob') {
        const { id, updatedAt, usedAt } = origin;
        const result = await library.update({ ...draft, id, updatedAt, usedAt });
        updated?.(result);
      } else await library.create(draft);
      saved();
    } catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }
  return <Modal title={msg("Сохранить в библиотеку")} close={() => { if (!busy) close(); }}>
    <form className="library-panel" data-testid="library-form" onSubmit={event => {
      event.stopPropagation();
      event.preventDefault();
      void save();
    }}>
      {drafts.length > 1 && <div className="library-switch">
        {drafts.map(item => <button key={item.kind} type="button" disabled={busy} aria-pressed={draft.kind === item.kind}
          onClick={() => { setDraft(item); setError(''); }}>{labels[item.kind]}</button>)}
      </div>}
      <div className="library-row"><Preview entry={draft} /></div>
      <label>{msg('Название в библиотеке')}
        <input required maxLength={draft.kind === 'handout' ? 80 : 32} autoComplete="off" disabled={busy}
          value={draft.name} onChange={event => setDraft({ ...draft, name: event.target.value })} />
      </label>
      <label>{msg('Заметка мастера')}
        <textarea maxLength={400} rows={3} disabled={busy} value={draft.note}
          onChange={event => setDraft({ ...draft, note: event.target.value })} />
      </label>
      <small>{msg('Запись будет доступна только мастеру во всех кампаниях. Текущая сцена не изменится.')}</small>
      {error && <small role="alert">{error}</small>}
      <button className="primary" type="submit" data-testid="library-create" disabled={disabled || busy || !draft.name.trim()}>
        <BookmarkPlus />{busy ? msg('Сохраняем…') : msg('Добавить в библиотеку')}
      </button>
      {origin && draft.kind === 'mob' && <button type="button" data-testid="library-update"
        disabled={disabled || busy || !draft.name.trim()} onClick={() => void save(true)}>
        {msg('Обновить шаблон «')}{origin.name}»
      </button>}
    </form>
  </Modal>;
}

function Picker({ kind, editing, disabled, choose, close }: Props & { close: () => void }) {
  const [section, setSection] = useState(kind);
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
        choose(await library.use(entry.id));
        close();
      }
    } catch (err) { setError(message(err)); }
    finally { setBusy(false); }
  }
  const action = kind === 'handout' ? msg('В предпросмотр') : section === 'mob' ? msg('Заполнить') : msg('Взять портрет');
  const cancel = () => {
    if (busy) return;
    if (confirm) { setConfirm(undefined); setError(''); }
    else close();
  };
  return <Modal title={confirm ? msg('Удалить из библиотеки?') : msg('Личная библиотека')} close={cancel}>
    <div className="library-panel" data-testid="library-picker">
      {confirm ? <>
        <div className="library-row"><Preview entry={confirm} /></div>
        <small>{msg('Запись исчезнет из библиотеки всех кампаний. Копии на картах и текущий показ сохранятся.')}</small>
        <div className="library-switch">
          <button type="button" disabled={busy} onClick={cancel}>{msg('Отмена')}</button>
          <button type="button" className="danger" data-testid="library-confirm" disabled={disabled || busy}
            onClick={() => void run(confirm, true)}><Trash2 />{msg('Удалить')}</button>
        </div>
      </> : <>
        <div className="library-switch">
          {(kind === 'portrait' ? [kind] : [kind, 'portrait'] as const).map(key =>
            <button key={key} type="button" disabled={busy} aria-pressed={section === key}
              onClick={() => setSection(key)}>{sections[key]}</button>)}
          <button type="button" data-testid="library-recent" disabled={busy} aria-pressed={recent}
            onClick={() => setRecent(!recent)}><History />{msg('Недавние')}</button>
        </div>
        <label className="library-search"><Search />
          <input type="search" aria-label={msg("Поиск в библиотеке")} placeholder={msg("Поиск по названию и заметке")} maxLength={80}
            ref={field} value={search} disabled={busy} onChange={event => setSearch(event.target.value)} />
        </label>
        <small>{kind === 'handout' ? msg('Проверьте кадр и добавьте публичную подпись перед показом.')
          : section === 'portrait' ? msg('Поменяется только портрет в редакторе.')
          : editing ? msg('Шаблон заменит облик и параметры в редакторе. Хиты и ход участника сохранятся.')
          : msg('Шаблон заполнит поля редактора. Количество и видимость группы останутся прежними.')}</small>
        <div className="library-list" aria-label={sections[section]}>
          {rows?.map(entry => <div key={entry.id} className="library-row" data-testid="library-row">
            <Preview entry={entry} />
            <button type="button" className="library-use" data-testid="library-use" disabled={disabled || busy}
              onClick={() => void run(entry)}>{action}</button>
            <button type="button" className="icon danger" data-testid="library-delete" aria-label={msg('Удалить · ') + entry.name}
              disabled={disabled || busy} onClick={() => { setError(''); setConfirm(entry); }}><Trash2 /></button>
          </div>)}
          {!error && !rows?.length && <small role="status">{!rows ? msg('Загружаем…')
            : search.trim() ? msg('Ничего не найдено. Измените запрос.')
            : recent ? msg('Здесь появятся недавно выбранные записи.')
            : msg('Пока пусто. Нажмите «В библиотеку» в редакторе, чтобы добавить запись.')}</small>}
        </div>
      </>}
      {error && <div className="library-switch">
        <small role="alert">{error}</small>
        {!confirm && <button type="button" onClick={() => setRefresh(n => n + 1)}>{msg('Обновить')}</button>}
      </div>}
    </div>
  </Modal>;
}
