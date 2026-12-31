import { Button } from '@garizs/dnd-ui/Button';
import { TableWindow } from '@garizs/dnd-ui/table/controls';
import { msg } from '../table/i18n.ts';
import type { Uneven } from './map-edits.ts';

/** What the GM is asked before something is lost. */
export type MapAsk = { go(): void } & ({ kind: 'loss'; lost: readonly string[]; shown: boolean } | { kind: 'edge' } | { kind: 'scale'; uneven: Uneven } | { kind: 'large'; name: string });
const words = {
  loss: { title: msg('Сменить карту?'), yes: msg('Сменить карту') },
  edge: { title: msg('Поле станет меньше'), yes: msg('Отрезать лишнее') },
  scale: { title: msg('Разметка не ляжет ровно'), yes: msg('Сменить масштаб') },
  large: { title: msg('Загрузить большую карту?'), yes: msg('Загрузить') },
};
export function MapQuestion({ asked, onClose }: { asked: MapAsk; onClose(): void }) {
  const { kind } = asked, { title, yes } = words[kind];
  return <TableWindow open title={title} data-part="map-question" onClose={onClose}
    footer={<><Button variant="secondary" data-part="map-no" autoFocus onClick={onClose}>{kind === 'large' ? msg('Не загружать') : msg('Оставить как есть')}</Button>
      <Button variant={kind === 'large' ? 'primary' : 'danger'} data-part="map-yes" onClick={() => { onClose(); asked.go(); }}>{yes}</Button></>}>
    {kind === 'loss' && <><p>{msg('Вместе с прежней картой пропадут:')}</p><ul>{asked.lost.map(text => <li key={text}>{text}</li>)}</ul>
      <p>{asked.shown ? msg('Игроки увидят новую карту сразу. Вернуть прежнюю можно через «Отменить».') : msg('Мобы останутся. Вернуть прежнюю карту можно через «Отменить».')}</p></>}
    {kind === 'edge' && <p>{msg('За новым краем остались стены, местность, высоты, зона входа, укрытия или места. Мобов, метки и лампы стол подвинет внутрь, а это придётся отрезать. Вернуть можно через «Отменить».')}</p>}
    {kind === 'scale' && <>
      {asked.uneven.painted.length > 0 && <><p>{msg('Новые клетки не совпадают с прежними. С рисунком разойдутся:')}</p><ul>{asked.uneven.painted.map(text => <li key={text}>{text}</li>)}</ul>
        {asked.uneven.painted.length > Number(asked.uneven.fog) && <p>{msg('Клетка закрасится, если закрашена хотя бы половина.')}</p>}
        {asked.uneven.fog && <p>{msg('Клетка, открытая не вся, закроется туманом.')}</p>}</>}
      {asked.uneven.walls && <p>{msg('Стены, двери и окна останутся на рисунке, но часть пройдёт посреди клеток.')}</p>}
      {asked.uneven.cut && <p>{msg('За последней целой клеткой разметку придётся отрезать.')}</p>}
      <p>{msg('Мобы, метки и лампы останутся на своих местах, а кто не поместится, встанет рядом. Вернуть всё можно через «Отменить».')}</p>
    </>}
    {kind === 'large' && <p>{msg`«${asked.name}» больше 100 МиБ. Карта может готовиться долго и занять много памяти этого компьютера.`}</p>}
  </TableWindow>;
}
