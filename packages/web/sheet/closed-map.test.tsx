import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { View } from '@vtt/shared/table/protocol.ts';
import { ru } from '../src/table/ru.ts';

/* A phone without a browser: nothing is drawn, only what the sheet is told about the fight. */
const box: any = vi.hoisted(() => {
  const nothing = () => {};
  const node: any = { nodeType: 1, nodeName: 'DIV', tagName: 'DIV', namespaceURI: 'http://www.w3.org/1999/xhtml', textContent: '', style: {}, childNodes: [],
    setAttribute: nothing, removeAttribute: nothing, addEventListener: nothing, removeEventListener: nothing, appendChild: nothing, removeChild: nothing };
  node.ownerDocument = { nodeType: 9, addEventListener: nothing, removeEventListener: nothing, activeElement: null, documentElement: node, body: node,
    createElement: () => node, querySelector: () => null, querySelectorAll: () => box.windows ?? [], defaultView: globalThis };
  const store = new Map([['sheet.connected.v1', 'mira']]);
  Object.assign(globalThis, {
    window: globalThis, document: node.ownerDocument, HTMLElement: class {}, HTMLIFrameElement: class {}, history: { state: null, length: 1 },
    location: { search: '', origin: 'http://t', host: 't', hostname: 't', href: 'http://t/' }, getSelection: () => null,
    addEventListener: nothing, removeEventListener: nothing, requestAnimationFrame: () => 0, cancelAnimationFrame: nothing,
    matchMedia: (query: string) => ({ matches: !!box.upright && query.includes('portrait'), addEventListener: nothing, removeEventListener: nothing }),
    localStorage: { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, text: string) => { store.set(key, text); }, removeItem: (key: string) => { store.delete(key); } },
  });
  return { node, store, hero: { id: 'mira', updatedAt: 1, name: 'Мира' } };
});
vi.mock('@garizs/sheet-host', () => {
  const state = { chars: { mira: box.hero }, seated: { id: 'mira' }, currentId: 'mira', rollMode: 'normal', select() {}, notify: ({ text }: any) => { box.notice = text; } };
  return { useStore: Object.assign((pick: any) => pick(state), { getState: () => state }), useCurrent: () => box.hero, installTableSession: () => () => {},
    actCards: () => [], actsFor: () => [], derive: () => ({}), playPages: (_c: any, _sheet: any, choice: any) => ({ find: (key: string) => box.tile(key, choice) }),
    seatHero() {}, leaveTable() {}, TableProvider: ({ value, children }: any) => { box.told = value; return children; } };
});
vi.mock('./seated-hero.ts', () => ({ createSeatedHero: () => ({ root: 'campaign', get problem() { return box.problem ?? ''; }, kept: false, records: 'saved',
  see(next?: { fight?: View; closed?: string }) { if (next) { box.turn = next.fight?.turn; box.closed = next.closed; } }, commit: async () => box.problem, flush() {}, leave() {}, again() {} }) }));
vi.mock('../src/table/connection.ts', () => ({ installedSheet: false,
  tileSession: (view: View) => view, heroFetch() {},
  useTable: () => ({ view: box.view, status: 'ready', send: (command: any) => box.sent?.(command), setError() {}, images: new Map(), busy: false, error: '', ...box.line }) }));
vi.mock('../src/table/PlayerSignals.tsx', () => ({ PlayerSignals: ({ children }: any) => children, FigureLegend: () => null, SignalSettings: () => null }));
vi.mock('./SheetQuestion.tsx', () => ({ SheetQuestion: (props: any) => { box.question = props; return null; }, QuestionSign: () => null }));
vi.mock('./Rolls.tsx', () => ({ Rolls: () => null }));
vi.mock('./Abilities.tsx', () => ({ Abilities: () => null }));
vi.mock('./PlayLevel.tsx', () => ({ PlayLevel: (props: any) => { box.level = props; return null; } }));
vi.mock('./PlayRest.tsx', () => ({ PlayRest: () => null, RestEntry: () => null }));
vi.mock('../src/table/Ending.tsx', () => ({ EndingWord: () => null, useEnding: () => box.word }));
const { SessionProvider, useSession } = await import('./Session.tsx'), { lapsed } = await import('./sheet-aim.ts');
const Ear = () => { box.session = useSession(); return null; };

