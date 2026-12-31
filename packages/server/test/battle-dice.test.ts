import { expect, it } from 'vitest';
import { arena } from '@garizs/dnd-core/engine/arena';
import { cards } from '@garizs/dnd-core/engine/forecast';
import { actor, type Answer, type Question } from '@garizs/dnd-core/engine/world';
import { battleBook } from '../src/battle-world.ts';
import { playBattle, resumeBattle } from '../src/battle-run.ts';
import { battleEvent } from '../src/battle-event.ts';

/** Кости урона в записи: столько же и те же, что лежат на столе после всех ответов. */
const access = { by: 'gm', controls: () => true, digital: () => false };
type Hand = { known: string[]; dice: [number, number]; damage: string; props?: string[]; tags?: string[]; dex?: true };
function strike({ known, dice, damage, props = [], tags = [], dex }: Hand, say: (q: Question) => Answer) {
  const a = actor('a', { hp: 50, side: 'heroes', level: 5, scores: { str: 16, dex: 16, con: 12, int: 10, wis: 10, cha: 16 }, known, build: { classes: { rogue: 5 } }, slots: { 1: 4, 2: 2 },
    items: [{ id: 'arm', kind: 'weapon', count: 1, held: true, owner: 'a', name: 'Оружие', weapon: { id: 'arm', name: 'Оружие', mode: 'melee',
      tags: ['weapon', 'meleeWeapon', ...tags], props, proficient: true, ability: dex ? 'dex' : 'str', damage, range: 5, dice } }] } as never);
  const world = arena(battleBook, [a, actor('b', { hp: 100, ac: 10, side: 'foes', position: { x: 1, y: 0 } }), actor('c', { side: 'heroes', position: { x: 2, y: 0 } })]);
  let out = playBattle(world, { type: 'attack', actor: 'a', weapon: 'arm', targets: ['b'] }, access);
  for (let n = 0; out.kind === 'ask' && n < 20; n++) {
    const { id, question } = out.pending.asked[0]!;
    out = resumeBattle(world, out.pending, access, id, question.who, say(question));
  }
  if (out.kind !== 'done') throw Error(JSON.stringify(out));
  return { row: battleEvent(out)!.results.find(r => r.id === 'b')!, lost: 100 - out.state.actors.b!.hp };
}
/** Все ответы «да», а кости по списку. */
const answers = (...dice: number[][]) => (q: Question): Answer => {
  if (q.kind === 'roll') return dice.shift() ?? Array(q.count).fill(1);
  if ('options' in q) return q.options.slice(0, Math.max(1, q.min)).map(o => o.id);
  throw Error(q.kind);
};

it('PHB 72. Переброшенная единица заменяется в самом броске меча, а не показывается одной костью', () => {
  const { row, lost } = strike({ known: ['skill:fighter-fighting-style-great-weapon-fighting'], dice: [2, 6], damage: 'slashing', props: ['two-handed'], tags: ['twoHanded'] }, answers([14], [1, 5], [6]));
  expect(row.damage).toMatchObject({ kind: 'digital', formula: '2d6+3', total: 14, groups: [{ values: [6, 5] }, { values: [3] }] });
  expect(lost).toBe(14);
});
it('PHB 96. Клинок и скрытая атака одного вида урона складываются в один бросок', () => {
  const { row, lost } = strike({ known: ['skill:sneak-attack'], dice: [1, 8], damage: 'piercing', props: ['finesse'], dex: true }, answers([14], [5], [2, 3, 4]));
  expect(row.damage).toMatchObject({ total: 17 });
  expect(lost).toBe(17);
});
it('PHB 85. Меч и кара разного вида: в записи обе кости, сумма по видам прежняя', () => {
  const { row, lost } = strike({ known: ['skill:divine-smite'], dice: [2, 6], damage: 'slashing' }, answers([14], [3, 4], [5, 6]));
  expect(row.damage).toMatchObject({ kind: 'digital', total: 21 });
  expect(row.types?.map(t => t.amount).sort()).toEqual([10, 11]);
  expect(lost).toBe(21);
});

it('PHB 203. Проверка концентрации идёт отдельным шагом: проваленный спасбросок от огня остаётся проваленным', () => {
  const mage = (id: string, side: string, x: number, known: string[]) => actor(id, { hp: 60, side, level: 5, position: { x, y: 0 }, scores: { str: 10, dex: 10, con: 10, int: 16, wis: 10, cha: 10 },
    known, build: { classes: { wizard: 5 } }, slots: { 1: 4, 2: 2, 3: 2 }, slotMax: { 1: 4, 2: 2, 3: 2 } } as never);
  const world = arena(battleBook, [mage('b', 'foes', 10, ['spell:blur']), mage('a', 'heroes', 0, ['spell:fireball'])]);
  const run = (command: Parameters<typeof playBattle>[1], say: (q: Question) => Answer) => {
    let out = playBattle(world, command, access);
    for (let n = 0; out.kind === 'ask' && n < 20; n++) {
      const { id, question } = out.pending.asked[0]!;
      out = resumeBattle(world, out.pending, access, id, question.who, say(question));
    }
    if (out.kind !== 'done') throw Error(JSON.stringify(out));
    world.state = out.state;
    return out;
  };
  const cast = (id: string, art: string) => cards(world, id).find(c => c.art === art && !c.reason)!.command;
  run(cast('b', 'blur'), answers());
  expect(world.state.actors.b!.focus).toBeTruthy();
  run({ type: 'next', actor: 'b' }, answers());
  // Огонь: выпало 2, провал. 8 костей по 4, урон 32, Сл концентрации 16. Выпало 18, держит.
  const saves = [2, 18];
  const done = run({ ...cast('a', 'fireball'), targets: ['b'], at: { x: 10, y: 0 }, cells: [{ x: 10, y: 0 }] } as never,
    q => q.kind === 'roll' ? q.purpose === 'save' ? [saves.shift()!] : Array(q.count).fill(4) : 'options' in q ? q.options.slice(0, q.min).map(o => o.id) : answers()(q));
  const row = battleEvent(done)!.results.find(r => r.id === 'b')!;
  expect(row).toMatchObject({ saved: false, amount: 32, after: { saved: true, dc: 16, why: ['Концентрация'] } });
  expect(world.state.actors.b!.focus).toBeTruthy();
});
