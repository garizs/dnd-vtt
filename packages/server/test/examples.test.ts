import { arena } from '@garizs/dnd-core/engine/arena';
import { actor, type Question, type Answer } from '@garizs/dnd-core/engine/world';
import { Pause, Run, normalizeRoll } from '@garizs/dnd-core/engine/runtime';
import { seed } from '@garizs/dnd-core/engine/frame';
import { check } from '@garizs/dnd-core/engine/checks';
import { perform } from '@garizs/dnd-core/engine/steps';
import { value, statSpeed } from '@garizs/dnd-core/engine/value';
import { stats, attack, save, test, d, sum, half, damage, abilities, damages, type Mod } from '@garizs/dnd-core/skills/kit/index';
import { tableWorld, battleBook } from '../src/battle-world.ts';
import { play, answer, commandFor } from './battle-play.ts';
import { statesOf } from '@vtt/shared/table/effects.ts';
import type { Command } from '@vtt/shared/table/protocol.ts';
import { examples, scene as example, type Example, type Faces, type Laid } from '@garizs/dnd-core/data/examples';
import { randomInt, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi, type Mock } from 'vitest';
import { states } from '@garizs/dnd-core/engine/heroMarks';
import { playBattle, resumeBattle } from '../src/battle-run.ts';
import { handlers, type Ctx } from '../src/modules.ts';
import { castScene, withinExampleLimit } from '@garizs/dnd-core/engine/example-setup';
import { canJoin } from '@garizs/dnd-core/engine/hero';
import { monsterDetails } from '../src/srd/catalog.ts';
import { battle, profile, token } from './battle-fixture.ts';
import { ack } from './table-fixture.ts';

/* Общие примеры из Core (data/examples.ts) на сервере стола. Те же данные играют Core и лист. */

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const random = randomInt as unknown as Mock<(min: number, max: number) => number>, chance = random.getMockImplementation()!, push = handlers.place;
afterEach(() => { random.mockImplementation(chance); if (push) handlers.place = push; else delete handlers.place; });
/** Кости падают по одной: к20 из своего списка, остальные из общего. */
function dice({ d20 = [], other = [] }: Faces) {
  const left = { d20: [...d20], other: [...other] }, face = (sides: number) => {
    const next = (sides === 20 ? left.d20 : left.other).shift();
    if (next === undefined || !Number.isInteger(next) || next < 1 || next > sides) throw Error('Не хватило граней к' + sides);
    return next;
  };
  random.mockImplementation((_min, max) => face(max - 1));
  return { face, done: () => expect(left, 'лишние грани').toEqual({ d20: [], other: [] }) };
}
type Of<K extends Example['kind']> = Extract<Example, { kind: K }>;
const each = <K extends Example['kind']>(kind: K, run: (one: Of<K>) => Promise<void> | void) => describe(kind, () => {
  for (const one of examples) if (one.kind === kind) it(`${one.id}. ${one.title}`, () => run(one as Of<K>));
});
type Game = Awaited<ReturnType<typeof battle>>;
/** Наложить на героя. Разные источники — разные фигуры. */
async function lay({ gm, hero, foe, friend }: Game, laid: readonly Laid[]) {
  const sources = [...new Set(laid.map(({ from }) => from))], figures = [foe, friend];
  for (const { spell, state, slot, chosen, from } of laid) ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [hero], ...(from && { from: figures[sources.indexOf(from)] }),
    what: spell ? { known: spell, ...(slot && { slot }), ...(chosen && { chosen }) } : { condition: state! } } } as Command));
}
/** Черновик стола прямо сейчас: планы бросков считают те же функции, что и бросок. */
async function draft<T>({ gm }: Game, read: (ctx: Ctx) => T): Promise<T> {
  let seen: T;
  handlers.place = (_cmd, ctx) => { seen = read(ctx); };
  ack(await gm.send({ type: 'place', context: gm.view.locationId, revision: gm.view.fieldRevision!, change: { kind: 'put', what: {preset:'smoke'}, cells: [{x:0,y:0}] } } as Command));
  return seen!;
}