let root: Root;
afterEach(() => { root.unmount(); delete box.problem; delete box.line; delete box.word; delete box.upright; });
function phone() {
  root = createRoot(box.node);
  /** What the sheet hears of this frame: whether a fight is on, whether its screen is open, whose turn it is. */
  return (frame: Partial<View>) => {
    box.view = { self: 'h', sheet: { characterId: 'mira', build: 'b', revision: 0 }, tokens: [{ id: 'h', kind: 'hero' }], map: null, turn: null, ...frame };
    flushSync(() => root.render(<SessionProvider><Ear /></SessionProvider>));
    return [box.told.fighting, !!box.told.Battle, box.turn];
  };
}
const fight: Partial<View> = { initiative: { order: ['h'], round: 1, revision: 0 }, turn: 'h' };
/** Сбор всегда с местами: другого стол не присылает. */
const gathering = { initiativeCall: { id: 'call', entries: {} }, muster: { call: 'call', heroes: [] } } as unknown as Partial<View>;
const on = [true, true, 'h'], off = [false, false, null];
const ways: [string, Partial<View>][] = [
  ['занавес', { curtain: true, paused: true }], ['картинка', { paused: true }], ['туман', { fogged: true, paused: true }],
];

it.each(ways)('%s посреди боя не выводит лист из боя', (_, closed) => {
  const show = phone();
  // Правка под закрытой картой присылает ещё один такой же кадр.
  expect([fight, closed, { ...closed }, fight].map(show)).toEqual([on, on, on, on]);
});

it.each(ways)('%s: карта вернулась, и верят ей', (_, closed) => {
  const show = phone();
  expect([{}, closed, fight, closed, {}, closed].map(show)).toEqual([off, off, on, on, off, off]);
});

it('сбор на бой под занавесом остаётся на экране боя', () => {
  const show = phone(), muster = { muster: {} as View['muster'] };
  expect([muster, ways[0]![1], muster].map(show)).toEqual(Array(3).fill([false, true, null]));
});

/* Экран боя приходит со сбором, сразу, и держится, пока занавес прячет карту. */
it('бой зовёт лист к себе от сбора до конца', () => {
  const show = phone(), called = (frame: Partial<View>) => { show(frame); return box.told.called; };
  const calling = { initiativeCall: { entries: {} } as View['initiativeCall'] }, muster = { muster: {} as View['muster'] };
  expect([{}, calling, muster, fight, ways[0]![1], fight, {}].map(called)).toEqual([false, true, true, true, true, true, false]);
  expect(called({ ...fight, aside: ['h'] })).toBe(false);
});

it('слово об исходе и новый сбор под ним лист различает', () => {
  const show = phone(), told = (frame: Partial<View>) => { show(frame); return [box.told.called, box.told.fighting, box.told.gathering]; };
  const muster = { muster: {} as View['muster'] }, calling = { initiativeCall: { entries: {} } as View['initiativeCall'] };
  expect(told(fight)).toEqual([true, true, false]);
  box.word = 'Победа';
  expect([{}, muster, calling, {}].map(told)).toEqual([[true, false, false], [true, false, true], [true, false, true], [true, false, false]]);
});

it('в тумане пошёл отдых: бой уже кончился', () => {
  const show = phone(), fogged = ways[2]![1], rest = (phase: 'gather' | 'over') => ({ ...fogged, rest: { phase } as View['rest'] });
  expect([fight, rest('over'), rest('gather'), rest('over'), fogged].map(show)).toEqual([on, on, off, off, off]);
});

it('страницу открыли под занавесом: о бое ещё не известно', () => {
  expect([ways[0]![1], fight].map(phone())).toEqual([off, on]);
});

/* The owner, 25 December 2026: in a fight the player always has the battle screen, whatever is the matter with the sheet. */
it.each([['лист читается', ''], ['лист не загрузился', 'Герой не загрузился со стола. Повторяем.']])('%s: в бою всё равно экран боя', (_, problem) => {
  box.problem = problem;
  const show = phone();
  expect([fight, ways[0]![1], fight].map(show)).toEqual([on, on, on]);
  expect([box.told.status, box.told.stuck]).toEqual(problem ? ['attention', true] : ['connected', false]);
  expect([box.told.seated, typeof box.told.commit]).toEqual([true, 'function']);
});

