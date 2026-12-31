import { expect, it } from 'vitest';
import { commandFor, answer } from './battle-play.ts';
import { colors, type Command, type Token } from '@vtt/shared/table/protocol.ts';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { library } from '@garizs/dnd-core/engine/library';
import { customBook } from '../src/battle-custom.ts';
import { customId } from '@garizs/dnd-core/engine/custom';
import { monsterDetails } from '../src/srd/catalog.ts';
import { bookCreatures } from '@garizs/dnd-core/book';
import { ack, setup } from './table-fixture.ts';

const stats = { str: 0, dex: 0, con: 0, int: 0, wis: 0, cha: 0 };
const empty = () => Array(9).fill(0) as number[];
const hero: HeroProfile = {
  version: 1, characterId: 'duel', name: 'Лия', level: 1, ac: 12, speed: 30, initiative: 0,
  hp: { current: 18, max: 20, temp: 2 }, slots: { max: empty(), used: empty() }, pact: null,
  checks: stats, saves: stats, skills: {
    acrobatics: 0, 'animal-handling': 0, arcana: 0, athletics: 0, deception: 0, history: 0,
    insight: 0, intimidation: 0, investigation: 0, medicine: 0, nature: 0, perception: 0,
    performance: 0, persuasion: 0, religion: 0, 'sleight-of-hand': 0, stealth: 0, survival: 0,
  }, attacksPerAction: 1, attacks: [], abilities: [], concentration: null, resources: [], spells: [],
};

async function duel(monster = 'goblin') {
  const { gm, tv, player, code } = await setup();
  const target = ack(await player.send({ type: 'join', name: hero.name, profile: hero, speed: 30, color: colors[0], code })).id!;
  const { x, y } = gm.view.tokens.find(t => t.id === target)!;
  const { mob } = monsterDetails(monster)!;
  const id = ack(await gm.send({ ...mob, type: 'add', at: { x: x + 1, y }, hidden: false, start: true })).id!;
  const actor = () => gm.view.tokens.find(t => t.id === id)!;
  const victim = () => gm.view.tokens.find(t => t.id === target)!;
  const shot = (which = /скимитар/i, to = target) => commandFor(gm,id,which,{targets:[to]});
  const attacks = () => gm.view.battle?.find(r=>r.id===id)?.cards.filter(c=>c.category==='creature') ?? [];
  return { gm, tv, player, actor, victim, shot, id, target, attacks };
}

it('связывает действия с исходной карточкой и изолирует правки сохранённых ударов', () => {
  function entry(id: string): Token {
    const { mob } = monsterDetails(id)!;
    return { id, name: mob.name, color: mob.color, kind: 'mob', x: 0, y: 0, portrait: null,
      stats: { note: '', ac: mob.ac, creature: mob.creature } };
  }
  const book = library();
  let attacks = 0;
  for (const m of bookCreatures) {
    const saved = entry(m.id);
    attacks += m.attacks.length;
    expect(customBook(book,[saved]),m.id).toBe(book);
    const t = book.creatures.get('creature:'+m.id)!;
    expect(t,m.id).toBeDefined();
    for (const a of t.card!.actions) {
      expect(a.variants.some(v=>v.of.some(c=>c.id===m.id)),a.id).toBe(true);
      if(a.use==='fight')expect(book.partsFor(a,t.species).length,a.id).toBeGreaterThan(0);
    }
  }
  expect(attacks).toBe(514);
  // Прежняя выдача теряла второй тип урона или отдавала последствие ГМу.
  const blows = (id:string) => {
    const t = book.creatures.get('creature:'+id)!;
    return t.card!.actions.flatMap(a=>book.partsFor(a,t.species)).filter(p=>p.check?.check==='attack');
  };
  expect(blows('adult-red-dragon').some(p => p.do?.filter(d=>d.do==='damage').length===2)).toBe(true);
  expect(blows('wolf').some(p=>p.do?.some(d=>d.do==='when' && d.then.some(step=>step.do==='try' && step.check.check==='save' && step.check.dc===11)))).toBe(true);
  expect(blows('chuul').some(p=>p.do?.some(d=>d.do!=='damage'))).toBe(true);
  for (const id of ['goblin','elephant','mammoth']) {
    const copy = entry(id);
    const old = copy.stats!.creature!.attacks[0]!;
    if (id!=='goblin') expect(old.name).toBe('Удар бивнями');
    old.name = 'Удар рогами';
    const scene = customBook(book,[copy]);
    const custom = scene.creatures.get('creature:'+customId(copy.id))!;
    expect(custom.card!.actions.some(a=>a.name===old.name)).toBe(true);
    expect(book.creatures.has(custom.species)).toBe(false);
  }
});

