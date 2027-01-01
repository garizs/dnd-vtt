import { divisionOf, type Division } from '@garizs/dnd-core/engine/shares';
import { Stepper, ToolButton } from '@garizs/dnd-ui/table/controls';
import { SystemSymbol } from '@garizs/dnd-ui/SystemSymbol';
import type { View } from '../../../shared/src/table/protocol.ts';
import { msg } from './i18n.ts';

/** The same choice for one hand on the phone or the GM's mouse. A number can be keyed in. */
export function SharePicker({ total, ids, view, division, onChange, disabled }: {
  total: number; ids: readonly string[]; view: View; division?: Division; onChange(next: Division): void; disabled?: boolean;
}) {
  const { id, index, next, value, max, left } = divisionOf(total, ids, division);
  const rest = <span className="play-share-left" data-part="left-share" role="status" aria-label={msg`Осталось ${left} из ${total}`}><SystemSymbol id="system:heart" size={18} />{msg`${left} из ${total}`}</span>;
  if (!id) return rest;
  const name = view.tokens.find(t => t.id === id)?.name;
  return <>
    <ToolButton data-part="next-share" hint={msg('Следующая цель')} disabled={disabled || ids.length < 2} onClick={() => onChange({ ...division, current: next })}>
      {index + 1}/{ids.length} <span style={{ maxWidth: '10em', textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }}>{name}</span>
    </ToolButton>
    <Stepper data-part="shares" key={id} label={msg('Хиты выбранной цели')} own value={value} min={1} max={max} disabled={disabled}
      onChange={n => onChange({ current: id, fixed: { ...division?.fixed, [id]: n } })} />
    <ToolButton hint={msg('Разделить поровну')} disabled={disabled || !division?.fixed} onClick={() => onChange({})}>
      {msg('Поровну')}
    </ToolButton>
    {rest}
  </>;
}
