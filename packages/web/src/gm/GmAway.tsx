import { Button } from '@garizs/dnd-ui/Button';
import { msg } from '../table/i18n.ts';
import type { Part } from './GmTurn.tsx';

/** The players do not see this map now, and the way back to it. */
export function GmAway({ view, send, disabled, live }: Omit<Part, 'images'> & { live: boolean }) {
  const waiting = view.awaitingLocation, asked = waiting && waiting !== view.locationId && <Button variant="primary" data-part="awaited" disabled={disabled} title={view.locations?.find(({ id }) => id === waiting)?.name}
    onClick={() => send({ type: 'selectScene', id: waiting })}>{msg('Перейти')}</Button>;
  if (live && !view.paused && !view.curtain) return asked ? <div className="gm-away" role="status"><span>{msg('Ждут решения')}</span>{asked}</div> : null;
  const fight = !!(view.live?.initiative || view.live?.muster);
  return <div className="gm-away" role="status">
    <span>{!live && view.locationName && <b title={view.locationName}>{view.locationName}</b>}{!live ? msg('Игроки в другой сцене') : view.curtain ? msg('Игроки видят заставку') : msg('Игроки видят картинку')}</span>
    {live ? <Button disabled={disabled} onClick={() => send(view.curtain ? { type: 'curtain', closed: false } : { type: 'present', image: null, caption: '' })}>{msg('Вернуть карту')}</Button>
      : <Button disabled={disabled} onClick={() => send({ type: 'selectScene', id: view.activeId! })}>{fight ? msg('К бою') : msg('К столу')}</Button>}
    {!live && !fight && !view.paused && view.locationId && <Button data-part="show-scene" disabled={disabled} onClick={() => send({ type: 'showScene', id: view.locationId! })}>{msg('Показать игрокам')}</Button>}
    {asked}
  </div>;
}
