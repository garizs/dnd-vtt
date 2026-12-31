import { expect, it, vi } from 'vitest';
import type { CombatEvent, CombatRoll } from '@vtt/shared/table/combat-result.ts';
import { colors, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { combatFeed, createCombatFeeds } from './DisplayFeed.ts';
import { playback, sequence } from './DisplaySequence.ts';

vi.mock('./connection.ts', () => ({ mode: 'display', libraryFetch: vi.fn() }));

const d20: CombatRoll = {
  kind: 'digital', formula: '1d20+4', mode: 'advantage', natural: 18, total: 22,
  groups: [{ sign: 1, values: [8, 18], dropped: 0 }, { sign: 1, values: [4] }],
};
const damage: CombatRoll = { kind: 'digital', formula: '2d6', mode: 'normal', total: 10,
  groups: [{ sign: 1, values: [4, 6] }] };
const actor = 'Мира', a = 'Волк', b = 'Страж';
function hero(name: string): Token {
  return { id: name, name, kind: 'hero', portrait: null, color: colors[0], x: 0, y: 0 };
}
const area: CombatEvent = {
  id: 'blast', label: 'Дребезги', actor, shared: damage, results: [
    { id: a, save: d20, saved: true, amount: 5, types: [{ type: 'thunder', amount: 5 }] },
    { id: b, saved: false, amount: 10, types: [{ type: 'thunder', amount: 10 }] },
  ],
};
function view(outcome?: CombatEvent): View {
  return { map: null, turn: actor, locationId: 'woods', tokens: [actor, a, b].map(hero), outcome };
}
it('distinguishes attack outcomes from natural faces, and a miss has no damage step', () => {
  const attack = { id: a, attack: d20, hit: true, damage, amount: 10 };
  const event = { id: 'strike', label: 'Атака оружием', actor, results: [attack] };
  expect(sequence(event).map(f => f.kind)).toEqual(['attack', 'damage']);
  // PHB RU, с. 226. «Заражение» хитов не отнимает: показан бросок, а нуля нет. Погашенный урон остаётся нулём.
  expect(sequence({ ...event, results: [{ id: a, attack: d20, hit: true, amount: 0 }] }).map(f => f.kind)).toEqual(['attack']);
  expect(sequence({ ...event, results: [{ id: a, attack: d20, hit: true, amount: 0, types: [{ type: 'fire', amount: 0 }] }] }).map(f => f.kind)).toEqual(['attack', 'damage']);
  const miss = { ...event, results: [{ id: a, attack: d20, hit: false, amount: 0 }] };
  expect(sequence(miss)).toHaveLength(1);
});

it('associates each save with one recipient, then shows the shared roll once and each actual loss', () => {
  expect(sequence(area).map(f => [f.kind, f.verdict, f.targets.map(r => r.id), f.roll?.total])).toEqual([
    ['save', 'saved', [a], 22], ['save', 'failed', [b], undefined], ['damage', undefined, [a, b], 10],
  ]);
});

// Решение владельца: у врага видны итог, исход и урон с типом, кости только у ГМа.
it('plays the sum of a creature and its damage one after another', () => {
  const dealt = { id: actor, amount: 9, types: [{ type: 'slashing', amount: 5 }, { type: 'fire', amount: 4 }] };
  const event = { id: 'claw', label: 'Атака оружием', actor: a, results: [{ ...dealt, attack: { kind: 'sum' as const, total: 17 }, hit: true }] };
  expect(sequence(event).map(f => f.kind)).toEqual(['attack', 'damage']);
});

it('keeps quick successive events and corrects once, without restarting on unrelated views', () => {
  const incoming = createCombatFeeds('display');
  incoming(view(area));
  incoming(view({ ...area, id: 'again' }));
  const end = view();
  incoming(end);
  const feed = combatFeed(end);
  const start = feed.received.get(area.id)!;
  const duration = sequence(area).reduce((ms, frame) => ms + frame.duration, 0);
  expect(playback(feed, start)?.event.id).toBe(area.id);
  expect(playback(feed, start + duration)?.event.id).toBe('again');
  expect(playback(feed, start + duration * 2 + 1)).toBeUndefined();
  const undo = view({ ...area, undone: true });
  const prior = createCombatFeeds('display');
  prior(view(area));
  prior(undo);
  const repeated = view(area);
  prior(repeated);
  expect(combatFeed(repeated).events).toEqual([undo.outcome]);
});

it('drops hidden targets permanently, including a hide and reveal in a single React batch', () => {
  const incoming = createCombatFeeds('display');
  incoming(view(area));
  incoming({ ...view(), tokens: [hero(actor), hero(b)] });
  const open = view();
  incoming(open);
  expect(combatFeed(open).events[0]?.results).toEqual([area.results[1]]);
  incoming({ ...view(), tokens: [hero(a), hero(b)] });
  const after = view();
  incoming(after);
  expect(combatFeed(after).events).toEqual([]);
});

it('isolates player, GM and TV feeds and retires the queue on scene switch, pause or reconnect', () => {
  const secret = { ...area, private: true };
  const incoming = createCombatFeeds('gm');
  const gm = { ...view(secret), activeId: 'woods', preview: view() };
  incoming(gm);
  expect(combatFeed(gm).events).toEqual([secret]);
  expect(combatFeed(gm.preview).events).toEqual([]);
  const draft = { ...view(), activeId: 'woods', locationId: 'cave', curtain: true };
  incoming(draft);
  expect(combatFeed(draft).events).toEqual([secret]);
  const live = { ...view(), activeId: 'cave', locationId: 'cave' };
  incoming(live);
  expect(combatFeed(live).events).toEqual([]);
  const player = { ...view(secret), self: actor };
  createCombatFeeds('play')(player);
  expect(combatFeed(player).events).toEqual([secret]);
  for (const interruption of [{ locationId: 'cave' }, { paused: true }, { presentation: { image: 'x', caption: '' } }, null]) {
    const receive = createCombatFeeds('display');
    const first = view(area), after = view();
    receive(first);
    if (interruption) receive({ ...view(), ...interruption });
    (interruption ? receive : createCombatFeeds('display'))(after);
    expect(combatFeed(after).session).not.toBe(combatFeed(first).session);
    expect(combatFeed(after).events).toEqual([]);
  }
});

it('preserves the active save when a previous target disappears and never leaves hidden steps', () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(100);
  try {
    const send = createCombatFeeds('display');
    const initial = view(area);
    send(initial);
    const [first, second, last] = combatFeed(initial).queue;
    clock.mockReturnValue(first!.until + 600);
    const behindDoor = { ...view(), tokens: [hero(actor), hero(b)] };
    send(behindDoor);
    const pending = combatFeed(behindDoor).queue;
    expect(pending.map(({ kind, until }) => [kind, until])).toEqual([
      ['save', second!.until], ['damage', last!.until],
    ]);
    expect(JSON.stringify(pending)).not.toContain(a);
    const open = view({ ...area, private: true, id: 'secret' });
    send(open);
    expect(combatFeed(open).queue).toEqual(pending);
    const correction = view({ ...area, results: [area.results[1]!], undone: true });
    send(correction);
    expect(combatFeed(correction).queue.map(f => f.kind)).toEqual(['undone']);
  } finally {
    clock.mockRestore();
  }
});

