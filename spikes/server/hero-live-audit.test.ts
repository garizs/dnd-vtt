import { expect, it } from 'vitest';
import type { Response } from '@vtt/shared/table/protocol.ts';
import { TableWatch } from './hero-live-audit.ts';

const hero = { id: 'я', kind: 'hero' };
const foe = { id: 'враг', kind: 'mob' };
const ally = { id: 'союзник', kind: 'hero' };
const owner = { key: 'one', text: JSON.stringify({ id: 'лист' }) };
const event = { actor: foe.id, results: [{ id: hero.id, amount: 9, attack: { kind: 'sum', total: 17 } }] };
// Добавляем заведомо недопустимые поля в сетевые сообщения, как при ошибке выдачи прав.
const packet = (changes: object) => ({ type: 'view', view: { tokens: [hero, ally, foe], ...changes } }) as Response;
const observer = () => {
  const watch = new TableWatch(owner);
  watch.connections++;
  watch.http++;
  return watch;
};
const reads = () => ({
  views: 2, frames: 3, missed: [] as string[], words: new Map<string, Set<string>>(),
  answers: 1, settled: async () => {},
});

it('Г5. Хозяин знает свои числа и хиты призванного духа, у противника только объявленная сумма', async () => {
  const watch = new TableWatch({ ...owner, text: JSON.stringify({ id: 'лист', notes: 'zq-one-notes-zq' }) });
  watch.connections++;
  watch.http++;
  watch.frame(packet({ self: hero.id, tokens: [
    { ...hero, health: { current: 7 }, effects: [{ from: hero.id }] }, ally,
    { ...foe, enemy: { hp: { mode: 'status', value: 'wounded' } }, laid: [{ from: ally.id }] },
    { kind: 'mob', id: 'дух', master: { id: hero.id }, figure: { side: 'party' }, health: { current: 8 } },
  ], rolls: [{ authorId: hero.id, visibility: 'gm' }, { visibility: 'public' }],
  prompts: [{ to: hero.id, choices: [{ id: 'roll' }] }], outcome: event }));
  const ear = reads();
  ear.words.set('zq-one-notes-zq', new Set(['GET /api/table/hero/texts', 'PUT /api/table/hero/texts']));
  watch.body('/api/table/hero', 200, JSON.stringify({ character: owner.text, campaign: 'Тракт' }));
  expect(watch.summoned).toBe(1);
  expect(watch.prompts).toBe(1);
  expect(watch.results).toBe(1);
  await watch.finish('владелец', ear);
});

const summoned = { kind: 'mob', id: 'дух', master: { id: hero.id }, figure: { side: 'party' },
  enemy: { ac: 14, hp: { mode: 'exact', current: 9, max: 10 } } };

it('Г5. КД и хиты на общей карточке союзного призыва открыты до перехода на сторону врага', () => {
  for (const role of ['guest', 'tv', owner] as const) {
    const watch = new TableWatch(role);
    const show = (token: object) => watch.frame(packet({ tokens: [hero, token] }));
    show(summoned);
    expect([...watch.problems]).toEqual([]);
    show({ ...summoned, figure: { side: 'enemy' }, enemy: {} });
    expect([...watch.problems]).toEqual([]);
    show({ ...summoned, figure: { side: 'enemy' } });
    expect([...watch.problems]).toEqual(['противник.ac', 'точные хиты врага']);
  }
});