/* The owner: between fights the player has the same screen as in a fight. */
it('между боями открыта та же карта, пока герой на ней стоит', () => {
  const show = phone(), hero = { id: 'h', kind: 'hero', movement: { speed: 30, spent: 0 } } as View['tokens'][number], here = { tokens: [hero] };
  const open = [false, true, null];
  // Под занавесом экран тот же и говорит, почему карты нет. Прежняя панель не возвращается.
  expect([here, { ...here, ...fight }, here, ways[0]![1], here].map(show)).toEqual([open, on, open, open, open]);
  // Сбор идёт на том же экране.
  expect(show({ ...here, ...gathering })).toEqual(open);
  expect([{ tokens: [{ ...hero, away: true }] } as Partial<View>,
    { ...here, aside: ['h'] }].map(show)).toEqual(Array(2).fill(off));
});

/* Экран боя один и у того, чей герой погиб: до сбора, на сборе, в бою. */
it('погибший герой: сбор инициативы не уводит с экрана боя', () => {
  const show = phone(), dead = { id: 'h', kind: 'hero', defeated: true, movement: { speed: 30, spent: 0 } } as View['tokens'][number], here = { tokens: [dead] };
  expect([here, { ...here, ...gathering }, { ...here, ...fight }].map(f => show(f)[1])).toEqual([true, true, true]);
});

/* Раньше браузер помнил выбор прежних экранов, и телефон с таким выбором попадал в бою на прежнюю панель. */
it('запомненный выбор прежних экранов на телефон не действует', () => {
  box.store.set('vtt.screens', 'old');
  const hero = { id: 'h', kind: 'hero', movement: { speed: 30, spent: 0 } } as View['tokens'][number], here = { tokens: [hero] };
  expect([here, { ...here, ...gathering }, { ...here, ...fight }].map(phone()).map(([, battle]) => battle)).toEqual(Array(3).fill(true));
  box.store.delete('vtt.screens');
});

/* Первый вечер: все садятся под заставкой, мастер её поднимает, и карта приходит сама, как у тех, кто сел при открытой. */
it('сел под заставкой или открыл под ней страницу: карта поднимется сама и один раз, а открытое окно не отнимет', () => {
  box.store.set('sheet.connected.v1', 'mira');
  const here: Partial<View> = { tokens: [{ id: 'h', kind: 'hero', movement: { speed: 30, spent: 0 } }] as unknown as View['tokens'] }, curtain = { ...here, ...ways[0]![1] };
  let entered = 0;
  const enter = () => { entered++; };
  const Page = () => { const { Invitation } = box.told; return <Invitation c={box.hero} sheet={{}} inCombat={false} enter={enter} />; };
  const seen = (frames: Partial<View>[]) => {
    entered = 0;
    root = createRoot(box.node);
    const counts = frames.map(frame => {
      box.view = { self: 'h', sheet: { characterId: 'mira', build: 'b', revision: 0 }, map: null, turn: null, ...frame };
      flushSync(() => root.render(<SessionProvider><Ear /><Page /></SessionProvider>));
      return entered;
    });
    root.unmount();
    return counts;
  };
  expect(seen([curtain, curtain, here, curtain, here])).toEqual([0, 0, 1, 1, 1]);
  // Страницу перезагрузили при открытой карте: игрок читал лист, он там и остаётся.
  expect(seen([here, curtain, here])).toEqual([0, 0, 0]);
  box.windows = [{ open: true }];
  expect(seen([curtain, here])).toEqual([0, 0]);
  delete box.windows;
  phone()({});
});

