import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import type { Command, Token, View } from '@vtt/shared/table/protocol.ts';
import type { RestHero, RestView } from '@vtt/shared/table/rest.ts';

const chosen = vi.hoisted(() => ({ props: undefined as any }));
vi.mock('@garizs/sheet-host', () => ({
  derive: () => ({ resources: [{ id: 'ki', name: 'Ци' }], actVars: {} }), restSong: () => 6,
  TableRest: (props: object) => { chosen.props = props; return <i data-part="table-rest" />; },
  campaignCharacter: (hero: { copy: string }) => hero.copy, useStore: { getState: () => ({ notify() {} }) },
}));
vi.mock('./Session.tsx', () => ({ useSession: () => session }));
vi.mock('../src/table/connection.ts', () => ({ installedSheet: false }));
const { PlayRest, RestEntry } = await import('./PlayRest.tsx');
const { foldRest, seeRest } = await import('../src/table/rest-fold.ts');
const { stopNews } = await import('../src/table/RestWait.tsx');

let session: any;
const [mira, lev, ivar, ida] = ['Мира', 'Лев', 'Ивар', 'Ида'].map((name, i) => ({ id: 'h' + i, name, color: '#68dcca', portrait: null }));
const me = { ...mira!, kind: 'hero', x: 1, y: 1, health: { current: 12, max: 38, temp: 0 }, healthRevision: 3, slots: { revision: 7, levels: [] } } as Token;
const heroes = (...states: (RestHero['state'] | Partial<RestHero>)[]): RestHero[] => states.map((state, i) =>
  ({ ...[mira, lev, ivar, ida][i]!, ...(typeof state === 'string' ? { state } : { state: 'wait' as const, ...state }) }));
const rest = (more: Partial<RestView>): RestView => ({ id: 'rest-1', kind: 'long', phase: 'gather', heroes: heroes('wait', 'ready', 'wait', 'wait'), ...more });
const table = (more: Partial<RestView>, view: Partial<View> = {}): View => ({ self: 'h0', tokens: [me], map: null, turn: null, paused: false,
  sheet: { revision: 5 }, rest: rest(more), ...view }) as View;
let sent: Command[];
const show = (view: View, props: object = {}) => renderToStaticMarkup(
  <PlayRest view={view} images={new Map()} send={command => { sent.push(command); }} disabled={false} c={{} as never} {...props} />);

beforeEach(() => {
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, text: string) => storage.set(key, text) });
  foldRest();
  sent = [];
  chosen.props = undefined;
});

it('invites whoever has not answered', () => {
  const html = show(table({ by: 'Лев' }));
  for (const text of ['Лев предлагает долгий отдых', 'Отдыхаю', 'Не сейчас', 'Готовы 1 из 4']) expect(html).toContain(text);
  expect(html).not.toContain('Передумал');
  expect(show(table({}))).toContain('Мастер предлагает долгий отдых');
});

it('keeps one camp behind every step, darker and still where numbers are chosen', () => {
  const steps = [table({}), table({ phase: 'rest', heroes: heroes('ready', 'wait') }), table({ phase: 'rest', heroes: heroes('done', 'ready') }), table({ phase: 'over', heroes: heroes('done') })];
  const camps = steps.map(view => /<dialog[^>]*data-tone="dark"[^>]*><div class="camp"[^>]*>/.exec(show(view))?.[0] ?? '');
  expect(camps.map(camp => [camp.includes('data-rest="long"'), camp.includes('data-quiet')])).toEqual([[true, false], [true, true], [true, false], [true, false]]);
  expect(show(table({ kind: 'short' }))).toContain('data-rest="short"');
});

it('names those who are awaited and keeps silent about the rest', () => {
  const html = show(table({ by: 'Мира', heroes: heroes('ready', 'ready', 'wait', 'wait') }));
  for (const text of ['Долгий отдых', 'Готовы 2 из 4', 'Ждём: Ивар, Ида', 'Передумал']) expect(html).toContain(text);
  expect(html).not.toContain('Отдыхаю');
  const out = show(table({ heroes: heroes('ready', 'ready', 'wait', 'out') }));
  for (const text of ['Готовы 2 из 3', 'без отдыха']) expect(out).toContain(text);
});

it('says why the hero stays without a rest, and that the GM has answered for the player', () => {
  for (const [why, text] of [[{ why: 'soon', wait: 960 }, 'ждать 16 ч'], [{ why: 'down' }, 'Сначала лечение'], [{ why: 'dead' }, 'погиб'], [{}, 'без вас']] as const) {
    const html = show(table({ heroes: heroes({ state: 'out', ...why }, 'ready') }));
    expect(html).toContain('Без отдыха');
    expect(html).toContain(text);
  }
  const marked = show(table({ heroes: heroes({ state: 'ready', byGm: true }, 'wait') }));
  for (const text of ['Мастер отметил вас', 'Выберу сам']) expect(marked).toContain(text);
});

