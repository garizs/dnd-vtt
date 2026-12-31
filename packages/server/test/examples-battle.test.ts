import { scene as example } from '@garizs/dnd-core/data/examples';
import type { World } from '@garizs/dnd-core/engine/world';
import { expect, it } from 'vitest';
import { cell, fighter, game, mob, next, run, strike, use, type DecisionMaker } from './battle-cases.ts';

/* Общие примеры из Core, которым нужен целый ход: вопросы стола, ответы и чужие ходы по порядку. */
const on = (w: World, id: string) => w.state.active.filter(a => a.kind === 'effect' && a.bearer === id).map(a => 'ref' in a ? a.ref : '');
const hurt = (w: World, id: string, n: number, choose?: DecisionMaker, damageType?: string) =>
  run(w, { type: 'manual', actor: id, change: { op: 'damage', n, damageType } }, choose);

it('M-14. Урон 23 спрашивает спасбросок концентрации Сл 11, итог 10 снимает всё, что она держала', () => {
  const { given, after } = example('M-14');
  const w = game(fighter('a', 0), fighter('b', 2));
  run(w, { type: 'manual', actor: 'a', change: { op: 'apply', ref: 'spell:bless', targets: ['b'], focus: true } });
  expect(on(w, 'b')).toEqual(['effect:bless']);
  // Телосложение 12 даёт +1.
  const { notices } = hurt(w, 'a', given.damage as number, q => q.kind === 'roll' && q.purpose === 'save' ? [given.total! - 1] : undefined);
  const save = notices.find(n => n.kind === 'save')!;
  expect(save).toMatchObject({ dc: after.dc, total: given.total, pass: false });
  expect(on(w, 'b')).toHaveLength(after.kept as number);
});

it('M-17. «Щит» против атаки 16 при КД 13 закрывает и атаку 17 в том же раунде', () => {
  const { given, after } = example('M-17');
  const w = game(fighter('a', 0, { items: fighter('a', 0).items }), fighter('b', 1, { ac: given.ac, known: ['spell:shield'] }));
  w.state.actors.a!.turn.attacks = 2;
  let asked = 0;
  const hit = (total: number) => run(w, strike(), q => {
    if (q.kind === 'roll' && q.purpose === 'attack') return [total - 5];
    if (q.kind === 'reaction' && q.options.some(o => o.costs?.some(c => c.kind === 'slot'))) { asked++; return [q.options[0]!.id]; }
  }).notices.filter(n => n.kind === 'hit' || n.kind === 'miss').map(n => [n.kind, n.total]);
  expect(hit(given.first!)).toEqual([['miss', given.first]]);
  w.state.actors.a!.turn.attacks = 1;
  expect(hit(given.second!)).toEqual([['miss', given.second]]);
  expect([asked, w.state.actors.b!.hp]).toEqual([1, 100 - (after.hits as number)]);
  expect(given.second).toBeLessThan(after.ac as number);
});

it('M-20. «Ошеломляющий удар»: цель пропускает свой ход и свободна в конце следующего хода монаха', () => {
  const { given, after } = example('M-20');
  const w = game(fighter('a', 0, { known: ['skill:stunning-strike'], scores: { ...fighter('a', 0).scores, wis: 18 }, stock: { 'pool:ki': { used: 0, max: 5, renew: 'short' } } }), fighter('b', 1));
  const { notices } = run(w, strike(), q => q.kind === 'reaction' && q.who === 'a' ? [q.options[0]!.id] :
    q.kind === 'roll' && q.purpose === 'save' ? [given.total! - 1] : undefined);
  expect(notices.find(n => n.kind === 'save')).toMatchObject({ dc: given.dc, total: given.total, pass: false });
  const turns: [string, boolean][] = [];
  for (let i = 0; i < 3; i++) { turns.push([w.state.clock.current, on(w, 'b').includes('effect:stunned')]); next(w); }
  expect(turns).toEqual([['a', true], ['b', true], ['a', true]]);
  expect(turns.filter(([id, held]) => id === 'b' && held)).toHaveLength(after.skipped as number);
  expect(on(w, 'b')).toEqual([]);
});

it('M-21. «Контрзаклинание» ячейкой 3 против 5 круга: Сл 15, итог 14 не прерывает. Ячейкой 5 броска нет', () => {
  const { given, after } = example('M-21');
  for (const slot of [given.slot!, given.against!]) {
    const w = game(fighter('a', 0, { known: ['spell:cone-of-cold'], slots: { 5: 1 } }), fighter('b', 4, { known: ['spell:counterspell'], slots: { [slot]: 1 } }));
    const rolls: (number | undefined)[] = [];
    const { notices } = run(w, use(w, 'a', 'spell:cone-of-cold', { slot: given.against, direction: cell(1) }), q => {
      if (q.kind === 'reaction' && q.who === 'b') return [q.options[0]!.id];
      if (q.kind === 'roll' && q.purpose === 'check') { rolls.push(q.sides); return [given.total! - 3]; }
    });
    const check = notices.find(n => n.kind === 'check');
    if (slot === given.slot) {
      expect(check).toMatchObject({ dc: after.dc, total: given.total, pass: false });
      expect(w.state.actors.b!.hp).toBeLessThan(100);
    } else {
      expect([check, rolls]).toEqual([undefined, []]);
      expect(w.state.actors.b!.hp).toBe(100);
    }
    expect(w.state.actors.b!.slots[slot]).toBe(0);
  }
});

it('M-22. Тролль на нуле встаёт в начале своего хода, а после огня умирает', () => {
  const { given, after } = example('M-22');
  for (const burnt of [false, true]) {
    const w = game(fighter('a', 0), mob('troll', 'm', 1));
    const max = w.state.actors.m!.hp;
    if (burnt) hurt(w, 'm', 5, undefined, 'fire');
    hurt(w, 'm', max - (burnt ? 5 : 0), undefined, 'slashing');
    expect([w.state.actors.m!.hp, !!w.state.actors.m!.dead]).toEqual([given.hp, false]);
    next(w);
    expect([w.state.actors.m!.hp, !!w.state.actors.m!.dead]).toEqual(burnt ? [after.burnt, true] : [after.healed, false]);
  }
});