/* The player has added a copy from a file, and the table has put this key over to it. */
it('стол назвал по ключу места копию: телефон переходит к ней, но сперва дожидается ответа', async () => {
  const show = phone(), key = 'a'.repeat(48), kept = (name: string) => box.store.get(name);
  const settled = () => new Promise(done => setTimeout(done, 20));
  box.line = { credential: key };
  show({});
  expect(JSON.parse(kept('sheet.heroes.v1'))).toEqual([{ seat: 'sheet.seat.v1.mira', key, hero: 'h' }]);
  box.store.set('sheet.seat.v1.mira', key + ' ' + 'b'.repeat(48));
  box.store.set('sheet.return.v1', JSON.stringify([{ record: 'c.h', hero: 'h', nickname: 'Аня', characterId: 'mira', name: 'Мира', campaign: 'Берег' }]));
  const copy: Partial<View> = { self: 'k', sheet: { characterId: 'copy', transferId: 't' } as View['sheet'], tokens: [{ id: 'k', kind: 'hero', name: 'Мира 2' }] as View['tokens'] };
  box.line = { credential: key, busy: true };
  show(copy);
  await settled();
  expect(kept('sheet.connected.v1')).toBe('mira');
  box.line = { credential: key };
  show(copy);
  await settled();
  expect(kept('sheet.connected.v1')).toBe('copy/t');
  expect(JSON.parse(kept('sheet.heroes.v1'))).toEqual([{ seat: 'sheet.seat.v1.copy/t', key, hero: 'k' }]);
  expect([kept('sheet.seat.v1.copy/t'), kept('sheet.seat.v1.mira')]).toEqual([key, 'b'.repeat(48)]);
  // The former hero is still called by the same nickname.
  expect(JSON.parse(kept('sheet.return.v1')).map((row: any) => [row.record, row.characterId, row.name, row.nickname]))
    .toEqual([['c.k', 'copy', 'Мира 2', 'Аня'], ['c.h', 'mira', 'Мира', 'Аня']]);
});

/* The window of a new level comes by the word of the GM, not by what was open before the place was closed. */
const grown = (more: object) => ({ sheet: { characterId: 'mira', build: 'b', revision: 0, root: 'c/h', level: 5, ...more } as unknown as View['sheet'] });

it('окно повышения не открывается само после того, как место закрыли', () => {
  box.store.set('sheet.connected.v1', 'mira');
  const show = phone();
  show(grown({ grow: 6 }));
  box.told.level.open();
  show(grown({ grow: 6 }));
  expect(box.level.open).toBe(true);
  // Обычный обрыв связи выбор не трогает.
  box.line = { status: 'offline' };
  show(grown({ grow: 6 }));
  expect(box.level.open).toBe(true);
  box.line = { status: 'guest', view: undefined };
  show({});
  box.line = undefined; box.level = undefined;
  show(grown({}));
  expect(box.level.view.sheet.grow).toBeUndefined();
  expect(box.level.open).toBe(false);
});

it('сел за другого героя: окно повышения прежнего к нему не переходит', () => {
  box.store.set('sheet.connected.v1', 'mira');
  const show = phone();
  show(grown({ grow: 6 }));
  box.told.level.open();
  show(grown({ grow: 6 }));
  box.level = undefined;
  show(grown({ root: 'c/k' }));
  expect(box.level.open).toBe(false);
});

/* The GM removes the hero or closes the place while the phone is on the map: the player reads why at once and until he goes on. */
it('место закрыли: карты и боя нет, и слова не пропадают, когда телефон уснул и проснулся', () => {
  box.store.set('sheet.connected.v1', 'mira');
  const show = phone(), told = () => [box.told.ended, box.told.fighting, !!box.told.Battle, box.told.called];
  const line = (more: object) => { box.line = { view: undefined, ...more }; show({}); return told(); };
  const closed = [true, false, false, false];
  show(fight);
  // Обрыв связи не закрытие: карта на месте.
  expect(line({ status: 'offline' })).toEqual([false, true, true, true]);
  expect(line({ status: 'guest', error: ru.login })).toEqual(closed);
  expect(box.closed).toMatch(/Мастер закрыл это место/);
  expect([line({ status: 'offline' }), line({ status: 'connecting' }), line({ status: 'guest' })]).toEqual([closed, closed, closed]);
  // Место снова открылось.
  box.line = undefined;
  show(fight);
  expect(told()).toEqual([false, true, true, true]);
});