it('дроу попадает из арбалета, яд требует спасбросок без раскрытия Сл (SRD 5.1, с. 307)', async () => {
  const { gm, player, tv, actor, shot, target, attacks } = await duel('drow');
  expect(attacks().find(a=>/арбалет/i.test(a.name))?.aim).toMatchObject({range:30,long:120});
  ack(await gm.send({type:'mobDice',dice:'hand'}));
  ack(await player.send({type:'habit',id:target,dice:'hand'}));
  ack(await gm.send(shot(/арбалет/i)));
  ack(await answer(gm,'roll',{roll:{by:'hand',faces:[15,13]}}));
  ack(await answer(gm,'roll',{roll:{by:'hand',faces:[3]}}));
  expect(player.view.prompts![0]).toMatchObject({kind:'save',to:target});
  expect(JSON.stringify(player.view.prompts)).not.toContain('"dc"');
  ack(await answer(player,'roll',{roll:{by:'hand',faces:[12]}}));
  const row = gm.view.outcome!.results[0]!;
  expect(row.attack).toMatchObject({kind:'digital',natural:13,total:17});
  expect(row.damage).toMatchObject({formula:'1d6+2'});
  expect(actor().actions!.action).toBe('used');
  for (const client of [player,tv]) expect(JSON.stringify(client.view)).not.toContain('Сл 13');
});

it('uses the goblin scimitar once against sheet AC and temp HP and undoes the whole exchange', async () => {
  const { gm, tv, player, actor, victim, shot, target, attacks } = await duel();
  const cmd = shot();
  expect(attacks().find(a=>/лук/i.test(a.name))?.aim).toMatchObject({range:80,long:320});
  for (const audience of [player, tv]) {
    expect(audience.view.battle?.some(b => b.id === cmd.id)).toBeFalsy();
    expect((await audience.send(cmd)).type).toBe('reject');
  }
  expect((await gm.send({ ...cmd, card:'fake' })).type).toBe('reject');
  expect((await gm.send({ ...cmd, revision:cmd.revision+1 })).type).toBe('reject');
  expect((actor().actions?.action ?? null)).toBeNull();
  ack(await gm.send(cmd));
  const event = gm.view.outcome!;
  const row = event.results[0]!;
  expect(row.attack?.kind).toBe('digital');
  if (row.attack?.kind !== 'digital') throw Error('Missing roll');
  // SRD 5.1 pp. 94–96, 315. +4 attack, 1d6+2 slashing.
  const die = row.attack.natural!;
  expect(row.attack.total).toBe(die + 4);
  expect(row.hit).toBe(die + 4 >= hero.ac);
  expect(row.critical).toBe(die === 20);
  if (row.hit) expect(row.damage).toMatchObject({ formula: die === 20 ? '2d6+2' : '1d6+2' });
  expect(victim().health!.temp + victim().health!.current).toBe(20 - row.amount!);
  expect((actor().actions?.action ?? null)).toBe('used');
  for (const audience of [tv, player]) {
    expect(audience.view.outcome).toMatchObject({ id: event.id, results: [{ id: target, hit: row.hit }] });
    expect(audience.view.outcome?.participants).toBeUndefined();
    expect(audience.view.combatUndo).toBeUndefined();
  }
  expect((await gm.send(cmd)).type).toBe('reject');
  expect((await gm.send(shot())).type).toBe('reject');
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect(victim().health).toEqual(hero.hp);
  expect((actor().actions?.action ?? null)).toBeNull();
  expect(tv.view.outcome?.undone).toBe(true);
  expect(player.view.tokens.find(t => t.id === target)?.health).toEqual(hero.hp);
});

it('never publishes private attack dice or a hidden target and rejects a remote melee hit', async () => {
  const { gm, player, tv, shot } = await duel();
  const { mob } = monsterDetails('skeleton')!;
  const target = ack(await gm.send({ ...mob, type: 'add', name: 'Секретная цель',
    hidden: true, at: { x: 10, y: 4 } })).id!;
  expect((await gm.send(shot(/скимитар/i,target))).type).toBe('reject');
  ack(await gm.send(shot(/лук/i,target)));
  const event = gm.view.outcome!;
  expect(event.results[0]?.id).toBe(target);
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  ack(await gm.send({ ...shot(), private:true } as Command));
  const secret = gm.view.outcome!;
  expect(secret.private).toBe(true);
  for (const audience of [player, tv]) {
    const wire = JSON.stringify(audience.traffic);
    for (const value of [target, 'Секретная цель', event.id, secret.id, 'activeWeapons']) {
      expect(wire.includes(value)).toBe(false);
    }
  }
});
