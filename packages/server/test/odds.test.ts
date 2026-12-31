import { commandFor, play } from './battle-play.ts';
import { randomInt } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { randomUUID } from 'node:crypto';
import type { BattlePick, BattleTarget } from '@vtt/shared/table/battle.ts';
import { monsterDetails } from '../src/srd/catalog.ts';
import { battle, profile, token, type Client } from './battle-fixture.ts';
import { ack } from './table-fixture.ts';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});

type Ask = { id?: string; mode?: BattlePick['mode']; context?: string; detail?: true; cast?: { targets: string[] } };
async function table(options: Parameters<typeof battle>[0] = {}) {
  const game = await battle({ hp: { current: 100, max: 100, temp: 0 }, ...options }), { gm, foe } = game;
  const ask = (act: string, more: Ask = {}, by: Client = gm) => {
    const id = more.id ?? foe;
    const cmd = commandFor(gm, id, c => c.art === act || c.art === 'mob:' + act || c.arm === act, {
      mode: more.mode, targets: more.cast?.targets ?? [game.hero],
    });
    return by.send({ ...cmd, type: 'battlePreview', context: more.context ?? cmd.context, query: randomUUID() });
  };
  const odds = async (act: string, more: Ask = {}) => {
    const id = more.id ?? foe, caster = token(gm, id);
    const out: Record<string, { percent: number; mode: string; bonus?: number | null }> = {};
    const see = (row: BattleTarget) => {
      if (row.chance !== null) out[row.id] = { percent: Math.round(row.chance * 100),
        mode: row.adv ? 'advantage' : row.dis ? 'disadvantage' : 'normal', ...(more.detail && { bonus: row.bonus }) };
    };
    const choices = more.cast?.targets;
    for (const target of gm.view.tokens) {
      if (target.id === id || choices?.length && !choices.includes(target.id) && choices.length > 1) continue;
      const pick: BattlePick = act === 'fire-breath' ? { point: { x: caster.x, y: caster.y }, direction: { x: target.x, y: target.y } } :
        { targets: [...new Set([...(choices ?? []), target.id])] };
      if (pick.point) {
        const base = commandFor(gm, id, 'mob:' + act, { ...pick, mode: more.mode });
        const line = ack(await gm.send({ ...base, type: 'battlePreview', query: randomUUID() })).forecast?.targets.find(t => t.id === target.id);
        if (line) see(line);
      } else {
        const response = ack(await ask(act, { ...more, cast: { targets: pick.targets ?? [] } }));
        const line = response.forecast?.targets.find(t => t.id === target.id);
        if (line) see(line);
      }
    }
    return out;
  };
  const add = async (kind: string, x: number, y: number, hidden = false) =>
    ack(await gm.send({ ...monsterDetails(kind)!.mob, type: 'add', name: 'Второй', hidden, at: { x, y } })).id!;
  return { ...game, ask, odds, add };
}

it('шанс моба: КД, помеха стрелка вплотную, «Тактика стаи», досягаемость', async () => {
  const { gm, turn, odds, put, add, hero, friend, foe } = await table();
  await turn(foe);
  // У Ивара нет листа, и его КД стол не знает.
  expect(await odds('scimitar')).toEqual({ [hero]: { percent: 65, mode: 'normal' } });
  expect(await odds('scimitar', { mode: 'advantage' })).toEqual({ [hero]: { percent: 88, mode: 'advantage' } });
  expect(await odds('shortbow')).toEqual({ [hero]: { percent: 42, mode: 'disadvantage' } });
  await put(friend, 5, 4);
  await put(hero, 0, 4);
  expect(await odds('scimitar')).toEqual({});
  // Скрытого от игроков мастер видит и может ударить.
  const lurker = await add('goblin', 3, 5, true);
  expect(token(gm, lurker).hidden).toBe(true);
  expect(Object.keys((await odds('scimitar'))!)).toEqual([lurker]);

  const pack = await table({ kind: 'wolf' });
  await pack.turn(pack.foe);
  expect(await pack.odds('bite')).toEqual({ [pack.hero]: { percent: 65, mode: 'normal' } });
  await pack.add('wolf', 2, 3);
  expect((await pack.odds('bite'))![pack.hero]).toEqual({ percent: 88, mode: 'advantage' });
});

