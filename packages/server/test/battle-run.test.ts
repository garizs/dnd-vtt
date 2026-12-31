import { expect, it } from 'vitest';
import { ref } from '@garizs/dnd-core/engine/book';
import { applyChanges } from '@garizs/dnd-core/engine/changes';
import { library, monster } from '@garizs/dnd-core/engine/library';
import { actor, initial, type Actor, type Answer, type Command, type World } from '@garizs/dnd-core/engine/world';
import { bestiary } from '@garizs/dnd-core/skills/kit/index';
import { rage } from '@garizs/dnd-core/skills/heroes/barbarian';
import { sneakAttack } from '@garizs/dnd-core/skills/heroes/rogue';
import { divineSmite } from '@garizs/dnd-core/skills/heroes/paladin';
import { shield } from '@garizs/dnd-core/skills/spells/level1';
import { holdPerson, summonBeast } from '@garizs/dnd-core/skills/spells/level2';
import { counterspell, fireball, spiritGuardians } from '@garizs/dnd-core/skills/spells/level3';
import { polymorph } from '@garizs/dnd-core/skills/spells/level4';
import { gore } from '@garizs/dnd-core/skills/mobs/acts';
import { battleMap } from '../src/battle-map.ts';
import { playBattle, resumeBattle, type BattleAccess, type Decision } from '../src/battle-run.ts';
import { battleState } from '../src/battle-state.ts';
import { loadCampaign, type Scene } from '../src/locations.ts';
import { battleSeat, battleView, selectedCard } from '../src/battle-cards.ts';
import { battlePrompts } from '../src/battle-prompts.ts';

const book = library();
const scene: Scene = { id: 'room', name: 'Зал', tokens: [], map: null, music: null, blank: true, initiative: null, turn: null, revision: 0 };
const at = (x: number, y = 0) => ({ x, y });
const hero = (id: string, x: number, extra: Partial<Actor> = {}) => actor(id, {
  name: id, level: 3, position: at(x), ac: 15, hp: 60, spellDc: 15,
  scores: { str: 14, dex: 10, con: 10, int: 14, wis: 10, cha: 10 },
  items: [{ id: 'w', kind: 'weapon', name: 'Меч', count: 1, held: true, weapon: {
    id: 'w', name: 'Меч', mode: 'melee', tags: ['meleeWeapon'], props: [], proficient: true,
    ability: 'str', damage: 'slashing', range: 5, dice: [1, 8],
  } }], ...extra,
});
const game = (...actors: Actor[]): World => {
  const state = initial(actors);
  return { state, book, map: battleMap(scene, state.actors) };
};
const seat = (by: string): BattleAccess => ({ by, controls: who => by === 'gm' || by === who, digital: () => false });
const strike: Command = { type: 'attack', actor: 'a', weapon: 'w', targets: ['b'] };
const copy = <T>(v: T): T => JSON.parse(JSON.stringify(v));
function waiting(result: Decision) {
  expect(result.kind).toBe('ask');
  if (result.kind !== 'ask') throw Error(result.kind);
  return result.pending;
}
function done(result: Decision, w: World) {
  expect(result.kind).toBe('done');
  if (result.kind !== 'done') throw Error(result.kind);
  expect(applyChanges(result.state, copy(result.changes), true)).toEqual(w.state);
  return result;
}
function play(w: World, cmd: Command, answers: (Answer | true | false)[] = []) {
  const before = structuredClone(w.state);
  let out = playBattle(w, cmd, seat(cmd.type === 'use' && cmd.by || cmd.actor));
  for (const a of answers) {
    const current = copy(waiting(out));
    const { question: q, id } = current.asked[0]!;
    const answer = a === false ? [] : a === true && 'options' in q ? q.options[0]!.id : a;
    if (answer === true) throw Error(q.title);
    out = resumeBattle(w, current, seat(q.who), id, q.who, answer);
    expect(w.state).toEqual(before);
  }
  const result = done(out, w);
  w.state = result.state;
  w.map = battleMap(scene, w.state.actors);
  return result;
}