/* Вопрос, который держит бой, зовёт на карту. Номер зова слышит лист, см. TableBridge.asked. */
const ask = (id: string, kind = 'save') => ({ id, kind, ...(kind === 'check' && { asked: true as const }), to: 'h', label: 'Концентрация', at: 0, choices: [] });
const asks = (...prompts: ReturnType<typeof ask>[]): Partial<View> => ({ prompts });
const calmly: Partial<View> = { tokens: [{ id: 'h', kind: 'hero', movement: {} }] as unknown as View['tokens'] };
const after = (ms: number) => flushSync(() => { vi.advanceTimersByTime(ms); });

it.each([['в бою', fight], ['между боями', calmly]])('вопрос зовёт на карту один раз, вопросы подряд — это один уход, %s', (_, now) => {
  vi.useFakeTimers();
  try {
    const show = phone(), told = (frame: Partial<View>) => { show({ ...now, ...frame }); return box.told.asked; };
    expect([{}, asks(ask('a')), asks(ask('a')), asks(ask('a'), ask('c', 'check'))].map(told)).toEqual([undefined, 1, 1, 1]);
    // Ответ ушёл, следующий вопрос пришёл чуть позже.
    expect(told({})).toBe(1);
    after(800);
    expect(told(asks(ask('b')))).toBe(2);
    expect(told({})).toBe(2);
    after(2000);
    expect(box.told.asked).toBeUndefined();
  } finally { vi.useRealTimers(); }
});

it('отменённый мастером ответ: тот же вопрос пришёл снова и зовёт заново', () => {
  vi.useFakeTimers();
  try {
    const show = phone();
    show({ ...fight, ...asks(ask('a')) });
    const first = box.told.asked!;
    show(fight);
    after(3000);
    expect(box.told.asked).toBeUndefined();
    show({ ...fight, ...asks(ask('a')) });
    expect(box.told.asked).toBeGreaterThan(first);
  } finally { vi.useRealTimers(); }
});

it.each(ways)('%s увёл с неотвеченного вопроса: карта вернулась и зовёт к нему снова', (_, closed) => {
  vi.useFakeTimers();
  try {
    const show = phone(), question = asks(ask('a'));
    show({ ...fight, ...question });
    const first = box.told.asked!;
    show({ ...fight, ...closed, ...question });
    after(3000);
    expect(box.told.asked).toBeUndefined();
    show({ ...fight, ...question });
    expect(box.told.asked).toBeGreaterThan(first);
    // Занавес на миг: номер всё равно новый.
    const second = box.told.asked!;
    show({ ...fight, ...closed, ...question });
    show({ ...fight, ...question });
    expect(box.told.asked).toBeGreaterThan(second);
  } finally { vi.useRealTimers(); }
});

it('сам ушёл в лист, не ответив: занавес подняли, а за тот же вопрос не зовут', () => {
  vi.useFakeTimers();
  try {
    const show = phone(), question = asks(ask('a')), curtain = () => {
      show({ ...fight, ...ways[0]![1], ...question });
      after(3000);
      show({ ...fight, ...question });
    };
    show({ ...fight, ...question });
    flushSync(() => box.told.leftMap());
    curtain();
    expect(box.told.asked).toBe(1);
    // Коснулся метки и снова на карте: теперь уводит не он.
    flushSync(() => box.session.tableCall.call(ask('a')));
    expect(box.told.asked).toBe(2);
    curtain();
    expect(box.told.asked).toBeGreaterThan(2);
  } finally { vi.useRealTimers(); }
});

it('пока карта рассказывает бросок, игрок на ней, но не дольше пяти секунд, а начатый прицел не обрывают', () => {
  vi.useFakeTimers();
  try {
    const show = phone();
    show({ ...fight, ...asks(ask('a')) });
    show(fight);
    flushSync(() => box.session.tellBusy('roll'));
    after(4000);
    expect(box.told.asked).toBe(1);
    after(1500);
    expect(box.told.asked).toBeUndefined();
    show({ ...fight, ...asks(ask('b')) });
    show(fight);
    flushSync(() => box.session.tellBusy('aim'));
    after(20_000);
    expect(box.told.asked).toBe(2);
    flushSync(() => box.session.tellBusy(undefined));
    after(500);
    expect(box.told.asked).toBeUndefined();
  } finally { vi.useRealTimers(); }
});

