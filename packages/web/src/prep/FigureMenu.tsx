import { Sign, type SignId } from '@garizs/dnd-ui/table/Sign';
import type { Token } from '@vtt/shared/table/protocol.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { msg } from '../table/i18n.ts';
import { PointMenu } from '../table/PointMenu.tsx';

/** The right button, a long touch, the menu key or Shift+F10 on a figure. */
export function FigureMenu({ token, x, y, wave, own, onClose, ...ways }: {
  token: Token; x: number; y: number; /** When it comes now. Nothing without waves. */ wave?: string; own: boolean; onClose(): void;
  onLook(): void; onTune(): void; onHide(): void; onCopy(): void; onLater(): void; onMob(): void; onRemove(): void;
}) {
  const items: (readonly [id: string, sign: SignId, name: string, go: () => void] | false | undefined)[] = [
    ['look', 'info', msg('Осмотреть'), ways.onLook], own && ['mob', 'book', msg('Изменить моба'), ways.onMob], ['tune', 'edit', msg('Настроить фигуру…'), ways.onTune],
    ['hide', token.hidden ? 'eye' : 'eye-off', token.hidden ? msg('Показать') : msg('Скрыть'), ways.onHide], ['copy', 'copy', msg('Поставить ещё такого же'), ways.onCopy],
    !!wave && ['wave', 'wave', msg`Сменить волну. Сейчас: ${wave}`, ways.onLater], ['remove', 'trash', msg('Убрать'), ways.onRemove],
  ];
  return <PointMenu x={x} y={y} label={token.name} close={onClose} data-testid={testId('prep-figure-menu')}>{dismiss => <>
    <div className="token-menu-name" aria-hidden="true"><strong title={token.name}>{token.name}</strong></div>
    {items.map(item => item && <button key={item[0]} type="button" role="menuitem" tabIndex={-1} data-id={item[0]} onClick={() => { dismiss(); item[3](); }}><Sign id={item[1]} size={18} />{item[2]}</button>)}
  </>}</PointMenu>;
}
