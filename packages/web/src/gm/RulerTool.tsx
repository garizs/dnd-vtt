import { useEffect, useState } from 'react';
import { sameCell, type Cell } from '@vtt/shared/table/protocol.ts';
import { msg } from '../table/i18n.ts';
import { RulerLine, signalOf } from '../table/Ruler.tsx';
import { canShare } from '../table/Signals.tsx';
import { offStage, type GmTool, type ToolPart } from './tool.ts';

/** Measures from cell to cell and shows the players what has been measured. One cell alone is pointed at. */
export function useRuler({ view, send, disabled, on, say }: ToolPart): GmTool {
  const [line, draw] = useState<{ from: Cell; to: Cell }>();
  useEffect(() => draw(undefined), [on, view.locationId, view.mapRevision]);
  function share(from: Cell, to: Cell) {
    const signal = signalOf(from, to);
    if (disabled) say(msg('Ждём ответа'));
    // The GM may measure anything, but the line must not give away the fog or somebody hidden.
    else if (!canShare(view, signal.points)) say(msg('Игрокам не показано: здесь туман или скрытая фигура'));
    else send(signal);
  }
  return {
    id: 'ruler', sign: 'ruler', name: msg('Линейка'), hotkey: 'R', blocked: offStage(view) ?? (view.curtain ? msg('Сначала верните карту') : undefined),
    over: on && line && <RulerLine view={view} {...line} />,
    point(p) {
      share(p.cell, p.cell);
      return true;
    },
    drag(from, to, end) {
      if (!end) draw(now => now && sameCell(now.from, from.cell) && sameCell(now.to, to.cell) ? now : { from: from.cell, to: to.cell });
      else {
        draw(undefined);
        if (to !== from) share(from.cell, to.cell);
      }
      return true;
    },
    stop() {
      draw(undefined);
      return !!line;
    },
  };
}