/* The map answers in either position of the phone, so the roll is seen to its end in both. */
it('стоймя после ответа карта ждёт бросок так же, как лёжа', () => {
  vi.useFakeTimers();
  try {
    const show = phone(), roll = (what?: 'roll') => flushSync(() => box.session.tellBusy(what));
    for (const [no, upright] of [false, true].entries()) {
      box.upright = upright;
      show({ ...fight, ...asks(ask('q' + no)) });
      show(fight);
      after(500);
      roll('roll');
      after(3000);
      expect(box.told.asked).toBe(no + 1);
      roll();
      after(400);
      expect(box.told.asked).toBeUndefined();
    }
  } finally { vi.useRealTimers(); }
});

it('проверка мастера никуда не зовёт, пока игрок не тронул её метку, а отложенная отпускает', () => {
  const show = phone(), check = ask('c', 'check');
  show({ ...fight, ...asks(check) });
  expect([box.told.asked, box.question.map, box.question.onMap]).toEqual([undefined, true, false]);
  flushSync(() => box.question.onCall(check));
  expect(box.told.asked).toBe(1);
  flushSync(() => box.session.tableCall.drop());
  expect(box.told.asked).toBeUndefined();
});

/* The sign says «Броски: 2»: whoever has come by it stays for both. */
it('пришёл по метке проверок: на карте до ответа на все, потом один возврат', () => {
  vi.useFakeTimers();
  try {
    const show = phone(), a = ask('a', 'check'), b = ask('b', 'check');
    show({ ...fight, ...asks(a, b) });
    flushSync(() => box.question.onCall(a));
    expect(box.told.asked).toBe(1);
    show({ ...fight, ...asks(b) });
    after(3000);
    expect(box.told.asked).toBe(1);
    // Вопрос боя посреди проверок ухода с карты не добавляет.
    show({ ...fight, ...asks(b, ask('s')) });
    show({ ...fight, ...asks(b) });
    after(3000);
    expect(box.told.asked).toBe(2);
    show(fight);
    after(2000);
    expect(box.told.asked).toBeUndefined();
    // Следующая проверка сама никуда не зовёт и рядом с вопросом боя не держит.
    show({ ...fight, ...asks(ask('c', 'check'), ask('d')) });
    show({ ...fight, ...asks(ask('c', 'check')) });
    after(3000);
    expect(box.told.asked).toBeUndefined();
  } finally { vi.useRealTimers(); }
});

it('ушёл с проверок сам или закрыли карту: оставшаяся проверка после вопроса боя не держит', () => {
  vi.useFakeTimers();
  try {
    const show = phone(), check = ask('a', 'check'), held = () => {
      show({ ...fight, ...asks(check, ask('s')) });
      show({ ...fight, ...asks(check) });
      after(3000);
      expect(box.told.asked).toBeUndefined();
    };
    show({ ...fight, ...asks(check) });
    flushSync(() => box.question.onCall(check));
    flushSync(() => box.told.leftMap());
    held();
    flushSync(() => box.question.onCall(check));
    show({ ...fight, ...ways[0]![1], ...asks(check) });
    after(3000);
    held();
  } finally { vi.useRealTimers(); }
});

it.each(ways)('%s: вопрос приходит в сам лист, а открытая карта зовёт к нему', (_, closed) => {
  const show = phone(), question = asks(ask('a'));
  show({ ...fight, ...closed, ...question });
  expect([box.told.asked, box.question.map, box.question.view.prompts.length]).toEqual([undefined, false, 1]);
  show({ ...fight, ...question });
  expect([box.told.asked, box.question.map]).toEqual([1, true]);
});

it('обрыв и перезагрузка: вопрос на месте, и страница, открытая заново, сразу зовёт к нему', () => {
  let show = phone();
  const asked = { ...fight, ...asks(ask('a')) };
  show(asked);
  box.line = { status: 'offline', view: undefined };
  show(asked);
  expect([box.told.asked, box.told.status, box.question.disabled]).toEqual([1, 'offline', true]);
  delete box.line;
  show(asked);
  expect(box.told.asked).toBe(1);
  root.unmount();
  show = phone();
  show(asked);
  expect(box.told.asked).toBe(1);
});
