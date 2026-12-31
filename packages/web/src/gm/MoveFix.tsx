import { Button, Segmented } from '@garizs/dnd-ui/Button';
import { Popover, Stepper } from '@garizs/dnd-ui/table/controls';
import { useState } from 'react';
import { spentLimit } from '@vtt/shared/table/actions.ts';
import type { Command } from '@vtt/shared/table/protocol.ts';
import { msg } from '../table/i18n.ts';
import { modeNames, type MovementWay } from '../table/movement-modes.ts';

/** How the creature moves now and how far it has gone this turn. The figure stays where it is. */
export function MoveFix({ spent, ways, disabled, onWay, onSave, onClose }: { spent: number; ways: readonly MovementWay[]; onWay(command: Command): void; disabled: boolean; onSave(spent: number): void; onClose(): void }) {
  const [value, setValue] = useState(spent);
  return <Popover open side="above" className="gm-move-fix" data-part="move-fix" label={msg('Исправить движение')} onClose={onClose}>
    {ways.length > 1 && <Segmented data-part="ways" layout="separate" label={msg('Как движется')} value={ways.find(way => way.chosen)?.mode ?? 'walk'} disabled={disabled}
      options={ways.map(({ mode, label }) => ({ value: mode, label: modeNames[mode], title: label }))} onChange={mode => { const way = ways.find(one => one.mode === mode); if (way) onWay(way.command); }} />}
    <small>{msg('Пройдено, фт')}</small>
    <Stepper label={msg('Пройдено за ход, фт')} value={value} min={0} max={spentLimit} by={5} onChange={setValue} />
    <Button variant="primary" disabled={disabled || value === spent} onClick={() => onSave(value)}>{msg('Сохранить')}</Button>
  </Popover>;
}
