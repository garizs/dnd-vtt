import { Button } from '@garizs/dnd-ui/Button';
import { SearchField } from '@garizs/dnd-ui/Fields';
import { ToolButton } from '@garizs/dnd-ui/table/controls';
import { CreatureTile, CrFilter, TypeFilter } from '@garizs/dnd-ui/table/CreatureTiles';
import { Sign } from '@garizs/dnd-ui/table/Sign';
import { StatBlock } from '@garizs/dnd-ui/table/StatBlock';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { OwnMobItem } from '@vtt/shared/table/library.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { catalog } from '../table/catalog.ts';
import { msg } from '../table/i18n.ts';
import { openPrep } from './address.ts';
import { ownCard } from './book-card.ts';
import { explain, steps, types } from './book-list.ts';
import { mobLibrary, mobSaves } from './mob-saves.ts';
import { keepPage } from './mob-file.ts';
import { nowhere, placesOf, standsIn, usedScenes, type Place } from './places.ts';
import { ownOf, useMake, useMobFile, useMobSaves, useOwnMobs, type OwnRow } from './own-mobs.ts';
import { useBoards } from './pictures.ts';
import { PrepTop, type PrepPart } from './PrepTop.tsx';
import type { PrepQueue } from './queue.ts';
import { Renew } from './RenewMob.tsx';
import { scenesOf } from './scene-list.ts';
import { Trial, TryButton } from './Trial.tsx';

const everyone = { query: '', kind: null as string | null, top: steps.length - 1, /** Where it stands: a scene, nowhere, or anywhere. */ place: null as string | null };
/** Kept while the program is open: the GM comes back from the editor to the same place. */
let kept = everyone, chosen: string | undefined, /** The GM comes back to this mob: a filter must not hide it. */ returning = false;
const cards = new Map<string, OwnMobItem>();
/** The editor has it open: the list comes back to it, a new one too. */
export const point = (id: string) => { chosen = id; returning = true; };

/** The figures on the maps stay. The GM is told of them before the mob goes away. */
function Delete({ mob, count, onClose, onGone }: { mob: OwnRow; /** In how many scenes it stands. null: nobody could tell. */ count?: number | null; onClose(): void; onGone(): void }) {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  async function remove() {
    setBusy(true);
    setError('');
    try {
      // The number of the version may have grown since the list was read, and the GM has already decided.
      await mobLibrary.remove(await mobLibrary.mob(mob.id));
      mobSaves.forget(mob.id);
      mobSaves.touch(mob.id);
      onGone();
    } catch (problem) {
      setError(explain(problem));
      setBusy(false);
      mobSaves.touch();
    }
  }
  return <div className="prep-sure" role="alert" data-testid={testId('prep-mob-sure')}>
    <Sign id="alert" size={19} />
    <span>{error || (count === undefined ? msg('Смотрим, где он стоит…') : count === null ? msg('Не удалось узнать, в каких сценах он стоит. Фигуры на картах останутся.')
      : count ? msg`Стоит в сценах: ${count}. Фигуры там останутся.` : msg('В сценах этой кампании не стоит.'))}</span>
    <Button variant="danger" data-part="delete" disabled={busy || count === undefined} onClick={() => void remove()}>{msg('Удалить')}</Button>
    <Button variant="secondary" data-part="keep" onClick={onClose}>{msg('Оставить')}</Button>
  </div>;
}

function Card({ row }: { row: OwnRow }) {
  const { id, name, updatedAt } = row, line = mobSaves.line(id), [mob, setMob] = useState(cards.get(id)), [error, setError] = useState(''), [attempt, again] = useState(0);
  useEffect(() => {
    if (cards.get(id)?.updatedAt === updatedAt) return;
    let live = true;
    setError('');
    mobLibrary.mob(id).then(value => {
      cards.set(id, value);
      if (live) setMob(value);
    }, problem => { if (live) setError(explain(problem)); });
    return () => { live = false; };
  }, [id, updatedAt, attempt]);
  // What was typed in the editor a moment ago is on the card already.
  const now = line && line.base.updatedAt >= (mob?.updatedAt ?? 0) ? line.mob : mob, view = useMemo(() => now && ownCard(now), [now]);
  if (view) return <StatBlock view={view} />;
  return <div className="prep-wait"><h2>{name}</h2>
    {error ? <><p role="alert">{error}</p><Button variant="secondary" onClick={() => again(n => n + 1)}>{msg('Повторить')}</Button></> : <p role="status">{msg('Открываем карточку…')}</p>}</div>;
}

