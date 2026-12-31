import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { colors, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { seatsOf, withLair } from '../table/battle-model.ts';
import { GmUi } from '../table/Ui.tsx';
import { decisionsOf } from './decisions.ts';
import { LairCalls, LairForm } from './GmLegends.tsx';

vi.mock('../table/connection.ts', () => ({ confirmDesktop() {}, tileSession() {}, libraryFetch() {}, masterFetch() {}, logPage() {} }));

const token = (id: string, kind: Token['kind'], x: number, y: number, more: Partial<Token> = {}): Token => ({
  id, name: id, kind, portrait: null, color: colors[kind === 'mob' ? 4 : 0], x, y, movement: { speed: 40, spent: 0 }, health: { current: 9, max: 9, temp: 0 }, ...more });
const dragon = token('Дракон', 'mob', 4, 4, { figure: { side: 'enemy', size: 'huge', facing: 0 }, lair: [{ id: 'lair:1', text: 'Магма бьёт из трещины' }] });
const near = token('Лада', 'hero', 8, 5), edge = token('Мира', 'hero', 9, 9), far = token('Лев', 'hero', 12, 5);
const view = (more: Partial<View> = {}): View => ({ tokens: [dragon, near, edge, far], map: null, turn: 'Мира', initiativeRevision: 3, online: ['Лада', 'Мира', 'Лев'],
  initiative: { order: ['Лада', 'Мира', 'Дракон', 'Лев'], scores: { Лада: 22, Мира: 20, Дракон: 14, Лев: 9 }, round: 2, revision: 3 },
  heroCards: Object.fromEntries(['Лада', 'Мира', 'Лев'].map(id => [id, { ac: 15 }])) as View['heroCards'], ...more });

it('логово — своя строка очереди после тех, у кого 20, и вызов с причиной', () => {
  const scene = view({ lairRow: { place: 2, ids: ['Дракон'], now: true }, gap: { key: 'k', lairs: [{ id: 'Дракон', acts: [{ id: 'lair:1', text: 'Магма', reason: 'Было в прошлом раунде' }, { id: 'lair:2', text: 'Дрожь' }] }] } });
  expect(withLair(scene, seatsOf(scene, new Map())).map(({ id, kind, now }) => [id, kind, !!now])).toEqual([['Лада', undefined, false], ['Мира', undefined, true], ['lair', 'lair', true], ['Дракон', undefined, false], ['Лев', undefined, false]]);
  expect(withLair(view(), seatsOf(view(), new Map()))).toHaveLength(4);
  const html = renderToStaticMarkup(<GmUi><LairCalls view={scene} images={new Map()} send={() => {}} disabled={false} /></GmUi>);
  expect(html).toContain('Было в прошлом раунде');
  expect(html.match(/data-part="lair-act"/g)).toHaveLength(2);
  expect(renderToStaticMarkup(<GmUi><LairForm token={dragon} disabled={false} onSave={() => {}} /></GmUi>)).toContain('Логово · 1');
});

it('вопросы мастеру: «всё-таки спасся», легендарное действие и ответ моба до урона', () => {
  const pass = { id: 'pass', pass: true as const };
  const prompts: View['prompts'] = [
    { id: 'a', kind: 'reaction', to: 'Дракон', label: 'Легендарное сопротивление', at: 1, secret: true, choices: [{ id: '0', label: 'Успех', pay: { id: 'resist', name: 'Легендарное сопротивление', n: 1 } }, pass] },
    { id: 'b', kind: 'reaction', to: 'Дракон', label: 'Легендарные действия', at: 2, secret: true, choices: [{ id: '0', label: 'Удар хвостом' }, { id: '1', label: 'Атака крыльями' }, pass] },
    { id: 'c', kind: 'reaction', to: 'Дракон', by: 'Лада', label: 'Меч', at: 3, secret: true, strike: { total: 19, armor: 18 }, choices: [{ id: '0', label: 'Парирование', armor: 20 }, pass] }];
  const { items, answer } = decisionsOf(view({ prompts }), new Map());
  expect(items.map(({ title }) => title)).toEqual(['Легендарное сопротивление', 'Легендарные действия', '19 ▸ 18 → 20']);
  for (const item of items) expect(item).toMatchObject({ who: { id: 'Дракон' }, hidden: { hint: 'Видите только вы' } });
  // The title names what is spent, so the button is one word.
  expect(items[0]!.choices[0]).toMatchObject({ name: 'Успех', price: undefined });
  expect(items[1]!.choices.map(({ name }) => name)).toEqual(['Удар хвостом', 'Атака крыльями', 'Не отвечать']);
  expect(items[2]).toMatchObject({ note: 'Меч · Спасёт', by: { id: 'Лада' } });
  expect(answer('b', '1')!.commands).toEqual([{ type: 'answerPrompt', id: 'Дракон', prompt: 'b', choice: '1' }]);
});
