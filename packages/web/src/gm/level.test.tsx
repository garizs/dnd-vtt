import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { colors, command, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { GmUi } from '../table/Ui.tsx';
import { GmParty } from './GmParty.tsx';
import { LevelButton, LevelMark, LevelPanel } from './GmLevel.tsx';
import { inFight, levelCommand, levelRows, reached } from './level.ts';

vi.mock('../table/connection.ts', () => ({ confirmDesktop() {}, tileSession() {}, libraryFetch() {}, masterFetch() {}, logPage() {} }));

const uuid = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const [mira, ivar, lev, ada, guest] = [1, 2, 3, 4, 5].map(uuid) as [string, string, string, string, string];
const token = (id: string, name: string): Token => ({ id, name, kind: 'hero', portrait: null, color: colors[0], x: 1, y: 1 });
const view = (more: Partial<View> = {}): View => ({
  tokens: [token(mira, 'Мира'), token(ivar, 'Ивар'), token(lev, 'Лев'), token(ada, 'Ада'), token(guest, 'Гость')], map: null, turn: null, fogRevision: 0, aside: [ada],
  heroDesk: { [ada]: { level: 20 }, [lev]: { level: 5, grow: 6, choosing: true }, [ivar]: { level: 5, grow: 6 }, [mira]: { level: 5, short: true } }, ...more,
});
const none = new Map<string, string>(), send = () => {}, fight: Partial<View> = { initiative: { order: [], round: 1, revision: 1 } };
/** The way to a level between the fights: closed with the reason while there is a fight somewhere. */
const call = (shown: View) => /<div data-part="level-call">.*?<\/button>/.exec(renderToStaticMarkup(<GmUi><GmParty view={shown} images={none} send={send} disabled={false} /></GmUi>))?.[0] ?? '';
const panel = (shown: View) => renderToStaticMarkup(<GmUi><LevelPanel rows={levelRows(shown, none)} send={send} disabled={false} /></GmUi>);

it('names every hero with a sheet and what can be done about his level', () => {
  expect(levelRows(view(), none).map(({ face, state, level, to, short, aside }) => [face.name, state, level, to, !!short, !!aside])).toEqual([
    ['Мира', 'can', 5, 6, true, false], ['Ивар', 'given', 5, 6, false, false], ['Лев', 'choosing', 5, 6, false, false], ['Ада', 'top', 20, 21, false, true]]);
  const page = panel(view());
  for (const words of ['5 → 6', 'уровень дан', 'выбирает', '20 уровень', 'не с нами', 'данных книги нет', 'Повысить: Мира', 'Отозвать: Ивар', 'Отозвать: Лев']) expect(page).toContain(words);
  for (const words of ['Повысить: Ада', 'Гость', 'Повысить всех']) expect(page).not.toContain(words);
  expect(panel(view({ heroDesk: { [mira]: { level: 5 }, [ivar]: { level: 7 } } }))).toContain('Повысить всех');
});

it('gives no level in a fight, wherever it goes on', () => {
  expect(call(view())).not.toMatch(/disabled|После боя/);
  // The handout on the TV does not stop it.
  expect(call(view({ paused: true }))).not.toContain('disabled');
  const elsewhere = view({ live: view({ muster: { call: uuid(9), heroes: [] } }) });
  for (const shown of [view(fight), elsewhere]) expect(inFight(shown)).toBe(true);
  expect(call(elsewhere)).toMatch(/aria-disabled="true"[^]*После боя/);
  // In the fight itself the panel of the turn stands there.
  expect(call(view(fight))).toBe('');
  expect(call(view({ heroDesk: {} }))).toBe('');
  const one = (id: string, shown = view()) => renderToStaticMarkup(<GmUi><LevelButton view={shown} id={id} send={send} disabled={false} /></GmUi>);
  expect(one(mira)).toMatch(/Повысить уровень · 5 → 6[^]*данных книги нет/);
  expect(one(mira, view(fight))).toMatch(/aria-disabled="true"[^]*После боя/);
  expect(one(lev, view(fight))).toMatch(/Отозвать новый уровень[^]*Выбирает/);
  expect(one(lev, view(fight))).not.toContain('aria-disabled="true"');
  expect(one(ada)).not.toContain('button');
});

it('marks the hero in the list and tells once that he has grown', () => {
  const mark = (id: string) => renderToStaticMarkup(<LevelMark view={view()} id={id} />).replace(/<[^>]*>/g, '');
  expect([mira, ivar, lev, ada, guest].map(mark)).toEqual(['', 'новый уровень', 'выбирает', '', '']);
  const given = { level: 5, grow: 6 };
  expect([[undefined, { level: 6 }], [given, { level: 6 }], [given, { level: 5 }], [{ level: 6 }, { level: 5 }], [given, undefined]].map(([a, b]) => reached(a as never, b as never)))
    .toEqual([false, true, false, false, false]);
});

it('sends what the server understands', () => {
  for (const cmd of [levelCommand('grant', mira, ivar), levelCommand('revoke', lev)]) expect(command.safeParse(cmd).success).toBe(true);
});