it('шанс провала спасброска: режим удара его не меняет, парализованный проваливает всегда', async () => {
  const { gm, turn, odds, hero, foe } = await table({ kind: 'hell-hound' });
  await turn(foe);
  expect((await odds('fire-breath'))![hero]).toEqual({ percent: 40, mode: 'normal' });
  expect((await odds('fire-breath', { mode: 'advantage' }))![hero]).toEqual({ percent: 40, mode: 'normal' });
  ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [hero], what: { condition: 'paralyzed' } } }));
  expect((await odds('fire-breath'))![hero]).toEqual({ percent: 100, mode: 'normal' });
});

it('ход героя за игрока: шанс только над тем, кого герой видит', async () => {
  const { gm, player, turn, odds, add, hero, foe } = await table();
  const lurker = await add('goblin', 3, 5, true);
  await turn(hero);
  // Лук вплотную к гоблину: +9 против 15 с помехой.
  expect(await odds('bow', { id: hero })).toEqual({ [foe]: { percent: 56, mode: 'disadvantage' } });
  const hinted = async () => (await odds('bow', { id: hero, detail: true }))?.[foe];
  const visible = token(player, foe), first = await hinted();
  expect(first).toEqual({ percent: 56, mode: 'disadvantage', bonus: 9 });
  expect(profile.attacks[0]).toMatchObject({ damage: '1d8+4', damageType: 'piercing' });
  const { name, color, movement, stats } = token(gm, foe);
  const dress = (ac: number) => gm.send({ type: 'edit', id: foe, name, color, speed: movement!.speed, stats: { ...stats!, ac } });
  ack(await dress(20));
  expect(await hinted()).toEqual({ ...first, percent: 25 });
  expect(token(player, foe)).toEqual(visible);
  ack(await dress(15));
  const flame = await odds(profile.spells[0]!.id, { id: hero });
  expect(Object.keys(flame!)).toEqual([foe]);
  expect(flame![foe]).toEqual({ percent: 60, mode: 'normal' });
  ack(await gm.send({ type: 'hide', id: lurker, hidden: false }));
  expect(Object.keys((await odds('bow', { id: hero }))!).sort()).toEqual([foe, lurker].sort());
});

// PHB RU, с. 195: мешает любой враг вплотную, который видит стрелка и может действовать, а не только сама цель.
it('стрельбе по дальней цели мешает сосед, пока он видит и в силах, а о скрытом соседе бросок не говорит', async () => {
  const { gm, turn, odds, put, add, hero, foe } = await table();
  const far = await add('goblin', 9, 4), mode = async (by: Partial<Ask> = {}) => (await odds('bow', { id: hero, ...by }))![far]!.mode;
  await turn(hero);
  expect(await mode()).toBe('disadvantage');
  expect(await mode({ mode: 'advantage' })).toBe('normal');
  const stunned = ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [foe], what: { condition: 'stunned' } } }));
  expect(stunned).toBeDefined();
  expect(await mode()).toBe('normal');
  const lurker = await add('goblin', 1, 4, true);
  expect(await mode()).toBe('normal');
  ack(await gm.send({ type: 'hide', id: lurker, hidden: false }));
  expect(await mode()).toBe('disadvantage');
  await put(lurker, 1, 0);
  expect(await mode()).toBe('normal');
});

it.each(['blinded', 'invisible'] as const)('З-14. Нет процента для заклинания по невидимой цели (%s)', async condition => {
  const { gm, turn, odds, hero, foe } = await table();
  await turn(hero);
  const spell = profile.spells[0]!.id;
  expect((await odds(spell, { id: hero }))?.[foe]).toBeDefined();
  ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [condition === 'blinded' ? hero : foe], what: { condition } } }));
  expect(await odds(spell, { id: hero })).toEqual({});
});

