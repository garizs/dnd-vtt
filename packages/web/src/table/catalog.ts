import { msg } from './i18n.ts';
import type { MonsterDetails, MonsterSummary } from '@vtt/shared/table/bestiary.ts';
import { libraryFetch } from './connection.ts';

const base = '/api/table/library/srd/monsters';
async function load<T>(suffix: string): Promise<T> {
  const response = await libraryFetch(base + suffix);
  if (!response.ok) throw Error(response.status === 404
    ? msg('В этом издании нет такой карточки.') : msg('Не удалось открыть бестиарий. Проверьте связь со столом.'));
  return response.json().catch(() => {
    throw Error(msg('Не удалось прочитать ответ бестиария. Откройте его ещё раз.'));
  });
}
export const catalog = {
  list: (q: string) => load<MonsterSummary[]>('?' + new URLSearchParams({ q })),
  get: (id: string) => load<MonsterDetails>('/' + encodeURIComponent(id)),
};