/** Сохраняем план первого к20 и все предложения, требуя ровно грани примера. */
function trial<T>(world: ReturnType<typeof tableWorld>, faces: Faces, op: (r: Run) => T) {
  const { face, done } = dice(faces), answers: Record<string, Answer> = {}, offers: string[] = [];
  let asked: Extract<Question, { kind:'roll' }> | undefined;
  for (let i = 0; i < 50; i++) {
    const r = new Run(world, answers);
    try {
      const result = op(r);
      done();
      return { result, r, offers, asked };
    } catch (e) {
      if (!(e instanceof Pause)) throw e;
      const q = e.questions[0]!;
      if (q.kind === 'roll') {
        if (q.sides === 20) asked = q;
        answers[q.key] = q.plan?.groups.flatMap(g=>g.dice.map(d=>face(d.d))) ?? Array.from({ length:q.count }, () => face(q.sides));
      } else if ('options' in q && q.min === 0) {
        offers.push(q.title);
        answers[q.key] = [];
      } else throw Error(q.title);
    }
  }
  throw Error('Вопрос повторился');
}

each('roll', async one => {
  const { ability, bonus, roll } = one, saves = { ...profile.saves, [ability]: bonus }, checks = { ...profile.checks, [ability]: bonus };
  const game = await battle({ more: { saves, checks } }), { gm, hero, foe } = game;
  await lay(game, one.on ?? []);
  const total = (faces: Faces) => draft(game, ({ campaign, scene }) => {
    const w = tableWorld(campaign, scene), me = w.state.actors[hero]!, target = w.state.actors[foe]!;
    me.skills[ability] = bonus;
    if (one.ac) target.ac = one.ac;
    if (one.critFrom === 19) me.known.push('skill:improved-critical');
    const a = abilities[ability];
    return trial(w, faces, r => roll === 'attack' ? check(seed(r, hero, foe), attack('melee', 'weapon', { total: bonus }))
      : roll === 'check' ? check(seed(r, hero), test(a, 10))
        : check(seed(r, foe, hero), save(a, 10)));
  });
  const { result, asked, offers } = await total(one.faces);
  expect([result.total, asked?.plan?.mode]).toEqual([one.total, one.mode ?? 'normal']);
  if (one.offers) expect(offers).toEqual(one.offers);
  if (one.offers && roll === 'check') {
    const { player } = game, throwIt = dice(one.faces);
    ack(await player.send({ type: 'check', id: hero, skill: 'perception' }));
    const prompts = player.view.prompts ?? [];
    expect(prompts.map(q => q.label)).toEqual(one.offers);
    for (const q of prompts) ack(await answer(player, 'pass', { prompt:q.id }));
    throwIt.done();
    expect(gm.view.outcome?.results[0]?.check?.total).toBe(one.total);
    expect(token(gm, hero).effects).toHaveLength(one.on!.length);
  }
  if (one.refused) expect(normalizeRoll(asked!, { by:'self', totals:[one.refused.said] })).toEqual({ bad:{ min:one.refused.min, max:one.refused.max } });
  if (one.hit) expect(result.crit ? 'crit' : result.pass ? 'hit' : 'miss').toBe(one.hit);
  if (one.then) {
    ack(await gm.send({ type: 'effect', change: { kind: 'end', uids: [token(gm, hero).effects![0]!.uid] } } as Command));
    expect((await total(one.then.faces)).result.total).toBe(one.then.total);
  }
});
function formula(s: string) {
  const m = /^(\d+)d(\d+)([+-]\d+)?$/.exec(s);
  if (!m) throw Error(s);
  const dice = d(Number(m[1]), Number(m[2]));
  return m[3] ? sum(dice, Number(m[3])) : dice;
}

each('damage', one => {
  const guards = Object.entries(one.guard ?? {}).flatMap(([type, list]) => list!.map((how): Mod =>
    ({ m: 'guard', how, to: [damages[type as keyof typeof damages]] })));
  const target = actor('b', { species:'mob:trial', hp:100, maxHp:100, ac:10, position:{x:1,y:0} });
  const w = arena(battleBook.extend([{ ...target, species:target.species!, guards, parts:[] }]), [actor('a'), target]);
  const { r } = trial(w, { d20: [one.crit ? 20 : 15], other: one.faces }, r =>
    perform(seed(r, 'a'), ['b'], { check: attack('melee','weapon',{total:9}), do:one.parts.map(p => damage(formula(p.dice), damages[p.type])) }));
  const pieces = r.notices.filter(n => n.kind === 'damage').map(n => ({ type:n.damageType, amount:n.amount }));
  expect([pieces, 100 - r.actor('b').hp]).toEqual([one.dealt, one.total]);
});