// PHB 2014, с. 85, 194, 288. Защита меняет исход до выбора кары.
it('восстанавливает тот же вопрос по грани, отвергает чужое место, неверное число и старый вопрос', () => {
  const w = game(hero('a', 0, { known: [ref(divineSmite)], slots: { 1: 1 } }), hero('b', 1, { known: [ref(shield)], slots: { 1: 1 } }));
  const original = copy(w.state);
  expect(playBattle(w, strike, seat('b'))).toEqual({ kind: 'reject', reason: 'access' });
  const pending = waiting(playBattle(w, strike, seat('a')));
  const die = pending.asked[0]!;
  expect(resumeBattle(w, pending, seat('a'), die.id, 'a', 21)).toMatchObject({ reason: 'roll' });
  const reaction = copy(waiting(resumeBattle(w, pending, seat('a'), die.id, 'a', 13, true)));
  const question = reaction.asked[0]!;
  expect(question.question.who).toBe('b');
  expect(resumeBattle(w, reaction, seat('a'), question.id, 'b', [])).toMatchObject({ reason: 'access' });
  expect(resumeBattle(w, reaction, seat('b'), die.id, 'b', [])).toMatchObject({ reason: 'stale' });
  expect(w.state).toEqual(original);
  if (!('options' in question.question)) throw Error('Ожидаем решение цели');
  const choice = question.question.options[0]!.id;
  const result = done(resumeBattle(w, reaction, seat('b'), question.id, 'b', choice), w);
  expect(result.state.actors.b).toMatchObject({ hp: 60, slots: { 1: 0 }, turn: { reaction: 0 } });
  expect(result.state.actors.a).toMatchObject({ slots: { 1: 1 }, turn: { action: 0 } });
  expect(result.record.answered).toEqual([{ by: 'a', who: 'a', byHand: true }, { by: 'b', who: 'b' }]);
  expect(resumeBattle({ ...w, state: result.state }, reaction, seat('b'), question.id, 'b', choice)).toMatchObject({ reason: 'stale' });
});

// PHB 2014, с. 233, 248. Сам заклинатель срывает прерывание, цели отвечают в обратном порядке.
it('не переснимает цену вложенных заклинаний, сохраняет обе независимые цели одного урона', () => {
  const w = game(hero('a', 0, { known: [ref(fireball), ref(counterspell)], slots: { 3: 2 } }),
    hero('b', 9, { known: [ref(counterspell)], slots: { 3: 1 } }), hero('c', 11));
  let result = playBattle(w, { type: 'use', actor: 'a', skill: ref(fireball), point: at(10) }, seat('a'));
  for (const player of ['b', 'a']) {
    const p = copy(waiting(result)), q = p.asked[0]!;
    if (!('options' in q.question)) throw Error('Ожидаем реакцию');
    result = resumeBattle(w, p, seat(player), q.id, player, q.question.options[0]!.id);
  }
  const saves = waiting(result);
  expect(saves.asked.map(x => x.question.who)).toEqual(['b', 'c']);
  const one = waiting(resumeBattle(w, copy(saves), seat('c'), saves.asked[1]!.id, 'c', 15));
  expect(one.asked).toEqual([saves.asked[0]]);
  const damage = waiting(resumeBattle(w, one, seat('b'), one.asked[0]!.id, 'b', 14));
  const { state } = done(resumeBattle(w, damage, seat('gm'), damage.asked[0]!.id, 'a', [6,5,4,4,3,3,2,2]), w);
  expect(state.actors.b).toMatchObject({ hp: 31, slots: { 3: 0 } });
  expect(state.actors.c!.hp).toBe(46);
  expect(state.actors.a!.slots[3]).toBe(0);
});

// PHB 2014, с. 48, 96. Проверяем, что свободный выбор и платная атака не слипаются при пересчёте.
it('бонусное действие, сопротивление и добавка раз за ход остаются у своего участника', () => {
  const w = game(hero('a', 0, { build: { classes: { barbarian: 3 } } }), hero('b', 1));
  play(w, { type: 'use', actor: 'a', skill: ref(rage) });
  play(w, strike, [false, 11, 5]);
  expect(w.state.actors.b!.hp).toBe(51);
  expect(w.state.actors.a!.turn).toMatchObject({ action: 0, bonus: 0 });
  const hurt: Command = { type: 'manual', actor: 'a', change: { op: 'damage', damageType: 'slashing', n: 9 } };
  expect(playBattle(w, hurt, seat('a'))).toMatchObject({ reason: 'access' });
  expect(done(playBattle(w, hurt, seat('gm')), w).state.actors.a!.hp).toBe(56);
  const rogue = hero('a', 0, { known: [ref(sneakAttack)], build: { classes: { rogue: 3 } } });
  rogue.items[0]!.weapon!.props = ['finesse'];
  const ally = hero('c', 2, { side: rogue.side });
  const together = game(rogue, hero('b', 1), ally);
  play(together, strike, [12, 4, true, [4, 5]]);
  expect(together.state.actors.b!.hp).toBe(45);
});

