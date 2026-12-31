import { roundsLeft } from '@garizs/dnd-core/active';
import { fromHero, type OldEffect, type OldHero } from '@garizs/dnd-core/legacy';
import type { ActiveEffect, Condition } from '@garizs/dnd-core/mechanic';
import { packEffects } from '@garizs/dnd-core/travel';
import { unzipSync } from 'fflate';
import { expect, it } from 'vitest';
import { statesOf } from '@vtt/shared/table/effects.ts';
import { effectiveSpeed, speedsOf } from '@vtt/shared/table/movement-speed.ts';
import { heroNow, type HeroProfile } from '@vtt/shared/table/profile.ts';
import { colors, type EffectChange } from '@vtt/shared/table/protocol.ts';
import { commandFor } from './battle-play.ts';
import { masterView } from '../src/battle-flags.ts';
import { currentScene } from '../src/locations.ts';
import { monsterDetails } from '../src/srd/catalog.ts';
import { battle, copyOf, fromFile, profile, token, type Client } from './battle-fixture.ts';
import { ack, database, lastSave, liveOf, setup } from './table-fixture.ts';

const rejected = (reason: string) => ({ type: 'reject', reason });
const id = profile.characterId;
const spell = (id: string, seconds: number, more: Partial<OldEffect> = {}): OldEffect => ({ id, target: 'self', slot: 1, remaining: seconds, ...more });
const held = (id: string, seconds: number, slot = 1) => spell(id, seconds, { slot, concentration: true });

/** Как их пишет лист: свои часы, сотый раунд, раунды в профиле от «сейчас». */
const packed = (effects: OldEffect[], more: Partial<OldHero> = {}) => {
  const now = { round: 100, turn: '', n: 5 };
  return packEffects(fromHero({ id, conditions: [], exhaustion: 0, effects, ...more }, undefined, now), id, now);
};
const faith: Partial<HeroProfile> = { concentration: { id: 'shield-of-faith', slot: 1 }, effects: packed([held('shield-of-faith', 600)]) };
const own = (client: Client, hero = client.view.self!) => [...token(client, hero).effects ?? []].sort((a,b)=>Number(a.key==='concentration')-Number(b.key==='concentration'));
const armor = (gm: Client, hero: string) => gm.view.heroCards![hero]!.ac;
const quit = (player: Client) => player.send({ type: 'adjust', id: player.view.self!, revision: player.view.sheet!.revision,
  context: player.view.locationId, change: { kind: 'endConcentration' } });
/** Последняя запись журнала, чья бы она ни была: кнопка мастера отменяет только его собственные. */
const undo = async (gm: Client) => ack(await gm.send({ type: 'undo', id: gm.view.log!.at(-1)!.id }));

/** Герой с файлом «Взять на игру». */
const packs = { inventory: [], money: { cp: 0, sp: 0, ep: 0, gp: 5, pp: 0 }, xp: 10 };
const taken = (more: Partial<HeroProfile>, transferId = 'evening-1'): HeroProfile => ({ ...profile, ...packs, transferId, ...more });
const admit = async (gm: Client, player: Client, more: Partial<HeroProfile>, nickname?: string) => ack(await player.send({ type: 'join',
  code: gm.view.invite!.slice(-4), name: profile.name, speed: profile.speed, color: colors[0], profile: taken(more), source: nickname && copyOf(taken(more), nickname) || undefined })).id!;

// PHB RU, с. 288: +2 к КД. Число листа без него, стол прибавляет сам.
it('герой приходит со «Щитом веры», а прерванная концентрация снимает его', async () => {
  const path = database();
  const { app, key, gm, player, hero, login } = await battle({ path, more: faith });
  expect(armor(gm, hero)).toBe(14);
  expect(player.view.sheet!.concentration).toEqual({ id: 'shield-of-faith', slot: 1 });
  expect(own(player).map(e => [e.uid, e.on, roundsLeft(e, { round: player.view.clock!, turn: '', n: 0 })]))
    .toEqual([[hero + '|old:shield-of-faith', hero, 100], [hero + '|old:hold', hero, 100]]);
  ack(await quit(player));
  expect([armor(gm, hero), own(gm, hero), player.view.sheet!.concentration]).toEqual([12, [], null]);
  await undo(gm);
  expect(armor(gm, hero)).toBe(14);

  // Наложения живут на фигуре. В хранимом листе второй копии нет.
  const zip = (await app.inject({ method: 'POST', url: '/api/table/campaigns/export', payload: { kind: 'export' },
    headers: { authorization: 'Bearer ' + key, 'if-match': String(gm.view.campaign!.version) } })).rawPayload;
  const { campaign } = JSON.parse(Buffer.from(unzipSync(zip)['campaign.json']!).toString());
  expect(campaign.sheets[hero].profile).not.toHaveProperty('effects');
  await app.close();
  const next = await setup(path);
  ack(await next.player.send({ type: 'login', key: login.key! }));
  expect([armor(next.gm, hero), own(next.player).length]).toEqual([14, 2]);
});

