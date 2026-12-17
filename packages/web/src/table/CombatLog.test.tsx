import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { CombatEvent, CombatRoll } from '@vtt/shared/table/combat-result.ts';
import { colors, type CastNotice, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { CombatLog, CombatLogEntry } from './CombatLog.tsx';
import { createCombatFeeds } from './DisplayFeed.ts';

const d20: CombatRoll = {
  kind: 'digital', formula: '1d20+3', total: 22, mode: 'advantage',
  groups: [{ sign: 1, values: [1, 19], dropped: 0 }, { sign: 1, values: [3] }],
};
const event: CombatEvent = {
  id: 'burst', actor: 'hero', label: 'Дребезги', private: true,
  participants: [
    { id: 'hero', name: 'Мира' }, { id: 'wolf', name: 'Волк' }, { id: 'chief', name: 'Вожак', hidden: true },
  ],
  shared: { kind: 'physical', total: 10 },
  results: [
    { id: 'wolf', save: d20, saved: true, amount: 5, applied: 5 },
    { id: 'chief', save: { kind: 'digital', formula: '1d20', mode: 'normal', groups: [{ sign: 1, values: [8] }], total: 8 },
      saved: false, amount: 10, applied: 7, absorbed: 3 },
  ],
};
const hero: Token = { id: 'hero', name: 'Новое имя', x: 1, y: 1, color: colors[0], portrait: null, kind: 'hero' };
const view: View = {
  map: null, locationId: 'bridge', activeId: 'bridge', turn: hero.id, tokens: [
    hero, { ...hero, id: 'chief', name: 'Изменён' }, { ...hero, id: 'wolf', name: 'Другой' },
  ], undo: { id: event.id, label: 'результат боя' },
};
const props = { disabled: false, error: '', send() {}, edit() {}, close() {} };
const details = (entry = event, v = view) => renderToStaticMarkup(<CombatLogEntry {...props} event={entry} view={v} />);
const compact = (v: View) => renderToStaticMarkup(<CombatLog {...props} view={v} />);

it('keeps the shared roll once and reports separate saves, absorbed damage and actual hit point changes', () => {
  const html = details();
  expect(html).toContain('Мира · Дребезги');
  expect(html).toContain('Только игрок и мастер');
  expect(html.match(/Общий урон/g)).toHaveLength(1);
  expect(html).toMatch(/Физический бросок.*>10</);
  expect(html).toMatch(/Волк.*Спасбросок успешен.*Преимущество.*<s.*>1<\/s>.*19.*>22<.*Хиты −5/);
  expect(html).toMatch(/Вожак.*Скрыто.*Спасбросок провален.*Поглощено временными хитами · 3.*Хиты −7/);
  expect(html).not.toMatch(/Новое имя|Изменён|Другой|1d20/);
  expect(html.match(/gm-result-edit/g)).toHaveLength(2);
  expect(html).toContain('gm-result-undo');
});

it('shows critical, miss, healing capped by health, and zero damage without inventing a roll', () => {
  const hit = details({ ...event, shared: undefined, results: [
    { id: 'wolf', hit: true, critical: true, attack: d20, damage: { kind: 'fixed', total: 4 }, amount: 4, applied: 4 },
  ] });
  expect(hit).toMatch(/Критическое попадание.*Атака.*Урон.*Без броска.*Хиты −4/);
  const miss = details({ ...event, shared: undefined, results: [{ id: 'wolf', hit: false, attack: d20, amount: 0 }] });
  expect(miss).toMatch(/Промах.*Хиты без изменений/);
  expect(miss).not.toMatch(/Урон|Поглощено/);
  expect(details({ ...event, results: [{ id: 'chief', amount: 0 }] })).toMatch(/Урон после расчёта · 0.*Хиты без изменений/);
  const heal = details({ ...event, shared: undefined, results: [
    { id: 'wolf', healing: { kind: 'physical', total: 9 }, amount: 9, applied: 3 },
  ] });
  expect(heal).toMatch(/Лечение.*Физический бросок.*>9<.*Хиты \+3/);
});

it('matches the manual decision by event id and keeps partial targets distinct', () => {
  const cast: CastNotice = {
    id: 'hero', operation: 'separate-key', outcomeId: event.id, level: 2, partial: true, label: event.label,
    targets: [], area: { kind: 'sphere', size: 10, origin: { x: 2, y: 2 }, width: 5, angle: 0 },
    snapshot: { caster: hero, alternating: false, targets: [{ id: 'chief', name: 'Вожак', x: 2, y: 3, hidden: true }] },
  };
  const partial = { ...event, results: [event.results[0]!, { id: 'chief', pending: 'Проверьте сопротивление.' }] };
  const html = details(partial, { ...view, casts: [cast] });
  expect(html).toMatch(/Хиты −5.*хиты автоматически не менялись.*Проверьте сопротивление/);
  expect(html).toMatch(/осталось решить вручную.*Вожак · C4.*Остальные цели уже обработаны/);
  expect(html).toContain('Показать область');
  expect(details(partial, { ...view, casts: [{ ...cast, outcomeId: 'other' }] })).not.toContain('Показать область');
  const manual = details({ ...event, pending: 'Распределите урон.', results: [] }, {
    ...view, casts: [{ ...cast, partial: undefined, area: undefined, snapshot: undefined, targets: ['chief'] }],
  });
  expect(manual).toMatch(/Распределите урон.*Указать хиты · Изменён/);
});

it('never edits a draft, deleted target, stale undo ticket, or already undone result', () => {
  const preparing = details(event, { ...view, locationId: 'draft' });
  expect(preparing).toMatch(/Перейти к бою.*Вожак/);
  expect(preparing).not.toMatch(/gm-result-edit|gm-result-undo|Изменён/);
  const stale = details(event, { ...view, undo: { id: 'next', label: 'правка' }, tokens: [] });
  expect(stale).not.toMatch(/gm-result-undo|gm-result-edit/);
  expect(stale).toContain('Вожак');
  const undone = details({ ...event, undone: true });
  expect(undone).toContain('Отменено');
  expect(undone).not.toMatch(/gm-result-undo|gm-result-edit/);
});

it('keeps the last safe combat reversal alongside another GM edit and names manual follow-up', () => {
  const entry = { ...event, rider: 'Проверьте отталкивание.' };
  const current = { ...view, undo: { id: 'door', label: 'дверь' }, combatUndo: entry.id };
  expect(details(entry, current)).toContain('gm-result-undo');
  expect(details(entry, current)).toContain(entry.rider);
  expect(details({ ...entry, undone: true }, current)).not.toContain(entry.rider);
  expect(details({ ...entry, id: 'older' }, current)).not.toContain('gm-result-undo');
});

it('limits the private journal to GM feeds and clears it on an actual scene change', () => {
  const incoming = createCombatFeeds('gm');
  incoming({ ...view, outcome: event });
  const draft = { ...view, curtain: true, locationId: 'draft' };
  incoming(draft);
  expect(compact(draft)).toContain('Мира · Дребезги');
  const undo = { ...draft, outcome: { ...event, undone: true } };
  incoming(undo);
  expect(compact(undo)).toContain('Отменено');
  const other = { ...draft, activeId: draft.locationId };
  incoming(other);
  expect(compact(other)).toBe('');
  for (const projection of [{ ...view, self: 'hero', outcome: event }, { ...view, activeId: undefined, outcome: event }]) {
    expect(compact(projection)).toBe('');
    expect(details(event, projection)).toBe('');
  }
});