// PHB 2014, с. 224, 263, 284. Состояние не должно отрываться от своего источника.
it('при смене концентрации переносит состояние и место на поле, а при потере облика возвращает тело', () => {
  const wizard = hero('a', 0, { known: [ref(holdPerson), ref(spiritGuardians), ref(polymorph)], slots: { 2: 1, 3: 1, 4: 1 } });
  const w = game(wizard, hero('b', 1));
  play(w, { type: 'use', actor: 'a', skill: ref(holdPerson), targets: ['b'], slot: 2 }, [8]);
  expect(w.state.active[0]).toMatchObject({ bearer: 'b', source: 'a' });
  play(w, { type: 'next', actor: 'a' });
  play(w, { type: 'next', actor: 'b' }, [10]);
  play(w, { type: 'use', actor: 'a', skill: ref(spiritGuardians), slot: 3, spare: [] }, [true]);
  expect(w.state.active.map(x => x.kind)).toEqual(['zone']);
  play(w, { type: 'next', actor: 'a' }, [14, [4, 5, 6]]);
  expect(w.state.actors.b!.hp).toBe(45);
  play(w, { type: 'next', actor: 'b' });
  play(w, { type: 'use', actor: 'a', skill: ref(polymorph), slot: 4, targets: ['b'], form: ref(bestiary.giantRat) }, ['accept']);
  expect(w.state.actors.b!.hp).toBe(7);
  const result = done(playBattle(w, { type: 'manual', actor: 'b', change: { op: 'damage', n: 10 } }, seat('gm')), w);
  expect(result.state.actors.b).toMatchObject({ type: 'humanoid', hp: 42 });
  expect(result.state.active).toEqual([]);
});

// TCE, с. 109. Источник приказа — хозяин, выполняет дух.
it('сохраняет номер призванной фигуры при пересчёте и выполняет приказ вслед за хозяином', () => {
  const w = game(hero('a', 0, { known: [ref(summonBeast)], slots: { 2: 1 }, spellAttack: 7,
    inventoryKnown: true, items: [{ id: 'acorn', kind: 'component', name: 'Жёлудь', gold: 200, count: 1, materials: [ref(summonBeast)] }] }),
    hero('b', 3));
  const call: Command = { type: 'use', actor: 'a', skill: ref(summonBeast), part: 1, point: at(2) };
  const first = done(playBattle(w, call, seat('a')), w);
  const replay = play(w, call);
  expect(replay.changes).toEqual(first.changes);
  const spirit = w.state.active.find(a => a.kind === 'being')!, id = spirit.bearer;
  expect(w.state.clock.order).toEqual(['a', id, 'b']);
  const order: Command = { type: 'use', actor: id, skill: spirit.ref, active: spirit.key, part: 0, by: 'a' };
  expect(playBattle(w, order, seat('b'))).toMatchObject({ reason: 'access' });
  play(w, order);
  play(w, { type: 'next', actor: 'a' });
  expect(w.state.clock.current).toBe(id);
  play(w, { type: 'use', actor: id, skill: spirit.ref, active: spirit.key, part: 2, targets: ['b'] }, [8, 4]);
  expect(w.state.actors.b!.hp).toBe(50);
});

// MM, с. 223. Стена не даёт начать разбег, открытая дверь даёт пройти.
it('проверяет весь путь на стенах своей сцены и разрешает натиск из настоящей карточки', () => {
  const bull = monster(book.creatures.get(ref(bestiary.minotaur))!, 'm', 'bad', at(0));
  const w = game(bull, hero('b', 4, { saves: { str: 0 } }));
  const walk: Command = { type: 'move', actor: 'm', to: at(2) };
  const doorway = { from: at(2), to: at(2, 4), kind: 'door' as const };
  const withDoor = (closed: boolean) => battleMap({ ...scene, terrain: { walls: [{ ...doorway, closed }] } }, w.state.actors);
  w.map = withDoor(true);
  expect(playBattle(w, walk, seat('gm'))).toMatchObject({ kind: 'reject' });
  expect(w.state.actors.m!.position).toEqual(at(0));
  w.map = withDoor(false);
  play(w, walk);
  play(w, { type: 'use', actor: 'm', skill: ref(gore), targets: ['b'] }, [12, [3,2], 13, [5,6]]);
  expect(w.state.actors.b).toMatchObject({ hp: 40, position: at(6) });
});

