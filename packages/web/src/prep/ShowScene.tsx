import { Button } from '@garizs/dnd-ui/Button';
import { TableWindow } from '@garizs/dnd-ui/table/controls';
import type { View } from '@vtt/shared/table/protocol.ts';
import { msg } from '../table/i18n.ts';
import { afterWindow, closePrep } from './address.ts';
import type { PrepQueue } from './queue.ts';
import { elsewhere, type Scene } from './scene-list.ts';

export type Asked = { way: 'show' | 'start'; scene: Scene };
/** «Начать», «Продолжить» and «Показать» lead to the table, but only after everything before them has been saved. */
export function lead(queue: PrepQueue, { way, scene: { id, run } }: Asked) {
  if (queue.waits('lead')) return;
  queue.push({ key: 'lead', ask: () => way === 'start' && !run ? { type: 'startScene', id } : { type: 'showScene', id: way === 'start' ? run! : id }, done: closePrep });
}
/** Only what the GM would not expect is asked about: the scene itself is shown, or the players are taken out of a fight. */
export const asks = (view: View, { way, scene }: Asked) => way === 'show' || !!elsewhere(view, scene);

/** The question before «Показать», and before leaving a fight that has not ended. */
export function LeadWindow({ view, asked, queue, onClose }: { view: View; asked: Asked; queue: PrepQueue; onClose(): void }) {
  const { way, scene } = asked, fight = elsewhere(view, scene);
  const close = () => { onClose(); afterWindow(() => lead(queue, asked)); };
  return <TableWindow open title={way === 'show' ? msg('Показать сцену группе') : scene.run ? msg('Вернуться в бой') : msg('Начать бой')} subtitle={scene.name} data-part="lead" onClose={onClose}
    footer={<><Button variant="secondary" data-part="lead-no" onClick={onClose}>{msg('Не сейчас')}</Button>
      <Button variant="primary" data-part="lead-yes" autoFocus onClick={close}>{way === 'show' ? msg('Показать') : scene.run ? msg('Продолжить') : msg('Начать')}</Button></>}>
    {way === 'show' && <p>{scene.state === 'draft' || scene.state === 'done' ? msg('Игроки увидят саму сцену, без боя. Открытые двери, ходы и раны в ней останутся. «Начать» вместо этого запускает копию, а сцену не меняет.')
      : msg('Игроки увидят саму сцену, а не её бой. Открытые двери, ходы и раны в ней останутся.')}</p>}
    {fight && <p>{msg`Сейчас идёт бой «${fight}». Он останется на том же ходу, вернуться можно кнопкой «Продолжить».`}
      {way === 'start' && ' ' + msg('Наложения, которые держатся не дольше минуты, с героев спадут.')}</p>}
  </TableWindow>;
}
