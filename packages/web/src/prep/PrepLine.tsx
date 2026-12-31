import { Button } from '@garizs/dnd-ui/Button';
import { ToolButton } from '@garizs/dnd-ui/table/controls';
import { Sign } from '@garizs/dnd-ui/table/Sign';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { msg } from '../table/i18n.ts';
import type { PrepQueue } from './queue.ts';

/** What has gone wrong with an edit, over every page of the preparation and over the table when the preparation is closed. */
export function PrepLine({ queue }: { queue: PrepQueue }) {
  const { stuck, notice, size } = queue;
  if (!stuck && !notice) return null;
  return <div className="prep-alert prep-line" role="alert" data-testid={testId('prep-line')} data-stuck={stuck}>
    <Sign id="alert" size={18} />
    <span>{stuck === 'save' ? size > 1 ? msg`Не сохранилось. Ждут правки: ${size}` : msg('Не сохранилось.')
      : stuck ? msg('В другом окне открыли другую сцену. Правки этой ещё не записаны.') : notice}</span>
    {stuck ? <>
      <Button variant="secondary" data-part="retry" onClick={() => queue.retry()}>{stuck === 'save' ? msg('Повторить') : msg('Вернуться и записать')}</Button>
      <Button variant="secondary" data-part="drop" onClick={() => queue.drop()}>{msg('Отбросить правки')}</Button>
    </> : <ToolButton data-part="close" sign="close" signSize={18} hint={msg('Закрыть')} onClick={() => queue.say('')} />}
  </div>;
}
