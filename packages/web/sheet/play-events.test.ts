import type { ActiveEffect, RollPlan } from '@garizs/dnd-core/mechanic';
import { fileForArt } from '@garizs/dnd-ui/drawings';
import { expect, it } from 'vitest';
import type { CombatEvent, CombatRoll } from '@vtt/shared/table/combat-result.ts';
import type { Prompt } from '@vtt/shared/table/prompts.ts';
import { colors, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { battle, token } from '../../server/test/battle-fixture.ts';
import { ack } from '../../server/test/table-fixture.ts';
import { saveDue, tokenView, unitOf } from '../src/table/battle-model.ts';
import { marked } from '../src/table/effect-fixture.ts';
import { heldView } from '../src/table/told.ts';
import { deathOf, inTheAir, landedAt, platedAt, playEvent, saidOf, questionOf, signsAt, turnOf, untoldAt } from './play-events.ts';
import { effectViews } from './PlayEffects.tsx';

const hero = (id: string, more: Partial<Token> = {}): Token => ({ id, name: id, kind: 'hero', portrait: null, color: colors[0], x: 0, y: 0, ...more });
const mob = (id: string): Token => ({ ...hero(id), kind: 'mob', color: colors[4] });
const me = 'Мира', friend = 'Тор', wolf = 'Волк 2', dragon = 'Дракон';
const table = (more: Partial<View> = {}, own: Partial<Token> = {}): View =>
  ({ self: me, map: null, turn: me, tokens: [hero(me, own), hero(friend), mob(wolf), mob(dragon)], ...more });
const view = table();
const digital = (formula: string, total: number, natural: number | undefined, ...groups: { sign: number; values: number[]; dropped?: number }[]): CombatRoll =>
  ({ kind: 'digital', formula, mode: 'normal', total, groups, ...(natural && { natural }) });
const d20 = (face: number, bonus: number) => digital('1d20+' + bonus, face + bonus, face, { sign: 1, values: [face] }, { sign: 1, values: [bonus] });
const event = (more: Partial<CombatEvent>): CombatEvent => ({ id: 'e', actor: me, label: 'Рапира', results: [], ...more });
const fire = (amount: number) => [{ type: 'fire', amount }];

const strike = event({ results: [{ id: wolf, attack: d20(14, 5), hit: true, amount: 8, types: [{ type: 'piercing', amount: 8 }],
  damage: digital('1d8+3', 8, undefined, { sign: 1, values: [5] }, { sign: 1, values: [3] }) }] });

it('rolls the own attack on the plate, then the word, the dice and the number over the target', () => {
  const { fx, roll, until } = playEvent(view, strike, 1000), signs = fx.get(wolf)!;
  expect(roll).toMatchObject({ label: 'Рапира', total: 19, contextKind: 'attack', faces: [{ d: 20, v: 14 }], parts: [{ value: 14 }], verdict: 'Попал' });
  expect(signs).toMatchObject([{ kind: 'stamp', outcome: 'hit', good: true }, { kind: 'dice', faces: [{ d: 8, v: 5, type: 'piercing' }] },
    { kind: 'number', tone: 'damage', amount: 8, type: 'piercing' }]);
  const delays = signs.map(one => one.delay!);
  expect(delays).toEqual([...delays].sort((a, b) => a - b));
  expect(until).toBeGreaterThan(1000 + delays.at(-1)!);
  expect([...fx.keys()]).toEqual([wolf]);
  expect(playEvent(view, event({ results: [{ id: wolf, attack: d20(2, 5), hit: false }] }), 0).fx.get(wolf)).toMatchObject([{ outcome: 'miss', good: false }]);
  expect(playEvent(view, event({ results: [{ id: wolf, attack: d20(2, 5), hit: false, decoy: 'gone' }] }), 0).fx.get(wolf)).toMatchObject([{ outcome: 'miss', text: 'Двойник рассеян' }]);
});

it('does not throw the own dice of the player once more', () => {
  const hand = (roll: CombatRoll) => ({ ...roll, by: 'hand' }) as CombatRoll, [row] = strike.results as [CombatEvent['results'][number]];
  const { fx, roll } = playEvent(view, event({ results: [{ ...row, attack: hand(d20(14, 5)), damage: hand(row.damage!) }] }), 0);
  expect(roll).toMatchObject({ physical: true, note: 'Свои кубики', total: 19, faces: [{ d: 20, v: 14 }] });
  const [word, number] = fx.get(wolf)!;
  expect(word).toMatchObject({ kind: 'stamp', outcome: 'hit' });
  expect(word).not.toHaveProperty('delay');
  expect(number).toMatchObject({ kind: 'number', amount: 8 });
  // Only the total has been named, and sometimes the face.
  const total = (attack: CombatRoll) => playEvent(view, event({ results: [{ ...row, attack }] }), 0).roll;
  expect(total({ kind: 'physical', total: 25 })).toMatchObject({ physical: true, total: 25, parts: [] });
  expect(total({ kind: 'physical', total: 25, natural: 20 })).toMatchObject({ physical: true, parts: [{ value: 20 }] });
});

it('keeps the word back until the dice of the plate have really stopped', () => {
  const played = playEvent(view, strike, 1000), delays = (one: typeof played) => one.fx.get(wolf)!.map(sign => sign.delay!);
  expect(delays(inTheAir(played))).toEqual([]);
  // A second late: the word comes at once, everything after it keeps its distance.
  const late = landedAt(played, 1000, 2800), [first] = delays(played);
  expect(delays(late)).toEqual(delays(played).map(delay => delay - first!));
  expect(late.until).toBe(played.until + 1000);
});

it('shows of an enemy only the sum and the outcome', () => {
  const claw = event({ actor: wolf, label: 'Укус', results: [{ id: me, attack: { kind: 'sum', total: 16 }, hit: true, amount: 7, types: [{ type: 'piercing', amount: 7 }] }] });
  const { fx, roll } = playEvent(view, claw, 0);
  expect(roll).toMatchObject({ total: 16, verdict: 'Попал', parts: [] });
  expect(roll).not.toHaveProperty('faces');
  expect(fx.get(me)).toMatchObject([{ kind: 'stamp', outcome: 'hit' }, { kind: 'number', amount: 7 }]);
  // The sum does not come with a natural 20, so there is no plate either.
  const [{ attack: _, ...row }] = claw.results as [CombatEvent['results'][number]];
  const crit = playEvent(view, { ...claw, results: [{ ...row, critical: true }] }, 0);
  expect(crit.roll).toBeUndefined();
  expect(crit.fx.get(me)).toMatchObject([{ outcome: 'crit' }, { amount: 7 }]);
  // Somebody else's fight stays on the map.
  expect(playEvent(view, { ...claw, results: [{ ...claw.results[0]!, id: friend }] }, 0).roll).toBeUndefined();
});

const results: CombatEvent['results'] = [
  { id: me, save: d20(15, 2), saved: true, amount: 5, types: fire(5) }, { id: friend, saved: false, amount: 10, types: fire(10) },
  { id: wolf, saved: false, amount: 10, types: fire(10) },
];
it('gives everybody in an area an own save and an own number', () => {
  const breath = playEvent(view, event({ actor: dragon, label: 'Огненное дыхание', shared: { kind: 'sum', total: 10 }, results }), 0);
  expect(breath.roll).toBeUndefined();
  for (const { id, saved, amount } of results) {
    const [save, number] = breath.fx.get(id)!;
    expect(save).toMatchObject({ kind: 'save', ok: saved });
    expect(save).not.toHaveProperty('need');
    expect(number).toMatchObject({ kind: 'number', amount, type: 'fire' });
    expect(number!.delay).toBeGreaterThan(save!.delay ?? 0);
  }
  expect(breath.fx.get(me)![0]).toMatchObject({ face: 15, total: 17 });
  expect(breath.fx.get(friend)![0]).not.toHaveProperty('face');
  const shared = digital('2d6', 10, undefined, { sign: 1, values: [4, 6] });
  const own = playEvent(view, event({ label: 'Огненный шар', shared, results }), 0);
  expect(own.roll).toMatchObject({ total: 10, damageType: 'fire', formula: '2к6', faces: [{ d: 6, v: 4 }, { d: 6, v: 6 }] });
  expect(own.fx.get(wolf)).toMatchObject([{ kind: 'save' }, { kind: 'number' }]);
});

it('says that the enemy has held out when the thrown damage came to nothing, and is silent when a half of it did', () => {
  const thrown = (more: object) => playEvent(view, event({ results: [{ id: wolf, saved: true, damage: digital('1d6', 5, undefined, { sign: 1, values: [5] }), ...more }] }), 0).roll?.verdict;
  expect([thrown({}), thrown({ amount: 2, types: [{ type: 'fire', amount: 2 }] })]).toEqual(['Устоял', undefined]);
});

it('keeps the parts of one roll apart by type', () => {
  const d6 = (v: number) => digital('1d6', v, undefined, { sign: 1, values: [v] }) as NonNullable<CombatEvent['results'][number]['damageParts']>[number]['roll'];
  const { roll, fx } = playEvent(view, event({ results: [{ id: wolf, saved: false, amount: 9, types: [{ type: 'cold', amount: 5 }, { type: 'fire', amount: 4 }],
    damage: digital('1d6+1d6', 9, undefined, { sign: 1, values: [5] }, { sign: 1, values: [4] }),
    damageParts: [{ type: 'cold', roll: d6(5) }, { type: 'fire', roll: d6(4) }] }] }), 0);
  expect(roll).toMatchObject({ total: 9, groups: [{ type: 'cold', count: 1, total: 5 }, { type: 'fire', count: 1, total: 4 }], faces: [{ type: 'cold' }, { type: 'fire' }] });
  expect(fx.get(wolf)!.filter(one => one.kind === 'number')).toMatchObject([{ amount: 5, type: 'cold' }, { amount: 4, type: 'fire' }]);
});

it('does not repeat after the answer what was seen before it', () => {
  const bite = { id: me, attack: { kind: 'sum' as const, total: 16 }, hit: true, amount: 7, types: [{ type: 'piercing', amount: 7 }], asked: true as const };
  const first = playEvent(view, event({ actor: wolf, waiting: true, results: [bite] }), 0);
  const whole = event({ actor: wolf, results: [{ ...bite, after: { save: d20(8, 1), saved: false, prone: true } }] });
  const second = playEvent(view, whole, 9000, true);
  expect(second.roll).toMatchObject({ total: 9, contextKind: 'save', verdict: 'Не устоял' });
  expect(second.fx.get(me)).toMatchObject([{ kind: 'stamp', outcome: 'fail', good: false }]);
  const ids = (played: typeof first) => [...played.fx.values()].flat().map(one => one.id);
  expect(ids(second).filter(id => ids(first).includes(id))).toEqual([]);
  // Whoever has missed the beginning sees all of it, in the same order.
  expect(ids(playEvent(view, whole, 0)).slice(0, 2)).toEqual(ids(first));
  expect(playEvent(view, { ...whole, undone: true }, 5)).toEqual({ fx: new Map(), until: 5 });
});

it('names every sign once, also for two rays into one target', () => {
  const ray = { id: wolf, attack: d20(12, 6), hit: true, amount: 7, types: fire(7) };
  const { fx, roll } = playEvent(view, event({ results: [ray, ray, { ...ray, id: dragon, hit: false }] }), 0), ids = [...fx.values()].flat().map(one => one.id);
  expect(roll).toBeUndefined();
  expect(new Set(ids).size).toBe(ids.length);
  expect(fx.get(dragon)).toMatchObject([{ kind: 'dice', faces: [{ d: 20, v: 12 }] }, { outcome: 'miss' }]);
  // The rays strike one after another, a common healing comes to everybody at once.
  expect(fx.get(dragon)![0]!.delay).toBeGreaterThan(fx.get(wolf)![0]!.delay ?? 0);
  const heal = (id: string, amount: number) => ({ id, amount, healing: digital('1d4+3', amount, undefined, { sign: 1, values: [amount - 3] }, { sign: 1, values: [3] }) });
  const word = playEvent(view, event({ results: [heal(me, 5), heal(friend, 6)] }), 0);
  expect(word.fx.get(friend)).toMatchObject([{ kind: 'dice', faces: [{ type: 'healing' }] }, { tone: 'heal', amount: 6 }]);
  expect(word.fx.get(friend)!.map(one => one.delay)).toEqual(word.fx.get(me)!.map(one => one.delay));
});

it('says the whole healing on the plate when something heals the same creature together with the spell', () => {
  const heal = (amount: number) => playEvent(view, event({ actor: me, label: 'Лечение ран', results: [{ id: friend, amount, why: ['+5 Чаша'], healing: digital('1d8+3', 5, undefined, { sign: 1, values: [2] }, { sign: 1, values: [3] }) }] })).roll?.total;
  expect([heal(10), heal(5)]).toEqual([10, 5]);
});
it('shows the thrown temporary hit points like a healing, and says when the former ones stay', () => {
  const give = (more: object) => playEvent(view, event({ actor: me, label: 'Неутомимый', results: [{ id: me, amount: 7, temporary: true, healing: digital('1d8+3', 7, undefined, { sign: 1, values: [4] }, { sign: 1, values: [3] }), ...more }] }), 0);
  const grown = give({}), kept = give({ kept: 9 });
  expect([grown.roll, grown.fx.get(me)]).toMatchObject([{ label: 'Неутомимый', total: 7, effectKind: 'temp' }, [{ kind: 'number', tone: 'temp', amount: 7 }]]);
  expect(grown.roll).not.toHaveProperty('verdict');
  expect([{}, { kept: 9 }].map(more => saidOf(event({ results: [{ id: me, amount: 7, temporary: true, ...more }] })))).toEqual([undefined, 'Остаётся 9']);
  expect([kept.roll?.verdict, kept.fx.get(me)]).toEqual(['Остаётся 9', undefined]);
});

/** What stands over a figure from the beginning to the end, change by change. */
function shown(played: ReturnType<typeof playEvent>, id: string) {
  const seen: { at: number; kinds: string[] }[] = [];
  for (let next = 0, passed = 0; next !== Infinity; ({ next } = signsAt(played, passed))) {
    passed = next;
    const kinds = signsAt(played, passed).fx.get(id)?.map(one => one.kind) ?? [];
    if (kinds.join() !== seen.at(-1)?.kinds.join()) seen.push({ at: passed, kinds });
  }
  return seen;
}
it('gives the signs one by one: the number takes the place of the dice', () => {
  const played = playEvent(view, strike, 0), seen = shown(played, wolf);
  expect(seen.map(one => one.kinds)).toEqual([[], ['stamp'], ['dice'], ['number'], []]);
  expect(played.until).toBeGreaterThanOrEqual(seen.at(-1)!.at);
  // Somebody else's d20 lies over the figure, the word stands beside it.
  const friendly = playEvent(view, { ...strike, actor: friend }, 0);
  expect(shown(friendly, wolf).map(one => one.kinds)).toEqual([['dice'], ['dice', 'stamp'], ['number'], []]);
  // The second ray at the same figure waits until the first has been read.
  const ray = { ...strike.results[0]!, damage: undefined };
  expect(shown(playEvent(view, event({ results: [ray, ray] }), 0), wolf).map(one => one.kinds))
    .toEqual([['dice'], ['dice', 'stamp'], ['number'], ['dice'], ['dice', 'stamp'], ['number'], []]);
});

it('tells the hit points of two neighbours only after their dice have stopped and their numbers have come', () => {
  const breath = playEvent(view, event({ actor: dragon, label: 'Огненное дыхание', shared: { kind: 'sum', total: 22 }, results: [
    { id: me, save: d20(6, 3), saved: false, amount: 22, types: fire(22) }, { id: friend, save: d20(15, 2), saved: true, amount: 11, types: fire(11) }] }), 0);
  const over = (passed: number) => [...signsAt(breath, passed).fx].map(([id, list]) => [id, list.map(one => one.kind)]);
  expect(over(0)).toEqual([[me, ['save']], [friend, ['save']]]);
  const { ids, next } = untoldAt(breath, 0, false);
  expect(ids).toEqual([me, friend]);
  // The die turns for .7 s, then it is read.
  expect(next).toBeGreaterThan(1500);
  expect(over(next - 1)).toEqual([[me, ['save']], [friend, ['save']]]);
  expect(over(next)).toEqual([[me, ['number']], [friend, ['number']]]);
  expect(untoldAt(breath, next, false)).toEqual({ ids: [], next: Infinity });
  // Without damage the state is told as soon as the die has stopped.
  const hold = playEvent(view, event({ actor: dragon, results: [{ id: me, save: d20(6, 3), saved: false }, { id: friend, saved: true }] }), 0);
  expect(untoldAt(hold, 0, false).next).toBe(800);
  // The dice of the plate may fly longer than expected.
  const own = playEvent(view, strike, 0);
  expect([untoldAt(own, 60_000, true).ids, untoldAt(own, 60_000, false).ids]).toEqual([[wolf], []]);
});

it('tells the state of a hero at zero hit points from the marks of the table', () => {
  const zero = { current: 0, max: 20, temp: 0 }, fight = { initiative: { order: [], round: 1, revision: 1 } };
  const fall = (own: Partial<Token>, more: Partial<View> = {}) => table({ ...fight, ...more }, { health: zero, ...own });
  expect(deathOf(table({}, { health: { ...zero, current: 3 } }))).toBeNull();
  expect(deathOf(fall({}, { turn: wolf }))).toEqual({ state: 'wait', ok: 0, fail: 0 });
  expect(deathOf(fall({ deathSaves: { ok: 1, fail: 2 } }))).toEqual({ state: 'wait', ok: 1, fail: 2 });
  // While there are no turns nobody is waited for: the server takes a save at any moment.
  expect(deathOf(fall({ deathWait: true }, { initiative: undefined, turn: null }))).toMatchObject({ state: 'roll' });
  // A hero who has fallen in the own turn throws at the start of the next one, and the table asks for it itself.
  for (const own of [{}, { deathWait: true as const }]) expect(deathOf(fall(own))).toMatchObject({ state: 'wait' });
  expect(deathOf(fall({ deathSaves: { ok: 3, fail: 1 } }))).toMatchObject({ state: 'stable' });
  // The marks of a hero from a sheet come with the sheet.
  expect(deathOf(fall({}, { sheet: { deathSaves: { ok: 0, fail: 0, stable: true } } as View['sheet'] }))).toMatchObject({ state: 'stable' });
  expect(deathOf(fall({ deathSaves: { ok: 0, fail: 3 }, defeated: true }))).toMatchObject({ state: 'dead', fail: 3 });
  const zealot = fall({ raging: 'deathless' });
  expect(deathOf(zealot)).toBeNull();
  expect(saveDue(zealot, zealot.tokens[0]!)).toBe(false);
  expect(saveDue({ ...zealot, turn: null, masterTurn: true }, zealot.tokens[0]!)).toBe(false);
  expect(saveDue({ ...zealot, turn: null, initiative: undefined }, zealot.tokens[0]!)).toBe(true);
});

// PHB 2014 p. 197. The save comes with the own turn: the table throws for those it throws for, and asks the one with own dice.
// It does not tell whose turn it is while an unseen enemy acts, and takes no save then.
it('asks for the own die of a death save when the turn comes, and offers none on the turn of an unseen enemy', async () => {
  const { gm, player, guest, friend, foe, turn, hero, health } = await battle({ hp: { current: 5, max: 60, temp: 0 } });
  const sees = (mine: string, theirs: string) => {
    expect([deathOf(player.view)?.state, deathOf(guest.view)?.state]).toEqual([mine, theirs]);
    expect([player, guest].map(({ view }) => saveDue(view, token({ view } as typeof player)))).toEqual([mine === 'roll', theirs === 'roll']);
  };
  const throws = async (face: number) => {
    const [asked] = player.view.prompts!;
    expect(asked).toMatchObject({ to: hero, kind: 'save', label: 'Спасбросок от смерти', plan: { groups: [{ dice: [{ d: 20 }] }] } });
    expect(JSON.stringify(asked)).not.toContain('"dc"');
    expect(questionOf(player.view, asked!)).toMatchObject({ question: { kind: 'roll', from: 'Спасбросок от смерти' }, answers: [{ art: 'die:D20' }] });
    expect(guest.view).toMatchObject({ waitingFor: [{ id: hero }] });
    ack(await player.send({ type: 'answerPrompt', id: hero, prompt: asked!.id, choice: 'roll', context: player.view.locationId, roll: { by: 'hand', faces: [face] } }));
  };
  ack(await player.send({ type: 'habit', id: hero, dice: 'hand' }));
  await turn(foe);
  ack(await health(friend, { kind: 'set', current: 5, max: 20, temp: 0 }));
  for (const id of [hero, friend]) ack(await health(id, { kind: 'damage', amount: 5 }));
  ack(await gm.send({ type: 'hide', id: foe, hidden: true }));
  for (const { view } of [player, guest]) expect(view).toMatchObject({ turn: null, masterTurn: true });
  sees('wait', 'wait');
  expect(await health(hero, { kind: 'deathSave' }, player)).toMatchObject({ type: 'reject', reason: 'deathSave' });
  await turn(hero);
  await throws(11);
  sees('wait', 'wait');
  expect(deathOf(player.view)).toMatchObject({ ok: 1, fail: 0 });
  await turn(foe);
  sees('wait', 'wait');
  // The fight is over: at any moment, even after the save of the last turn.
  await turn(null);
  sees('roll', 'roll');
  ack(await health(hero, { kind: 'deathSave' }, player));
  await throws(1);
  expect(deathOf(player.view)).toMatchObject({ ok: 1, fail: 2 });
});

it('sorts what acts on the hero into help, harm and the own concentration', () => {
  const since = { round: 0, turn: '', n: 0 }, on = (id: string, uid: string, more: Partial<ActiveEffect> = {}) =>
    marked(id, { uid, on: me, since, ...more });
  const list = [on('spell:bless', 'a', { from: friend, until: [{ minutes: 1 }] }), on('spell:bless', 'b', { from: me, concentration: 'b' }), on('spell:bane', 'c'), on('spell:hex', 'd', { from: wolf }),
    on('spell:invisibility', 'e', { from: me }), on('condition:poisoned', 'f', { from: wolf })];
  const seen = effectViews(table({ clock: 0 }), hero(me, { effects: list }));
  expect(seen.map(one => one.tone)).toEqual(['good', 'own', 'bad', 'bad', 'good', 'bad']);
  expect(seen[0]).toMatchObject({ name: 'Благословение', from: friend, left: '1 минута', art: 'spell:bless' });
  expect(seen[1]).not.toHaveProperty('from');
  for (const { what, signs, left } of seen) expect((what || signs?.length) && left).toBeTruthy();
  expect(seen[0]!.signs).toMatchObject([{ kind: 'roll', add: '+1к4', say: 'броски атаки +1к4' }, { kind: 'roll', add: '+1к4', word: 'спасброски' }]);
});

it('shows the same state once, whoever has caused it', () => {
  const lying = (uid: string, from: string) => marked('condition:prone', { uid, on: me, from });
  const poisoned = marked('condition:poisoned', { uid: 'c', on: me, from: wolf });
  const seen = effectViews(view, hero(me, { effects: [lying('a', wolf), lying('b', dragon), lying('d', wolf), poisoned] }));
  expect(seen).toMatchObject([{ key: 'a', art: 'condition:prone', from: 'Волк 2, Дракон' }, { key: 'c', from: wolf }]);
});

it('says under the effect itself that one can break free of it', () => {
  const held = (uid: string) => marked('condition:restrained', { uid, on: me });
  const ways = (escapes: Token['escapes']) => effectViews(view, hero(me, { effects: [held('a'), held('b')], escapes })).map(one => one.way);
  expect(ways([{ uid: 'a', abilities: ['str'] }])).toEqual(['Вырваться: СИЛ', undefined]);
  expect(ways([{ uid: 'a', abilities: ['str', 'dex'] }, { uid: 'b' }])).toEqual(['Вырваться: СИЛ или ЛОВ', 'Вырваться']);
  expect(ways(undefined)).toEqual([undefined]);
});

const prompt = (more: Partial<Prompt>): Prompt => ({ id: 'p', kind: 'save', to: me, label: 'Огненный шар', at: 0, choices: [{ id: 'roll' }], ...more });
const plan = (flat: number, mode: RollPlan['mode']) => ({ kind: 'save', label: '', mode, critFrom: 20, groups: [{ flat, dice: [{ d: 20 }, { d: 20 }] }] }) as unknown as RollPlan;

it('keeps on the plate only the roll the table asks about, as long as it asks', () => {
  const shown = (id: string, more: Partial<CombatEvent>, at: number) => { const one = event({ ...more, id }); return { event: one, played: playEvent(view, one, at) }; };
  const old = shown('old', { actor: wolf, results: [{ id: me, attack: { kind: 'sum', total: 10 }, hit: false }] }, 0);
  const fell = shown('fell', { ...strike, waiting: true }, 100), all = [old, fell];
  const asked = (event?: string) => table({ prompts: [prompt({ event })] });
  expect(platedAt(all, view, 200)).toBe(fell);
  expect(platedAt(all, view, 60_000)).toBeUndefined();
  // «Щит?»: the new blow is not shown yet, and the former one must not pass for it.
  expect(platedAt(all, asked('next'), 200)).toBeUndefined();
  expect(platedAt(all, asked(), 200)).toBeUndefined();
  // «Добить или оглушить?»
  expect(platedAt(all, asked('fell'), 60_000)).toBe(fell);
  // A check of the GM may wait for the whole fight, and it is about no roll at all.
  expect(platedAt(all, table({ prompts: [prompt({ kind: 'check', asked: true, event: undefined })] }), 200)).toBe(fell);
  expect(platedAt(all, table({ prompts: [prompt({ to: friend, event: 'old' })] }), 200)).toBe(fell);
});

it('leaves the plate for the own turn and for whatever has come after the roll', () => {
  const during = (turn: string, round: number) => table({ turn, initiative: { order: [me, wolf], round, revision: round } });
  const shown = (id: string, more: Partial<CombatEvent>, at: number, now: View) => { const one = event({ ...more, id }); return { event: one, played: playEvent(now, one, at), at, moment: turnOf(now) }; };
  const own = shown('own', strike, 100, during(me, 1));
  expect(platedAt([own], during(me, 1), 200)).toBe(own);
  // The turn has gone to the wolf: the own roll is still being read. In the next own turn the movement is under the finger again.
  expect(platedAt([own], during(wolf, 1), 200)).toBe(own);
  expect(platedAt([own], during(me, 2), 200)).toBeUndefined();
  const healed = shown('healed', { actor: wolf, results: [{ id: wolf, healing: { kind: 'sum', total: 4 }, amount: 4 }] }, 150, during(wolf, 1));
  expect(healed.played.roll).toBeUndefined();
  expect(platedAt([own, healed], during(wolf, 1), 200)).toBeUndefined();
  // What came together with the roll does not push it away.
  expect(platedAt([own, { ...healed, at: 100 }], during(wolf, 1), 200)).toBe(own);
});

it('asks about a hit with the price and the armor of the answer', () => {
  const choices: Prompt['choices'] = [{ id: '0', reaction: true, slot: 1, armor: 18, label: 'Щит' }, { id: 'pass', pass: true }];
  const asked = questionOf(view, prompt({ kind: 'reaction', label: 'Щит', art: 'spell:shield', choices, strike: { total: 16, armor: 13 } }));
  expect(asked.question).toEqual({ kind: 'hit', total: 16, ac: 13 });
  expect(asked.answers).toMatchObject([{ key: '0', label: 'Щит', art: 'spell:shield', reaction: true, ac: 18, price: { prices: [{ kind: 'reaction' }, { kind: 'slot', level: 1 }] } }]);
  expect(asked.decline).toMatchObject({ label: 'Принять удар' });
  const crit = questionOf(view, prompt({ kind: 'reaction', choices, strike: { critical: true, armor: 13 } }));
  expect(crit.question).toEqual({ kind: 'hit', ac: 13 });
});

it('asks for a save with the bonus and the mode, never with the difficulty', () => {
  const asked = questionOf(view, prompt({ ability: 'wis', plan: plan(4, 'disadvantage'), dc: 15 }));
  expect(asked.question).toMatchObject({ kind: 'roll', ability: 'МДР', bonus: 4, mode: 'disadvantage' });
  expect(asked.question).not.toHaveProperty('dc');
  expect(asked.question).not.toHaveProperty('dice');
  const blessed = { ...plan(3, 'normal'), groups: [{ flat: 3, dice: [{ d: 20 }, { d: 4, source: 'Благословение' }] }] } as unknown as RollPlan;
  expect(questionOf(view, prompt({ ability: 'con', plan: blessed })).question).toMatchObject({ bonus: 3, dice: [{ d: 4 }] });
  expect(asked.answers).toMatchObject([{ key: 'roll', label: 'Бросить. Спасбросок Мудрости', art: 'die:D20' }]);
  expect(asked).not.toHaveProperty('decline');
  const bless = marked('spell:bless', { uid: 'h', on: me, from: me, concentration: 'h' });
  const held = questionOf(table({}, { effects: [bless] }), prompt({ focus: true, label: bless.name, ability: 'con', plan: plan(2, 'normal') }));
  expect(held.question).toMatchObject({ kind: 'roll', art: bless.art, ability: 'ТЕЛ' });
  // A trap asks with the drawing that has just appeared on the map, anything else with a die.
  const trap = { ...view, field: [{ name: 'Ловушка', art: 'damage:piercing' }] } as unknown as View;
  const [stepped, blown] = ['Ловушка', 'Огненный шар'].map(label => questionOf(trap, prompt({ label, ability: 'dex', plan: plan(2, 'normal') })).question);
  expect([stepped, blown]).toMatchObject([{ art: 'damage:piercing', ability: 'ЛОВ', from: 'Ловушка' }, { art: 'die:D20', from: 'Огненный шар' }]);
  expect(questionOf(view, prompt({ label: 'Огненный шар', art: 'spell:fireball', ability: 'dex', plan: plan(2, 'normal') })).question).toMatchObject({ art: 'spell:fireball', from: 'Огненный шар' });
});

it('З-15. Повод и подготовленный ответ раздельно', () => {
  const ready = prompt({ kind: 'reaction', label: 'Огненный шар', art: 'spell:fireball', by: wolf, choices: [{ id: 'release', reaction: true }, { id: 'pass', pass: true }] });
  expect(questionOf(view, ready)).toMatchObject({ question: { text: 'Ответить: Огненный шар?', by: { name: 'Волк', tag: '2' }, art: 'spell:fireball' },
    answers: [{ key: 'release', reaction: true }], decline: { label: 'Пропустить' } });
});

it('answers a blow with what it takes away and what it costs, and only a reaction is a reaction', () => {
  const pay = { id: 'superiority-dice', name: 'кость превосходства', n: 1 };
  const parry = questionOf(view, prompt({ kind: 'choose', label: 'Урон 10', by: wolf, choices: [
    { id: 'parry', label: 'Парирование', does: '−(1к8+2)', art: 'feature:maneuver-parry#0', reaction: true, pay }, { id: 'pass', pass: true }] }));
  expect(parry).toMatchObject({ question: { kind: 'choice', text: 'Урон 10', by: { name: 'Волк', tag: '2' } }, decline: { label: 'Не отвечать' },
    answers: [{ label: 'Парирование', does: '−(1к8+2)', art: 'feature:maneuver-parry#0', reaction: true,
      price: { kind: 'all', prices: [{ kind: 'reaction' }, { kind: 'resource', art: 'resource:superiority-dice', n: 1 }] } }] });
  // Its own miss shows whom the hero has struck at, and the ki is no reaction.
  const focus = questionOf(view, prompt({ kind: 'choose', label: 'Промах · 14', target: wolf, choices: [
    { id: '1', label: 'Фокусировка', does: '+2', art: 'feature:focused-aim', pay: { id: 'ki', name: 'ци', mark: 'drop', n: 1 } }, { id: 'pass', pass: true }] }));
  expect(focus).toMatchObject({ question: { text: 'Промах · 14', by: { name: 'Волк' } }, answers: [{ does: '+2', price: { kind: 'resource', mark: 'drop', n: 1 } }] });
  expect(focus.answers[0]).not.toHaveProperty('reaction');
  for (const { art } of [...parry.answers, ...focus.answers]) expect(fileForArt(art)).toBeTruthy();
});

it('puts everything else into words, and neither blow is a refusal', () => {
  const asked = questionOf(view, prompt({ kind: 'knockout', label: 'Волк', choices: [{ id: 'kill', label: 'Добить' }, { id: 'spare', label: 'Оглушить' }] }));
  expect(asked.question).toEqual({ kind: 'choice', text: 'Волк падает' });
  expect(asked.answers.map(answer => answer.label)).toEqual(['Добить', 'Оглушить']);
  expect(asked).not.toHaveProperty('decline');
  const fresh = questionOf(view, prompt({ kind: 'whatever', label: 'Отпустить верёвку?', by: wolf, choices: [{ id: 'a', label: 'Да' }, { id: 'b', pass: true }] }));
  expect(fresh).toMatchObject({ question: { kind: 'choice', text: 'Отпустить верёвку?', by: { name: 'Волк', tag: '2' } }, answers: [{ key: 'a', label: 'Да' }], decline: { label: 'Не отвечать' } });
  const chase = questionOf(view, prompt({ kind: 'reaction', label: 'Рапира', by: wolf, choices: [{ id: 'strike', label: 'Ударить', reaction: true }, { id: 'pass', pass: true }] }));
  expect(chase).toMatchObject({ question: { kind: 'choice', text: 'Волк 2 уходит', more: 'Ударить вслед: Рапира?', by: { name: 'Волк', tag: '2' } }, answers: [{ key: 'strike', label: 'Ударить', reaction: true }], decline: { label: 'Пропустить' } });
  for (const { art } of [...asked.answers, ...fresh.answers, ...chase.answers]) expect(fileForArt(art)).toBeTruthy();
});

it('says over the hero whether the hiding has worked, and on the plate what the study has given', () => {
  const thrown = (row: object) => playEvent(view, { id: 'roll', actor: me, label: 'Скрытность', results: [{ id: me, check: d20(14, 23), ...row }] } as CombatEvent, 0);
  expect(thrown({ hid: true }).fx.get(me)).toMatchObject([{ kind: 'stamp', text: 'Спрятался', good: true }]);
  expect(thrown({ hid: true, spotted: true }).fx.get(me)).toMatchObject([{ kind: 'stamp', text: 'Спрятался не от всех', good: true }]);
  expect(thrown({ hid: false }).fx.get(me)).toMatchObject([{ kind: 'stamp', text: 'Заметили', good: false }]);
  expect([true, false].map(freed => thrown({ freed })).map(({ fx, roll }) => [fx.get(me), roll?.verdict])).toMatchObject([
    [[{ kind: 'stamp', text: 'Вырвался', good: true }], 'Вырвался'], [[{ kind: 'stamp', text: 'Не вышло', good: false }], 'Не вышло']]);
  // The word waits for the die of the plate. A creature sends no die, so its word comes at once.
  expect(thrown({ freed: true }).fx.get(me)![0]!.delay).toBeGreaterThan(0);
  const torn = playEvent(view, { id: 'torn', actor: wolf, label: 'Вырваться: Опутан паутиной', results: [{ id: wolf, freed: false }] }, 0);
  expect([torn.fx.get(wolf), torn.roll]).toEqual([[{ id: 'torn/' + wolf + '/freed', kind: 'stamp', text: 'Не вышло', good: false }], undefined]);
  const met = (won: boolean) => playEvent(view, { id: 'met', actor: me, label: 'Щегольство', results: [{ id: wolf, won }] }, 0).fx.get(wolf);
  expect([met(true), met(false)]).toMatchObject([[{ text: 'Вышло', good: true }], [{ text: 'Не вышло', good: false }]]);
  expect([['ac'], [], ['mood']].map(opened => thrown({ opened }).roll?.verdict)).toEqual([undefined, 'Ничего нового', 'Мастер ответит']);
});

it('puts the sign «Скрыт» on the hero and takes it off only when the die has landed', () => {
  const hidden: Partial<Token> = { sneaking: true }, sign = [{ art: 'feature:base:hide', title: 'Скрыт' }];
  for (const [hid, was, is] of [[true, {}, hidden], [false, hidden, {}]] as const) {
    const outcome = event({ label: 'Скрытность', results: [{ id: me, hid, check: d20(11, 3) }] });
    const before = table({}, was), now = table({ outcome }, is), played = playEvent(now, outcome, 0);
    const signs = (flying: boolean) => {
      const { ids } = untoldAt(played, 60_000, flying), told = heldView(now, new Map(ids.map(id => [id, before])));
      return tokenView(told, told.tokens[0]!, new Map()).statuses;
    };
    expect([signs(true), signs(false)]).toEqual(hid ? [undefined, sign] : [sign, undefined]);
  }
});

it('Боевой заклинатель. Видно, кто уходит, а вторая строка остаётся для выбранного ответа', () => {
  const asked = questionOf(view, prompt({ kind: 'reaction', by: wolf, label: 'Боевой заклинатель', choices: [
    { id: 'strike', label: 'Кинжал', reaction: true }, { id: 'cast', label: 'Волшебная стрела', reaction: true, slot: 1 }, { id: 'pass', pass: true }] }));
  expect(asked.question).toMatchObject({ text: 'Волк 2 уходит · Боевой заклинатель' });
  expect(asked.question).not.toHaveProperty('more');
  expect(asked.answers.map(a => a.label)).toEqual(['Кинжал', 'Волшебная стрела']);
});

it('называет умение, которое бросило к20 заново', () => {
  const roll = (attack: CombatRoll) => playEvent(view, event({ actor: me, results: [{ id: wolf, hit: true, attack }] }), 0).roll;
  expect(roll({ ...d20(17, 5), again: 'Везение' } as CombatRoll)?.note).toBe('Везение: новая кость');
  expect(roll(d20(17, 5))?.note).toBeUndefined();
});
