import type { TableCombatProps } from '@garizs/sheet-host';
import type { Hand } from '@garizs/dnd-ui/play';
import type { Bad } from '../../shared/src/table/field.ts';
import type { View } from '../../shared/src/table/protocol.ts';
import type { Send } from '../src/table/connection.ts';
import { MusterSeat } from '../src/table/MusterSeat.tsx';

export function PlayMuster({ c: _c, sheet: _sheet, ...props }: TableCombatProps & { view: View; send: Send; disabled: boolean; bad?: Bad; hand?: Hand }) {
  return <MusterSeat {...props} />;
}
