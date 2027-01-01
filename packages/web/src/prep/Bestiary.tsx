import { Button } from '@garizs/dnd-ui/Button';
import { SearchField, SelectField } from '@garizs/dnd-ui/Fields';
import { ToolButton } from '@garizs/dnd-ui/table/controls';
import { CreatureTile, CrFilter, TypeFilter } from '@garizs/dnd-ui/table/CreatureTiles';
import { Sign } from '@garizs/dnd-ui/table/Sign';
import { StatBlock } from '@garizs/dnd-ui/table/StatBlock';
import { useEffect, useMemo, useRef, useState } from 'react';
import { sizeNames, type MonsterDetails, type MonsterSummary } from '@vtt/shared/table/bestiary.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { catalog } from '../table/catalog.ts';
import { msg } from '../table/i18n.ts';
import { openPrep } from './address.ts';
import { bookCard } from './book-card.ts';
import { byDanger, everything, explain, shownOf, steps, types, type Filter } from './book-list.ts';
import { useMake } from './own-mobs.ts';
import { PrepTop, type PrepPart } from './PrepTop.tsx';


/** Kept while the program is open: the GM looks into the book between two turns and comes back. */
let kept = everything;
const cards = new Map<string, MonsterDetails>();

function Card({ id, name }: { id: string; name?: string }) {
  const [card, setCard] = useState(cards.get(id)), [error, setError] = useState(''), [attempt, again] = useState(0);
  useEffect(() => {
    if (card) return;
    let live = true;
    setError('');
    catalog.get(id).then(value => {
      cards.set(id, value);
      if (live) setCard(value);
    }, problem => { if (live) setError(explain(problem)); });
    return () => { live = false; };
  }, [id, attempt]);
  const view = useMemo(() => card && bookCard(card), [card]);
  if (view) return <StatBlock view={view} />;
  return <div className="prep-wait">{name && <h2>{name}</h2>}
    {error ? <><p role="alert">{error}</p><Button variant="secondary" onClick={() => again(n => n + 1)}>{msg('Повторить')}</Button></> : <p role="status">{msg('Открываем карточку…')}</p>}</div>;
}

/** Everybody of SRD 5.1. A creature is chosen by the address, so «Назад» and a reload keep it. */
export function Bestiary(part: PrepPart) {
  const { at } = part, [filter, setFilter] = useState(kept), [rows, setRows] = useState<MonsterSummary[]>(), [error, setError] = useState(''), [attempt, again] = useState(0);
  const { query, kind, size, top } = filter, search = useRef<HTMLInputElement>(null), shelf = useRef<HTMLDivElement>(null), card = useRef<HTMLElement>(null);
  const { busy, error: failed, make, calm } = useMake(), derive = (book: string) => void make({ book });
  const change = (part: Partial<Filter>) => {
    setFilter(kept = { ...filter, ...part });
    shelf.current?.scrollTo?.(0, 0);
  };
  useEffect(() => {
    let live = true;
    setError('');
    // The server knows the other names of a creature too. The former answer stays until the new one comes.
    const timer = setTimeout(() => catalog.list(query).then(found => { if (live) setRows(query ? found : found.toSorted(byDanger)); }, problem => { if (live) setError(explain(problem)); }), query ? 130 : 0);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, attempt]);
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
  const shown = useMemo(() => rows && shownOf(rows, filter), [rows, kind, size, top]), id = at.mob ?? shown?.[0]?.id, name = rows?.find(row => row.id === id)?.name;
  useEffect(() => { card.current?.scrollTo?.(0, 0); }, [id]);
  const pick = (mob: string) => { calm(); openPrep({ page: 'bestiary', mob }, true); };
  const narrowed = !!query || !!kind || !!size || top < everything.top;
  return <>
    <PrepTop {...part}>
      <SearchField className="prep-find" ref={search} aria-label={msg('Поиск существа')} placeholder={msg('Гоблин, dragon…')} value={query} data-testid={testId('prep-search')}
        onValueChange={query => change({ query })} onKeyDown={event => {
          // The first Escape empties the search, the next one leads to the table.
          if (event.key !== 'Escape' || !query) return;
          event.preventDefault();
          change({ query: '' });
        }} />
      <CrFilter steps={steps} value={top} onChange={top => change({ top })} data-part="cr" />
      <SelectField aria-label={msg('Размер')} value={size} onValueChange={size => change({ size })} data-part="size">
        <option value="">{msg('Любой размер')}</option>
        {Object.values(sizeNames).map(name => <option key={name}>{name}</option>)}
      </SelectField>
    </PrepTop>
    {failed && <p className="prep-gone" role="alert" data-part="make"><Sign id="alert" size={18} /><span>{failed}</span></p>}
    <div className="prep-book" data-open={at.mob ? '' : undefined}>
      <TypeFilter className="prep-types" types={types} value={kind} onChange={kind => change({ kind })} />
      <main className="prep-shelf" ref={shelf} aria-label={msg('Бестиарий')} aria-busy={!rows && !error}>
        {error ? <div className="prep-wait"><p role="alert">{error}</p><Button variant="secondary" onClick={() => again(n => n + 1)}>{msg('Повторить')}</Button></div>
          : !shown ? <p className="prep-wait" role="status">{msg('Открываем бестиарий…')}</p>
          : <>
            <p className="prep-count" role="status">{shown.length ? msg`Существ: ${shown.length}` : msg('Никого не нашлось')}
              {narrowed && <Button variant="secondary" data-part="reset" onClick={() => { change(everything); search.current?.focus(); }}>{msg('Сбросить')}</Button>}</p>
            <div className="prep-tiles">{shown.map(({ id: mob, name, cr, ac, hp, art }) =>
              <CreatureTile key={mob} mob={{ id: mob, name, cr, ac, hp, art, color: '#4b5768', own: false }} selected={mob === id} onSelect={() => pick(mob)} onOpen={() => derive(mob)} onCopy={() => derive(mob)} />)}</div>
          </>}
      </main>
      <aside className="prep-card" ref={card} aria-label={msg('Карточка')} data-testid={testId('prep-card')}>
        <ToolButton className="prep-list" sign="back" hint={msg('К списку')} onClick={() => openPrep({ page: 'bestiary' }, true)}>{msg('К списку')}</ToolButton>
        {id && <div className="prep-acts"><ToolButton data-testid={testId('prep-derive')} variant="primary" sign="wand" hint={msg('Создать своего моба на основе этого')} disabled={busy} onClick={() => derive(id)}>{msg('Создать на основе')}</ToolButton></div>}
        {id ? <Card key={id} id={id} name={name} /> : <p className="prep-wait"><Sign id="book" size={18} />{msg('Выберите существо')}</p>}
      </aside>
    </div>
  </>;
}
