import type { View } from '@vtt/shared/table/protocol.ts';
import type { Relief } from '@vtt/shared/table/relief.ts';
import { libraryFetch } from './connection.ts';
import { msg } from './i18n.ts';

async function preset(view: View, value?: Relief) {
  if (!view.art) throw Error(msg('Сначала выберите карту.'));
  const response = await libraryFetch('/api/table/library/relief/' + view.art.id, value && {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value),
  }).catch(() => { throw Error(msg('Проверьте связь со столом и попробуйте ещё раз.')); });
  if (response.status === 409) throw Error(msg('Карта изменилась. Откройте её заново.'));
  if (!value && response.status === 404) return;
  if (!response.ok) throw Error(msg('Не удалось открыть библиотеку рельефа.'));
  return response;
}

export async function loadRelief(view: View): Promise<Relief | undefined> {
  return (await preset(view))?.json();
}

export async function saveRelief(view: View, value: Relief): Promise<void> {
  await preset(view, value);
}
