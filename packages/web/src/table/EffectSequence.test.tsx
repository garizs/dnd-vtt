import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { condition } from '@garizs/dnd-core/active';
import { colors, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { EffectSequence } from './EffectSequence.tsx';

it('6.9. Перестановка доступна только внутри одной группы. Без связи кнопка заблокирована', () => {
  const token: Token = { id: 'a', name: 'Лия', x: 0, y: 0, kind: 'hero', color: colors[0], portrait: null,
    effects: (['poisoned', 'blinded'] as const).map(uid => ({ ...condition(uid), uid, on: 'a', power: 1,
      since: { round: 1, turn: 'a', n: 1 } })),
    effectOrder: [{ at: 'turnEnd', act: 'retry', uids: ['blinded', 'poisoned'] }] };
  const view: View = { map: null, tokens: [token], turn: 'a', initiative: { order: ['a'], revision: 1, round: 1 } };
  const render = () => renderToStaticMarkup(<EffectSequence token={token} view={view} send={vi.fn()} disabled />);
  const html = render();
  expect(html).toContain('Конец хода');
  expect(html).toContain('Спасброски');
  expect(html.indexOf('Ослеплённый')).toBeLessThan(html.indexOf('Отравленный'));
  expect(html).toContain('Раньше · Отравленный');
  expect(html).toContain('disabled');
  delete token.effectOrder;
  expect(render()).toBe('');
});
