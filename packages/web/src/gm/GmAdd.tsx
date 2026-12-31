import { Popover, Switch, ToolButton } from '@garizs/dnd-ui/table/controls';
import { MobPalette, type PaletteMob } from '@garizs/dnd-ui/table/MobPalette';
import { ExamineWindow, type StatBlockView } from '@garizs/dnd-ui/table/StatBlock';
import { useEffect, useRef, useState } from 'react';
import type { MobTemplate, MonsterDetails, MonsterSummary } from '@vtt/shared/table/bestiary.ts';
import { span } from '@vtt/shared/table/footprint.ts';
import { libraryClient, type LibraryItem, type LibrarySummary } from '@vtt/shared/table/library.ts';
import { colors, type View } from '@vtt/shared/table/protocol.ts';
import type { Pictures } from '../table/battle-model.ts';
import { catalog } from '../table/catalog.ts';
import { libraryFetch } from '../table/connection.ts';
import { msg } from '../table/i18n.ts';
import { ownCard } from '../prep/book-card.ts';
import { mobToken, type Taken } from './figures.ts';
import { cardOf } from './GmCard.tsx';
import { useScreenKeys } from './keys.ts';

type Own = Extract<LibrarySummary, { kind: 'mob' }>;
type OwnItem = Extract<LibraryItem, { kind: 'mob' }>;
type Rows = { own: Own[]; book: MonsterSummary[] };
type Card = { mob: MobTemplate; book?: MonsterDetails; own?: StatBlockView };
const library = libraryClient(libraryFetch), most = 40;
const why = (error: unknown) => error instanceof Error && !(error instanceof TypeError) ? error.message : msg('Проверьте связь со столом и попробуйте ещё раз.');

/** Reinforcements in the middle of a fight: take a creature, then press a cell. */
export function GmAdd({ view, images, disabled, taken, onTake }: { view: View; images: Pictures; disabled: boolean; taken?: Taken; onTake(taken?: Taken): void }) {
  const [open, setOpen] = useState(false), [query, setQuery] = useState(''), [hidden, hide] = useState(false);
  const [rows, setRows] = useState<Rows>(), [error, fail] = useState(''), [busy, setBusy] = useState<string>();
  const [card, showCard] = useState<Card>();
  const box = useRef<HTMLDivElement>(null), ready = !!rows;
  useEffect(() => {
    if (!open) return;
    let live = true;
    // What has been found stays on screen until the new answer comes.
    const timer = window.setTimeout(async () => {
      try {
        const [own, book] = await Promise.all([library.list({ kind: 'mob', q: query }), catalog.list(query)]);
        if (!live) return;
        setRows({ own: own.filter(row => row.kind === 'mob'), book });
        fail('');
      } catch (err) { if (live) fail(why(err)); }
    }, query ? 130 : 0);
    return () => { live = false; clearTimeout(timer); };
  }, [open, query]);
  useEffect(() => { if (open && ready) box.current?.querySelector('input')?.focus(); }, [open, ready]);
  function toggle() {
    if (taken) onTake(undefined);
    else setOpen(!open);
  }
  useScreenKeys(event => {
    if (event.code !== 'KeyB' || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || disabled) return;
    // Otherwise the letter lands in the field that takes the focus.
    event.preventDefault();
    toggle();
  });

  /** use marks the entry as a recent one, looking at it does not. */
  async function load<T>(id: string, own: (item: OwnItem) => T, book: (details: MonsterDetails) => T, use: boolean): Promise<T | undefined> {
    if (busy) return;
    setBusy(id);
    fail('');
    try {
      if (!rows?.own.some(row => row.id === id)) return book(await catalog.get(id));
      const item = await (use ? library.use(id) : library.get(id));
      return item.kind === 'mob' ? own(item) : undefined;
    } catch (err) { fail(why(err)); }
    finally { setBusy(undefined); }
  }
  async function take(id: string) {
    const found = await load<Taken>(id, mob => ({ mob, hidden, origin: { id: mob.id, version: mob.updatedAt } }), ({ mob }) => ({ mob, hidden }), true);
    if (!found) return;
    setOpen(false);
    onTake(found);
  }
  async function look(id: string) {
    // The card of one's own is made of the very record it fights by.
    if (rows?.own.some(row => row.id === id)) {
      try { const mob = await library.mob(id); showCard({ mob, own: ownCard(mob) }); } catch (err) { fail(why(err)); }
    } else showCard(await load<Card>(id, mob => ({ mob }), book => ({ mob: book.mob, book }), false));
  }

  const { own = [], book = [] } = rows ?? {};
  const mine = own.map(({ id, name, color, preview, art, cr = '—' }): PaletteMob =>
    ({ id, name, color, own: true, cr, ...(art && { art }), ...(preview && { image: preview }) }));
  const listed = book.slice(0, most).map(({ id, name, cr, art }): PaletteMob => ({ id, name, cr, color: colors[4], own: false, ...(art && { art }) }));
  const first = mine[0] ?? listed[0], figure = card && { ...mobToken({ mob: card.mob, hidden: false }), art: card.book?.summary.art };
  return <div className="gm-add">
    <ToolButton data-part="add-mob" sign="plus" hint={taken ? msg('Не ставить') : msg('Добавить моба')} hotkey="B" disabled={disabled} pressed={!!taken} expanded={open} onClick={toggle} />
    <Popover open={open} data-part="add-list" label={msg('Добавить моба')} onClose={() => setOpen(false)}>
      <div ref={box} className="gm-add-list" onKeyDownCapture={event => {
        if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement) || !first) return;
        event.preventDefault();
        void take(first.id);
      }}>
        <Switch data-part="add-hidden" on={hidden} onChange={hide}>{msg('Скрыт от игроков')}</Switch>
        {error && <p role="alert">{error}</p>}
        {rows ? <MobPalette query={query} onQuery={setQuery} brush={busy ?? null} onBrush={id => { if (id !== null) void take(id); }} onInfo={id => void look(id)}
          groups={[{ name: msg('Мои'), mobs: mine }, { name: msg('Бестиарий'), mobs: listed }]} more={Math.max(0, book.length - most)} placed={[]} onPlaced={() => {}} />
          : !error && <p role="status">{msg('Загружаем…')}</p>}
      </div>
    </Popover>
    {card && figure && <ExamineWindow open view={card.own ?? cardOf(view, figure, images, card.book)} span={span(figure)} onClose={() => showCard(undefined)} />}
  </div>;
}
