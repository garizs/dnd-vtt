import { buildMob } from '@garizs/dnd-core/mob';
import { spells } from '@garizs/dnd-core/mob-spells';
import { addKit, addSpell, editAct, setStrikes, type ActEdit } from '@garizs/dnd-core/mob-acts';
import { DAMAGE_TYPES } from '@garizs/dnd-core/damageTypes';
import type { DamageType } from '@garizs/dnd-core/mechanic';
import { randomInt } from 'node:crypto';
import { afterEach, expect, it, vi, type Mock } from 'vitest';
import { play, answer } from './battle-play.ts';
import { libraryClient, type OwnMobItem } from '@vtt/shared/table/library.ts';
import type { Command } from '@vtt/shared/table/protocol.ts';
import { battle, token } from './battle-fixture.ts';
import { ack } from './table-fixture.ts';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const random = randomInt as unknown as Mock<(min: number, max: number) => number>;
const chance = random.getMockImplementation()!;
afterEach(() => { random.mockImplementation(chance); });

/* Моб, собранный в мастерской, ходит в настоящем бою теми же частями. */

type Game = Awaited<ReturnType<typeof battle>>;
/** Новый моб из библиотеки: сначала с нуля, затем правки, затем сохранение и фигура на карте. */
async function fighter(game: Game, build: (mob: OwnMobItem) => OwnMobItem['recipe'], more: object = {}) {
  const library = libraryClient(async (url, init = {}) => {
    const answer = await game.app.inject({ method: (init.method ?? 'GET') as 'GET', url, payload: init.body as string | undefined, headers: { ...init.headers as Record<string, string>, authorization: 'Bearer ' + game.key } });
    return new Response(answer.statusCode === 204 ? null : answer.body, { status: answer.statusCode });
  });
  const made = await library.make({ blank: true }), { id } = made;
  await library.save({ ...made, name: 'Культист', recipe: build(made) });
  const mob = await library.mob(id), { recipe, image, updatedAt, usedAt, kind, from, art, ...face } = mob;
  ack(await game.gm.send({ type: 'remove', id: game.foe }));
  const foe = ack(await game.gm.send({ ...face, type: 'add', at: { x: 3, y: 4 }, hidden: false, origin: { id, version: updatedAt }, ...more } as Command)).id!;
  await game.turn(foe);
  const shown = (one:string) => game.gm.view.battle?.find(row=>row.id===foe)?.cards.find(c=>c.art?.endsWith('/act/' + encodeURIComponent(one)));
  const act = async (one: string, targets = [game.hero]) => {
    const card = shown(one);
    if (!card) throw Error('Нет действия ' + one);
    return play(game.gm, foe, c=>c.id===card.id,card.aim.kind==='self' ? {} : { targets });
  };
  return { foe, mob, act, shown };
}
/** Всё на единицу больше наименьшего, а к20 — такой. */
const dice = (d20: number, rest = 2) => random.mockImplementation((_min, max) => max === 21 ? d20 : Math.min(rest, max - 1));
const last = ({ gm }: Game) => gm.view.outcome!.results[0]!;
const scene = ({ bench, gm }:Game) => bench.campaign().scenes.find(s=>s.id===gm.view.locationId)!;
const hp = (game: Game) => token(game.gm, game.hero).health!.current;

it('кинжал 1к4 и 3к6 бьёт двумя типами, крит удваивает кости, у ГМа те же части', async () => {
  const game = await battle();
  let id = '';
  const { act, mob, foe, shown } = await fighter(game, ({ recipe }) => { const made = addKit(recipe, 'dagger')!; id = made.id; return setStrikes(made.recipe, 0, id, 2); });
  const [strike] = buildMob(mob.recipe, mob).acts.filter(one => one.id === id);
  expect(shown(id)?.name).toEqual(strike!.name);
  const saved = scene(game).tokens.find(t=>t.id===foe)!.record!.acts.find(t=>t.id===id);
  expect(saved!.outcome).toEqual(strike!.outcome);
  expect(saved!.check).toEqual(strike!.check);
  expect(game.gm.view.battle?.find(row=>row.id===foe)?.cards.some(c=>c.name==='Мультиатака')).toBe(true);
  dice(15);
  const full = hp(game);
  ack(await act(id));
  // 1к4 → 2, 3к6 → 6. Характеристика у моба с нуля 10.
  expect(full - hp(game)).toBe(8);
  expect(last(game).types).toMatchObject([{ type: 'piercing', amount: 2 }, { type: 'necrotic', amount: 6 }]);
  await game.turn(foe);
  dice(20);
  ack(await act(id));
  expect(full - hp(game)).toBe(8 + 16);
});

