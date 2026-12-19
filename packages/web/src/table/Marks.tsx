import { msg } from './i18n.ts';
import { useEffect, useState } from 'react';
import { Check, DoorClosed, Eye, EyeOff, LogOut, MapPin, Package, StickyNote, Trash2, TriangleAlert } from 'lucide-react';
import { coord, defaultGrid, inBounds, sameCell, type Cell, type Grid, type View } from '../../../shared/src/table/protocol.ts';
import { markKinds, markLabelLimit, markNoteLimit, type MapMark, type PublicMark } from '../../../shared/src/table/marks.ts';
import { visibleCell } from '../../../shared/src/table/fog.ts';
import type { Send } from './connection.ts';


const kinds = {
  trap: { name: msg('Ловушка'), icon: TriangleAlert },
  cache: { name: msg('Тайник'), icon: Package },
  door: { name: msg('Дверь'), icon: DoorClosed },
  exit: { name: msg('Выход'), icon: LogOut },
  note: { name: msg('Заметка'), icon: StickyNote },
};
const fullMark = (mark: MapMark | PublicMark): mark is MapMark => 'kind' in mark;
type Draft = {
  revision: number; mapRevision: number; from: Cell | null; mark?: MapMark; removing?: boolean;
};
export type MarkPlacement = {
  from: Cell | null; mark?: MapMark; locked: boolean; pick: (at: Cell) => void;
};

export function useMarkTool(view: View, send: Send, disabled: boolean) {
  const [draft, edit] = useState<Draft>();
  const { markRevision: revision, mapRevision } = view;
  const blocked = revision == null || mapRevision == null || !!view.paused || !!view.pendingMove;
  const close = () => edit(undefined);
  useEffect(close, [view.locationId, view.activeId, view.curtain, blocked]);
  function open() {
    if (!blocked && !disabled) edit({ revision, mapRevision, from: null });
  }
  const controls = revision != null && <button type="button" className="mark-open" data-testid="mark-open"
    disabled={disabled || blocked} aria-pressed={!!draft} aria-keyshortcuts="M" aria-label={msg("Метки на карте")}
    title={draft ? msg('Выйти из меток · Esc') : msg('Метки на карте · M')} onClick={draft ? close : open}>
    <MapPin /><span>{msg('Метки')}</span>
  </button>;
  if (!draft || blocked) return { controls, open, close };

  const marks = view.marks?.filter(fullMark) ?? [];
  const { mark, from } = draft;
  const conflict = draft.revision !== revision || draft.mapRevision !== mapRevision;
  const locked = disabled || conflict;
  const update = (fields: Partial<MapMark>) => {
    if (mark && !locked) edit({ ...draft, removing: false, mark: { ...mark, ...fields } });
  };
  function pick({ x, y }: Cell) {
    if (locked || !draft) return;
    if (mark) return update({ x, y });
    const current = marks.find(m => sameCell(m, { x, y }));
    edit({ ...draft, from: current ? { x, y } : null, mark: current ??
      { x, y, kind: 'note', label: '', note: '', revealed: false } });
  }
  const placement: MarkPlacement = { from, mark: conflict ? undefined : mark, locked, pick };
  const occupied = mark && (!from || !sameCell(from, mark)) && marks.some(m => sameCell(m, mark));
  const unnamed = mark?.revealed && !mark.label.trim();
  const privateScene = view.activeId !== view.locationId || view.curtain;
  const save = (next: MapMark | null) => send({ type: 'mark', revision: draft.revision,
    mapRevision: draft.mapRevision, change: { from, mark: next } }, close);
  const panel = <aside className="panel mark-editor" data-testid="mark-editor">
    <header><h2>{!mark ? msg('Метки на карте') : from ? msg('Изменить метку') : msg('Новая метка')}</h2>
      <b>{mark ? coord(mark) : marks.length}</b></header>
    {conflict ? <>
      <small role="alert">{msg('Карта или метки изменились в другом окне. Выберите клетку заново.')}</small>
      <button disabled={disabled} onClick={open}>{msg('Начать заново')}</button>
    </> : !mark ? <>
      <p>{msg('Нажмите на свободную клетку или выберите метку для правки. На клавиатуре используйте стрелки и Enter.')}</p>
      <div className="mark-list">
        {marks.map(m => {
          const { name, icon: Icon } = kinds[m.kind];
          return <button key={coord(m)} disabled={disabled} onClick={() => pick(m)}>
            <Icon /><span>{m.label || name}</span><small>{coord(m)}</small>
            {m.revealed ? <Eye aria-label={msg("Название открыто")} /> : <EyeOff aria-label={msg("Только мастер")} />}
          </button>;
        })}
      </div>
      <button onClick={close}>{msg('Закрыть')}</button>
    </> : <>
      <small role="status">{occupied ? msg('Клетка занята другой меткой. Выберите свободную.')
        : msg('Для переноса выберите другую клетку на карте.')}</small>
      <div className="mark-kinds" role="group" aria-label={msg("Вид метки для мастера")}>
        {markKinds.map(kind => {
          const { name, icon: Icon } = kinds[kind];
          return <button key={kind} data-testid={'mark-kind-' + kind} aria-pressed={mark.kind === kind}
            disabled={locked} onClick={() => update({ kind })}><Icon />{name}</button>;
        })}
      </div>
      <label>{msg('Название для стола')}
        <input data-testid="mark-label" value={mark.label} disabled={locked} maxLength={markLabelLimit}
          placeholder={msg("Например, каменная арка")} aria-invalid={!!unnamed} onChange={e => update({ label: e.target.value })} />
      </label>
      <label>{msg('Заметка только для мастера')}
        <textarea data-testid="mark-note" value={mark.note} disabled={locked} maxLength={markNoteLimit}
          rows={3} onChange={e => update({ note: e.target.value })} />
      </label>
      <label className="check"><input type="checkbox" data-testid="mark-revealed" checked={mark.revealed}
        disabled={locked} onChange={e => update({ revealed: e.target.checked })} />{msg('Показать название игрокам и на ТВ')}</label>
      <small className="mark-info" role="status">{mark.revealed ? <Eye /> : <EyeOff />}
        {!mark.revealed ? msg('Метка видна только вам.') : unnamed ? msg('Введите название для показа.')
          : !visibleCell(view.fog, view.grid ?? defaultGrid, mark) ? msg('Название появится, когда вы откроете клетку.')
          : privateScene ? msg('Название появится при показе карты.') : msg('Группа увидит только название и клетку.')}
      </small>
      {from && (draft.removing ? <div className="actions">
        <button className="danger" data-testid="mark-confirm-delete" disabled={locked} onClick={() => save(null)}>
          {msg('Удалить из ')}{coord(from)}?</button>
        <button onClick={() => edit({ ...draft, removing: false })}>{msg('Оставить')}</button>
      </div> : <button className="plain danger" data-testid="mark-delete" disabled={locked}
        onClick={() => edit({ ...draft, removing: true })}><Trash2 />{msg('Удалить метку')}</button>)}
      <div className="actions mark-submit">
        <button disabled={disabled} data-testid="mark-cancel" onClick={close}>{msg('Отмена')}</button>
        <button className="primary" data-testid="mark-apply" disabled={locked || occupied || unnamed || draft.removing}
          onClick={() => save(mark)}><Check />{msg('Сохранить')}</button>
      </div>
    </>}
  </aside>;
  return { controls, panel, placement, open, close };
}

