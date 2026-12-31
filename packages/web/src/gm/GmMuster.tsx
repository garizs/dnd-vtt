import { ToolButton } from '@garizs/dnd-ui/table/controls';
import { MusterPanel } from '@garizs/dnd-ui/table/GmPanels';
import type { Command } from '@vtt/shared/table/protocol.ts';
import { msg } from '../table/i18n.ts';
import type { Part } from './GmTurn.tsx';
import { away, recruitsOf, rollCommand, totalCommand } from './muster.ts';

/** Before the fight: who is still expected, a place and a roll for any of them, and the two ways out. */
export function GmMuster({ view, images, send, disabled, placing, onPlacing, zoning, onZoning, say }: Part & {
  placing?: string; onPlacing(id: string | null): void; zoning: boolean; onZoning(): void; say(text: string): void;
}) {
  const { initiativeCall: call, muster } = view;
  if (!call || !muster || view.initiative) return null;
  const act = (cmd: Command) => { if (!disabled) send(cmd); };
  const finish = (start: boolean, force = false) => act({ type: 'finishInitiative', call: call.id, revision: call.revision, start, ...(force && { force }) });
  /** Nobody rolls before taking a place. The press then begins with the place. */
  function standing(id: string): boolean {
    if (!away(view, id)) return true;
    onPlacing(id);
    say(msg('Сначала место на карте'));
    return false;
  }
  const blocked = view.paused ? msg('Игроки видят картинку') : view.curtain ? msg('Игроки видят заставку')
    : view.activeId !== undefined && view.activeId !== view.locationId ? msg('Игроки в другой сцене') : undefined;
  return <div className="gm-bench" data-part="bench">
    {muster.zone !== undefined && <ToolButton className="gm-zone" data-part="zone" sign="rect" pressed={zoning} blocked={blocked}
      hint={msg('Где игроки могут поставить героев')} onClick={onZoning}>{msg('Зона входа')}</ToolButton>}
    <MusterPanel data-part="muster" heroes={recruitsOf(view, images)} placing={placing} blocked={blocked} onPlace={onPlacing}
      onRoll={id => { if (standing(id)) act(rollCommand(view, id)); }} onTotal={(id, total) => { if (standing(id)) act(totalCommand(view, id, total)); }}
      onCancel={() => finish(false)} onStart={force => finish(true, force)} />
  </div>;
}
