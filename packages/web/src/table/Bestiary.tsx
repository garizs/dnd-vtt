import { msg } from './i18n.ts';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowLeft, BookMarked, BookOpen, ChevronRight, GripVertical, MapPinPlus, Search, X } from 'lucide-react';
import { sizeNames, type MobTemplate, type MonsterDetails, type MonsterSummary } from '@vtt/shared/table/bestiary.ts';
import { libraryClient, type LibrarySummary } from '@vtt/shared/table/library.ts';
import { catalog } from './catalog.ts';
import { libraryFetch, mode } from './connection.ts';
import './bestiary.css';

type Props = { disabled: boolean; close: () => void; choose: (mob: MobTemplate) => void };
type Row = MonsterSummary | Extract<LibrarySummary, { kind: 'mob' }>;
const library = libraryClient(libraryFetch);
const sizes = Object.values(sizeNames);
const rating = (cr: string) => cr.startsWith('1/') ? 1 / Number(cr.slice(2)) : Number(cr);
const explain = (err: unknown) => err instanceof Error && !(err instanceof TypeError)
  ? err.message : msg('Проверьте связь со столом и попробуйте ещё раз.');

function StatLine({ line }: { line: string }) {
  if (/^(Actions|Reactions|Legendary Actions|Bonus Actions)$/.test(line)) return <h3>{line}</h3>;
  // The original two rows wrap at different positions in a narrow panel.
  const headings = 'STR DEX CON INT WIS CHA';
  if (line.startsWith(headings)) {
    const scores = line.match(/\d+ \([+-]?\d+\)/g);
    if (scores?.length === 6) return <dl className="bestiary-scores">
      {headings.split(' ').map((key, i) => <div key={key}><dt>{key}</dt><dd>{scores[i]}</dd></div>)}
    </dl>;
  }
  return line ? <p>{line}</p> : null;
}

function Card({ monster, disabled, choose }: Omit<Props, 'close'> & { monster: MonsterSummary }) {
  const [detail, setDetail] = useState<MonsterDetails>();
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    setError('');
    catalog.get(monster.id).then(data => { if (active) setDetail(data); })
      .catch(err => { if (active) setError(explain(err)); });
    return () => { active = false; };
  }, [monster.id, attempt]);
  return <>
    <article className="bestiary-card" data-testid="bestiary-card" tabIndex={0} aria-label={monster.name}>
      <small>{msg('SRD 5.1 (2014) · с. ')}{monster.page} · CC BY 4.0</small>
      <h2>{monster.name}</h2>
      <span>{monster.size} · {monster.type}{msg(' · ПО ')}{monster.cr}</span>
      <div className="bestiary-stats">
        <span>{msg('КД ')}<strong>{monster.ac}</strong></span>
        <span>HP <strong>{monster.hp}</strong></span>
        {detail && <span>{msg('Ходьба ')}<strong>{detail.mob.speed}{msg(' фт')}</strong></span>}
      </div>
      {error ? <>
        <p role="alert">{error}</p>
        <button onClick={() => setAttempt(n => n + 1)}>{msg('Повторить')}</button>
      </> : !detail ? <small role="status">{msg('Открываем карточку…')}</small> :
        <div lang="en">{detail.text.split('\n').map((line, i) => <StatLine key={i} line={line} />)}</div>}
    </article>
    <button className="primary" data-testid="bestiary-choose" disabled={disabled || !detail}
      onClick={() => detail && choose(detail.mob)}><MapPinPlus />{msg('На карту')}</button>
  </>;
}

