import { masterFetch } from '../table/connection.ts';
import { replyMessage } from '@vtt/shared/table/reply-message.ts';
import { msg } from '../table/i18n.ts';
import { download, heroFileName } from '../table/session-result.ts';

/** A sheet opens no bigger file, see gameSize there. */
const limit = 2 * 1024 * 1024;

/** The hero in a file for his player, as the table has him now. Throws words for the GM. */
export async function saveHero(id: string, name: string): Promise<void> {
  const answer = await masterFetch('/api/table/hero/file?id=' + encodeURIComponent(id), { signal: AbortSignal.timeout(20_000) })
    .catch(() => { throw Error(msg('Не удалось связаться со столом. Повторите.')); });
  const file = await answer.json().catch(() => null) as object | null;
  if (!answer.ok || !file) throw Error(replyMessage(file) ?? msg('Не удалось сохранить героя в файл. Повторите.'));
  if (new Blob([JSON.stringify(file)]).size > limit) throw Error(msg('Герой не помещается в файл: он больше 2 МиБ.'));
  download(file, heroFileName(name));
}