// PHB RU, с. 222: 13 + Ловкость, пока нет доспеха. Щит прибавляется.
it.each<[string, Partial<HeroProfile>, number]>([
  ['без доспеха', { ac: 12, bare: 0 }, 15], ['со щитом', { ac: 14, bare: 2 }, 17], ['в доспехе', { ac: 16 }, 16],
])('«Доспехи мага» %s', async (_, more, ac) => {
  const { gm, hero } = await battle({ more: { mods: { str: 0, dex: 2, con: 1, int: 3, wis: 0, cha: 0 }, effects: packed([spell('mage-armor', 28800)]), ...more } });
  expect(armor(gm, hero)).toBe(ac);
});

// PHB RU, с. 261. Срок идёт по часам стола.
it('«Полёт» с остатком три минуты кончается через четыре', async () => {
  const { gm, player, hero } = await battle({ more: { effects: packed([held('fly', 180, 3)]) } });
  ack(await gm.send({ type: 'time', minutes: 2 }));
  expect(effectiveSpeed(token(player), 'fly')).toBe(60);
  ack(await gm.send({ type: 'time', minutes: 2 }));
  expect(speedsOf(token(player)).fly).toBeUndefined();
  expect(own(gm, hero)).toEqual([]);
});

it('файл героя несёт домой остаток срока и имя источника, но не тайны мастера', async () => {
  const path = database(), table = await setup(path), { gm, player } = table;
  const hero = await admit(gm, player, { effects: packed([held('fly', 180, 3)], { conditions: ['poisoned'] }) }, 'Сова');
  const mob = { ...monsterDetails('goblin')!.mob, type: 'add', hidden: false } as const;
  const witch = ack(await gm.send({ ...mob, name: 'Ведьма', at: { x: 6, y: 6 } })).id!;
  const lurker = ack(await gm.send({ ...mob, name: 'Засада', hidden: true, at: { x: 8, y: 6 } })).id!;
  const add = async (change: Partial<Extract<EffectChange, { kind: 'add' }>>) =>
    ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [hero], what: { known: 'bane' }, ...change } }));
  await add({ from: witch, save: { ability: 'wis', dc: 13, at: 'turnEnd' }, until: [{ minutes: 10 }] });
  await add({ from: lurker, what: { condition: 'blinded' }, until: [{ minutes: 10 }] });
  await add({ what: { condition: 'deafened' }, hidden: true });
  ack(await gm.send({ type: 'time', minutes: 2 }));
  const result = (await liveOf(table, hero))!, effects = result.effects!;
  expect(heroNow.safeParse(result).success).toBe(true);
  const left = (e: ActiveEffect) => roundsLeft(e, { round: 0, turn: '', n: 0 });
  const saved = masterView(currentScene(lastSave(path)), hero)!;
  for (const [key, from] of [['bane', witch], ['blinded', lurker]]) {
    const record = saved.find(e => e.key === key)!;
    expect([record.from, left(record)]).toEqual([from, 80]);
  }
  const ordered = [...effects].sort((a, b) => a.key.localeCompare(b.key));
  expect(ordered.map(e => [e.key, e.on, e.from, left(e)])).toEqual([
    ['blinded', id, undefined, Infinity], ['concentration', id, id, 10], ['fly', id, id, 10], ['poisoned', id, undefined, Infinity],
  ]);
  // Номера прежние: дома это те же записи.
  expect(ordered.slice(1).map(e => e.uid)).toEqual(['old:hold', 'old:fly', 'condition:poisoned']);
  expect(JSON.stringify(result)).not.toMatch(/Ведьма|Засада|retry|deafened|bane|Порча/);

  // Вход со стола ничего не меняет, а принятый файл приносит свои наложения вместо прежних.
  for (const [effects, keys] of [[packed([spell('mage-armor', 3600)]), ['mage-armor']], [undefined, []]] as const) {
    ack(await player.send(fromFile(hero, taken({ effects }, 'evening-2'))));
    const campaign = lastSave(path);
    expect((masterView(currentScene(campaign), hero) ?? []).map(e => e.key)).toEqual(keys);
  }
});

it('видимая Порча союзника возвращается с его подписью и оставшимся сроком', async () => {
  const game = await battle({ nickname: 'Сова', more: taken({}), other: { ...profile, characterId: 'ivar', name: 'Ивар' } });
  const { gm, hero, friend } = game;
  ack(await gm.send({ type: 'effect', change: { kind: 'add', from: friend, targets: [hero],
    what: { known: 'bane' }, until: [{ minutes: 10 }] } }));
  ack(await gm.send({ type: 'time', minutes: 2 }));
  const mark = (await liveOf(game, hero))!.effects!.find(e => e.key === 'bane')!;
  expect(mark.from).toBe('Ивар');
  expect(roundsLeft(mark, { round: 0, turn: '', n: 0 })).toBe(80);
});

