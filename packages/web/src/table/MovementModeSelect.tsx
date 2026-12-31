import { ChevronDown } from 'lucide-react';
import { modeOf } from '@vtt/shared/table/movement-speed.ts';
import type { Token, View } from '@vtt/shared/table/protocol.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import type { Send } from './connection.ts';
import { msg } from './i18n.ts';
import { canChangeWay, modeNames, waysOf } from './movement-modes.ts';
import './movement-mode.css';

/** The picker of the phone lists every budget, its closed face says only the way. */
export function MovementModeSelect({ actor, view, send, disabled }: { actor: Token; view: View; send: Send; disabled: boolean }) {
  const ways = waysOf(view, actor), current = modeOf(actor), locked = disabled || !canChangeWay(view, actor);
  return <div className="movement-mode">
    <span aria-hidden="true">{ways.find(way => way.chosen)?.label.split(' · ')[0] ?? modeNames[current]}<ChevronDown /></span>
    <select aria-label={msg("Вид движения")} data-testid={testId('movement-mode')} disabled={locked} value={current}
      onChange={event => {
        const way = ways.find(one => one.mode === event.target.value);
        if (!locked && way && !way.chosen) send(way.command);
      }}>
      {ways.map(({ mode, label }) => <option key={mode} value={mode}>{label}</option>)}
    </select>
  </div>;
}