it('вопрос о шансе ничего не бросает, не пишет и не мешает удару', async () => {
  const { gm, player, tv, turn, ask, odds, hero, foe } = await table();
  await turn(foe);
  for (const other of [player, tv]) for (const detail of [undefined, true] as const) {
    const denied = ack(await ask('scimitar', { detail }, other));
    expect(denied.forecast).toEqual({ query: expect.any(String), legal: false, costs: [], targets: [] });
  }
  vi.mocked(randomInt).mockClear();
  const clients = [gm, player, tv], before = clients.map(({ view }) => view);
  expect(await odds('scimitar')).toHaveProperty(hero);
  expect((await odds('scimitar', { detail: true }))[hero]).toEqual({ percent: 65, mode: 'normal', bonus: 4 });
  const targetless = commandFor(gm, foe, 'mob:scimitar', { targets: [hero] });
  for (const forged of [{ id: hero }, { card: 'mob:bite' }, { card: 'base:dodge' }, { context: hero }]) {
    const query = randomUUID();
    expect(await gm.send({ ...targetless, ...forged, type: 'battlePreview', query }))
      .toMatchObject({ type: 'ack', forecast: { query, legal: false, targets: [] } });
  }
  expect(randomInt).not.toHaveBeenCalled();
  expect(clients.every(({ view }, i) => view === before[i])).toBe(true);

  // Удар сразу за вопросом, не дожидаясь ответа.
  const asked = ask('scimitar'), struck = play(gm, foe, 'mob:scimitar', { targets: [hero] });
  await Promise.allSettled([asked, struck]);
  expect(gm.traffic.filter(message => message.type === 'reject')).toEqual([]);
  expect(gm.view.outcome).toMatchObject({ actor: foe, results: [{ id: hero }] });

  ack(await gm.send({ type: 'curtain', closed: true }));
  expect(await ask('scimitar')).toMatchObject({ type: 'ack', forecast: { legal: false, targets: [] } });
});

it('шанс только там, где стол бросит', async () => {
  const { gm, foe, put, turn } = await battle({ kind: 'mage' });
  const cat = ack(await gm.send({ ...monsterDetails('rakshasa')!.mob, type: 'add', hidden: false, at: { x: 5, y: 4 } } as never)).id!;
  await put(cat, 5, 4);
  const beast = ack(await gm.send({ ...monsterDetails('tarrasque')!.mob, type: 'add', hidden: false, at: { x: 6, y: 0 } } as never)).id!;
  await turn(foe);
  const targets = [cat, beast];
  for (const target of targets) {
    const spell = commandFor(gm, foe, 'fire-bolt', { targets: [target] });
    const result = ack(await gm.send({ ...spell, type: 'battlePreview', query: randomUUID() })).forecast!;
    expect(result.targets.find(t => t.id === target)?.chance ?? null).toBeNull();
  }
  ack(await play(gm, foe, 'fire-bolt', { targets: [cat] }));
  expect(gm.view.prompts?.[0]?.to).toBe(cat);
  expect(gm.view.outcome?.results[0]?.attack).toBeUndefined();
});

it('над целью без хитов, ракшасой и тараском числа нет ни у моба, ни у героя', async () => {
  const { gm, turn, odds, add, hero, foe } = await table();
  const blank = ack(await gm.send({ ...monsterDetails('goblin')!.mob, type: 'add', name: 'Пустой', hp: null, hidden: false, at: { x: 4, y: 4 } } as never)).id!;
  await turn(foe);
  expect(await odds('scimitar')).toHaveProperty(hero);
  expect(await odds('scimitar')).not.toHaveProperty(blank);

  const cat = await add('rakshasa', 3, 5), beast = await add('tarrasque', 6, 0);
  await turn(hero);
  while (gm.view.prompts?.[0]?.choices.some(c => c.pass)) {
    const q = gm.view.prompts[0]!;
    ack(await gm.send({ type:'answerPrompt', id:q.to, prompt:q.id, choice:q.choices.find(c => c.pass)!.id, context:gm.view.locationId }));
  }
  const flame = await odds(profile.spells[0]!.id, { id: hero });
  expect(flame).toHaveProperty(foe);
  expect(flame).not.toHaveProperty(blank);
  expect(flame).not.toHaveProperty(cat);
  // Панцирь отражает атаки заклинанием и линии, а от спасброска не спасает.
  expect(flame).toHaveProperty(beast);
  // Оружие не заклинание: по ракшасе и тараску лук бросается как обычно.
  const bow = await odds('bow', { id: hero });
  expect(bow).toHaveProperty(cat);
  expect(bow).toHaveProperty(beast);
});

