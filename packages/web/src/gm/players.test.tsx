import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { colors, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { GmUi } from '../table/Ui.tsx';
import { CheckWindow, CloseSeat, GoldForm, Players, PlayersTool, Reseat } from './GmPlayers.tsx';
import { goldOf, playerRows, stillAsked, vacantOf, type Question } from './players.ts';

vi.mock('../table/connection.ts', () => ({ mode: 'gm', room: '', libraryFetch() {} }));

const hero = (id: string, name: string): Token => ({ id, name, kind: 'hero', x: 1, y: 3, color: colors[0], portrait: null });
const table: View = {
  map: null, turn: null, tokens: [hero('a', 'Мира'), hero('b', 'Ивар'), hero('c', 'Лев')], locationId: 'A', activeId: 'A',
  invite: 'http://192.168.1.10:8080/j/4711', online: ['a'], gmHeroes: ['c'], lobby: { sheetHeroes: ['b'], nicknames: { a: 'Сова' } },
};
const rowsOf = (patch: Partial<View> = {}) => playerRows({ ...table, ...patch }, new Map());
const none = { send() {}, disabled: false, onClose() {}, onDone() {} };
const open = (patch: Partial<View> = {}) => renderToStaticMarkup(<GmUi><Players view={{ ...table, ...patch }} images={new Map()} send={none.send} disabled={false} /></GmUi>);

it('строка говорит, кто ведёт героя, откуда он и где стоит', () => {
  const [mira, ivar, lev] = rowsOf();
  expect(mira).toMatchObject({ nick: 'Сова', seat: 'online', state: 'На связи', origin: 'Быстрый герой', place: 'B4', reseat: true, close: true });
  expect(ivar).toMatchObject({ seat: 'offline', state: 'Нет связи', origin: 'Лист', reseat: false, close: true });
  expect(lev).toMatchObject({ seat: 'gm', state: 'Ведёте вы', reseat: false, close: false });
  const aside = rowsOf({ aside: ['a', 'b'] });
  expect(aside[0]).toMatchObject({ state: 'На связи', place: 'Не с нами' });
  expect(aside[1]!.state).toBe('Не с нами');
  expect(aside[1]!.place).toBeUndefined();
});

it('вопрос снимается, когда на месте уже другой игрок, а золото достаётся герою, кто бы его ни вёл', () => {
  const money = { gp: 25, sp: 0, ep: 0, cp: 0, pp: 0 }, heroCards = { a: { money, revision: 3 } } as unknown as View['heroCards'];
  const seat = { id: 'a', holder: rowsOf()[0]!.holder }, still = (question: Question, patch: Partial<View> = {}) => {
    const view = { ...table, ...patch };
    return stillAsked(question, view, playerRows(view, new Map()));
  };
  const revoke: Question = { kind: 'revoke', ...seat }, gold: Question = { kind: 'gold', ...seat }, reseat: Question = { kind: 'reseat', ...seat, hero: 'c' };
  expect(still(revoke)).toBe(revoke);
  expect(still(revoke, { lobby: { sheetHeroes: [], nicknames: { a: 'Рысь' } } })).toBeUndefined();
  expect(still(revoke, { gmHeroes: ['a', 'c'] })).toBeUndefined();
  expect(still(revoke, { tokens: [] })).toBeUndefined();
  expect(still(gold, { heroCards, gmHeroes: ['a'] })).toBe(gold);
  expect(still(gold)).toBeUndefined();
  expect(still(reseat)).toBe(reseat);
  // Выбранного героя тем временем заняли: вопрос остаётся, выбор нет.
  expect(still(reseat, { gmHeroes: [] })).toEqual({ ...reseat, hero: undefined });
});

it('золото считается вместе с кошельком, лишнее не выдаётся', () => {
  expect(goldOf('5', 25)).toEqual({ gp: 5, note: 'После выдачи у героя будет 30 зм' });
  for (const empty of ['', '0']) expect(goldOf(empty, 25).gp).toBeUndefined();
  for (const wrong of ['-5', '1.5', 'сто', '1000000000']) expect(goldOf(wrong, 25)).toEqual({ note: 'Нужно целое число монет. Проверьте сумму.' });
});

it('пока ГМ готовит другую локацию, кнопка говорит, почему закрыта', () => {
  const html = open({ activeId: 'B' });
  for (const name of ['lobby-reseat', 'lobby-aside']) {
    const button = html.match(new RegExp(`<button [^>]*data-testid="${name}"[^>]*>`))![0];
    expect(button).toContain('aria-disabled="true"');
    expect(button).toContain('Сначала сцена игроков');
  }
});

it('место закрывает только второе нажатие, с объяснением', () => {
  expect(open()).not.toContain('data-testid="lobby-confirm"');
  const html = renderToStaticMarkup(<GmUi><CloseSeat id="a" {...none} /></GmUi>);
  expect(html).toContain('Телефон отключится');
  expect(html).toContain('data-testid="lobby-confirm"');
});

it('пересадить можно только на выбранного свободного героя', () => {
  expect(vacantOf(table)).toEqual([{ id: 'c', label: 'Лев · B4' }]);
  const form = (chosen?: string) => renderToStaticMarkup(<GmUi><Reseat row={rowsOf()[0]!} view={table} hero={chosen} onPick={() => {}} {...none} /></GmUi>)
    .match(/<button [^>]*data-testid="lobby-assign"[^>]*>/)![0];
  expect(form()).toContain('disabled');
  expect(form('c')).not.toContain('disabled');
});

it('без связи и пока ответ в пути, вопрос можно отменить, а отправить нельзя', () => {
  const money = { gp: 25, sp: 0, ep: 0, cp: 0, pp: 0 }, off = { ...none, disabled: true };
  for (const [question, confirm] of [
    [<GoldForm id="a" purse={{ money, revision: 3 }} {...off} />, 'reward-confirm'],
    [<CloseSeat id="a" {...off} />, 'lobby-confirm'],
    [<Reseat row={rowsOf()[0]!} view={table} hero="c" onPick={() => {}} {...off} />, 'lobby-assign'],
  ] as const) {
    const buttons = renderToStaticMarkup(<GmUi>{question}</GmUi>).match(/<button .*?<\/button>/gs)!;
    expect(buttons.filter(button => !button.includes('disabled')).map(button => button.replace(/<[^>]*>/g, ''))).toEqual(['Отмена']);
    expect(buttons.find(button => button.includes(`data-testid="${confirm}"`))).toContain('disabled');
  }
});

it('кнопка экрана боя показывает, сколько телефонов на связи, а отказ стола виден в самом окне', () => {
  const button = renderToStaticMarkup(<GmUi><PlayersTool view={table} /></GmUi>);
  expect(button).toContain('data-testid="invite-open"');
  expect(button).toContain('aria-label="Игроки, На связи · 1"');
  expect(renderToStaticMarkup(<CheckWindow view={table} error="Нет связи со столом" {...none} />)).toMatch(/role="alert">Нет связи со столом/);
  expect(open({ tokens: [] })).toContain('Пока никого. Покажите игрокам QR или назовите код.');
});