it('не пускает героя с сотней лишних наложений и незнакомым состоянием, а чужую запись не берёт', async () => {
  const { player, code } = await setup();
  const [one] = packed([], { conditions: ['poisoned'] }) as [ActiveEffect];
  const wrong: ActiveEffect[][] = [
    Array.from({ length: 101 }, (_, i) => ({ ...one, uid: 'n' + i })), [{ ...one, conditions: ['cursed' as Condition] }], [one, one],
  ];
  const join = (effects: ActiveEffect[]) => player.send({ type: 'join', code, name: profile.name, speed: 30, color: colors[0], profile: { ...profile, effects } });
  for (const effects of wrong) expect(await join(effects)).toEqual(rejected('invalid'));
  ack(await join([one, { ...one, uid: 'other', on: 'somebody' }]));
  expect(own(player)).toHaveLength(1);
  expect(statesOf(token(player))).toEqual(['poisoned']);
});

it('лист прежней сборки по-прежнему передаёт флаги и заклинание, новый читается только по наложениям', async () => {
  const spells = [{ ...profile.spells[0]!, id: 'bless', level: 1, concentration: true, save: null }];
  const old = await battle({ more: { spells, concentration: { id: 'bless', slot: 1 }, travel: { walk: 30, conditions: { grappled: true } } } });
  expect(own(old.gm, old.hero).map(e => e.key)).toEqual(['grappled', 'concentration']);
  const present = await battle({ more: { ...faith, spells, travel: { walk: 30, conditions: { grappled: true } } } });
  expect(own(present.gm, present.hero).map(e => e.key)).toEqual(['shield-of-faith', 'concentration']);
});

// PHB RU, с. 197, 203, 290. Без сознания и недееспособным сосредоточиться нельзя, вместе с концентрацией уходит и заклинание.
it.each<[string, Partial<HeroProfile>, HeroProfile['hp'], string[]]>([
  ['на нуле хитов', faith, { ...profile.hp, current: 0 }, []],
  ['ошеломлённым', { effects: packed([held('shield-of-faith', 600)], { conditions: ['stunned'] }) }, profile.hp, ['stunned']],
])('герой приходит %s: концентрации нет', async (_, more, hp, keys) => {
  const { gm, player, hero } = await battle({ more, hp });
  expect(own(gm, hero).map(e => e.key)).toEqual(keys);
  expect([armor(gm, hero), player.view.sheet!.concentration]).toEqual([12, null]);
});

it('страх из дома остаётся без источника, а чужое заклинание без чужой концентрации', async () => {
  const [bless] = packed([held('bless', 60)]) as [ActiveEffect];
  const effects = [...packed([], { conditions: ['frightened'], sources: { frightened: 'Дракон' } }), { ...bless, uid: 'received:bless:1', from: 'Норин', concentration: 'friend' }];
  const path = database();
  const { gm, hero, guest, tv, player, turn } = await battle({ path, more: { effects } });
  expect(own(gm, hero)).toMatchObject([{ key: 'frightened' }, { key: 'bless', from: 'Норин' }]);
  expect(own(gm, hero)[0]).not.toHaveProperty('from');
  expect(own(gm, hero)[1]).not.toHaveProperty('concentration');
  const state = currentScene(lastSave(path)).engine!;
  expect(state.active.find(a => a.key === hero + '|received:bless:1')).toMatchObject({ source: hero, importedFrom: 'Норин' });
  await turn(hero);
  expect(await guest.send(commandFor(player, hero, 'Рывок'))).toMatchObject({ type: 'reject' });
  for (const c of [guest, tv]) expect(JSON.stringify(c.traffic)).not.toContain('Норин');
});

it('правка листа и снаряжения наложений не трогает', async () => {
  const { gm, player } = await setup();
  const hero = await admit(gm, player, faith);
  const uids = () => own(gm, hero).map(e => e.uid), before = uids();
  const revisions = () => ({ id: hero, context: player.view.locationId, revision: player.view.sheet!.revision,
    slotRevision: token(player).slots!.revision, healthRevision: token(player).healthRevision ?? 0 });
  const next: HeroProfile = { ...profile, ...packs, transferId: 'evening-1', ac: 13, effects: packed([spell('mage-armor', 3600)]) };
  ack(await player.send({ type: 'inventory', ...revisions(), inventory: [], money: packs.money, profile: next }));
  expect([uids(), armor(gm, hero)]).toEqual([before, 15]);
  ack(await player.send({ type: 'hero', id: hero, base: { sheet: revisions().revision, health: revisions().healthRevision, slots: revisions().slotRevision }, profile: { ...next, ac: 14 } }));
  expect([uids(), armor(gm, hero)]).toEqual([before, 16]);
});
