import { CellMarks, RouteLayer } from '@garizs/dnd-ui/Field';
import { useEffect, useState } from 'react';
import { distance } from '@garizs/dnd-core/geometry/grid';
import { sameCell, type Cell, type View } from '../../../shared/src/table/protocol.ts';
import { cellSize } from './battle-camera.ts';
import type { StageProps } from './BattleField.tsx';
import type { Send } from './connection.ts';
import { msg } from './i18n.ts';
import { canShare } from './Signals.tsx';

const middle = ({ x, y }: Cell) => ({ x: x + .5, y: y + .5 });

/** One cell is marked, a line is measured. Over the upper row there is no room for the feet, they stand beside the end. */
export const RulerLine = ({ view, from, to }: { view: View; from: Cell; to: Cell }) => sameCell(from, to) ? <CellMarks look="call" cells={[to]} /> : <>
  <RouteLayer route={{ path: [middle(from), middle(to)], tone: 'safe' }} />
  <b className="map-feet" data-part="feet" data-beside={to.y ? undefined : to.x ? 'left' : 'right'}
    style={{ left: (to.x + (to.y ? .5 : to.x ? 0 : 1)) * cellSize, top: (to.y || .5) * cellSize }}>{msg`${distance([from, to], view.alternating)} фт`}</b>
</>;

/** One cell is pointed at, two are measured. */
export const signalOf = (from: Cell, to: Cell) => ({ type: 'signal' as const, points: sameCell(from, to) ? [from] : [from, to] });

/** A phone: a finger held on an empty cell shows it to everybody, and led on it measures from there. */
export function useMeasure({ view, send, disabled, off, say }: { view: View; send: Send; disabled: boolean; /** The map is taken by something else. */ off: boolean; say(text: string): void }) {
  const [line, draw] = useState<{ from: Cell; to: Cell }>();
  const closed = off || !!(view.paused || view.pendingMove || view.curtain);
  useEffect(() => draw(undefined), [closed, view.locationId, view.mapRevision]);
  const measure: StageProps['onMeasure'] = (from, to, end) => {
    if (to && !end) return draw(now => now && sameCell(now.from, from.cell) && sameCell(now.to, to.cell) ? now : { from: from.cell, to: to.cell });
    draw(undefined);
    if (!to || disabled) return;
    const signal = signalOf(from.cell, to.cell);
    if (canShare(view, signal.points)) send(signal);
    else say(msg('Путь не виден'));
  };
  return { line: line && <RulerLine view={view} {...line} />, measure: closed ? undefined : measure };
}
