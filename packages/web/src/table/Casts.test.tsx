import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { colors, type CastNotice, type CastSnapshot, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { CastDetails, Casts } from './Casts.tsx';
import { CombatLogEntry } from './CombatLog.tsx';

const notice: CastNotice = {
  id: 'caster', operation: 'operation', level: 2, label: 'Дребезги', targets: [], range: 10,
  area: { kind: 'sphere', origin: { x: 3, y: 3 }, size: 10, width: 5, angle: 0 },
  save: { ability: 'con', dc: 15 },
};
const snapshot: CastSnapshot = {
  caster: { id: notice.id, name: 'Мира', x: 0, y: 0, kind: 'hero', color: colors[0] }, alternating: true,
  targets: [
    { id: 'secret', name: 'Вожак', x: 2, y: 1, hidden: true },
    { id: 'wolf', name: 'Волк', x: 2, y: 3 },
    { id: 'guard', name: 'Страж', x: 4, y: 2, fogged: true, figure: { size: 'large', side: 'enemy', facing: 0 } },
  ],
};
const moved: Token = { ...snapshot.caster, name: 'Новое имя', portrait: null, x: 3, y: 3 };
const entrant: Token = { ...moved, kind: 'mob', id: 'entrant', name: 'Новичок', x: 2 };
const view: View = {
  map: null, turn: null, alternating: false,
  tokens: [moved, entrant, { ...entrant, id: 'wolf', name: 'Переименован', x: 10, y: 6 }],
};
const draw = (cast: CastNotice, board = view) => renderToStaticMarkup(<CastDetails cast={cast} view={board} />);

// PHB 2014 pp. 192, 202 / DMG 2014 pp. 250–252. The archived caster
// was two diagonal steps from the origin under the alternating rule.
it('renders names, full positions, visibility and range as they were when the area was cast', () => {
  const html = draw({ ...notice, snapshot });
  expect(html).toContain('Мира · A1');
  expect(html).toContain('15 фт');
  expect(html).toContain('Дальше на 5 фт');
  expect(html).toContain('В области при применении');
  expect(html).toContain('Вожак · C2 · скрыт');
  expect(html).toContain('Волк · C4');
  expect(html).toContain('Страж · E3–F4 · под туманом');
  expect(html).not.toMatch(/Новичок|Новое имя|Переименован|K7/);
  expect(draw({ ...notice, snapshot }, { ...view, tokens: [] })).toBe(html);
});

it('distinguishes an empty snapshot from an older notice and never fills either with current targets', () => {
  const old = draw(notice);
  expect(old).toContain('В старом сохранении нет данных о фигурах в момент применения.');
  expect(old).not.toMatch(/Новичок|не было фигур|spell-distances/);
  const empty = draw({ ...notice, snapshot: { ...snapshot, targets: [] } });
  expect(empty).toContain('В области не было фигур.');
  expect(empty).not.toMatch(/Новичок|старом сохранении/);
});

it('retains ordinary target notices and renders no cast controls without GM notices', () => {
  const direct = draw({ ...notice, area: undefined, targets: [entrant.id] });
  expect(direct).toContain('Выбранные цели');
  expect(direct).toContain('Новичок · C4');
  expect(direct).not.toMatch(/старом сохранении|В области при применении/);
  expect(renderToStaticMarkup(<Casts view={view} send={() => {}} disabled={false} error="" />)).toBe('');
});

it('distinguishes class abilities from cantrips in the queue, details and the linked GM decision', () => {
  const skill: CastNotice = {
    ...notice, ability: true, label: 'Громовой удар', attack: 4, level: 0, snapshot, outcomeId: 'skill',
  };
  const controls = { send() {}, disabled: false, error: '' };
  const queue = (...casts: CastNotice[]) => renderToStaticMarkup(<Casts {...controls} view={{ ...view, casts }} />);
  expect(queue(skill)).toContain('Умения игроков · 1');
  expect(queue(skill, notice)).toContain('Решения мастера · 2');
  expect(queue(notice)).toContain('Заклинания игроков · 1');
  expect(draw({ ...notice, level: 0, attack: 4 })).toMatch(/Заговор.*Атака заклинанием · \+4/);
  const log = renderToStaticMarkup(<CombatLogEntry {...controls} close={() => {}} edit={() => {}}
    view={{ ...view, activeId: 'woods', locationId: 'woods', casts: [skill] }}
    event={{ id: 'skill', actor: skill.id, label: skill.label, pending: 'Определите эффект.',
      results: snapshot.targets.map(t => ({ id: t.id, pending: 'Проверьте спасбросок.' })) }} />);
  expect(log).toMatch(/Указать хиты.*Мира · A1 · Умение.*Атака · \+4.*Спасбросок · ТЕЛ · Сл 15/);
  expect(log).toMatch(/Вожак · C2 · скрыт.*измените хиты вручную.*Принято.*Показать область/);
  expect(log).not.toMatch(/заговор|заклинани/i);
});