it.each([
  [{ tokens: [hero, { ...summoned, figure: { side: 'enemy' }, enemy: {}, health: { current: 9 } }] }, 'чужая фигура.health'],
  [{ tokens: [hero, { ...summoned, master: { id: ally.id }, health: { current: 9 } }] }, 'чужая фигура.health'],
  [{ tokens: [hero, { ...summoned, enemy: { ...summoned.enemy, dc: 18 } }] }, 'противник.dc'],
  [{ tokens: [hero, { ...summoned, enemy: { hp: { ...summoned.enemy.hp, temp: 5 } } }] }, 'хиты врага.temp'],
  [{ tokens: [hero, { ...summoned, enemy: { hp: { mode: 'bar', max: 14 } } }] }, 'хиты врага.max'],
  [{ tokens: [hero, { ...foe, health: { current: 8 } }] }, 'чужая фигура.health'],
  [{ tokens: [hero, { ...foe, enemy: { ac: 19 } }] }, 'противник.ac'],
  [{ tokens: [hero, { ...foe, enemy: { hp: { mode: 'exact' } } }] }, 'точные хиты врага'],
  [{ tokens: [hero, { ...foe, effects: [{ label: 'Тайна' }] }] }, 'чужая фигура.effects'],
  [{ tokens: [hero, { ...foe, laid: [{ from: foe.id }] }] }, 'наложение врага на врага'],
  [{ tokens: [hero, { ...ally, health: { current: 7 } }] }, 'чужая фигура.health'],
  [{ tokens: [{ ...hero, effects: [{ retry: { dc: 12 } }] }] }, 'наложение.retry'],
  [{ rolls: [{ visibility: 'gm', authorId: ally.id }] }, 'личный бросок'],
  [{ rolls: [{ visibility: 'public', targetId: 'скрыт' }] }, 'невидимая фигура в броске'],
  [{ prompts: [{ to: hero.id, strike: { critical: true, total: 27 }, choices: [] }] }, 'критический удар.total'],
  [{ outcome: { ...event, unseen: true } }, 'узнаваемый источник из темноты'],
  [{ outcome: { ...event, results: [{ id: 'утаён' }] } }, 'невидимая цель в исходе'],
  [{ initiativeCall: { entries: {}, bonuses: { враг: 5 }, revision: 0 } }, 'чужая инициатива'],
  [{ gap: { rolls: [1] } }, 'стол.gap'],
  [{ field: [{ dc: 17 }] }, 'область.dc'],
  [{ prompts: [{ to: ally.id, choices: [] }] }, 'чужой вопрос'],
  [{ prompts: [{ to: hero.id, dc: 18, choices: [] }] }, 'вопрос.dc'],
  [{ prompts: [{ to: hero.id, choices: [{ use: 1 }] }] }, 'ответ.use'],
  [{ outcome: { ...event, secret: true } }, 'исход.secret'],
  [{ outcome: { ...event, shared: { kind: 'sum', total: 9, natural: 9 } } }, 'общий бросок с гранями или прибавкой'],
  [{ outcome: { ...event, results: [{ id: hero.id, damage: { kind: 'physical' } }] } }, 'вражеский бросок.damage'],
  [{ outcome: { ...event, actor: hero.id, results: [{ id: foe.id, save: { total: 4 } }] } }, 'враг.save'],
  [{ outcome: { ...event, blind: { after: { dc: 18 } } } }, 'последствие.dc'],
  [{ sheet: { characterId: 'чужой' } }, 'чужой лист · ? чужой'],
  [{ map: 'карта', fog: '0' }, 'целая карта под туманом'],
] as const)('Г5. Запрещённое поле в одном промежуточном сообщении %#', (changes, expected) => {
  const watch = observer();
  watch.frame(packet({ self: hero.id, ...changes }));
  watch.connections++;
  watch.frame(packet({ self: hero.id }));
  expect(watch.problems).toContain(expected);
});

it('Г5. Кости своего удара в ответ видны только тому, кому предложили реакцию, и только по самому врагу', () => {
  const asked = { prompts: [{ to: hero.id, by: foe.id, kind: 'reaction', choices: [] }] };
  const blow = (id: string) => ({ ...event, results: [{ id, damage: { kind: 'digital', formula: '1d8+4', total: 9 } }] });
  const seen = (role: ConstructorParameters<typeof TableWatch>[0], ...views: object[]) => {
    const watch = new TableWatch(role);
    for (const v of views) watch.frame(packet(v));
    return [...watch.problems];
  };
  const self = hero.id;
  expect(seen(owner, { self, ...asked }, { self, outcome: blow(foe.id) })).toEqual([]);
  const leak = ['вражеский бросок.damage'];
  expect(seen(owner, { self, outcome: blow(foe.id) })).toEqual(leak);
  for (const other of [hero.id, ally.id]) expect(seen(owner, { self, ...asked }, { self, outcome: blow(other) })).toEqual(leak);
  expect(seen('tv', { outcome: blow(foe.id) })).toEqual(leak);
});

it('Г5. Гостю и ТВ не передаются чужие файлы и хиты даже союзного духа', () => {
  for (const role of ['guest', 'tv'] as const) {
    const audit = new TableWatch(role);
    audit.frame(packet({ tokens: [{ ...summoned, health: { current: 9 } }] }));
    audit.body('/api/table/hero/texts', 200, '{}');
    expect([...audit.problems]).toEqual(['чужая фигура.health', 'чужой ответ листа']);
  }
});

it('Г5. Сначала дочитываем текущий HTTP. Чужая заметка, непрочитанный ответ и пустой перехват дают ошибку', async () => {
  const watch = observer(), ear = reads();
  ear.settled = async () => { ear.words.set('zq-two-notes-zq', new Set(['GET /api/table/hero'])); };
  await expect(watch.finish('владелец', ear)).rejects.toThrow(/Недоступные сведения/);
  await expect(observer().finish('телефон', { ...reads(), missed: ['GET /api'] })).rejects.toThrow(/Нет текста/);
  await expect(new TableWatch('tv').finish('ТВ', reads())).rejects.toThrow(/Нет перехвата/);
});

