import { abilities, conditions, stats, save, damages, better, worse } from '@garizs/dnd-core/skills/kit/index';
import { canSee, apart, mods } from '@garizs/dnd-core/engine/sources';
import { numeric } from '@garizs/dnd-core/engine/value';
import { check } from '@garizs/dnd-core/engine/checks';
import { damage } from '@garizs/dnd-core/engine/damage';
import { isImmune } from '@garizs/dnd-core/engine/life';
import { manual } from '@garizs/dnd-core/engine/turns-manual';
import { seed } from '@garizs/dnd-core/engine/frame';
import { type Answer } from '@garizs/dnd-core/engine/world';
import { Run, Pause } from '@garizs/dnd-core/engine/runtime';
import { battleBook, tableWorld } from '../src/battle-world.ts';
import { places } from '@garizs/dnd-core/data/places';
import type { ActiveEffect } from '@garizs/dnd-core/mechanic';
import { expect, it } from 'vitest';
import { startInitiative } from '@vtt/shared/table/initiative.ts';
import type { Lighting } from '@vtt/shared/table/lighting.ts';
import { heroProfile } from '@vtt/shared/table/profile.ts';
import { colors, type Token } from '@vtt/shared/table/protocol.ts';
import { buildTag, sameBuild } from '@vtt/shared/table/reconcile.ts';
import type { Campaign, Scene } from '../src/locations.ts';
import { monsterDetails } from '../src/srd/catalog.ts';
import { bookCreatures } from '@garizs/dnd-core/book';
import { profile } from './battle-fixture.ts';

const hero: Token = {
  id: 'hero', name: 'Лия', kind: 'hero', x: 2, y: 2, color: colors[0], portrait: null, movement: { speed: 30, spent: 0 },
};

function mob(id: string, more: Partial<Token> = {}): Token {
  const { ac, name, color, creature } = monsterDetails(id)!.mob;
  return { ...hero, id, kind: 'mob', name, color, stats: { ac, creature, note: '' }, health: { current: 13, max: 13, temp: 0 }, ...more };
}
function place(tokens: Token[], { sheet = true, ...more }: Partial<Scene> & { sheet?: boolean } = {}) {
  const scene: Scene = { id: 'room', name: 'Зал', blank: true, music: null, map: null, turn: null, initiative: null, revision: 0, tokens, ...more };
  const campaign: Campaign = { edition: '2014', owners: {}, activeId: scene.id, selectedId: scene.id, scenes: [scene], soundtrack: null };
  if (sheet) campaign.sheets = { hero: { profile, revision: 0 } };
  return new Run(tableWorld(campaign,scene));
}

function add(r: Run, ref: string, who = 'hero') {
  manual(r,who,{ op:'apply',ref,focus:false });
}

function firstPlan(r: Run, who: string, ability: keyof typeof abilities, edge?: 'advantage'|'disadvantage') {
  const unit = new Run(r);
  try {
    const result = check(seed(unit,who),save(abilities[ability],12,
      edge && { edges:[edge === 'advantage' ? better() : worse()] }));
    if (result.automatic !== undefined) return result.pass;
  } catch (e) {
    if (!(e instanceof Pause)) throw e;
    const q = e.questions[0];
    if (q?.kind === 'roll') return q.plan;
  }
  throw Error('Нет плана спасброска');
}