it('gives the choice to the sheet and sends its result with the numbers it was counted from', () => {
  const short = { kind: 'short', phase: 'rest', heroes: heroes('ready', 'done') } as const;
  const html = show(table({ ...short, dice: [{ die: 6, face: 4 }] }), { disabled: true });
  expect(html).toContain('data-part="table-rest"');
  expect(chosen.props).toMatchObject({ kind: 'short', rest: 'rest-1', dice: [{ die: 6, face: 4 }], stale: false, disabled: true });
  show(table(short));
  chosen.props.onDie(8);
  chosen.props.onResult({ profile: { name: 'Мира' }, own: '{}', hero: { copy: 'copy' } }, true);
  expect(sent).toEqual([
    { type: 'rest', id: 'h0', change: { kind: 'die', rest: 'rest-1', die: 8 } },
    { type: 'rest', id: 'h0', change: { kind: 'result', rest: 'rest-1', done: true, result: { base: { sheet: 5, health: 3, slots: 7 }, profile: { name: 'Мира' }, own: '{}', character: 'copy' } } }]);
  const done = show(table({ phase: 'rest', heroes: heroes('done', 'ready', 'ready') }));
  for (const text of ['Готовы 1 из 3', 'Ждём: Лев, Ивар', 'Вернуться к выбору']) expect(done).toContain(text);
  expect(done).not.toContain('table-rest');
});

it('steps aside: a folded screen keeps the sheet at work, a question and a fight come first', () => {
  const choosing = table({ phase: 'rest', heroes: heroes('ready', 'ready') });
  foldRest('rest-1:h0:gather:wait');
  const strip = show(table({}));
  expect(strip).toContain('Ждут вас: долгий отдых');
  expect(strip).not.toContain('<dialog');
  // Another moment of the same rest opens it again.
  expect(show(choosing)).toContain('<dialog');
  foldRest('rest-1:h0:rest:ready');
  expect(show(choosing)).toMatch(/<div hidden=""><i data-part="table-rest">/);
  foldRest();
  const asked = show({ ...choosing, prompts: [{ to: 'h0' }] } as View);
  expect(asked).toContain('data-part="table-rest"');
  expect(asked).not.toContain('<dialog');
  for (const fight of [{ initiative: {} }, { initiativeCall: {} }, { muster: {} }]) expect(show({ ...choosing, ...fight } as View)).not.toContain('rest');
});

it('shows once what the rest has given and why there was none', () => {
  const over = table({ phase: 'over', heroes: heroes('done', 'done'), gains: [{ what: 'hp', from: 12, to: 38, max: 38 }, { what: 'slot', level: 1, n: 2 },
    { what: 'resource', id: 'ki', n: 3 }, { what: 'exhaustion', from: 2, to: 1 }, { what: 'dice', die: 6, n: 2 }, { what: 'ended', name: 'Доспехи мага' }] });
  const html = show(over);
  for (const text of ['Долгий отдых окончен', 'Хиты 12 → 38', 'Ячейки 1 уровня +2', 'Ци +3', 'Истощение 2 → 1', 'Кости хитов к6 +2', 'Закончилось: Доспехи мага', 'Дальше']) expect(html).toContain(text);
  seeRest('rest-1:h0');
  expect(show(over)).not.toContain('окончен');

  const stopped = rest({ id: 'rest-2', phase: 'off', stopped: 'gm', text: 'Здесь опасно' });
  expect(show(table(stopped))).not.toContain('<dialog');
  expect([stopNews(stopped, 'rest-2:h0'), stopNews(stopped, 'rest-2:h0')]).toEqual(['Мастер отклонил отдых. Здесь опасно', undefined]);
  expect(stopNews(rest({ stopped: 'fight' }), 'rest-3:h0')).toBe('Отдых прерван: начался бой');
  expect(stopNews(rest({ id: 'rest-4', phase: 'off', stopped: 'broken', text: 'Вас прервали' }), 'rest-4:h0')).toBe('Мастер прервал отдых. Вас прервали');
});

it('calls a rest from the sheet, unless there is a reason against it', () => {
  const entry = (view: Partial<View>, more: object = {}) => {
    session = { view: { ...table({}), rest: undefined, ...view }, disabled: false, busy: false, error: '', send() {}, ...more };
    return renderToStaticMarkup(<RestEntry c={{} as never} sheet={{} as never} kind="short" onClose={() => {}} />);
  };
  const free = entry({});
  for (const text of ['Короткий отдых', 'Долгий отдых']) expect(free).toContain(text);
  expect(free).not.toContain('disabled');
  expect(entry({ restWait: 960 })).toContain('Через 16 ч');
  expect(entry({ tokens: [{ ...me, health: { current: 0, max: 38, temp: 0 } }] })).toContain('Сначала лечение');
  expect(entry({}, { disabled: true, error: 'Нет связи.' })).toContain('Нет связи.');
  expect(entry({ initiative: {} } as Partial<View>)).toContain('Только вне боя');
  // The curtain hides the queue, and the sheet alone knows of the fight.
  expect(entry({ paused: true, sheet: { fights: true } } as Partial<View>)).toContain('Только вне боя');
  // Somebody has already called: the invitation is opened instead of a second choice.
  expect(entry({ rest: rest({}) })).not.toContain('Короткий отдых');
});