each('area', one => {
  const targets = one.saves.map(({ bonus }, i) => actor(String(i), { hp:100, maxHp:100, saves:{ [one.ability]:bonus } }));
  const w = arena(battleBook, [actor('a'), ...targets]), n = formula(one.dice), type = damages[one.type];
  const { r } = trial(w, { d20:one.saves.map(t => t.d20), other:one.faces }, r =>
    perform(seed(r, 'a'), targets.map(u => u.id), { check:save(abilities[one.ability],one.dc), do:[damage(n,type)], orElse:[damage(half(n),type)] }));
  expect(targets.map(u => 100-r.actor(u.id).hp)).toEqual(one.dealt);
});

each('life', async one => {
  const { gm, hero, turn, foe, player } = await battle({ hp: { current: one.max, max: one.max, temp: 0 } });
  const change = (change: object, more: object = {}) => gm.send({ type: 'health', id: hero, revision: token(gm, hero).healthRevision ?? 0, change, ...more } as Command);
  await turn(hero);
  await turn(foe);
  if (one.current) ack(await change({ kind: 'set', current: one.current, max: one.max, temp: 0 }));
  else ack(await change({ kind: 'set', current: 0, max: one.max, temp: 0 }, { deathSaves: { ok: one.ok ?? 0, fail: one.fail ?? 0 } }));
  for (const step of one.steps) {
    if ('hurt' in step) ack(await change({ kind: 'damage', amount: step.hurt, ...(step.crit && { critical: true }) }));
    else if ('heal' in step) ack(await change({ kind: 'heal', amount: step.heal }));
    else {
      ack(await player.send({type:'habit',dice:'hand',id:hero}));
      await turn(hero);
      ack(await answer(player,'roll',{roll:{by:'hand',faces:[step.death]}}));
    }
    const { after } = step, me = token(gm, hero), saves = player.view.sheet?.deathSaves ?? me.deathSaves;
    expect(me.health!.current).toBe(after.current);
    if (after.prone) expect(me.actions?.prone).toBe(true);
    expect(statesOf(me).includes('unconscious') && !after.dead).toBe(!!after.down);
    if (after.dead) expect(saves?.fail).toBe(3);
    else expect([saves?.ok ?? 0, saves?.fail ?? 0]).toEqual([after.ok ?? 0, after.fail ?? 0]);
  }
});

each('stat', async one => {
  const game = await battle({ more: { ac: one.ac, speed: one.speed } }), { gm, hero } = game;
  await lay(game, one.on);
  const seen = () => draft(game, ({ campaign,scene }) => {
    const w=tableWorld(campaign,scene);
    return { ac:value(w,stats.ac,hero).value, speed:value(w,statSpeed('walk'),hero).value };
  });
  expect(await seen()).toEqual(one.after);
  if (!one.then) return;
  ack(await gm.send({ type: 'effect', change: { kind: 'end', uids: token(gm, hero).effects!.map(e => e.uid) } } as Command));
  expect(await seen()).toEqual(one.then.after);
});

