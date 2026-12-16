import { expect, it } from 'vitest';
import { msg, translator } from './i18n.ts';

it('uses the original Russian for an unknown message or inherited property', () => {
  expect(msg('Войти за стол')).toBe('Войти за стол');
  expect(msg('constructor')).toBe('constructor');
  expect(msg`Осталось ${0} из ${5}`).toBe('Осталось 0 из 5');
});

it('reorders and repeats arguments without evaluating user text as a placeholder', () => {
  const t = translator({ 'Игрок {0} выбрал {1}': '{1} ← {0} · {1}', 'Туман': 'Fog' });
  expect(t('Туман')).toBe('Fog');
  expect(t`Игрок ${'A{1}$&'} выбрал ${'Б{0}'}`).toBe('Б{0} ← A{1}$& · Б{0}');
});