it('Г5. Владелец получает только собственный файл и только название кампании', () => {
  const watch = observer();
  watch.body('/api/table/hero', 200, JSON.stringify({ character: '{"id":"чужой"}', campaign: 'Тракт' }));
  expect([...watch.problems]).toContain('другой герой в файле · ? чужой');
  const another = observer();
  another.body('/api/table/hero', 200, JSON.stringify({ character: owner.text, campaign: { id: 'кампания' } }));
  expect([...another.problems]).toEqual(['HTTP.campaign']);
});

/* Герой с нуля: его номера нет ни в одном домашнем файле, его знает только телефон, где героя собрали. */
it('Г5. Герой, собранный прямо на этом телефоне, свой. Чужой с тем же именем виден по-прежнему', () => {
  const show = (watch: TableWatch, id: string) => {
    watch.frame(packet({ self: hero.id, tokens: [{ ...hero, name: 'Торвальд' }], sheet: { characterId: id } }));
    watch.body('/api/table/hero', 200, JSON.stringify({ character: JSON.stringify({ id, name: 'Торвальд' }), campaign: 'Тракт' }));
    return [...watch.problems];
  };
  const foreign = (id: string) => [`чужой лист · Торвальд ${id}`, `другой герой в файле · Торвальд ${id}`, 'HTTP.campaign'];
  expect(show(observer(), 'с нуля')).toEqual(foreign('с нуля'));
  const made = observer();
  made.also({ text: JSON.stringify({ id: 'с нуля' }) });
  expect(show(made, 'с нуля')).toEqual([]);
  expect(show(made, 'чужой')).toEqual(foreign('чужой'));
});

/* Кот вошёл по нику со второго телефона: героя с нуля знал только первый. */
it('Г5. Второй телефон того же игрока знает героев первого, телефон другого игрока нет', () => {
  const show = (watch: TableWatch, id: string) => {
    watch.frame(packet({ self: hero.id, tokens: [{ ...hero, name: 'Торвальд' }], sheet: { characterId: id } }));
    watch.body('/api/table/hero', 200, JSON.stringify({ character: JSON.stringify({ id, name: 'Торвальд' }), campaign: 'Тракт' }));
    return [...watch.problems];
  };
  const foreign = (id: string) => [`чужой лист · Торвальд ${id}`, `другой герой в файле · Торвальд ${id}`, 'HTTP.campaign'];
  const first = observer(), second = observer(), stranger = new TableWatch({ key: 'two', text: JSON.stringify({ id: 'лист соседа' }) });
  first.also({ text: JSON.stringify({ id: 'с нуля' }) });
  for (const next of [second, stranger]) next.after(first);
  expect(show(second, 'с нуля')).toEqual([]);
  expect(show(stranger, 'с нуля')).toEqual(foreign('с нуля'));
  // Увиденное у стола своим не становится: и третий телефон ловит чужую запись.
  expect(show(second, 'чужой')).toEqual(foreign('чужой'));
  const third = observer();
  third.after(second);
  expect(show(third, 'чужой')).toEqual(foreign('чужой'));
});

it('Г5. Проценты и сложность чужой цели видит только мастер, игрок лишь преимущество и помеху, общий экран ничего', () => {
  for (const role of [owner, 'tv', 'guest', 'gm'] as const) {
    const watch = new TableWatch(role);
    watch.frame({ type: 'ack', forecast: { query: 'прицел', legal: true, costs: [], targets: [{ id: 'враг', chance: 0.25, bonus: 5, dc: 15 }] } });
    expect([...watch.problems]).toEqual(role === 'gm' ? [] : role === 'tv' ? ['прогноз на общем экране'] : ['невидимая цель в прогнозе', 'числа чужой цели в прогнозе']);
  }
  const watch = observer();
  watch.frame({ type: 'view', view: { self: 'я', tokens: [{ id: 'я', kind: 'hero' }, { id: 'враг', kind: 'mob' }], battle: [{ id: 'я', cards: [] }] } as never });
  watch.frame({ type: 'ack', forecast: { query: 'прицел', legal: true, costs: [], targets: [{ id: 'враг', chance: null, bonus: null, dc: null, dis: true, why: ['Помеха: Лёжа'] }] } });
  expect([...watch.problems]).toEqual([]);
  watch.frame({ type: 'view', view: { self: 'я', tokens: [{ id: 'я', kind: 'hero' }, { id: 'скакун', kind: 'mob', master: { id: 'я', rule: 'own' } }], battle: [{ id: 'скакун', cards: [] }] } as never });
  expect([...watch.problems]).toEqual([]);
  watch.frame({ type: 'view', view: { self: 'я', tokens: [{ id: 'я', kind: 'hero' }, { id: 'враг', kind: 'mob' }], battle: [{ id: 'враг', cards: [] }] } as never });
  expect([...watch.problems]).toEqual(['чужие карточки боя']);
});
