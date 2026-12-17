import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { CombatEvent, CombatRoll } from '@vtt/shared/table/combat-result.ts';
import { colors, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { combatFeed, createCombatFeeds } from './DisplayFeed.ts';
import { playback, sequence } from './DisplaySequence.ts';
import { DisplayRoll } from './DisplayRoll.tsx';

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
    { id: a, save: d20, saved: true, applied: 5 },
    { id: b, saved: false, applied: 7, absorbed: 3 },
  ],
};
function view(outcome?: CombatEvent): View {
  return { map: null, turn: actor, locationId: 'woods', tokens: [actor, a, b].map(hero), outcome };
}
function render(outcome: CombatEvent) {
  return renderToStaticMarkup(<DisplayRoll view={view(outcome)} />);
}

it('distinguishes attack outcomes from natural faces, and a miss has no damage step', () => {
  const attack = { id: a, attack: d20, hit: true, damage, applied: 7 };
  const event = { id: 'strike', label: 'Атака оружием', actor, results: [attack] };
  expect(sequence(event).map(f => f.kind)).toEqual(['attack', 'damage']);
  expect(render(event)).toContain('Попадание');
  const critical = render({ ...event, results: [{ ...attack, critical: true }] });
  for (const text of ['Мира → Волк', 'Критическое попадание', '1к20+4 · Преимущество', '>22<', '>4<', '>18<', '>8</s>']) {
    expect(critical).toContain(text);
  }
  expect(critical).not.toMatch(/tv-loss|tv-absorbed/);
  const miss = { ...event, results: [{ id: a, attack: d20, hit: false, amount: 0 }] };
  expect(sequence(miss)).toHaveLength(1);
  expect(render(miss)).toContain('Промах');
});

it('associates each save with one recipient, then shows the shared roll once and each actual loss', () => {
  expect(sequence(area).map(f => [f.kind, f.verdict, f.targets.map(r => r.id), f.roll?.total])).toEqual([
    ['save', 'saved', [a], 22], ['save', 'failed', [b], undefined], ['damage', undefined, [a, b], 10],
  ]);
  const html = render({ ...area, results: [{ id: a, applied: 0 }, { id: b, applied: 7, absorbed: 3 }] });
  expect(html).toMatch(/tv-loss">0.*tv-loss">−7.*tv-absorbed.*−3/);
  expect(html.match(/tv-face" /g)).toHaveLength(2);
  expect(html).toContain('>10<');
  expect(render({ ...area, results: [] })).toContain('>10<');
});

it('shows a physical roll without digital faces, and a capped healing gain separate from its total', () => {
  const heal = render({ id: 'heal', label: 'Лечащее слово', actor,
    results: [{ id: b, healing: { kind: 'physical', total: 8 }, applied: 3 }] });
  expect(heal).toMatch(/Лечение.*>8<.*Физический бросок.*tv-gain">\+3/);
  expect(heal).not.toMatch(/tv-faces|tv-loss|tv-absorbed/);
  expect(render({ id: 'wait', actor, label: 'Тайна', results: [{ id: a, pending: 'Секрет' }] })).toBe('');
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
  const html = renderToStaticMarkup(<DisplayRoll view={repeated} />);
  expect(html).toContain('Отменено');
  expect(html).not.toMatch(/tv-loss|tv-absorbed|tv-faces|dice-value/);
});

it('drops hidden targets permanently, including a hide and reveal in a single React batch', () => {
  const incoming = createCombatFeeds('display');
  incoming(view(area));
  incoming({ ...view(), tokens: [hero(actor), hero(b)] });
  const open = view();
  incoming(open);
  expect(combatFeed(open).events[0]?.results).toEqual([area.results[1]]);
  const html = renderToStaticMarkup(<DisplayRoll view={open} />);
  expect(html).toContain('Провал');
  expect(html).not.toMatch(/Волк|Успех|tv-faces/);
  incoming({ ...view(), tokens: [hero(a), hero(b)] });
  const after = view();
  incoming(after);
  expect(combatFeed(after).events).toEqual([]);
});

it('isolates player, GM and TV feeds and retires the queue on scene switch, pause or reconnect', () => {
  const secret = { ...area, private: true };
  expect(render(secret)).toBe('');
  const incoming = createCombatFeeds('gm');
  const gm = { ...view(secret), activeId: 'woods', preview: view() };
  incoming(gm);
  expect(combatFeed(gm).events).toEqual([secret]);
  expect(combatFeed(gm.preview).events).toEqual([]);
  expect(renderToStaticMarkup(<DisplayRoll view={gm} />)).toBe('');
  const draft = { ...view(), activeId: 'woods', locationId: 'cave', curtain: true };
  incoming(draft);
  expect(combatFeed(draft).events).toEqual([secret]);
  const live = { ...view(), activeId: 'cave', locationId: 'cave' };
  incoming(live);
  expect(combatFeed(live).events).toEqual([]);
  const player = { ...view(secret), self: actor };
  createCombatFeeds('play')(player);
  expect(combatFeed(player).events).toEqual([secret]);
  expect(renderToStaticMarkup(<DisplayRoll view={player} />)).toBe('');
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

it('shows only public free rolls with a still visible author and target', () => {
  const roll = { id: 'roll', author: actor, authorId: actor, targetId: a,
    visibility: 'public' as const, at: Date.now(), kind: 'physical' as const, total: 15 };
  const open = { ...view(), rolls: [roll] };
  expect(renderToStaticMarkup(<DisplayRoll view={open} />)).toContain('Физический бросок');
  for (const changes of [{ tokens: [hero(a)] }, { tokens: [hero(actor)] },
    { rolls: [{ ...roll, visibility: 'gm' as const }] }, { rolls: [{ ...roll, at: roll.at - 6000 }] }]) {
    expect(renderToStaticMarkup(<DisplayRoll view={{ ...open, ...changes }} />)).toBe('');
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
    expect(feed.queue).toHaveLength(26 * 3);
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

it('shows the server modifier and retained die, distinguishes mitigation from absorption and a zero loss', () => {
  const result = render({ ...area, results: [
    { id: a, amount: 5, applied: 5 }, { id: b, amount: 10, applied: 0, absorbed: 10 },
  ] });
  expect(result.match(/Урон снижен/g)).toHaveLength(1);
  expect(result).toMatch(/Общий урон.*Волк.*−5.*Урон снижен.*Страж.*tv-loss">0.*Временные хиты.*−10/);
  const attack = render({ actor, id: 'low', label: 'Лук', results: [
    { id: b, hit: false, attack: { ...d20, mode: 'disadvantage', natural: 8, total: 12,
      groups: [{ sign: 1, values: [8, 18], dropped: 1 }, { sign: 1, values: [4] }] } },
  ] });
  expect(attack).toMatch(/Промах.*>12<.*Помеха.*>8<\/b>.*>18<\/s>.*tv-modifier">4/);
  expect(attack.match(/<canvas/g)).toHaveLength(2);
});