it('К-7. Ауры паладина следуют за хозяином и гаснут при потере сознания; сам получает защиту один раз', () => {
  const knight = { ...hero,id:'paladin', x:4, health:{current:28,max:28,temp:0} };
  const r = place([hero,knight,mob('goblin')]), paladin = r.actor('paladin');
  paladin.scores.cha = 18;
  paladin.scores.dex = 16;
  paladin.scores.wis = 18;
  paladin.level = 10;
  paladin.build = { classes:{ paladin:10 } };
  paladin.known.push('skill:aura-of-protection','skill:aura-of-courage','skill:aura-of-devotion');
  const group = (id='hero', a=abilities.dex) => numeric(r,stats.save(a),id);
  const immune = () => [conditions.frightened,conditions.charmed].filter(c=>isImmune(r,'hero',c)).map(c=>c.id);
  expect([group(), group('paladin'), group('goblin')]).toEqual([7,7,2]);
  expect(numeric(r,stats.death,'hero')).toBe(4);
  expect(immune()).toEqual(['frightened','charmed']);
  paladin.position.x++;
  expect([group(),immune()]).toEqual([3,[]]);
  paladin.position.x--;
  add(r,'effect:unconscious',paladin.id);
  expect(firstPlan(r,paladin.id,'dex')).toBe(false);
  expect([group(),group('paladin',abilities.wis),immune()]).toEqual([3,4,[]]);
  r.state.active=[];
  expect([group(),immune()]).toEqual([7,['frightened','charmed']]);
  paladin.known = ['skill:ancients-aura-of-warding'];
  const fire = (spell:boolean) => {
    const run = new Run(r), f=seed(run,'goblin','hero');
    if(spell){
      f.entry = f.spell = battleBook.of('spell','spell:fireball')!;
      f.casting = { spell:f.spell, slot:3, by:f.by, tweaks:[],spare:[] };
    }
    const before = run.actor('hero').hp;
    damage(f,[{ do:'damage', n:4, type:damages.fire, magic:true }]);
    return before-run.actor('hero').hp;
  };
  expect([fire(true),fire(false)]).toEqual([2,4]);
  paladin.position.x++;
  expect(fire(true)).toBe(4);
});

it('Благословение и истощение, PHB RU с. 173, 212 и 291', () => {
  const r = place([hero]);
  add(r,'spell:bless');
  r.actor('hero').exhaustion=3;
  const answers:Record<string, Answer>={}, asks:number[]=[];
  for(let i=0;i<4;i++){
    try {
      const roll=check(seed(new Run(r,answers),'hero'),save(abilities.dex,12));
      expect(roll).toMatchObject({ dis:true, die:9,total:16 });
      expect(asks.sort((a,b)=>b-a)).toEqual([20,20,4]);
      return;
    } catch(e) {
      if(!(e instanceof Pause)) throw e;
      const q=e.questions[0]!;
      if(q.kind!=='roll') throw Error(q.title);
      asks.push(...q.plan!.groups.flatMap(g => g.dice.map(d => d.d)));
      expect(q.plan).toMatchObject({kind:'save',mode:'disadvantage',groups:[{flat:3, dice:[{d:20},{d:20},{d:4}]}]});
      answers[q.key]=[15,9,4];
    }
  }
  throw Error('Лишняя кость');
});

it('Помеха, автоматический провал и чужое наложение, PHB RU с. 291 и 292', () => {
  const r=place([hero,mob('goblin')]);
  add(r,'effect:restrained');
  expect(firstPlan(r,'hero','dex')).toMatchObject({mode:'disadvantage'});
  expect(firstPlan(r,'hero','str')).toMatchObject({mode:'normal'});
  expect(firstPlan(r,'hero','dex','advantage')).toMatchObject({mode:'normal'});
  add(r,'effect:stunned');
  expect(firstPlan(r,'hero','str')).toBe(false);
  expect(firstPlan(r,'hero','wis')).toMatchObject({mode:'normal'});
  add(r,'spell:bless');
  expect(firstPlan(r,'goblin','str')).toMatchObject({groups:[{flat:-1}]});
});

it('Бонусы листа, бестиария и вопрос без чисел цели', () => {
  const r=place([hero,mob('skeleton')]);
  expect(numeric(r,stats.save(abilities.wis),'hero')).toBe(4);
  expect(numeric(r,stats.save(abilities.con),'hero')).toBe(1);
  expect(numeric(r,stats.death,'hero')).toBe(0);
  expect(numeric(r,stats.save(abilities.con),'skeleton')).toBe(2);
  const bare=place([hero],{sheet:false});
  expect(bare.actor('hero').manualSaves).toBe(true);
  add(bare,'effect:stunned');
  expect(firstPlan(bare,'hero','str')).toBe(false);
});

