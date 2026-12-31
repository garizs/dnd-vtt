import { CellMarks } from '@garizs/dnd-ui/Field';
import type { InitiativeTrackProps } from '@garizs/dnd-ui/table/InitiativeTrack';
import { Switch } from '@garizs/dnd-ui/table/controls';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Command } from '@vtt/shared/table/protocol.ts';
import type { StagePoint } from '../table/BattleField.tsx';
import { msg } from '../table/i18n.ts';
import { entryCells } from '../table/muster.ts';
import type { Part } from './GmTurn.tsx';
import { caughtOff, strokeCells, surpriseCommand, totalCommand, totalProblem, zoneCommand, type Stroke } from './muster.ts';
import { anchorAt } from './plan.ts';

/** The map, the queue and the cards while the heroes take their places. Without a gathering it answers nothing and draws nothing. */
export function useMuster({ view, send, disabled, say, take }: Omit<Part, 'images'> & { say(text: string): void; /** The hand is wanted here: let go of everything else. */ take(): void }) {
  const { muster, initiativeCall: call, grid } = view, open = !!muster && !!call && !view.initiative;
  const [placing, place] = useState<string>(), [zoning, zone] = useState(false), [stroke, draw] = useState<Stroke>();
  const cells = useMemo(() => open ? entryCells({ muster, grid }) : [], [open, muster?.zone, grid]);
  function stop() {
    place(undefined);
    zone(false);
    draw(undefined);
  }
  useEffect(stop, [open && call.id]);
  const act = (cmd?: Command, done?: () => void) => { if (cmd && !disabled) send(cmd, done); };
  const mark = (id: string) => act(surpriseCommand(view, id));

  return {
    /** The map belongs to the zone or to the hero who is being put on it. */
    busy: open && (zoning || !!placing), stop,
    /** Whether the press was meant for the gathering. */
    point(p: StagePoint): boolean {
      if (!open) return false;
      const hero = view.tokens.find(t => t.id === placing);
      if (zoning) act(zoneCommand(view, { from: p.cell, to: p.cell, on: !p.shift }));
      else if (hero) act({ type: 'placeHero', id: hero.id, at: anchorAt(view, hero, p), call: muster.call }, () => place(undefined));
      else return false;
      return true;
    },
    drag(from: StagePoint, to: StagePoint, end: boolean): boolean {
      if (!open || !zoning) return false;
      const next = { from: from.cell, to: to.cell, on: !to.shift };
      draw(end ? undefined : next);
      // A cancelled drag ends with the very point it began with.
      if (end && to !== from) act(zoneCommand(view, next));
      return true;
    },
    under: <CellMarks cells={cells} look="entry" />,
    over: stroke && <CellMarks cells={strokeCells(view, stroke)} look={stroke.on ? 'entry' : 'hazard'} />,
    queue: (open ? {
      onInitiative: (id, value) => act(totalCommand(view, id, value)),
      checkInitiative: (id, value) => disabled ? msg('Ждём ответа') : totalProblem(view, id, value),
      // Alt with a press on a portrait marks the surprised. The queue itself knows no such press.
      onClickCapture: event => {
        const id = event.altKey && (event.target as Element).closest('.tb-seat')?.getAttribute('data-id');
        if (!id) return;
        event.preventDefault();
        event.stopPropagation();
        mark(id);
      },
    } : {}) satisfies Partial<InitiativeTrackProps>,
    panel: {
      placing, zoning, say,
      onPlacing(id: string | null) { stop(); take(); place(id ?? undefined); },
      onZoning() { stop(); take(); zone(!zoning); if (!zoning) say(msg('Протяните по карте · Shift стирает')); },
    },
    /** For the card of a figure. */
    sign: (id: string): ReactNode => open && <Switch data-part="surprised" on={caughtOff(view, id)} disabled={disabled} onChange={() => mark(id)}>{msg('Застигнут врасплох')}</Switch>,
  };
}