it('keeps outstanding checks beyond the history limit and retires the queue after completion', () => {
  const send = createCombatFeeds('display');
  const clock = vi.spyOn(Date, 'now').mockReturnValue(20);
  try {
    for (let i = 1; i <= 26; i++) send(view({ ...area, id: String(i) }));
    const latest = view();
    send(latest);
    const feed = combatFeed(latest);
    // The roll that has begun stays, the others wait together with what has come of them.
    expect(new Set(feed.queue.map(({ event }) => event.id)).size).toBe(26);
    expect(playback(feed, 100)?.event.id).toBe('1');
    clock.mockReturnValue(feed.queue.at(-1)!.until);
    const next = view(area);
    send(next);
    expect(combatFeed(next).events).toHaveLength(24);
    expect(combatFeed(next).queue).toHaveLength(3);
  } finally {
    clock.mockRestore();
  }
});

it('catches up with the table when more than two actions wait, and leaves out nothing of them', () => {
  const clock = vi.spyOn(Date, 'now').mockReturnValue(0);
  try {
    const send = createCombatFeeds('display'), strike = (id: string): CombatEvent => ({ id, label: 'Когти', actor: a,
      results: [{ id: actor, attack: { kind: 'sum', total: 17 }, hit: true, amount: 9, types: [{ type: 'slashing', amount: 9 }] }] });
    const put = (event?: CombatEvent) => { const now = view(event); send(now); return combatFeed(now).queue; };
    put(strike('1'));
    const two = put(strike('2'));
    expect(two.map(({ event, kind, duration }) => [event.id, kind, duration])).toEqual([['1', 'attack', 3700], ['1', 'damage', 4100], ['2', 'attack', 3700], ['2', 'damage', 4100]]);
    clock.mockReturnValue(1000);
    put(strike('3'));
    const many = put({ ...area, id: '4' });
    expect(many.map(({ event, kind, whole }) => [event.id, kind, !!whole])).toEqual(
      [['1', 'attack', false], ['1', 'damage', false], ['2', 'damage', true], ['3', 'damage', true], ['4', 'damage', true]]);
    // What is read now ends sooner, but not at once. The last one has all its time.
    expect(many[0]!.until).toBeGreaterThan(1000);
    for (const { duration } of many) expect(duration).toBeGreaterThanOrEqual(1300);
    expect(many.at(-1)!.duration).toBe(4800);
    expect(many.at(-1)!.until).toBeLessThan(two.at(-1)!.until);
    // A miss and a save that nothing follows keep a step of their own.
    const miss = put({ ...strike('5'), results: [{ id: actor, hit: false, amount: 0 }, { id: b, saved: true }] });
    expect(miss.filter(({ event }) => event.id === '5').map(({ kind }) => kind)).toEqual(['attack', 'save']);
  } finally {
    clock.mockRestore();
  }
});

it('announces a spell that leaves something on the field, and its blow goes after it', () => {
  const cast = { id: 'c', actor: 'a', label: 'Божественное оружие', art: 'spell:spiritual-weapon', results: [] };
  expect(sequence(cast)).toEqual([{ kind: 'cast', targets: [], duration: 2400 }]);
  expect(sequence({ ...cast, private: true })).toEqual([]);
  expect(sequence({ ...cast, art: undefined })).toEqual([]);
  expect(sequence({ ...cast, named: true }).map(f => f.kind)).toEqual(['named']);
});