it('Иммунитеты всех существ, SRD 5.1, с. 346', () => {
  const r=place([hero,mob('skeleton'),mob('goblin',{x:5})]);
  expect(['skeleton','hero','goblin'].map(id=>isImmune(r,id,conditions.poisoned))).toEqual([true,false,false]);
  expect(mods(r,'skeleton','guard').map(x=>x.mod.how).sort()).toEqual(['immune','weak']);
  const templates=new Map([...battleBook.creatures.values()].map(t=>[t.card!.creature.id,t]));
  for(const m of bookCreatures){
    const words = /^Condition Immunities (.+)$/m.exec(m.text)?.[1]?.split(', ').filter(word=>word!=='exhaustion')??[];
    const row=templates.get(m.id)!;
    expect(row.guards.flatMap(g=>g.m==='immune' && typeof g.to!=='string' ? g.to.map(c=>c.id):[]).filter(s=>s!=='exhaustion').sort(),m.id).toEqual(words.sort());
  }
});

// PHB RU, с. 290 и 291.
it('невидимого не видит никто, ослеплённый не видит никого', () => {
  const goblin = mob('goblin', { x: 4 }), orc = mob('orc', { x: 5 });
  const sees = (tokens: Token[], more: Partial<Scene> = {}, ref?: string) => {
    const r=place(tokens, more);
    if (ref) add(r,ref,'goblin');
    return [canSee(r,'hero','goblin'),canSee(r,'orc','goblin'),canSee(r,'goblin','hero')];
  };
  expect(sees([hero,goblin,orc])).toEqual([true,true,true]);
  expect(sees([hero,goblin,orc],{},'spell:invisibility')).toEqual([false,false,true]);
  expect(sees([hero,goblin,orc],{},'effect:blinded')).toEqual([true,true,false]);
  const fight = { turn: hero.id, initiative: startInitiative([hero.id, goblin.id, orc.id], hero.id) };
  expect(sees([hero, goblin, orc], { ...fight, lighting: { ambient: 'dark', sources: [], darkvision: {} } })).toEqual([false, true, true]);
  const wall = { kind: 'wall', from: { x: 3, y: 0 }, to: { x: 3, y: 9 } } as const;
  expect(sees([hero, goblin, orc], { ...fight, terrain: { walls: [wall] } })).toEqual([false, true, false]);
  // Дым на гоблине прячет его и от своих, а сам он из дыма не видит. Между гоблином и героем пустая клетка: через дым на ней не видно.
  const smoke = (at: number) => ({ ...fight, field: [{ uid: 'smoke', what: places.smoke!.what, power: 0, at: { x: at, y: 2 }, cells: [{ x: at, y: 2 }], since: { round: 1, turn: '', n: 1 } }] });
  expect(sees([hero, goblin, orc], smoke(4))).toEqual([false, false, false]);
  expect(sees([hero, goblin, orc], smoke(3))).toEqual([false, true, false]);
});

// PHB RU, с. 183, 185 и 195.
it('в темноте моб видит освещённого и того, кто в пределах его тёмного зрения', () => {
  const sees = (viewer: Token, source?: Partial<Lighting['sources'][number]>, more: Partial<Scene> = {}, at = hero) =>
    canSee(place([at, viewer], { lighting: { ambient:'dark', darkvision:{}, sources:source ? [{ at:{x:2,y:2}, bright:5, dim:10, ...source }] : [] }, ...more }), viewer.id, hero.id);
  const goblin = mob('goblin', { x: 4 }), wolf = mob('wolf', { x: 4 }), bare = mob('guard', { x: 4, stats: { ac: 13, note: '' } });
  expect([goblin,wolf,bare].map(viewer => sees(viewer))).toEqual([true,false,false]);
  // Хватает тусклого края света. Свет за стеной и рядом с самим мобом героя не показывает.
  expect([goblin, wolf, bare].map(viewer => sees(viewer, { at: { x: 0, y: 2 } }))).toEqual([true, true, true]);
  expect(sees(wolf, { at: { x: 5, y: 2 }, dim: 5 })).toBe(false);
  const wall = { kind: 'wall', from: { x: 2, y: 0 }, to: { x: 2, y: 9 } } as const;
  expect(sees(wolf, { at: { x: 0, y: 2 } }, { terrain: { walls: [wall] } })).toBe(false);
  // 60 футов гоблина кончаются на двенадцатой клетке. Летучая мышь обходится слепым зрением.
  expect([14, 15].map(x => sees({ ...goblin, x }))).toEqual([true, false]);
  expect([14, 15].map(x => sees(mob('bat', { x })))).toEqual([true, false]);
  // Большого видно по одной освещённой клетке, но не по той, что за стеной.
  const large = { ...hero, y: 3, figure: { size: 'large', side: 'party', facing: 0 } } as Token, lamp = { at: { x: 1, y: 5 }, dim: 5 };
  const corner = { kind: 'wall', from: { x: 3, y: 4 }, to: { x: 3, y: 5 } } as const;
  expect([[], [corner]].map(walls => sees({ ...wolf, x: 5, y: 3 }, lamp, { terrain: { walls } }, large))).toEqual([true, false]);
});

