import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { colors, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { GoldForm } from '../gm/GmPlayers.tsx';
import { GmUi } from '../table/Ui.tsx';
import { Lobby } from './Lobby.tsx';

vi.mock('../table/connection.ts', () => ({ mode: 'gm', room: '', confirmDesktop() {}, tileSession() {}, libraryFetch() {}, masterFetch() {}, logPage() {} }));

const money = { gp: 25, sp: 0, ep: 0, cp: 0, pp: 0 };
const hero = (id: string, name: string): Token => ({ id, name, kind: 'hero', x: 1, y: 3, color: colors[0], portrait: null });
const online = hero('a', 'Мира'), gone = hero('b', 'Ивар'), free = hero('c', 'Лев'), kept = hero('d', 'Ада');
const card = { level: 5, ac: 15, initiative: 2, size: 'medium', passivePerception: 12, darkvision: 0 } as NonNullable<View['heroCards']>[string];
const table: View = {
  map: null, turn: null, tokens: [online, gone, free, kept], locationId: 'A', activeId: 'A',
  invite: 'http://192.168.1.10:8080/j/4711', online: ['a'], gmHeroes: ['c', 'd'],
  lobby: { sheetHeroes: ['b'], nicknames: { a: 'Сова', d: 'Рысь' } },
};
const past: NonNullable<View['sessionResults']> = [{
  kind: 'dnd-result', version: 1, characterId: 'hero-private', transferId: 'file-private', name: 'Норин',
  hp: { current: 5, max: 14, temp: 0 }, slotsUsed: [1, 0, 0, 0, 0, 0, 0, 0, 0], inspiration: false, pactUsed: 0,
  resources: [], conditions: [], concentration: null, xp: 90, money: { ...money, gp: 40 }, inventory: [],
}];
const former = /сесси|сеанс|встреч|заявк|одобр|код отк|опыт/i;

function render(patch: Partial<View> = {}, disabled = false) {
  const html = renderToStaticMarkup(<GmUi><Lobby at={{ page: 'lobby' }} view={{ ...table, ...patch }} send={() => {}} images={new Map()} disabled={disabled} /></GmUi>);
  expect(html).not.toMatch(former);
  return html;
}
/** The row of one hero, up to the next one. */
const row = (html: string, { id }: Token) => html.split('data-testid="lobby-player"').find(part => part.startsWith(` data-id="${id}"`))!;

it('говорит, кто на связи, и закрывает место тому, у кого есть телефон или ник', () => {
  const html = render();
  expect(html).toContain('Герои · 4');
  expect(html).toContain('На связи · 1');
  for (const [who, state, closes] of [[online, 'На связи', true], [gone, 'Нет связи', true], [free, 'Ведёте вы', false], [kept, 'Ведёте вы', true]] as const) {
    expect(row(html, who), who.name).toContain(state);
    expect(row(html, who).includes('Закрыть место'), who.name).toBe(closes);
  }
  expect(row(html, online)).toContain('Ник Сова');
  expect(row(html, gone)).toMatch(/Лист · <span[^>]*>B4/);
});

it('пересадить можно героя без листа, пока он на связи и есть свободный', () => {
  const seats = (patch: Partial<View> = {}) => [online, gone, free, kept].filter(who => row(render(patch), who).includes('Пересадить'));
  expect(seats()).toEqual([online]);
  expect(seats({ online: [] })).toEqual([]);
  // Герой с ником ждёт своего игрока, герой с листом входит только со своим листом.
  expect(seats({ gmHeroes: ['d'] })).toEqual([]);
  expect(seats({ lobby: { ...table.lobby!, sheetHeroes: ['b', 'c'] } })).toEqual([]);
});

it('под занавесом и при картинке окно то же, QR есть всегда', () => {
  const html = render(), picture = { paused: true, presentation: { image: 'a', caption: '' } };
  expect(html).toContain('>4711</strong>');
  expect(html).toContain('Показать QR на ТВ');
  expect(render({ curtain: true })).toBe(html);
  const shown = render(picture);
  expect(shown).toContain('На ТВ, когда вернёте карту');
  expect(shown.replace(/<small class="gm-players-note".*?<\/small>/, '')).toBe(html);
  // Заставка закрывает и картинку: QR на ней виден.
  expect(render({ ...picture, curtain: true })).toBe(html);
  expect(render({ qr: true })).toContain('data-open="true"');
  expect(render({ qr: true })).toContain('Убрать QR с ТВ');
});

it('в бою честно говорит, что QR на ТВ не помещается', () => {
  const frame = { ...table, initiative: { order: ['a'], round: 1, revision: 1 } };
  expect(render({ preview: frame })).toContain('На ТВ после боя');
  expect(render({ preview: frame, curtain: true })).not.toContain('На ТВ после боя');
});

it('героя можно скачать, когда сервер готов отдать файл, а золото дать, когда известен кошелёк', () => {
  const heroCards = { a: { ...card, home: true as const }, b: { ...card, money, xp: 900, revision: 3 } };
  const html = render({ heroCards });
  expect(row(html, online)).toContain('Сохранить в файл');
  expect(row(html, online)).not.toContain('Дать золото');
  expect(row(html, gone)).toContain('Дать золото');
  expect(row(html, gone)).not.toContain('Сохранить в файл');
  const form = renderToStaticMarkup(<GoldForm id="b" purse={{ money, revision: 3 }} send={() => {}} disabled={false} onClose={() => {}} />);
  expect(form).toContain('Золотых монет');
  expect(form).toContain('После выдачи у героя будет 25 зм');
  expect(form).not.toMatch(former);
});

it('пока ГМ готовит другую локацию, золото и пересадка ждут', () => {
  const html = render({ activeId: 'B', heroCards: { a: { ...card, money, revision: 3 } } });
  expect(html).toContain('Вернитесь к сцене, которую видят игроки');
  for (const [name, closed] of [['lobby-reward', true], ['lobby-reseat', true], ['lobby-revoke', false]] as const) {
    expect(row(html, online).match(new RegExp(`<button [^>]*data-testid="${name}"[^>]*>`))![0].includes('disabled'), name).toBe(closed);
  }
});

it('итог прежней игры можно скачать, номера героя и файла не показаны', () => {
  const html = render({ sessionResults: past });
  expect(html).toContain('Итоги прежних игр');
  expect(html).toContain('Хиты 5/14 · Потрачено ячеек 1 · Золото 40 зм');
  expect(html).toContain('Скачать итоги · Норин');
  expect(html).not.toMatch(/hero-private|file-private/);
  expect(render()).not.toContain('Итоги прежних игр');
});

it('без связи со столом закрыта каждая кнопка, которая что-то ему шлёт', () => {
  const html = render({ sessionResults: past, heroCards: { a: { ...card, money, revision: 3, home: true } } }, true);
  const [lobby] = html.match(/<section [^>]*data-testid="lobby".*<\/section>/)!, buttons = lobby.match(/<button [^>]+>/g)!;
  expect(buttons.length).toBeGreaterThan(6);
  for (const button of [...buttons, html.match(/<button [^>]*data-testid="invite-toggle"[^>]*>/)![0]]) expect(button).toContain('disabled');
});

it('героя, чьего игрока нет, убирают с карты и возвращают, с живым телефоном тоже', () => {
  const press = (html: string, who: Token) => row(html, who).match(/<button [^>]*data-testid="lobby-aside"[^>]*>/)![0];
  const html = render({ aside: ['a', 'b'], tokens: [{ ...online, away: true }, { ...gone, away: true }, free, { ...kept, away: true }] });
  for (const who of [online, gone]) {
    expect(press(html, who)).toContain('data-on="true"');
    expect(row(html, who)).toContain('Снова с нами');
    expect(row(html, who)).toContain('Не с нами');
    expect(row(html, who)).not.toContain('Не на карте');
  }
  expect(row(html, online)).toContain('На связи');
  expect(row(html, gone)).not.toContain('Нет связи');
  expect(press(html, free)).toContain('data-on="false"');
  // Ещё не выбрал место: это другое.
  expect(row(html, kept)).toContain('Не на карте');
  expect(press(render({ activeId: 'B' }), online)).toContain('disabled');
});
