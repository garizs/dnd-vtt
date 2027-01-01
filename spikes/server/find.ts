// Поиск элементов стола в браузерных сценариях. Имена меток общие с интерфейсом:
// packages/shared/src/table/test-ids.ts. Для личного листа — sheet-page.ts.
import type { Frame, FrameLocator, Locator, Page } from 'playwright';
import { defaultGrid, type Grid, type View } from '@vtt/shared/table/protocol.ts';
import { testId, type TestId } from '@vtt/shared/table/test-ids.ts';

export type Scope = Page | Frame | Locator | FrameLocator;
type State = Record<string, string | number | boolean | undefined>;

/** Имя атрибута по ключу состояния: tokenId → data-token-id, aria-* как есть. */
export function attribute(key: string): string {
  return key.startsWith('aria-') ? key : 'data-' + key.replace(/[A-Z]/g, c => '-' + c.toLowerCase());
}

/** Селектор метки с состоянием из data-атрибутов: true — атрибут есть, false — его нет.
 * Строкой он нужен внутри evaluate и там, где ищут одно из нескольких. */
export function css(id: TestId, state: State = {}): string {
  let selector = `[data-testid="${testId(id)}"]`;
  for (const [key, value] of Object.entries(state)) {
    if (value === undefined) continue;
    const name = attribute(key);
    // У aria-атрибутов «ложь» пишется словом, а data-атрибут при ней просто отсутствует.
    const spelled = typeof value !== 'boolean' || name.startsWith('aria-');
    selector += spelled ? `[${name}=${JSON.stringify(String(value))}]` : value ? `[${name}]` : `:not([${name}])`;
  }
  return selector;
}

/** Элемент с меткой в нужном состоянии: find(gm, 'prep-screen', { page: 'scenes' }). */
export function find(scope: Scope, id: TestId, state?: State): Locator {
  return scope.locator(css(id, state));
}

/** Одна из нескольких меток. */
export function anyOf(scope: Scope, ...ids: TestId[]): Locator {
  return scope.locator(ids.map(id => css(id)).join(', '));
}

/** Элемент с меткой, в котором сейчас ровно этот текст. Ищет метка, текст только сверяется. */
export function shows(scope: Scope, id: TestId, text: string | RegExp): Locator {
  const exact = typeof text === 'string'
    ? new RegExp('^\\s*' + text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*$') : text;
  return find(scope, id).filter({ hasText: exact });
}

/** Сетка поля, как её рисует экран. У карты без рисунка стол своей сетки не присылает, экран берёт обычную. */
export const gridOf = (view: Pick<View, 'grid'>): Grid => view.grid ?? defaultGrid;

/** Состояния фигуры, как их называет поле. */
export const field = { id: 'data-token', selected: 'data-selected', turn: 'data-active' } as const;

/** Фигура на карте любого экрана: «Мира», «Мира · D5» или её номер. */
export function figure(scope: Scope, who: string | Partial<Record<keyof typeof field, string | boolean>>): Locator {
  if (typeof who !== 'string') return scope.locator('[data-token]' + Object.entries(who).map(([key, value]) => {
    const name = field[key as keyof typeof field];
    return typeof value === 'boolean' ? value ? `[${name}]` : `:not([${name}])` : `[${name}=${JSON.stringify(value)}]`;
  }).join(''));
  const [name, cell] = who.split(' · '), at = cell ? `[data-at="${cell.charCodeAt(0) - 65}:${Number(cell.slice(1)) - 1}"]` : '';
  return scope.locator(`[data-token]${at}:has([aria-label^=${JSON.stringify(name)}])`);
}