it('отвечает о расстоянии, стороне, хитах и виде, а чего не знает, оставляет вопросом', () => {
  const neutral = mob('wolf', { x: 4, figure: { size: 'medium', side: 'neutral', facing: 0 } });
  const r=place([{ ...hero,health:{ current:7,max:20,temp:0 } },mob('skeleton',{x:3}),mob('ogre',{x:4,y:4,
    figure:{size:'large',side:'enemy',facing:0}}),neutral]);
  expect([apart(r,'hero','skeleton'),apart(r,'hero','ogre')]).toEqual([5,10]);
  expect(r.actor('skeleton').side).toBe(r.actor('ogre').side);
  expect(r.actor('hero').side).not.toBe(r.actor('ogre').side);
  expect(r.actor('wolf').side).not.toBe(r.actor('hero').side);
  expect(r.actor('hero').hp).toBe(7);
  expect(r.actor('skeleton').type).toBe('undead');
  expect(r.actor('hero')).toMatchObject({type:'humanoid',size:'medium'});
  expect(r.actor('ogre')).toMatchObject({type:'giant',size:'large'});
  expect(r.has('nobody')).toBe(false);
  expect(()=>r.actor('nobody')).toThrow();
});

it('КД с наложениями и состояниями, PHB RU с. 256, 288',()=>{
  const r=place([hero]), ac=()=>numeric(r,stats.ac,'hero');
  expect(ac()).toBe(12);
  add(r,'effect:restrained');
  add(r,'spell:shield-of-faith');
  expect(ac()).toBe(14);
  r.state.active=[];
  r.actor('hero').ac=15;
  add(r,'spell:shield');
  expect(ac()).toBe(20);
  r.state.active=[];
  r.actor('hero').ac=13;
  r.actor('hero').scores.dex=16;
  add(r,'spell:mage-armor');
  // Лист без отметки «без доспеха» считается одетым: основу КД не заменяют (PHB, с. 222).
  expect(ac()).toBe(13);
  r.actor('hero').traits = { ...r.actor('hero').traits, bare: 0 };
  expect(ac()).toBe(16);
});

it('новые поля листа необязательны, проверяются и не меняют сверку героя', () => {
  const mark=(uid:string):ActiveEffect=>({ key:'bless',uid,on:hero.id,name:'Благословение',art:'spell:bless',
    since:{round:1,turn:'',n:1},power:1,until:[{manual:true}],conditions:[],mods:[] });
  const effects=[mark('bless')],mods=profile.checks;
  const full = heroProfile.parse({ ...profile, effects: [{ ...effects[0], note: 'лишнее' }], bare: 2, mods, deathless: 'rage' });
  expect(full).toEqual({ ...profile, effects, bare: 2, mods, deathless: 'rage' });
  expect(sameBuild(full, profile)).toBe(true);
  expect(buildTag(full)).toBe(buildTag(profile));
  const many = (n:number) => Array.from({ length:n },(_,i)=>mark('bless'+i));
  expect(heroProfile.safeParse({ ...profile, effects: many(100) }).success).toBe(true);
  for (const patch of [{ effects: many(101) }, { effects: [{ uid: 'bless' }] }, { bare: 100 }, { bare: 1.5 }, { mods: { str: 1 } }, { deathless: true }]) {
    expect(heroProfile.safeParse({ ...profile, ...patch }).success, JSON.stringify(patch).slice(0, 80)).toBe(false);
  }
});
