/** Что вообще может выпасть. По этим границам проверяется и ввод игрока, и ответ телефона на сервере.
 * Из двух к20 при преимуществе и помехе считается одна. Отрицательная кость («Порча») вычитается. natural — отмеченная грань к20. */
export function rollBounds(dice: { d: number; negative?: boolean }[], flat: number, check = false, natural?: number): [number, number] {
  let lo = flat, hi = flat, d20 = false;
  for (const x of dice) { if (check && x.d === 20) { if (d20) continue; d20 = true; lo += natural ?? 1; hi += natural ?? 20; } else if (x.negative) { lo -= x.d; hi -= 1; } else { lo += 1; hi += x.d; } }
  return [lo, hi];
}
/** По итогу без дополнительных костей видно и саму грань: 1 и 20 не потеряются, даже если игрок их не отметил. */
export const impliedFace = (dice: { d: number }[], flat: number, total: number) => dice.every(x => x.d === 20) ? total - flat : undefined;
