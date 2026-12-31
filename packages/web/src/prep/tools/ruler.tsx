import { SidePanel, Tip } from '@garizs/dnd-ui/table/EditorPanels';
import { useEffect, useState } from 'react';
import { distance } from '@garizs/dnd-core/geometry/grid';
import { coord, sameCell, type Cell } from '@vtt/shared/table/protocol.ts';
import { msg } from '../../table/i18n.ts';
import { RulerLine } from '../../table/Ruler.tsx';
import type { PrepTool, ToolPart } from './tool.ts';

/** Measures from cell to cell. The players see nothing of it: whoever measures at the table takes the ruler of the fight. */
export function useMeasuring({ view, on }: ToolPart): PrepTool {
  const [from, begin] = useState<Cell>(), [to, lead] = useState<Cell>(), [done, end] = useState(false);
  function stop() {
    begin(undefined);
    lead(undefined);
    end(false);
    return !!from;
  }
  useEffect(() => { stop(); }, [on, view.locationId, view.mapRevision]);
  return {
    buttons: [{ id: 'ruler', sign: 'ruler', name: msg('Линейка'), hotkey: 'R' }], at: 'ruler',
    over: from && <RulerLine view={view} from={from} to={to ?? from} />,
    panel: <SidePanel className="prep-side" data-part="ruler" title={msg('Линейка')}>
      <Tip>{msg('Протяните от клетки до клетки или нажмите обе. Игроки этого не видят.')}</Tip>
      {from && to && !sameCell(from, to) && <div className="prep-way" role="status" data-part="way"><b>{coord(from)} → {coord(to)} · {msg`${distance([from, to], view.alternating)} фт`}</b></div>}
    </SidePanel>,
    point({ cell }) {
      if (from && !done) { lead(cell); return end(true); }
      begin(cell);
      lead(undefined);
      end(false);
    },
    drag(start, now, last) {
      if (now === start) return void stop();
      begin(start.cell);
      lead(cell => cell && sameCell(cell, now.cell) ? cell : now.cell);
      end(last);
    },
    hover(p) { if (p && from && !done) lead(cell => cell && sameCell(cell, p.cell) ? cell : p.cell); },
    stop,
  };
}
