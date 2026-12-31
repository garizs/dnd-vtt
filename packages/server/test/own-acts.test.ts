import { expect, it } from 'vitest';
import { play, commandFor, answer } from './battle-play.ts';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import type { Command, EffectChange } from '@vtt/shared/table/protocol.ts';
import { currentScene } from '../src/locations.ts';
import { ack, database, lastSave } from './table-fixture.ts';
import { battle, profile, token } from './battle-fixture.ts';

type Card = HeroProfile['abilities'][number];
const card = (id: string, name: string, more: Partial<Card> = {}): Card =>
  ({ id, key: id.replace(/#\d+$/, ''), name, economy: 'action', cost: null, perTurn: null, addsAction: false, grants: 0, ...more });
const pool = (id: string, max: number) => ({ id, max, used: 0, reset: 'long' as const, unlimited: false });
const touch = { range: 'touch' as const, harmful: false };
/** Карточки такие же, какие присылает лист. */
const hero: Partial<HeroProfile> = {
  level: 12,
  resources: [pool('ki', 12), pool('lay-on-hands', 60), pool('cleansing-touch', 3), pool('natures-veil', 4), pool('psi-warrior-psionic-dice', 8), pool('channel-divinity', 2)],
  abilities: [
    card('stillness-of-mind#0', 'Спокойствие разума'),
    card('empty-body#0', 'Пустое тело', { cost: { res: 'ki', n: 4 } }),
    card('natures-veil#0', 'Природная завеса', { economy: 'bonus', cost: { res: 'natures-veil', n: 1 } }),
    card('psi-warrior-guarded-mind#0', 'Защищённый разум', { economy: 'none', cost: { res: 'psi-warrior-psionic-dice', n: 1 } }),
    card('lay-on-hands#1', 'Снять болезнь или яд', { cost: { res: 'lay-on-hands', n: 5 }, aim: touch }),
    card('cleansing-touch#0', 'Очищающее касание', { cost: { res: 'cleansing-touch', n: 1 }, aim: touch }),
    card('mercy-hand-of-healing#0', 'Исцеляющая рука', { cost: { res: 'ki', n: 1 }, aim: touch, dice: [{ level: 0, parts: [{ formula: '1к10+4', kind: 'heal' }] }] }),
    card('mercy-physicians-touch#0', 'Прикосновение целителя', { economy: 'passive' }),
    card('twilight-channel-divinity-twilight-sanctuary#0', 'Сумеречное святилище', { cost: { res: 'channel-divinity', n: 1 } }),
    card('twilight-channel-divinity-twilight-sanctuary#1', 'Сумеречное святилище: снять эффект', { economy: 'none', perTurn: 1 }),
    card('archfey-misty-escape#0', 'Туманный побег', { economy: 'reaction', cost: { res: 'ki', n: 1 } }),
    card('base:dodge#0', 'Уклонение'),
  ],
};
type Add = Extract<EffectChange, { kind: 'add' }>;

async function fight(own = true, other: Parameters<typeof battle>[0] = {}) {
  const path = database();
  const game = await battle({ path, foe: { name: 'Дракон', hp: 45, ac: 15 }, ...other, more: { ...hero, ...other.more } }), { gm, player } = game, id = game.hero;
  if (own) await game.turn(id);
  const effect = async (what: Add['what'], more: Partial<Add> = {}) => {
    const before = new Set(on().map(e => e.uid));
    ack(await gm.send({ type: 'effect', context: gm.view.locationId, change: { kind: 'add', targets: [id], what, ...more } } as Command));
    return on().find(e => !before.has(e.uid))!.uid;
  };
  const on = () => token(gm, id).effects ?? [];

  const request = (card: string, target = id) => {
    if (card === 'lay-on-hands#1') return commandFor(player, id, c => !!c.part?.includes('яды'), { targets: [target] });
    return commandFor(player, id, card.split('#')[0]!);
  };
  const pass = (to: string) => game.turn(to);
  return { ...game, id, on, state: () => currentScene(lastSave(path)).engine!, effect, request, pass,
    names: () => on().map(e => e.name),
    use: (...args: Parameters<typeof request>) => player.send(request(...args)),
    spent: (res: string) => player.view.sheet!.resources.find(r => r.id === res)!.used,
    last: () => gm.view.log!.at(-1)!,
    undo: async () => ack(await gm.send({ type: 'undo', id: gm.view.log!.at(-1)!.id })),
  };
}

it('«Спокойствие разума» снимает испуг от моба за действие, запись одна, отмена возвращает и действие, и испуг', async () => {
  const { gm, tv, player, foe, id, on, effect, use, last, undo } = await fight();
  const fear = await effect({ condition: 'frightened' }, { from: foe });
  const entries = gm.view.log!.length;
  ack(await use('stillness-of-mind#0'));
  expect([on(), gm.view.prompts ?? [], token(player).actions?.action]).toEqual([[], [], 'used']);
  expect(gm.view.log!.length).toBe(entries + 1);
  expect(last()).toMatchObject({ about: 'Спокойствие разума', actor: id });
  expect(last().notes).toContain('Лия · снято «Испуган · Дракон»');
  // Что именно снято, знает только ГМ.
  expect(JSON.stringify([tv.view, player.view])).not.toContain('снято');
  await undo();
  expect(on()).toMatchObject([{ uid: fear, from: foe, conditions: ['frightened'] }]);
  expect(token(player).actions?.action).toBeNull();
});


it('При двух состояниях решает игрок. Выбор другого состояния закрыт, отказ до ответа бесплатен', async () => {
  const { player, foe, on, effect, use } = await fight();
  expect(await use('stillness-of-mind#0')).toMatchObject({ type: 'reject' });
  await effect({ condition: 'frightened' }, { from: foe });
  const charm = await effect({ condition: 'charmed' }, { from: foe });
  const poison = await effect({ condition: 'poisoned' });
  ack(await use('stillness-of-mind#0'));
  expect([on().length, token(player).actions?.action ?? null]).toEqual([3, null]);
  const q = player.view.prompts![0]!;
  expect(q.choices).toHaveLength(2);
  expect(JSON.stringify(q)).not.toMatch(/Отравлен|poisoned/);
  for (const choice of [poison, 'nothing']) expect(await player.send({ type: 'answerPrompt', id: q.to, prompt: q.id,
    context: player.view.locationId, choice })).toMatchObject({ type: 'reject' });
  ack(await answer(player, /Испуган/));
  expect(on().map(e => e.uid)).toEqual([charm, poison]);
});

it('Скрытое состояние и его номер недоступны с телефона', async () => {
  const { player, foe, id, effect } = await fight();
  const fear = await effect({ condition: 'frightened' }, { from: foe, hidden: true });
  const command = commandFor(player, id, 'stillness-of-mind');
  expect(await player.send({ ...command, pick: { options: { ends: [fear] } } })).toMatchObject({ type: 'reject' });
  expect(token(player).effects ?? []).toEqual([]);
  expect(JSON.stringify(player.traffic)).not.toContain(fear);
});

it('ГМ бьёт героя в ту же секунду: урон остаётся, испуг снят', async () => {
  const { gm, id, foe, on, effect, use, health } = await fight(true,{more:{
    abilities: hero.abilities!.filter(a => a.key !== 'archfey-misty-escape') }});
  await effect({ condition: 'frightened' }, { from: foe });
  const [hurt, calm] = await Promise.all([health(id, { kind: 'damage', amount: 7 }), use('stillness-of-mind#0')]);
  ack(hurt);
  // Правка ГМа могла сменить номер листа: тогда телефон повторяет нажатие на свежих данных.
  if (calm.type !== 'ack') ack(await use('stillness-of-mind#0'));
  expect([token(gm, id).health!.current, on()]).toEqual([53, []]);
});


it.each([[14, 'cleansing-touch'], [18, 'empty-body']] as const)('Старый профиль с уровнем %i сохраняет карточку %s без выдачи на стол', async (_, key) => {
  const { player, id } = await fight();
  expect(hero.abilities!.some(a => a.key === key)).toBe(true);
  expect(player.view.battle!.find(r => r.id === id)!.cards.some(c => c.art === key)).toBe(false);
});

it('«Природная завеса» держится до начала следующего хода героя', async () => {
  const { foe, id, player, pass, on, use, spent } = await fight();
  ack(await use('natures-veil#0'));
  expect([on().map(e => e.conditions), spent('natures-veil'), token(player).actions?.bonus]).toEqual([[['invisible']], 1, true]);
  await pass(foe);
  expect(on()).toHaveLength(1);
  await pass(id);
  expect(on()).toEqual([]);
});


it('«Защищённый разум» снимает всё разом, но только в начале своего хода', async () => {
  const { player, foe, id, pass, names, effect, spent } = await fight();
  await effect({ condition: 'frightened' }, { from: foe });
  await effect({ condition: 'charmed' }, { from: foe });
  ack(await play(player, id, 'Уклонение'));
  const issued = () => player.view.battle?.find(r => r.id === id)?.cards.some(c => c.art === 'psi-warrior-guarded-mind');
  expect(issued()).toBeFalsy();
  await pass(foe);
  expect(issued()).toBeFalsy();
  await pass(id);
  ack(await answer(player, /Стряхнуть/));
  expect([names(), spent('psi-warrior-psionic-dice')]).toEqual([[], 1]);
});

it('При песне гарпии связанные очарование и недееспособность снимаются вместе, удар и действие закрыты', async () => {
  const { gm, foe, id, player, health, on, pass, spent, undo, turn, guest } =
    await fight(false, { kind: 'harpy', other: { ...profile, characterId:'ivar', name:'Ивар' }, more: { saves: { str: 0, dex: 0, con: 0, int: 0, wis: -10, cha: 0 } } });
  await turn(id);
  const still = commandFor(player, id, 'stillness-of-mind');
  const shot = commandFor(player, id, 'bow', { targets: [foe] });
  await turn(foe);
  ack(await play(gm, foe, 'mob:luring-song'));
  if (guest.view.prompts?.length) ack(await answer(guest, 'roll'));
  if (player.view.prompts?.length) ack(await answer(player, 'roll'));
  expect(on().flatMap(a => a.conditions)).toEqual(expect.arrayContaining(['charmed', 'incapacitated']));
  const initial = on().map(e => e.uid);
  await pass(id);
  expect(player.view.battle?.some(row => row.id === id)).toBeFalsy();
  for (const command of [still, shot]) expect(await player.send(command)).toMatchObject({ type: 'reject' });
  ack(await answer(player, /Стряхнуть/));
  expect([on(), spent('psi-warrior-psionic-dice'), token(player).actions?.action ?? null]).toEqual([[], 1, null]);
  await undo();
  expect([on().map(e => e.uid), spent('psi-warrior-psionic-dice')]).toEqual([initial, 0]);
  ack(await health(id, { kind: 'damage', amount: 60 }));
  expect(player.view.prompts?.flatMap(q => q.choices).some(c => /Стряхнуть/.test(c.label ?? ''))).toBeFalsy();
});

it('Недееспособность по другой причине после «Защищённого разума» остаётся', async () => {
  const { foe, id, on, effect, player, spent, pass } = await fight();
  await effect({ condition: 'charmed' }, { from: foe });
  await effect({ condition: 'incapacitated' }, { from: foe });
  await pass(foe);
  await pass(id);
  ack(await answer(player, /Стряхнуть/));
  expect([on().map(e => e.conditions), spent('psi-warrior-psionic-dice')]).toEqual([[['incapacitated']], 1]);
});
const reserve = 'lay-on-hands';
const neutralize = reserve + '#1';

it('Наложение рук. Две дозы требуют 10 единиц, болезнь и иные состояния считаются отдельно', async () => {
  const { gm, player, friend, foe, id, on, effect, use, spent } = await fight();
  await effect({ condition: 'poisoned' }, { from: foe });
  await effect({ condition: 'poisoned' });
  const charm = await effect({ condition: 'charmed' }, { from: foe });
  expect(await use(neutralize, friend)).toMatchObject({ type: 'reject' });
  ack(await use(neutralize, id));
  ack(await answer(player, '1'));
  expect([on().map(e=>e.uid), spent(reserve), gm.view.prompts ?? []]).toEqual([[charm], 10, []]);
});

it('Повтор отправки после потери ответа не расходует запас повторно', async () => {
  const { foe, on, effect, request, player, spent } = await fight();
  await effect({ condition: 'poisoned' }, { from: foe });
  const command = request(neutralize);
  ack(await player.send(command));
  ack(await answer(player, '0'));
  const second = await effect({ condition: 'poisoned' }, { from: foe });
  expect(await player.send(command)).toMatchObject({ type: 'reject' });
  expect([spent(reserve), on().map(e => e.uid)]).toEqual([5, [second]]);
});

it.each([{ cost: { res: reserve, n: 1 } }, { cost: { res: reserve, n: 5, most: 10 } }, { cost: null },
  { cost: { res: 'ki', n: 5 } }, { economy: 'bonus' as const }])('Н-23. Подмена цены и действия %o', async fake => {
  const real = hero.abilities!.find(a => a.id === neutralize)!;
  const { id, gm, player, friend, effect, request, put, on, spent } = await fight(true, { more: { abilities: [{ ...real, ...fake }] } });
  await put(friend, 2, 5);
  const uid = await effect({ condition: 'poisoned' });
  for (const target of [id, friend]) {
    const command = request(neutralize, target);
    const changed = { ...command, pick: { ...command.pick, n: 1 } };
    expect(await player.send(changed)).toMatchObject({ type: 'reject' });
  }
  expect([on().map(e=>e.uid), spent(reserve), spent('ki'), token(gm, id).actions?.action ?? null]).toEqual([[uid], 0, 0, null]);
  ack(await player.send(request(neutralize)));
  ack(await answer(player, '0'));
  expect([on(), spent(reserve), spent('ki'), token(gm, id).actions?.action]).toEqual([[], 5, 0, 'used']);
});

it('Н-23. При касании союзника яд видит только мастер, после отмены он возвращается', async () => {
  const { gm, player, tv, friend, foe, put, use, spent, undo } = await fight();
  ack(await gm.send({ type: 'effect', context: gm.view.locationId, change: { kind: 'add', targets: [friend],
    what: { condition: 'poisoned' }, from: foe, hidden: true } } as Command));
  const uid = token(gm, friend).effects![0]!.uid;
  expect(await use(neutralize, friend)).toMatchObject({ type: 'reject', reason: 'range' });
  expect(spent(reserve)).toBe(0);
  await put(friend, 2, 5);
  ack(await use(neutralize, friend));
  ack(await answer(player, '0'));
  expect(spent(reserve)).toBe(5);
  expect(token(gm, friend).effects ?? []).toEqual([]);
  expect(JSON.stringify([player.traffic, tv.traffic])).not.toContain(uid);
  await undo();
  expect(spent(reserve)).toBe(0);
  expect(token(gm, friend).effects).toMatchObject([{ uid }]);
});

it('Касание здорового союзника не даёт узнать о яде и не снимает его с себя', async () => {
  const { player, friend, put, effect, use, spent, on } = await fight();
  await effect({ condition: 'poisoned' });
  await put(friend, 2, 5);
  ack(await use(neutralize, friend));
  ack(await answer(player, '0'));
  expect([on().length, spent(reserve)]).toEqual([1, 5]);
});
it('«Рассеивание магии» снимает заклинание, но оставляет отдельное состояние', async () => {
  const spells = [{...profile.spells[0]!, level: 3, id: 'dispel-magic'}];
  const { player, id, foe, on, effect } = await fight(true, { more: { spells, slots: { ...profile.slots, max: [4,3,2,0,0,0,0,0,0] } } });
  await effect({known:'bane'}, { from: foe });
  const fear = await effect({condition:'frightened'}, { from: foe });
  ack(await play(player,id,'dispel-magic',{slot:3,targets:[id]}));
  expect(on().map(e=>e.uid)).toEqual([fear]);
});

it('«Исцеляющая рука» снимает слепоту одновременно с лечением и расходует одну ци', async () => {
  const { gm, player, id, foe, on, effect, undo, spent } = await fight(true, { hp: { current: 13, max: 60, temp: 0 } });
  const blind = await effect({ condition: 'blinded' }, { from: foe });
  const entries = gm.view.log!.length;
  ack(await play(player,id,'mercy-hand-of-healing',{targets:[id]}));
  ack(await answer(player,/Состояние/));
  expect([on(), spent('ki'), gm.view.log!.length]).toEqual([[],1,entries+1]);
  expect(token(gm,id).health!.current).toBeGreaterThan(13);
  await undo();
  expect([on().map(e=>e.uid), spent('ki'), token(gm,id).health!.current]).toEqual([[blind],0,13]);
});

const sanctuary = 'twilight-channel-divinity-twilight-sanctuary';
const priest = () => fight(true,{more:{abilities:hero.abilities!.filter(a=>a.key===sanctuary),
  money: {cp:0,sp:0,ep:0,gp:0,pp:0},xp:0,inventory:[
  {uid:'symbol',baseId:'amulet',magicId:null,custom:null,qty:1,equipped:true,attuned:false},
]}});
it('«Сумеречное святилище» снимает по одному состоянию за ход', async () => {
  const { foe, player, id, pass, effect, use, on, state } = await priest();
  await effect({ condition: 'frightened' }, { from: foe });
  ack(await use(sanctuary));
  expect(state().active.some(a => a.kind==='zone' && a.source === id && a.origin === 'skill:'+sanctuary)).toBe(true);
  await effect({ condition: 'charmed' }, { from: foe });
  const lift = async () => {
    await pass(foe);
    ack(await answer(player, /Защитить/));
    ack(await answer(player, /Снять испуг/));
  };
  await lift();
  ack(await answer(player, /Очарован/));
  expect(on().map(e=>e.key)).toEqual(['frightened']);
  await pass(id);
  if (player.view.prompts?.length) ack(await answer(player,'pass'));
  await lift();
  expect(on()).toEqual([]);
});

it('Святилище прекращается от ошеломления. Отмена возвращает его, простое снятие состояния нет', async () => {
  const { gm, player, id, foe, on, effect, use, undo, state, pass } = await priest();
  const zone = () => state().active.some(a=>a.kind==='zone' && a.source===id && a.origin==='skill:'+sanctuary);
  ack(await use(sanctuary));
  await effect({ condition: 'stunned' }, { from: foe });
  expect(zone()).toBe(false);
  expect(on().map(e=>e.key)).toEqual(['stunned']);
  await undo();
  expect(zone()).toBe(true);
  const stun = await effect({ condition: 'stunned' }, { from: foe });
  ack(await gm.send({ type: 'effect', context: gm.view.locationId, change: { kind: 'end', uids: [stun] } }));
  await effect({ condition: 'frightened' }, { from: foe });
  await pass(foe);
  expect([zone(),on().map(e=>e.key),player.view.prompts ?? []]).toEqual([false,['frightened'],[]]);
});

it('Вне боя Наложение рук доступно, подмена номера другой карточкой запрещена', async () => {
  const { player, id, on, effect, use, spent } = await fight(false);
  expect(player.view.initiative).toBeUndefined();
  const poison = await effect({ condition: 'poisoned' });
  const base=commandFor(player,id,'mercy-hand-of-healing',{targets:[id]});
  expect(await player.send({...base,card:poison})).toMatchObject({type:'reject'});
  ack(await use(neutralize));
  ack(await answer(player,'0'));
  expect([on(),spent(reserve),spent('ki')]).toEqual([[],5,0]);
});

// PHB RU, с. 109. Реакция доступна только после урона.
async function escape() {
  const g = await fight();
  await g.pass(g.foe);
  const invoke = async () => {
    ack(await g.health(g.id, {kind:'damage',amount:2}));
    ack(await answer(g.player, /Исчезнуть/));
    ack(await answer(g.player,'point',{point:{ x:0, y:6 }}));
  };
  return { ...g, invoke };
}

it('Туманный побег. Клетку выбирает игрок, отмена возвращает место, реакцию и запас', async () => {
  const {gm,player,id,invoke,undo,on} = await escape();
  const at = () => {const {x,y}=token(gm,id); return {x,y};};
  await invoke();
  expect([at(), on().map(e=>e.conditions), !!token(player).actions?.reaction]).toEqual([{x:0,y:6},[['invisible']],true]);
  await undo();
  expect([at(), on(), !!token(player).actions?.reaction]).toEqual([{x:2,y:4},[],false]);
  await invoke();
  expect(on().map(e=>e.conditions)).toEqual([['invisible']]);
});

it.each([false,true])('Невидимость исчезает при атаке или до начала хода, удар %s',async strike=>{
  const { id, pass, invoke, shoot, on } = await escape();
  if (strike) await pass(id);
  await invoke();
  expect(on().map(e=>e.conditions)).toEqual([['invisible']]);
  if (strike) ack(await shoot());
  else await pass(id);
  expect(on()).toEqual([]);
});
