import { msg } from './i18n.ts';
import { DoorClosed, LogOut, MapPin, Package, StickyNote, TriangleAlert } from 'lucide-react';
import { coord, defaultGrid, inBounds, sameCell, type Cell, type Grid, type View } from '../../../shared/src/table/protocol.ts';
import type { MapMark, PublicMark } from '../../../shared/src/table/marks.ts';
import { visibleCell } from '../../../shared/src/table/fog.ts';
import { testId } from '../../../shared/src/table/test-ids.ts';


const kinds = {
  trap: { name: msg('Ловушка'), icon: TriangleAlert },
  cache: { name: msg('Тайник'), icon: Package },
  door: { name: msg('Дверь'), icon: DoorClosed },
  exit: { name: msg('Выход'), icon: LogOut },
  note: { name: msg('Заметка'), icon: StickyNote },
};
const fullMark = (mark: MapMark | PublicMark): mark is MapMark => 'kind' in mark;
const position = ({ x, y }: Cell, { cols, rows }: Grid) => ({ left: x * 100 / cols + '%', top: y * 100 / rows + '%' });

/** The whole layer is transparent to the gestures of figures. */
export function MarksLayer({ view }: { view: View }) {
  const grid = view.grid ?? defaultGrid;
  const marks = view.marks?.filter(m => view.markRevision != null ? inBounds(m, grid) : visibleCell(view.fog, grid, m) && !fullMark(m));
  return marks?.map(m => {
    const Icon = fullMark(m) ? kinds[m.kind].icon : MapPin;
    const classes = ['map-mark', fullMark(m) && !m.revealed && 'secret', m.y === 0 && 'top-row',
      view.tokens.some(t => !t.away && sameCell(m, t)) && 'occupied'].filter(Boolean).join(' ');
    return <div className={classes} key={coord(m)} style={position(m, grid)}
      data-testid={testId(`mark-${coord(m)}`)} data-mark={coord(m)} role="img" aria-label={(m.label || (fullMark(m) ? kinds[m.kind].name : msg('Метка'))) + ' · ' + coord(m)}>
      <Icon />
      {m.label && <span style={{ left: m.x === 0 ? 0 : undefined, right: m.x === grid.cols - 1 ? 0 : undefined }}>{m.label}</span>}
    </div>;
  });
}
