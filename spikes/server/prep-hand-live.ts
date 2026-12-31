/** Те же руки «Подготовки» для живых сцен. Сверка подменяет `prep-hand.ts` только кускам симуляции,
 * остальным сценам она отдаёт настоящий, а пустой стенд под ним остаётся. */
export * from './prep-hand.ts';
import { defaultGrid } from '@vtt/shared/table/protocol.ts';
import * as hand from './prep-hand.ts';

/** Щелчок в клетку. У пустой сцены своей сетки нет: экран рисует обычную, по ней и считаем. */
export const clickAt: typeof hand.clickAt = (screen, at, cell, options) => {
  const view = screen.ear.view!;
  return hand.clickAt(view.grid ? screen : { ...screen, ear: Object.create(screen.ear, { view: { value: { ...view, grid: defaultGrid } } }) }, at, cell, options);
};