async function castExample(one: Of<'cast'>) {
  if (!withinExampleLimit(one)) {
    expect(canJoin({ ...profile, level: 'hero' in one.by ? one.by.level ?? 5 : 5 })).toBe(false);
    expect(() => castScene(battleBook, one)).toThrow('Уровни 1–12');
    return;
  }
  const { w, option, units, ids, caster, start, pick } = castScene(battleBook, one);
  const slot = one.slot ?? 0;
  const seat = { by:'gm', controls:()=>true, digital:()=>true };
  const from = dice(one.faces);
  let res = playBattle(w,start,seat);
  for(let i=0; i<30 && res.kind==='ask'; i++){
    const { id,question:q } = res.pending.asked[0]!;
    const response = pick(q);
    res = resumeBattle(w,res.pending,seat,id,q.who,response);
  }
  if(res.kind!=='done') throw Error(JSON.stringify({start, reason:option.reason, res:res.kind}));
  from.done();
  w.state = res.state;
  const statuses = (id:string) => w.state.active.filter(a=>a.bearer===id && a.kind==='effect').flatMap(a=>states(battleBook.of('effect',a.ref))).filter(c=>c!=='incapacitated').sort();
  const holds = () => !!w.state.actors.caster!.focus;
  for (const [i,{hp, states:sick,on}] of one.after.entries()){
    const id=ids[i]!;
    expect(w.state.actors[id]!.hp,id).toBe(hp);
    if(sick) expect(statuses(id)).toEqual(sick);
    if(on) expect(w.state.active.filter(a=>a.bearer===id && a.kind==='effect').map(a=>a.origin.slice(6))).toEqual(on);
  }
  if(one.protect) for(const i of one.protect.ids) {
    expect(res.notices.filter(n=>n.kind==='roll' && n.purpose==='save' && n.actor===ids[i])).toHaveLength(0);
    expect(w.state.actors[ids[i]!]!.hp).toBe(units[i]!.hp);
  }
  if(one.chosen?.type && one.after[0]!.hp < one.to[0]!.hp)
    expect(res.notices.find(n=>n.kind==='damage')?.damageType).toBe(one.chosen.type);
  expect(holds()).toBe(!!one.holds);
  if (slot) expect(w.state.actors[caster.id]!.slots[slot]).toBe(0);
  if(one.turnEnd){
    const after = dice(one.turnEnd.faces);
    for(const actor of ['caster',ids[0]!]) {
      const next = playBattle(w,{type:'next',actor},seat);
      if(next.kind!=='done') throw Error(next.kind);
      w.state=next.state;
    }
    after.done();
    expect([statuses(ids[0]!),holds()]).toEqual([one.turnEnd.states,!!one.turnEnd.holds]);
  }
}
each('cast', castExample);

it('3.20, 13.8. Без явной стихии Цветной шарик использует кислоту и бонус чёрного предка (PHB RU, с. 102 и 287)', async () => {
  const fire = examples.find(one => one.id === 'S-04h4')!;
  if (fire.kind !== 'cast' || !('hero' in fire.by)) throw Error(fire.title);
  const { chosen, ...test } = fire;
  await castExample({ ...test, by: { ...fire.by, affinity: 'acid' } });
});

it('3.20. П-20. Промах кинжала, общий холод у трёх существ, граница области и защита граней (XGE RU, с. 154)', async () => {
  const spell = { ...profile.spells[0]!, id: 'ice-knife', classId: 'wizard', level: 1, attack: 7, save: { ability: 'dex' as const, dc: 15 } };
  const { gm, player, hero, foe, put, turn } = await battle({ kind: 'veteran', more: { spells: [spell] } });
  await put(foe, 7, 4);
  const mob = monsterDetails('veteran')!.mob, add = async (x: number, y: number) =>
    ack(await gm.send({ ...mob, type: 'add', hidden: false, at: { x, y }, hp: 60 } as Command)).id!;
  const near = await add(8, 4), next = await add(7, 3), far = await add(9, 4);
  await turn(hero);
  const left = () => token(gm, hero).slots!.levels.find(s => s.level === 1)!.current;
  const from = dice({ d20: [1, 1, 1, 1], other: [4, 5] }), operation = randomUUID();
  const cmd = { ...commandFor(player,hero,spell.id,{targets:[foe],slot:1}),requestId:operation };
  ack(await player.send(cmd));
  await vi.waitFor(() => expect(gm.view.outcome?.results).toHaveLength(3));
  from.done();
  const result = gm.view.outcome!;
  expect(result.results.map(r => r.id).sort()).toEqual([foe, near, next].sort());
  expect(result.results.map(r => r.amount)).toEqual([9, 9, 9]);
  expect(token(gm, far).health!.current).toBe(60);
  await vi.waitFor(() => expect(player.view.outcome?.id).toBe(result.id));
  expect(player.view.outcome?.results.every(r => !r.save && r.dc === undefined)).toBe(true);
  ack(await player.send(cmd));
  expect(left()).toBe(3);
  expect(token(gm, near).health!.current).toBe(51);
});