it('истощение от удара прибавляет ступень к той, что есть', async () => {
  const game = await battle();
  let id = '';
  const { act, foe } = await fighter(game, ({ recipe }) => { id = recipe.acts[0]!.act.id; return setStrikes(editAct(recipe, id, { status: { id: 'exhaustion', resist: null } }), 0, id, 2); });
  dice(15);
  ack(await act(id));
  const power = () => scene(game).engine!.actors[game.hero]!.exhaustion;
  expect(power()).toBe(1);
  await game.turn(foe);
  ack(await act(id));
  expect(power()).toBe(2);
});

it('спасбросок от собранного удара спрашивает игрока его словами и не выдаёт сложность', async () => {
  const game = await battle({ more: {} });
  let id = '';
  const { act } = await fighter(game, ({ recipe }) => { const made = addKit(recipe, 'breath')!; id = made.id;
    return editAct(made.recipe, id, { name: 'Стужа', shape: 'one', reach: 30, limit: { kind: 'none', count: 0 } } satisfies ActEdit); });
  ack(await game.player.send({type:'habit',id:game.hero,dice:'hand'}));
  dice(5);
  ack(await act(id));
  const ask = game.player.view.prompts![0]!;
  expect(ask).toMatchObject({ kind: 'save', label: 'Стужа', ability: 'dex' });
  expect(JSON.stringify(ask)).not.toMatch(/"dc"/);
  ack(await game.answer('roll'));
  expect(hp(game)).toBeLessThan(60);
});

it('нули, огромные числа, пустое имя, десять типов и бессрочный эффект стол принимает и играет', async () => {
  const game = await battle();
  let id = '', bare = '';
  const { act } = await fighter(game, ({ recipe }) => {
    bare = recipe.acts[0]!.act.id;
    const made = addKit(editAct(editAct(recipe, bare, { parts: [], name: '' }), bare, { status: { id: 'poisoned', resist: null, term: 'stay' } }), 'dagger')!;
    id = made.id;
    const parts = Object.keys(DAMAGE_TYPES).slice(0, 10).map((type, i) => ({ id: 'n' + i, n: i ? 40 : 0, d: 12, plus: i ? 999 : 0, mod: false, type: type as DamageType }));
    return editAct(editAct(made.recipe, id, { parts, number: 999 }), id, { cost: 'free' });
  });
  dice(10);
  ack(await act(bare));
  expect(token(game.gm, game.hero).effects?.some(effect => effect.conditions.includes('poisoned'))).toBe(true);
  expect(hp(game)).toBe(60);
  ack(await act(id));
  expect(last(game).types).toHaveLength(10);
  expect(hp(game)).toBe(0);
});

it('заклинание из каталога тратит ячейку моба, а «в день» — свой запас', async () => {
  const game = await battle(), find = (id: string) => spells[id]!;
  let slot = '', day = '';
  const { act,foe,shown } = await fighter(game, ({ recipe }) => {
    const one = addSpell(recipe, find('magic-missile'), { kind: 'slot', count: 1 }), two = addSpell(one.recipe, find('hold-person'), { kind: 'day', count: 1 });
    [slot, day] = [one.id, two.id];
    return two.recipe;
  });
  dice(5);
  ack(await act(slot,[game.hero,game.hero,game.hero]));
  const aim = game.gm.view.prompts?.[0];
  if (aim?.kind === 'target') {
    const who = aim.choices.find(c=>c.at===game.hero)!.id;
    ack(await answer(game.gm,'choices',{choices:[who,who,who]}));
  }
  expect(hp(game)).toBe(60 - 3 * 3);
  await game.turn(null);
  await game.turn(foe);
  expect(token(game.gm,foe).slots!.levels[0]).toMatchObject({ level:1,current:0,max:1 });
  expect(shown(slot)?.reason).toBeTruthy();
  expect(shown(day)?.reason).toBeUndefined();
  ack(await act(day));
  await game.settle();
  await game.turn(foe);
  expect(shown(day)?.reason).toBeTruthy();
});