it('сохраняет мир без книги и кода, отвергает подмену номера фигуры, закрытые поля и лишние ключи', () => {
  const id = 'a495f240-884b-4525-a6bb-1587850f63ba';
  const w = game(hero(id, 0, { build: { classes: { barbarian: 3 } } }));
  play(w, { type: 'use', actor: id, skill: ref(rage) });
  const saved = copy(w.state);
  expect(battleState.parse(saved)).toEqual(saved);
  expect(battleState.safeParse({ ...saved, book: {} }).success).toBe(false);
  expect(battleState.safeParse({ ...saved, active: [...saved.active, ...saved.active] }).success).toBe(false);
  const unit = saved.actors[id]!;
  unit.id = 'cf809028-6817-4d2e-9677-bd8ec1217622';
  expect(battleState.safeParse(saved).success).toBe(false);
  unit.id = id;
  unit.unknown = true;
  expect(battleState.safeParse(saved).success).toBe(false);
  delete unit.unknown;
  Object.defineProperty(unit.stock, '__proto__', { value: {}, enumerable: true });
  expect(battleState.safeParse(saved).success).toBe(false);
});

it('после чужого хода легендарный выбор получает только мастер и может пропустить без расхода', () => {
  const mob = monster(book.creatures.get(ref(bestiary.aboleth))!, 'm', 'bad', at(1));
  const w = game(hero('a', 0), hero('b', 6), mob);
  const gm = { ...seat('gm'), visible: () => true };
  let result = playBattle(w, { type: 'next', actor: 'a' }, gm);
  const first = waiting(result).asked[0]!.question;
  expect(first).toMatchObject({ who: 'm', kind: 'reaction', min: 0,
    options: [expect.objectContaining({ costs: [expect.objectContaining({ kind: 'legendary' })] })] });
  while (result.kind === 'ask') {
    const p = result.pending;
    expect(battlePrompts(p, { ...seat('a'), visible: () => true })).toEqual([]);
    expect(battlePrompts(p, gm)[0]!.choices).toContainEqual({ id: 'pass', pass: true, label: 'Пропустить' });
    result = resumeBattle(w, p, gm, p.asked[0]!.id, 'm', []);
  }
  const { state } = done(result, w);
  expect(state.clock.current).toBe('b');
  expect(state.actors.m!.turn.legendary).toBe(mob.turn.legendary);
});

it('бойцом в собственный ход командует контролирующий его герой', () => {
  const w = game(hero('m', 0, { controller: 'a' }), hero('b', 1), hero('a', 2));
  const campaign = loadCampaign();
  const board: Scene = { ...scene, turn: 'm', initiative: { round: 1, order: ['m', 'b', 'a'], scores: {} },
    tokens: ['a', 'b', 'm'].map((id, x) => ({ id, name: id, portrait: null, x, y: 0, color: '#68dcca', kind: id === 'm' ? 'mob' : 'hero' })) };
  const from = (id: string) => battleSeat(campaign, board, w, { role: 'play', id }, new Set(['a', 'b', 'm']));
  const visible = (id: string) => battleView(board, w, from(id)).battle?.find(t => t.id === 'm');
  expect(visible('b')).toBeUndefined();
  const own = visible('a')!, sword = own.cards.find(c => c.weapon === 'Меч' && !c.reason)!;
  expect(sword).toMatchObject({ arm: 'w' });
  const play = { type: 'battle' as const, id: own.id, card: sword.id, pick: { targets: ['b'] },
    revision: own.revision, initiativeRevision: own.initiativeRevision };
  expect(selectedCard(board, w, from('b'), play)).toEqual({ reason: 'access' });
  const picked = selectedCard(board, w, from('a'), play);
  if (!('command' in picked)) throw Error(picked.reason);
  expect(picked.command.actor).toBe('m');
  expect(playBattle(w, picked.command, { ...from('a'), digital: () => false }).kind).toBe('ask');
});
