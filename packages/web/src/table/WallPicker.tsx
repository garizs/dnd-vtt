import { Stepper, ToolButton } from '@garizs/dnd-ui/table/controls';
import type { BattleHand } from './battle.ts';
import { msg } from './i18n.ts';

export function WallPicker({ ring = false, min = 5, max, maxRing, label, size, onChange, disabled }: NonNullable<BattleHand['wall']>) {
  return <>
    {maxRing && <ToolButton hint={ring ? msg('Стена') : msg('Кольцо')} disabled={disabled}
      onClick={() => onChange(!ring, ring ? max : maxRing)}>{ring ? msg('Стена') : msg('Кольцо')}</ToolButton>}
    <Stepper label={label ?? (ring ? msg('Диаметр') : msg('Длина'))} own min={min} max={ring ? maxRing! : max} by={5}
      value={size} disabled={disabled} onChange={value => onChange(ring,value)} />
  </>;
}