/** The mobs the GM has made. The templates of the book are on a page of their own. */
export function MobsPage({ queue, ...part }: PrepPart & { queue: PrepQueue }) {
  const { view } = part, saves = useMobSaves();
  const { rows, error, again } = useOwnMobs(), { busy, error: failed, make, calm } = useMake(), file = useMobFile(), picker = useRef<HTMLInputElement>(null);
  const [filter, setFilter] = useState(kept), [picked, setPicked] = useState(chosen), [open, setOpen] = useState(false), [asked, ask] = useState<string>(), [tried, tryOut] = useState<{ id: string; name: string }>();
  const search = useRef<HTMLInputElement>(null), shelf = useRef<HTMLDivElement>(null), side = useRef<HTMLElement>(null);
  const change = (part: Partial<typeof filter>) => {
    returning = false;
    setFilter(kept = { ...filter, ...part });
    shelf.current?.scrollTo?.(0, 0);
  };
  useEffect(() => {
    function key(event: KeyboardEvent) {
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey || event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return;
      event.preventDefault();
      search.current?.focus();
    }
    const node = shelf.current?.closest('dialog');
    node?.addEventListener('keydown', key);
    return () => node?.removeEventListener('keydown', key);
  }, []);
  // A mob that has been changed has given its numbers to the scenes, and has not to the fights.
  const { boards, error: unread, again: readAgain } = useBoards(view, !queue.size, true, saves.saved());
  const places = useMemo(() => boards && new Map((rows ?? []).map(({ id }): [string, Place[]] => [id, placesOf(scenesOf(view), boards, id)])), [rows, boards, view]);
  const used = useMemo(() => boards && rows && usedScenes(view, boards).filter(({ id }) => rows.some(row => places!.get(row.id)!.some(place => place.id === id))), [rows, boards, places, view]);
  // The scene could have been removed since it was chosen.
  const place = filter.place === null || filter.place === nowhere || !used || used.some(({ id }) => id === filter.place) ? filter.place : null;
  const { query, kind, top } = filter, [book, setBook] = useState<ReadonlySet<string>>();
  useEffect(() => {
    setBook(undefined);
    if (!query.trim()) return;
    let live = true;
    // Without the book the names of the mobs themselves are still searched.
    const timer = setTimeout(() => catalog.list(query).then(found => { if (live) setBook(new Set(found.map(({ name }) => name))); }, () => { if (live) setBook(new Set()); }), 130);
    return () => { live = false; clearTimeout(timer); };
  }, [query]);
  const shown = useMemo(() => rows && ownOf(rows, filter, book).filter(({ id }) => standsIn(places?.get(id), place)), [rows, filter, book, places, place]), narrowed = !!query || !!kind || place !== null || top < steps.length - 1;
  const here = types.filter(({ id }) => rows?.some(row => row.family === id)), mob = shown?.find(row => row.id === picked) ?? shown?.[0], stands = mob && places?.get(mob.id);
  useEffect(() => { side.current?.scrollTo?.(0, 0); }, [mob?.id]);
  const found = !!picked && !!shown?.some(({ id }) => id === picked);
  useEffect(() => { if (found) shelf.current?.querySelector('[data-selected]')?.scrollIntoView?.({ block: 'nearest' }); }, [found]);
  // What the filter means is known when the scenes and the names of the book have come.
  const settled = (place === null || !!places || unread) && (!query.trim() || !!book), known = !!rows?.some(({ id }) => id === picked);
  useEffect(() => {
    // Until the GM does something here: the new name of the mob comes with the next list.
    if (returning && settled && known && !found) change(everyone);
  }, [settled, known, found]);
  const pick = (id: string) => { returning = false; setPicked(chosen = id); setOpen(true); ask(undefined); calm(); file.calm(); };
  // The first of the file is the one on the card.
  const load = (from?: File) => { if (from) void file.take(from, id => { setPicked(chosen = id); change(everyone); }); };
  const edit = (id: string) => openPrep({ page: 'mobs', mob: id });
  const copy = (id: string) => void make({ own: id });
  return <>
    <PrepTop {...part}>
      <SearchField className="prep-find" ref={search} aria-label={msg('Поиск моба')} placeholder={msg('Среди моих')} value={query} data-testid={testId('prep-search')}
        onValueChange={query => change({ query })} onKeyDown={event => {
          if (event.key !== 'Escape' || !query) return;
          event.preventDefault();
          change({ query: '' });
        }} />
      <CrFilter steps={steps} value={top} onChange={top => change({ top })} data-part="cr" />
      <ToolButton className="prep-new" data-testid={testId('prep-new-mob')} variant="primary" sign="plus" hint={msg('Новый моб с нуля')} disabled={busy} onClick={() => void make({ blank: true })}>{msg('С нуля')}</ToolButton>
      <ToolButton data-part="load" sign="download" hint={msg('Взять мобов из файла')} disabled={!!file.busy} onClick={() => picker.current?.click()}>{msg('Из файла')}</ToolButton>
      <input ref={picker} type="file" hidden accept=".json,application/json" aria-label={msg('Файл с мобами')} data-testid={testId('prep-mob-file')} onChange={event => {
        const field = event.currentTarget;
        load(field.files?.[0]);
        // The same file can be chosen once more.
        field.value = '';
      }} />
    </PrepTop>
    {failed && <p className="prep-gone" role="alert" data-part="make"><Sign id="alert" size={18} /><span>{failed}</span></p>}
    {file.error && <p className="prep-gone" role="alert" data-part="file"><Sign id="alert" size={18} /><span>{file.error}</span></p>}
    {(file.busy || file.done) && <p className="prep-count" role="status" data-part="file-done">{file.busy === 'in' ? msg('Загружаем мобов…') : file.busy ? msg('Собираем файл…') : file.done}</p>}
    <div className="prep-book" data-open={open && mob ? '' : undefined} onDragOver={keepPage} onDrop={event => { keepPage(event); load(event.dataTransfer.files[0]); }}>
      <TypeFilter className="prep-types" types={here} value={kind} onChange={kind => change({ kind })} />
      <main className="prep-shelf" ref={shelf} aria-label={msg('Мои мобы')} aria-busy={!rows && !error}>
        {error && <div className="prep-wait"><p role="alert">{error}</p><Button variant="secondary" onClick={again}>{msg('Повторить')}</Button></div>}
        {!!used?.length && <div className="prep-places" role="group" aria-label={msg('В какой сцене')} data-testid={testId('prep-places')}>
          <Button pressed={place === null} data-part="all" onClick={() => change({ place: null })}>{msg('Все')}</Button>
          {used.map(({ id, name }) => <Button key={id} data-id={id} data-hint={name} pressed={place === id} onClick={() => change({ place: place === id ? null : id })}><Sign id="map" size={16} /><span>{name}</span></Button>)}
          <Button pressed={place === nowhere} data-part="nowhere" onClick={() => change({ place: place === nowhere ? null : nowhere })}>{msg('Не расставлены')}</Button>
        </div>}
        {!shown ? !error && <p className="prep-wait" role="status">{msg('Открываем моих мобов…')}</p>
          : !rows!.length ? <div className="prep-none"><p>{msg('Своих мобов пока нет')}</p>
            <ToolButton variant="primary" sign="wand" hint={msg('Взять из бестиария')} data-part="book" onClick={() => openPrep({ page: 'bestiary' })}>{msg('Взять из бестиария')}</ToolButton></div>
          : <>
            <p className="prep-count" role="status">{shown.length ? msg`Мобов: ${shown.length}` : msg('Никого не нашлось')}
              {narrowed && <Button variant="secondary" data-part="reset" onClick={() => { change(everyone); search.current?.focus(); }}>{msg('Сбросить')}</Button>}
              {!!shown.length && <ToolButton data-part="save-all" sign="upload" hint={narrowed ? msg('Сохранить найденных мобов в один файл') : msg('Сохранить всех мобов в один файл')} disabled={!!file.busy}
                onClick={() => void file.save(shown.map(({ id }) => id))}>{narrowed ? msg('Найденных в файл') : msg('Всех в файл')}</ToolButton>}</p>
            <div className="prep-tiles">{shown.map(({ id, name, color, cr = '—', ac, hp, art, preview, from }) =>
              <CreatureTile key={id} mob={{ id, name, color, cr, ac: ac ?? 0, hp: hp ?? 0, own: true, places: places?.get(id), ...(from && { from }), ...(art && { art }), ...(preview && { image: preview }) }} selected={id === mob?.id}
                data-testid={testId('prep-mob')} onSelect={() => pick(id)} onOpen={() => edit(id)} onCopy={() => copy(id)} />)}</div>
          </>}
      </main>
      <aside className="prep-card" ref={side} aria-label={msg('Карточка')} data-testid={testId('prep-card')}>
        <ToolButton className="prep-list" sign="back" hint={msg('К списку')} onClick={() => setOpen(false)}>{msg('К списку')}</ToolButton>
        {mob ? <>
          <div className="prep-acts">
            <ToolButton data-part="edit" variant="primary" sign="edit" hint={msg('Изменить моба')} onClick={() => edit(mob.id)}>{msg('Изменить')}</ToolButton>
            <ToolButton data-part="copy" variant="secondary" sign="copy" hint={msg('Дублировать моба')} disabled={busy} onClick={() => copy(mob.id)}>{msg('Дублировать')}</ToolButton>
            <TryButton variant="secondary" disabled={part.disabled} onClick={() => tryOut({ id: mob.id, name: mob.name })} />
            <ToolButton data-part="save" variant="secondary" sign="upload" hint={msg('Сохранить моба в файл')} disabled={!!file.busy} onClick={() => void file.save([mob.id])}>{msg('В файл')}</ToolButton>
            <ToolButton data-part="delete" sign="trash" hint={msg('Удалить')} label={msg`Удалить. ${mob.name}`} expanded={asked === mob.id} onClick={() => ask(asked === mob.id ? undefined : mob.id)} />
          </div>
          {asked === mob.id && <Delete key={'delete ' + mob.id} mob={mob} count={stands?.length ?? (unread ? null : undefined)} onClose={() => ask(undefined)} onGone={() => { ask(undefined); setOpen(false); cards.delete(mob.id); }} />}
          {mob.from && <p className="prep-from"><Sign id="copy" size={15} />{msg`Создан на основе: ${mob.from}`}</p>}
          {stands ? <Renew key={'places ' + mob.id} view={view} queue={queue} disabled={part.disabled} mob={mob} places={stands} />
            : unread ? <div className="prep-wait"><p role="alert">{msg('Не удалось узнать, в каких сценах он стоит.')}</p><Button variant="secondary" onClick={readAgain}>{msg('Повторить')}</Button></div>
            : <p className="prep-wait" role="status">{msg('Смотрим, где он стоит…')}</p>}
          <Card key={mob.id} row={mob} />
        </> : <p className="prep-wait"><Sign id="paw" size={18} />{rows?.length ? msg('Выберите моба') : msg('Здесь будет карточка вашего моба')}</p>}
      </aside>
    </div>
    {tried && <Trial {...tried} onClose={() => tryOut(undefined)} />}
  </>;
}