const position = ({ x, y }: Cell, { cols, rows }: Grid) => ({ left: x * 100 / cols + '%', top: y * 100 / rows + '%' });

function AimMark({ grid, placement }: { grid: Grid; placement: MarkPlacement }) {
  const [at, setAt] = useState<Cell>(placement.mark ?? { x: 0, y: 0 });
  const { pick, locked, mark } = placement;
  useEffect(() => { if (mark) setAt({ x: mark.x, y: mark.y }); }, [mark?.x, mark?.y]);
  return <button type="button" className="mark-aim" data-testid="mark-aim" autoFocus disabled={locked}
    aria-label={msg('Выбрать клетку ') + coord(at) + msg(' для метки')} onKeyDown={event => {
      const { key } = event;
      if (!key.startsWith('Arrow')) return;
      event.preventDefault();
      const x = at.x + (key === 'ArrowLeft' ? -1 : key === 'ArrowRight' ? 1 : 0);
      const y = at.y + (key === 'ArrowUp' ? -1 : key === 'ArrowDown' ? 1 : 0);
      if (inBounds({ x, y }, grid)) setAt({ x, y });
    }} onClick={event => {
      if (!event.detail) return pick(at);
      const box = event.currentTarget.getBoundingClientRect();
      const x = Math.floor((event.clientX - box.left) * grid.cols / box.width);
      const y = Math.floor((event.clientY - box.top) * grid.rows / box.height);
      if (inBounds({ x, y }, grid)) pick({ x, y });
    }}>
    <span style={position(at, grid)}>{coord(at)}</span>
  </button>;
}

/** Outside the GM's edit mode the entire layer is transparent to token gestures. */
export function MarksLayer({ view, placement }: { view: View; placement?: MarkPlacement }) {
  if (!view.marks?.length && !placement) return null;
  const grid = view.grid ?? defaultGrid;
  const draft = placement?.mark;
  const marks = view.marks?.filter(m => (!draft || !placement.from || !sameCell(m, placement.from))
    && (view.markRevision != null ? inBounds(m, grid) : visibleCell(view.fog, grid, m) && !fullMark(m))) ?? [];
  if (draft) marks.push(draft);
  return <>
    {marks.map(m => {
      const privateMark = fullMark(m) && !m.revealed;
      const Icon = fullMark(m) ? kinds[m.kind].icon : MapPin;
      const classes = ['map-mark', privateMark && 'secret', m === draft && 'draft', m.y === 0 && 'top-row',
        view.tokens.some(t => sameCell(m, t)) && 'occupied'].filter(Boolean).join(' ');
      return <div className={classes} key={m === draft ? 'draft' : coord(m)} style={position(m, grid)}
        data-testid={'mark-' + coord(m)} role="img" aria-label={(m.label || (fullMark(m) ? kinds[m.kind].name : msg('Метка'))) + ' · ' + coord(m)}>
        <Icon />
        {m.label && <span style={{ left: m.x === 0 ? 0 : undefined, right: m.x === grid.cols - 1 ? 0 : undefined }}>{m.label}</span>}
      </div>;
    })}
    {placement && <AimMark grid={grid} placement={placement} />}
  </>;
}
