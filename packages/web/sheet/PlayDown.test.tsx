import { UiRoot } from '@garizs/dnd-ui/Root';
import { useState, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { colors, type Token } from '@vtt/shared/table/protocol.ts';
import { HealthDialog } from '../src/table/Health.tsx';
import { uiLabels } from '../src/table/ui-labels.ts';
import { PlayDown, useDeathRoll } from './PlayDown.tsx';

vi.mock('../src/table/connection.ts', () => ({ mode: 'gm', libraryFetch() {} }));

const nothing = () => {};
const hero = (more: Partial<Token>): Token => ({ id: '00000000-0000-4000-8000-000000000003', name: 'Лев', kind: 'hero', portrait: null, color: colors[0], x: 0, y: 0,
  health: { current: 0, max: 9, temp: 0 }, ...more });
const read = (what: ReactNode) => renderToStaticMarkup(<UiRoot labels={uiLabels}>{what}</UiRoot>);
const seen = (markup: string) => markup.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');

/** The save has just been thrown. fall: only the die under the panel. */
function phone(own: Partial<Token>) {
  let told!: ReturnType<typeof useDeathRoll>;
  function Phone() {
    const [revision, next] = useState(4);
    told = useDeathRoll(hero({ healthRevision: revision, ...(revision === 5 && own) }));
    if (revision === 4) next(5);
    return null;
  }
  read(<Phone />);
  const panel = (animate: boolean) => read(<PlayDown death={{ state: 'wait', ok: 0, fail: 0 }} fall={{ ...told.fall!, animate }} hero={{ name: 'Лев', art: '', color: '' }}
    hand="right" onRoll={nothing} />);
  return { signs: told.signs, flies: panel(true).split('data-part="death-roll"')[1]!, lies: panel(false).split('data-part="death-roll"')[1]! };
}
const dialog = (own: Partial<Token>) => seen(read(<HealthDialog token={hero({ deathSaves: { ok: 0, fail: 0 }, ...own })} canSave={false} send={nothing} disabled={false}
  error="" close={nothing} />));

// PHB RU p. 197: ten or more in total, while 1 and 20 are decided by the face.
it.each([
  [9, 10, '+1 = 10', 'Успех'], [4, 5, '+1 = 5', 'Провал'], [1, 2, '+1 = 2', 'Два провала'], [20, 21, '+1 = 21', 'Восстановлен 1 хит'],
  [9, undefined, '', 'Провал'], [10, undefined, '', 'Успех'],
])('tells the face %i of a death save with its total %s', (deathRoll, deathTotal, added, word) => {
  const { signs, flies, lies } = phone({ deathRoll, deathTotal });
  expect(lies).toContain(`data-face="${deathRoll}"`);
  // The die has not stopped yet: its sum keeps the room and is not shown.
  expect([flies, lies].map(markup => /<span[^>]*roll-sum[^>]*>/.exec(markup)?.[0].includes('data-hidden'))).toEqual(added ? [true, false] : [undefined, undefined]);
  if (added) expect(seen(lies)).toContain(added);
  else expect(lies).not.toContain('=</span>');
  expect(signs).toMatchObject([{ kind: 'dice', faces: [{ d: 20, v: deathRoll }], total: deathTotal }]);
  expect(dialog({ deathRoll, deathTotal })).toContain(`к20 · ${deathRoll} ${added && added + ' '}· ${word}`);
});