// PHB 2014 с. 195, SRD 5.1 с. 95: дальнобойная атака, когда враг в пределах 5 футов, идёт с помехой. Рой стоит в клетке самого героя.
it('враг в своей клетке: лук бьёт с помехой, метательное остаётся рукопашным', async () => {
  const thrown = [{ ...profile.attacks[0]!, range: { normal: 20, long: 60 }, reach: 5 }];
  for (const [more, expected] of [[{}, 'disadvantage'], [{ attacks: thrown }, 'normal']] as const) {
    const { gm, hero, foe, put, turn, shoot, odds } = await table({ kind: 'swarm-of-rats', more });
    await put(foe, 2, 4);
    await turn(hero);
    expect((await odds('bow', { id: hero }))![foe]).toMatchObject({ mode: expected });
    ack(await shoot());
    expect(gm.view.outcome!.results[0]!.attack).toMatchObject({ mode: expected });
  }
});

it('К-1. ГМ видит реальную вероятность провала с Чувством опасности и при глухоте', async () => {
  const { gm, turn, odds, hero, foe } = await table({ kind: 'hell-hound', more: { abilities: [
    { id: 'danger-sense#0', addsAction: false, economy: 'passive', perTurn: null, cost: null },
  ] } });
  await turn(foe);
  expect((await odds('fire-breath'))![hero]).toEqual({ percent: 16, mode: 'advantage' });
  ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [hero], what: { condition: 'deafened' } } }));
  expect((await odds('fire-breath'))![hero]).toEqual({ percent: 40, mode: 'normal' });
});


it('Свет, PHB RU, с. 274. Согласному союзнику с известной Ловкостью не показываем шанс провала', async () => {
  const light = { ...profile.spells[0]!, id: 'light' };
  const { turn, put, odds, hero, friend, foe } = await table({ more: { spells: [light] }, other: { ...profile, characterId: 'friend', name: 'Ивар' } });
  await put(friend, 2, 5);
  await turn(hero);
  expect(await odds(light.id, { id: hero })).toEqual({ [foe]: { percent: 60, mode: 'normal' } });
});

it('Убийца магов, PHB RU, с. 170. Преимущество у цели только рядом с заклинателем', async () => {
  const { turn, put, odds, hero, friend } = await table({ other: { ...profile, characterId: 'friend', name: 'Ивар', abilities: [
    { id: 'feat:mage-slayer#1', addsAction: false, economy: 'passive', perTurn: null, cost: null },
  ] } });
  await turn(hero);
  const aim = async () => (await odds(profile.spells[0]!.id, { id: hero }))![friend];
  expect(await aim()).toEqual({ percent: 55, mode: 'normal' });
  await put(friend, 2, 5);
  expect(await aim()).toEqual({ percent: 30, mode: 'advantage' });
});

it('Мастер щитов. Брызги кислоты, PHB RU, с. 169, 213. Вторая цель рядом снимает прибавку щита', async () => {
  const acid = { ...profile.spells[0]!, id: 'acid-splash' };
  const { turn, put, odds, hero, friend, foe } = await table({ more: { spells: [acid] },
    other: { ...profile, characterId: 'friend', name: 'Ивар', abilities: [
      { id: 'feat:shield-master#0', addsAction: false, economy: 'passive', perTurn: null, cost: null }],
      inventory: [{ uid: 'shield', baseId: 'shield', custom: null, magicId: null, qty: 1, equipped: true, attuned: false }],
      money: { cp:0, sp:0, ep:0, gp:0, pp:0 }, xp:0 } });
  await turn(hero);
  const aim = async (...targets: string[]) => odds(acid.id, { id: hero, cast: { targets } });
  expect(await aim(friend)).toEqual({ [friend]: { percent: 45, mode: 'normal' } });
  expect(await aim(friend, foe)).toEqual({});
  await put(friend, 2, 5);
  expect(await aim(friend, foe)).toEqual({ [friend]: { percent: 55, mode: 'normal' }, [foe]: { percent: 60, mode: 'normal' } });
  expect((await aim(foe))![friend]).toEqual({ percent: 55, mode: 'normal' });
  expect((await aim(friend))![friend]).toEqual({ percent: 45, mode: 'normal' });
});
