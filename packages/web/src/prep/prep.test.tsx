import { creature } from '@garizs/dnd-core/data/creatures';
import { StatBlock } from '@garizs/dnd-ui/table/StatBlock';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { MonsterDetails, MonsterSummary } from '@vtt/shared/table/bestiary.ts';
import type { View } from '@vtt/shared/table/protocol.ts';
import { GmUi } from '../table/Ui.tsx';
import { prepUrl, readPrep } from './address.ts';
import { bookCard, byGm } from './book-card.ts';
import { byDanger, shownOf } from './book-list.ts';
import { Page } from './Prep.tsx';
import { PrepQueue } from './queue.ts';

vi.mock('../table/connection.ts', () => ({ confirmDesktop() {}, tileSession() {}, libraryFetch() {}, masterFetch() {}, logPage() {} }));

/** The words of the book are the server's, so here every trait has its name twice. */
function card(id: string) {
  const record = creature(id)!, summary = { id, name: record.name, size: 'Средний', type: 'тип', ac: record.ac, hp: record.hp.own ?? 1, cr: record.cr, page: 1 } as MonsterSummary;
  return bookCard({ summary, record, traits: (record.traits ?? []).map(({ name }) => ({ name, text: name })), text: 'Текст' } as MonsterDetails);
}
const act = (id: string, name: string) => card(id).acts.find(one => one.id === name);

it('адрес подготовки: страница и существо в нём, остальное остаётся на месте', () => {
  expect(readPrep('?prep=bestiary&mob=wolf')).toEqual({ page: 'bestiary', mob: 'wolf' });
  expect([readPrep(''), readPrep('?prep=nowhere')]).toEqual([undefined, undefined]);
  expect(prepUrl('https://table/gm?campaign=7&prep=scene&scene=9#x', { page: 'bestiary', mob: 'wolf' })).toBe('/gm?campaign=7&prep=bestiary&mob=wolf#x');
  expect(prepUrl('https://table/gm?prep=bestiary&mob=wolf')).toBe('/gm');
});

it('отметка «Сохранено» стоит первой на каждой вкладке и краснеет при сбое', () => {
  const top = (page: 'scenes' | 'mobs' | 'bestiary', saved: View['saved']) => renderToStaticMarkup(<GmUi><Page at={{ page }} view={{ tokens: [], map: null, turn: null, saved }} disabled={false} images={new Map()} queue={new PrepQueue(() => {})} /></GmUi>);
  for (const page of ['scenes', 'mobs', 'bestiary'] as const) {
    const bad = top(page, { n: 1, at: 5, bad: 'Мало места на диске' });
    const first = /<button[^>]*>/.exec(bad)![0];
    expect(first).toContain('data-testid="saves-open"');
    expect(first).toContain('data-state="bad"');
    expect(bad).toContain('Мало места на диске');
    expect(top(page, { n: 1, at: 5 })).toContain('data-state="ok"');
  }
});

it('отбор: вид, размер, опасность не выше, порядок от слабых', () => {
  const row = (name: string, family: string, size: string, cr: string) => ({ id: name, name, family, size, cr }) as MonsterSummary;
  const rows = [row('Дракон', 'dragon', 'Огромный', '17'), row('Волк', 'beast', 'Средний', '1/4'), row('Баран', 'beast', 'Средний', '1/4'), row('Стая крыс', 'swarm', 'Средний', '1/4'), row('Крыса', 'beast', 'Крошечный', '0')];
  const names = (filter: Partial<Parameters<typeof shownOf>[1]>) => shownOf(rows.toSorted(byDanger), { kind: null, size: '', top: 11, ...filter }).map(({ name }) => name);
  expect(names({})).toEqual(['Крыса', 'Баран', 'Волк', 'Стая крыс', 'Дракон']);
  expect([names({ kind: 'swarm' }), names({ size: 'Крошечный' }), names({ top: 0 }), names({ top: 1 }), names({ kind: 'dragon', top: 3 })])
    .toEqual([['Стая крыс'], ['Крыса'], ['Крыса'], ['Крыса'], []]);
  // A search comes from the server with the nearest name first, and it stays there.
  const found = [row('Они', 'giant', 'Большой', '7'), row('Пони', 'beast', 'Средний', '1/8')];
  expect(shownOf(found, { kind: null, size: '', top: 11 }).map(({ name }) => name)).toEqual(['Они', 'Пони']);
});

it('карточка: иммунитет к истощению стоит среди защит, SRD 5.1 p. 346', () => {
  const tired = { art: 'condition:exhaustion', name: 'Истощение', how: 'immune' };
  expect(card('skeleton').guards!.slice(-2)).toEqual([{ art: 'condition:poisoned', name: 'Отравленный', how: 'immune' }, tired]);
  expect(card('zombie').guards).not.toContainEqual(tired);
});

it('карточка: действия по частям, чего стол не разыгрывает — с книгой и числом', () => {
  const dragon = card('adult-red-dragon');
  expect(act('adult-red-dragon', 'bite')).toMatchObject({ title: 'Укус', effects: [{ formula: '2к10 + 8', type: 'piercing' }, { formula: '2к6', type: 'fire' }] });
  expect(act('adult-red-dragon', 'bite')!.book).toBeUndefined();
  expect(act('adult-red-dragon', 'legend-wing-attack')).toMatchObject({ group: 'legendary', price: { kind: 'label', text: '2 действия' } });
  // Легендарное, реакции и регенерацию стол разыгрывает сам: книги на них больше нет.
  expect([act('adult-red-dragon', 'legend-wing-attack')!.book, act('kraken', 'legend-ink-cloud')!.book]).toEqual([undefined, byGm]);
  // Сопротивление и регенерация уже стоят среди особенностей.
  expect(act('adult-red-dragon', 'legend-resist') ?? act('troll', 'regeneration')).toBeUndefined();
  expect(dragon.traits.map(({ name, book }) => [name, book])).toEqual([['Легендарное сопротивление', undefined], ['Легендарные действия', undefined]]);
  // «Атака хвостом» бьёт ударом той же карточки.
  expect(act('adult-red-dragon', 'legend-tail-attack')!.effects).toEqual(act('adult-red-dragon', 'tail')!.effects);
  expect(dragon.manual).toBe([...dragon.acts, ...dragon.traits].filter(one => one.book).length);
  expect(act('knight', 'parry')).toMatchObject({ group: 'reaction', price: { kind: 'reaction' } });
  expect([card('wolf').manual, card('troll').traits.at(-1)]).toEqual([0, { name: 'Регенерация', text: 'Регенерация' }]);
  expect(card('werewolf').guard).toContain('кроме посеребрённого оружия');
  expect(card('werebear').traits.map(({ name }) => name)).toEqual(expect.arrayContaining(['Облик «Медведь»']));
  // Имя удара об облике молчит, в каком облике им бьют, стоит под именем.
  expect(act('werebear', 'greataxe')).toMatchObject({ title: 'Секира', facts: expect.arrayContaining([{ kind: 'note', text: 'Облик: гуманоид, гибрид' }]) });
  expect(act('oni', 'multi')!.facts).toEqual(['Коготь × 2', 'или Глефа × 2'].map(text => ({ kind: 'note', text })));
  expect(act('wolf', 'bite')!.facts).not.toContainEqual(expect.objectContaining({ text: expect.stringContaining('Облик') }));
  const kraken = card('kraken'), html = renderToStaticMarkup(<GmUi><StatBlock view={kraken} /></GmUi>);
  expect(html.match(/data-part="book"/g)).toHaveLength(kraken.manual!);
  expect(html).toContain('Легендарные действия');
});