it('З-6, 5.15. Пляшущая молния: крайние цели в 60 фт друг от друга. Начало цепи проверяет сервер до оплаты', async () => {
  const spell = { ...profile.spells[0]!, id: 'chain-lightning', classId: 'wizard', level: 6, save: { ability: 'dex' as const, dc: 16 } };
  const { gm, player, hero, foe, friend, put, turn, settle } = await battle({ kind: 'veteran', more: { level: 11,
    slots: { max: [0, 0, 0, 0, 0, 1, 0, 0, 0], used: Array(9).fill(0) }, spells: [spell] } });
  await put(foe, 7, 4);
  await put(friend, 1, 4);
  const last = ack(await gm.send({ ...monsterDetails('veteran')!.mob, type: 'add', hidden: false, at: { x: 13, y: 4 }, hp: 60 } as Command)).id!;
  await turn(hero);
  const cast = (targets:string[]) => play(player,hero,spell.id,{ targets, slot:6 });
  const slots = () => token(gm, hero).slots!.levels.find(s => s.level === 6)!.current;
  expect(await cast([friend, foe, last])).toMatchObject({ type: 'reject', reason: 'range' });
  expect(await cast([foe, last, last])).toMatchObject({ type: 'reject', reason: 'invalid' });
  expect(slots()).toBe(1);
  ack(await cast([foe, friend, last]));
  await settle();
  expect(slots()).toBe(0);
});

it('M-10. «Паутина» Сл 13: опутан при входе в неё, вырывается проверкой Силы', async () => {
  const { given, faces: [total], after } = example('M-10'), web = { ...profile.spells[0]!, id: 'web', level: 2, concentration: true, save: { ability: 'dex' as const, dc: given.dc! } };
  const { gm, player, hero, foe, put, turn } = await battle({ more: { slots: { max: [0, 1, 0, 0, 0, 0, 0, 0, 0], used: Array(9).fill(0) }, spells: [...profile.spells, web] } });
  await put(foe, 6, 4);
  await turn(hero);
  ack(await play(player,hero,web.id,{ point:{x:5,y:4},slot:2 }));
  dice({ d20: [5] });
  await turn(foe);
  expect(statesOf(token(gm, foe))).toEqual(['restrained']);
  // Сила гоблина −1.
  dice({ d20: [total! + 1] });
  ack(await play(gm,foe,/Вырваться|Освободиться/));
  expect(gm.view.outcome!.results).toMatchObject([{ id: foe, dc: given.dc, check: { total } }]);
  expect(statesOf(token(gm, foe))).toEqual(after.free ? [] : ['restrained']);
});

it('каждая сцена для сервера проверена тестом, который читает её числа', () => {
  const texts = readdirSync(import.meta.dirname).filter(name => name.endsWith('.test.ts')).map(name => readFileSync(join(import.meta.dirname, name), 'utf8')).join();
  expect(examples.filter(one => one.kind === 'scene' && one.in.includes('server') && !texts.includes(`example('${one.id}')`)).map(one => one.id)).toEqual([]);
});

it('З-6, 3.20. Глухота защищает от насмешки и при скрытом состоянии (PHB RU, с. 228, 290)', async () => {
  const spell = { ...profile.spells[0]!, id:'vicious-mockery', classId:'bard' };
  const {gm,hero,player,foe,turn}=await battle({ kind:'wolf', more:{spells:[spell]} });
  await turn(hero);
  ack(await gm.send({type:'effect',change:{kind:'add',targets:[foe],what:{condition:'deafened'}}}));
  const uid = token(gm,foe).effects![0]!.uid;
  ack(await gm.send({type:'effect',change:{kind:'hide',uid,hidden:true}} as Command));
  expect(token(player,foe).effects).toBeUndefined();
  // Отказ выдал бы тайну. Действие потрачено, волк цел, причину знает мастер.
  const whole = token(gm,foe).health!.current, told = player.traffic.length;
  ack(await play(player,hero,spell.id,{targets:[foe]}));
  expect(token(gm,foe).health!.current).toBe(whole);
  expect(player.view.outcome?.results).toEqual([]);
  expect(JSON.stringify(player.traffic.slice(told))).not.toMatch(/глух|deafened/i);
  ack(await gm.send({type:'undo',id:gm.view.undo!.id}));
  ack(await gm.send({type:'effect',change:{kind:'end',uids:[uid]}}));
  ack(await play(player,hero,spell.id,{targets:[foe]}));
});
