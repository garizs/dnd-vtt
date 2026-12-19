import { defaultGrid, type View } from '../../../shared/src/table/protocol.ts';
import { reliefFits, reliefSchema, type Relief } from '../../../shared/src/table/relief.ts';
import { libraryFetch } from './connection.ts';
import { msg } from './i18n.ts';

export class ReliefLibraryError extends Error {}

async function preset(view: View, value?: Relief) {
  if (!view.art) throw new ReliefLibraryError(msg('Сначала выберите карту.'));
  const response = await libraryFetch('/api/table/library/relief/' + view.art.id, value && {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value),
  }).catch(() => { throw new ReliefLibraryError(msg('Проверьте связь со столом и попробуйте ещё раз.')); });
  if (response.status === 409) throw new ReliefLibraryError(msg('Карта изменилась. Откройте её заново.'));
  if (!value && response.status === 404) return;
  if (!response.ok) throw new ReliefLibraryError(msg('Не удалось открыть библиотеку рельефа.'));
  return response;
}

export async function loadRelief(view: View): Promise<Relief | undefined> {
  const response = await preset(view);
  if (!response) return;
  const relief = reliefSchema.parse(await response.json());
  if (!reliefFits(relief, view.grid ?? defaultGrid)) {
    throw new ReliefLibraryError(msg('Разметка не подходит к сетке этой карты.'));
  }
  return relief;
}

export async function saveRelief(view: View, value: Relief): Promise<void> {
  await preset(view, value);
}
