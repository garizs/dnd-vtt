import { Stepper, Switch } from '@garizs/dnd-ui/table/controls';
import { SidePanel } from '@garizs/dnd-ui/table/EditorPanels';
import { MobPalette, type PaletteMob } from '@garizs/dnd-ui/table/MobPalette';
import type { FaceView } from '@garizs/dnd-ui/table/model';
import { ExamineWindow, type StatBlockView } from '@garizs/dnd-ui/table/StatBlock';
import { Button } from '@garizs/dnd-ui/Button';
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import type { MonsterSummary } from '@vtt/shared/table/bestiary.ts';
import { span } from '@vtt/shared/table/footprint.ts';
import { libraryClient, type LibrarySummary } from '@vtt/shared/table/library.ts';
import { colors, maxGroup, type View } from '@vtt/shared/table/protocol.ts';
import type { Pictures } from '../table/battle-model.ts';
import { catalog } from '../table/catalog.ts';
import { libraryFetch } from '../table/connection.ts';
import { msg } from '../table/i18n.ts';
import { bookCard, ownCard } from './book-card.ts';
import { byDanger } from './book-list.ts';
import { brushToken, type Brush } from './scene-edits.ts';

type Own = Extract<LibrarySummary, { kind: 'mob' }>;
type Rows = { own: Own[]; book: MonsterSummary[] };
const library = libraryClient(libraryFetch), most = 40;
const why = (error: unknown) => error instanceof Error && !(error instanceof TypeError) ? error.message : msg('Проверьте связь со столом и попробуйте ещё раз.');
/** What the GM has looked for stays while the program is open: the editor is left for the bestiary and back. */
let kept = '';

/** How the next ones are put. */
export type Manner = { hidden: boolean; count: number; unknown: boolean };
/** Whom to put on the map: the GM's own first, then the book. picked: the one in the hand. */
export function Palette({ view, images, picked, manner, placed, onManner, onPick, onGrab, onPlaced, children }: {
  view: View; images: Pictures; picked?: string; manner: Manner; placed: readonly (FaceView & { count: number })[];
  onManner(manner: Manner): void; onPick(id: string | undefined, brush?: Brush): void; onGrab(brush: Promise<Brush | undefined>, event: PointerEvent): void; onPlaced(kind: string): void; /** Over the list: when those who are put now will come. */ children?: ReactNode;
}) {
  const { hidden, count, unknown } = manner;
  const [query, setQuery] = useState(kept), [rows, setRows] = useState<Rows>(), [error, fail] = useState(''), [attempt, again] = useState(0);
  const [card, showCard] = useState<{ view: StatBlockView; span: number }>(), latest = useRef(picked);
  latest.current = picked;
  useEffect(() => {
    let live = true;
    // What has been found stays on screen until the new answer comes.
    const timer = setTimeout(async () => {
      try {
        const [own, book] = await Promise.all([library.list({ kind: 'mob', q: query }), catalog.list(query)]);
        if (!live) return;
        setRows({ own: own.filter(row => row.kind === 'mob'), book: query ? book : book.toSorted(byDanger) });
        fail('');
      } catch (problem) { if (live) fail(why(problem)); }
    }, query ? 130 : 0);
    return () => { live = false; clearTimeout(timer); };
  }, [query, attempt]);
  const isOwn = (id: string) => !!rows?.own.some(row => row.id === id);
  async function load(id: string): Promise<Brush | undefined> {
    try {
      if (!isOwn(id)) {
        const { mob, summary } = await catalog.get(id);
        return { mob, hidden, cr: summary.cr, ...(summary.art && { art: summary.art }) };
      }
      // Marks it as a recent one.
      const item = await library.use(id);
      if (item.kind === 'mob') return { mob: item, hidden, cr: rows?.own.find(row => row.id === id)?.cr, ...(item.art && { art: item.art }), origin: { id: item.id, version: item.updatedAt } };
    } catch (problem) { fail(why(problem)); }
  }
  async function take(id: string | null) {
    if (id === null) return onPick(undefined);
    fail('');
    onPick(id);
    const brush = await load(id);
    // Another one may have been taken meanwhile.
    if (latest.current === id) onPick(brush && id, brush);
  }
  async function look(id: string) {
    fail('');
    try {
      if (!isOwn(id)) {
        const book = await catalog.get(id);
        return showCard({ view: bookCard(book), span: span(brushToken({ mob: book.mob, hidden: false })) });
      }
      const mob = await library.mob(id);
      showCard({ view: ownCard(mob), span: span(brushToken({ mob, hidden: false })) });
    } catch (problem) { fail(why(problem)); }
  }
  const { own = [], book = [] } = rows ?? {};
  const mine = own.map(({ id, name, color, preview, art, cr = '—' }): PaletteMob =>
    ({ id, name, color, own: true, cr, ...(art && { art }), ...(preview && { image: preview }) }));
  const listed = book.slice(0, most).map(({ id, name, cr, art }): PaletteMob => ({ id, name, cr, color: colors[4], own: false, ...(art && { art }) }));
  return <SidePanel className="prep-side" title={msg('Мобы')} data-part="mobs">
    {children}
    <Switch data-part="add-hidden" on={hidden} onChange={hidden => onManner({ ...manner, hidden })}>{msg('Ставить скрытыми')}</Switch>
    <Switch data-part="add-unknown" on={unknown} onChange={unknown => onManner({ ...manner, unknown })}>{msg('Неопознанными: «???»')}</Switch>
    <div className="tb-side-line"><span>{msg('Ставить за раз')}</span><Stepper data-part="add-count" label={msg('Сколько поставить за раз')} value={count} min={1} max={maxGroup} onChange={count => onManner({ ...manner, count })} /></div>
    {error && <div className="prep-wait"><p role="alert">{error}</p>{!rows && <Button variant="secondary" onClick={() => again(n => n + 1)}>{msg('Повторить')}</Button>}</div>}
    {rows ? <MobPalette query={query} onQuery={text => setQuery(kept = text)} brush={picked ?? null} onBrush={id => void take(id)} onGrab={(id, event) => onGrab(load(id), event)} onInfo={id => void look(id)}
      groups={[{ name: msg('Мои'), mobs: mine }, { name: msg('Бестиарий'), mobs: listed }]} more={Math.max(0, book.length - most)} placed={placed} onPlaced={onPlaced} />
      : !error && <p role="status">{msg('Загружаем…')}</p>}
    {card && <ExamineWindow open view={card.view} span={card.span} onClose={() => showCard(undefined)} />}
  </SidePanel>;
}
