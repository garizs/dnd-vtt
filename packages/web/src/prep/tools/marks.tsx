import { CellMarks } from '@garizs/dnd-ui/Field';
import { Part, SidePanel, Tip } from '@garizs/dnd-ui/table/EditorPanels';
import { Pick, Switch, ToolButton } from '@garizs/dnd-ui/table/controls';
import { Sign } from '@garizs/dnd-ui/table/Sign';
import { useEffect, useState } from 'react';
import { visibleCell } from '@vtt/shared/table/fog.ts';
import { markKinds, markLabelLimit, markNoteLimit, type MapMark } from '@vtt/shared/table/marks.ts';
import { coord, defaultGrid, sameCell, type Cell } from '@vtt/shared/table/protocol.ts';
import { msg } from '../../table/i18n.ts';
import { marksOf, markStep } from '../ground-edits.ts';
import type { PrepTool, ToolPart } from './tool.ts';
import { Typed } from './Typed.tsx';

const names: Record<MapMark['kind'], string> = { trap: msg('Ловушка'), cache: msg('Тайник'), door: msg('Дверь'), exit: msg('Выход'), note: msg('Заметка') };

/** What the GM keeps in mind about a place on the map: a trap, a cache, a way out. The players read only the name of a mark that has been shown to them. */
export function useMarks({ scene, view, queue, closed, on, say }: ToolPart): PrepTool {
  const [kind, setKind] = useState<MapMark['kind']>('note'), [picked, pick] = useState<Cell>(), [pull, lead] = useState<Cell>(), [hint, aim] = useState<Cell>();
  const marks = marksOf(view), at = (cell: Cell) => marks.find(mark => sameCell(mark, cell)), chosen = picked && at(picked);
  function stop() {
    const something = !!pull || !!chosen;
    lead(undefined);
    pick(undefined);
    return something;
  }
  useEffect(() => { stop(); aim(undefined); }, [on, view.locationId, view.mapRevision]);
  function save(from: MapMark | null, mark: MapMark | null) {
    if (closed) return say(closed);
    queue.push(markStep(scene, from, mark));
    pick(mark ? { x: mark.x, y: mark.y } : undefined);
  }
  const press = (cell: Cell) => at(cell) ? pick(cell) : save(null, { x: cell.x, y: cell.y, kind, label: '', note: '', revealed: false });
  const change = (next: Partial<MapMark>) => { if (chosen) save(chosen, { ...chosen, ...next }); };
  const unseen = chosen && !visibleCell(view.fog, view.grid ?? defaultGrid, chosen);
  return {
    buttons: [{ id: 'marks', sign: 'mark', name: msg('Метки'), hotkey: 'K' }], at: 'marks',
    over: <>{chosen && <CellMarks cells={[chosen]} look="call" />}{(pull ?? hint) && <CellMarks cells={[pull ?? hint!]} look={pull && at(pull) ? 'hazard' : 'move'} />}</>,
    panel: <SidePanel className="prep-side" data-part="marks" title={msg('Метки')}>
      <div className="prep-picks" role="group" aria-label={msg('Вид метки')}>{markKinds.map(id => <Pick key={id} data-id={id} on={(chosen?.kind ?? kind) === id} hint={names[id]} onClick={() => { setKind(id); change({ kind: id }); }}>{names[id]}</Pick>)}</div>
      {chosen ? <Part key={chosen.x + ',' + chosen.y} title={msg`${names[chosen.kind]}, ${coord(chosen)}`} data-part="mark">
        <Typed data-part="label" label={msg('Название')} value={chosen.label} max={markLabelLimit} placeholder={msg('Например, каменная арка')} onSave={label => change({ label, ...(!label && { revealed: false }) })} />
        <Typed data-part="note" area label={msg('Заметка себе')} value={chosen.note} max={markNoteLimit} onSave={note => change({ note })} />
        <Switch data-part="revealed" on={chosen.revealed} onChange={revealed => !revealed || chosen.label ? change({ revealed }) : say(msg('Сначала назовите метку: игроки увидят только название.'))}>{msg('Показать название игрокам')}</Switch>
        <Tip>{!chosen.revealed ? msg('Метку видите только вы.') : unseen ? msg('Название появится, когда вы откроете эту клетку в тумане.') : msg('Игроки увидят название и клетку. Вид и заметку не увидят.')}</Tip>
        <ToolButton data-part="remove" variant="danger" sign="trash" hint={msg('Убрать метку')} hotkey="Del" onClick={() => save(chosen, null)}>{msg('Убрать')}</ToolButton>
      </Part> : <Tip>{msg('Нажмите клетку, чтобы поставить метку. Готовую можно нажать и перетащить.')}</Tip>}
      {marks.length > 0 && <Part title={msg`Меток: ${marks.length}`} data-part="list">
        {marks.map(mark => <ToolButton key={mark.x + ',' + mark.y} className="prep-mark" pressed={mark === chosen} hint={mark.note || names[mark.kind]} onClick={() => pick({ x: mark.x, y: mark.y })}>
          <b>{coord(mark)}</b><span>{mark.label || names[mark.kind]}</span><Sign id={mark.revealed ? 'eye' : 'eye-off'} size={16} /></ToolButton>)}
      </Part>}
    </SidePanel>,
    point: p => press(p.cell),
    drag(from, to, end) {
      const mark = at(from.cell);
      if (!mark) { if (end && to !== from) press(to.cell); return; }
      lead(end || to === from ? undefined : to.cell);
      if (!end || to === from || sameCell(from.cell, to.cell)) return;
      if (at(to.cell)) say(msg('В этой клетке уже есть метка.'));
      else save(mark, { ...mark, x: to.cell.x, y: to.cell.y });
    },
    hover: p => aim(now => p && now && sameCell(now, p.cell) ? now : p?.cell),
    stop,
    key(key) {
      if (key !== 'Delete' || !chosen) return false;
      save(chosen, null);
      return true;
    },
  };
}