export function Bestiary({ disabled, close, choose }: Props) {
  const [personal, setPersonal] = useState(false);
  const [query, setQuery] = useState('');
  const [rows, setRows] = useState<Row[]>();
  const [type, setType] = useState('');
  const [size, setSize] = useState('');
  const [cr, setCr] = useState('');
  const [monster, setMonster] = useState<MonsterSummary>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const previous = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!monster) {
      (previous.current ?? search.current)?.focus();
      previous.current = null;
    }
  }, [monster, personal]);

  useEffect(() => {
    if (mode !== 'gm') return;
    let active = true;
    setRows(undefined);
    setError('');
    const timer = window.setTimeout(async () => {
      try {
        const results = personal
          ? (await library.list({ kind: 'mob', q: query })).filter(row => row.kind === 'mob')
          : await catalog.list(query);
        if (active) setRows(results);
      } catch (err) { if (active) setError(explain(err)); }
    }, query ? 130 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [query, personal, refresh]);

  if (mode !== 'gm') return null;
  const visible = rows?.filter(row => 'kind' in row ||
    ((!type || row.type === type) && (!size || row.size === size) && (!cr || row.cr === cr)));
  const types = new Set<string>(), ratings = new Set<string>();
  for (const row of rows ?? []) {
    if ('kind' in row) continue;
    types.add(row.type);
    ratings.add(row.cr);
  }
  // Retain the selected option when a search narrows the available facets.
  if (type) types.add(type);
  if (cr) ratings.add(cr);
  function reset() {
    previous.current = null;
    setQuery('');
    setType('');
    setSize('');
    setCr('');
    search.current?.focus();
  }
  async function open(row: Row, button: HTMLButtonElement) {
    if ('english' in row) {
      previous.current = button;
      setMonster(row);
      return;
    }
    if (disabled || busy) return;
    setBusy(true);
    setError('');
    try {
      const item = await library.use(row.id);
      if (item.kind === 'mob' && button.isConnected) choose(item);
    } catch (err) { setError(explain(err)); }
    finally { setBusy(false); }
  }
  function key(event: KeyboardEvent<HTMLElement>) {
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      if (monster) setMonster(undefined);
      else close();
      return;
    }
    if (monster || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target;
    if (target === search.current && (event.key === 'Enter' || event.key === 'ArrowDown')) {
      event.preventDefault();
      const first = list.current?.querySelector('button');
      if (event.key === 'Enter') first?.click();
      else first?.focus();
    }
    if (!list.current || !(target instanceof HTMLButtonElement) || target.parentElement !== list.current) return;
    const next = event.key === 'ArrowDown' ? target.nextElementSibling
      : event.key === 'ArrowUp' ? target.previousElementSibling ?? search.current
      : event.key === 'Home' ? list.current.firstElementChild
      : event.key === 'End' ? list.current.lastElementChild : null;
    if (next instanceof HTMLElement) { event.preventDefault(); next.focus(); }
  }
  return <section className="bestiary" data-testid="bestiary" aria-label={msg("Бестиарий")} onKeyDown={key}>
    <header>
      {monster ? <button autoFocus className="plain" data-testid="bestiary-back" onClick={() => setMonster(undefined)}>
        <ArrowLeft />{msg('К списку')}</button> : <h2>{msg('Бестиарий')}</h2>}
      <button className="icon" data-testid="bestiary-close" aria-label={msg("Закрыть бестиарий")} title={msg("Закрыть бестиарий · Esc")}
        onClick={close}><X /></button>
    </header>
    {/* Keep the result list mounted so returning from a long stat block restores the exact scroll position. */}
    <div className="bestiary-picker" hidden={!!monster}>
      <div className="bestiary-sources">
        <button data-testid="bestiary-srd" aria-pressed={!personal} disabled={busy}
          onClick={() => { if (personal) { reset(); setPersonal(false); } }}><BookOpen />SRD 5.1</button>
        <button data-testid="bestiary-personal" aria-pressed={personal} disabled={busy}
          onClick={() => { if (!personal) { reset(); setPersonal(true); } }}><BookMarked />{msg('Свои')}</button>
      </div>
      <div className="bestiary-search"><Search />
        <input type="search" data-testid="bestiary-search" aria-label={msg("Поиск существ")} maxLength={80} ref={search}
          placeholder={personal ? msg('Название или заметка') : msg('Гоблин или Goblin')} value={query} disabled={busy}
          onChange={e => setQuery(e.target.value)} />
      </div>
      {!personal && <div className="bestiary-filters">
        <select value={type} onChange={e => setType(e.target.value)} aria-label={msg("Тип существа")} data-testid="bestiary-type">
          <option value="">{msg('Тип')}</option>
          {Array.from(types).sort((a, b) => a.localeCompare(b, 'ru')).map(t =>
            <option key={t} value={t}>{t.startsWith(/* i18n-data */ 'Рой ') ? msg('Рой') : t}</option>)}
        </select>
        <select value={size} onChange={e => setSize(e.target.value)} aria-label={msg("Размер")} data-testid="bestiary-size">
          <option value="">{msg('Размер')}</option>
          {sizes.map(s => <option key={s}>{s}</option>)}
        </select>
        <select value={cr} onChange={e => setCr(e.target.value)} aria-label={msg("Показатель опасности")}
          title={msg("Показатель опасности")} data-testid="bestiary-cr">
          <option value="">{msg('ПО')}</option>
          {Array.from(ratings).sort((a, b) => rating(a) - rating(b)).map(r => <option key={r}>{r}</option>)}
        </select>
      </div>}
      {error ? <div>
        <p role="alert">{error}</p>
        <button onClick={() => setRefresh(n => n + 1)}>{msg('Обновить')}</button>
      </div> : <>
        <div className="bestiary-count">
          <small role="status">{!visible ? msg('Ищем…') : msg('Найдено ') + visible.length}</small>
          {(query || type || size || cr) && <button className="plain" disabled={busy} onClick={reset}>{msg('Сбросить поиск')}</button>}
        </div>
        {visible && !visible.length && <div>
          {query || type || size || cr ? <p>{msg('По этим условиям никого нет.')}</p>
            : <p>{msg('В редакторе существа нажмите «В библиотеку». Копия появится здесь во всех кампаниях.')}</p>}
        </div>}
        <div className="bestiary-list" ref={list}>
          {visible?.map(row => {
            const own = 'kind' in row;
            return <button key={row.id} className="bestiary-row" data-testid="bestiary-row" data-id={row.id}
              data-english={own ? undefined : row.english} disabled={own && (disabled || busy)}
              title={own ? msg('Взять копию') : row.english + msg(' · Открыть карточку или перетащить на карту')}
              draggable={!own && !disabled} onDragStart={e => {
                if (disabled || own) return e.preventDefault();
                e.dataTransfer.setData('application/x-vtt-srd', row.id);
                e.dataTransfer.effectAllowed = 'copy';
              }} onClick={e => void open(row, e.currentTarget)}>
              {own ? row.preview && <img src={row.preview} alt="" /> : <GripVertical />}
              <span><strong>{row.name}</strong>
                <small>{own ? msg('КД ') + (row.ac ?? '—') + ' · HP ' + (row.hp ?? '—') + ' · ' + row.speed + msg(' фт')
                  : row.type + ' · ' + row.size}</small>
              </span>
              {own ? <ChevronRight /> : <b>{msg('ПО ')}{row.cr}</b>}
            </button>;
          })}
        </div>
      </>}
      <small>{personal ? msg('Выберите существо, чтобы изменить копию перед размещением.')
        : msg('Нажмите на имя для просмотра или перетащите существо на карту.')}</small>
    </div>
    {monster && <Card monster={monster} choose={choose} disabled={disabled} />}
  </section>;
}
