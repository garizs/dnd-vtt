import { expect, it } from 'vitest';
import type { Command, Question } from '@garizs/dnd-core/engine/world';
import { battleBook } from '../src/battle-world.ts';
import { both, choice } from './every-reply-turn.ts';
import { answerRoll, cell, fighter, game, next, run, strike, use } from './battle-cases.ts';

const rows = [
  { spell:'counterspell', at:'cast', level:3 },
  { spell:'shield', at:'targeted', level:1 },
  { spell:'shield', at:'hit', level:1 },
  { spell:'feather-fall', at:'fall', level:1 },
  { spell:'hellish-rebuke', at:'hurt', level:1 },
  { spell:'absorb-elements', at:'damage', level:1 },
  { spell:'soul-cage', at:'death', level:6 },
];
it('для всех боевых заклинаний-ответов есть партия',()=>{
  const spells=battleBook.entries.filter(s=>s.kind==='spell' && s.cast.kind==='how' && s.cast.id==='react' && s.use==='fight');
  expect(new Set(spells.map(s=>s.id))).toEqual(new Set(rows.map(s=>s.spell)));
});
const damage=(actor:string,n:number,damageType='fire'):Command=>({type:'manual',actor,change:{op:'damage',n,damageType}});
const itemFor=(spell:string)=>({id:'material',name:'Материал',kind:'item',count:1,gold:1000,materials:['spell:'+spell]});
it.each(rows)('Цена, отказ и исход · $spell · $at',({spell,at,level})=>{
  for(const take of both) {
    const w=game(fighter('a',0,{known:['spell:magic-missile'],prof:3}),
      fighter('m',1,{known:['spell:'+spell],slots:{[level]:1},items:[itemFor(spell)]}),
      fighter('ally',2,{type:'humanoid',side:'m'}));
    const reply=choice('spell:'+spell,take,'m',{attack:7});
    if(at==='death') {
      const down=run(w,damage('ally',100));
      expect(w.state.actors.ally!.dead).toBeFalsy();
      expect(down.path.some(q=>q.kind==='reaction')).toBe(false);
    }
    const cmd:Command=at==='fall'?{type:'manual',actor:'m',change:{op:'fall',feet:20}}:
      at==='death'?damage('ally',101):at==='damage'?damage('m',8):
      at==='cast'||at==='targeted'?use(w,'a','magic-missile',{targets:['m','m','m'],slot:1}):strike('a','m');
    run(w,cmd,reply.decide);
    reply.verify();
    const m=w.state.actors.m!;
    expect(m.turn.reaction).toBe(Number(!take));
    expect(m.slots[level]).toBe(Number(!take));
    if(at==='death') expect(w.state.active.some(t=>t.origin==='spell:'+spell && t.bearer==='ally')).toBe(take);
    else if(at==='damage') expect(m.hp).toBe(take?96:92);
    else if(at==='hurt') expect(w.state.actors.a!.hp<100).toBe(take);
    else expect(m.hp===100).toBe(take);
  }
});
it.each(['check','save','initiative'])('Кость после наложения · %s',at=>{
  const spell=at==='save'?'resistance':'guidance';
  for(const take of both) {
    const w=game(fighter('a',0,{known:['spell:'+spell]}),fighter('b',1));
    run(w,use(w,'a',spell,{targets:['a']}),q=>q.kind==='choose'?[q.options[0]!.id]:undefined);
    expect(w.state.active.some(t=>t.ref==='effect:'+spell)).toBe(true);
    const result=run(w,at==='initiative'?{type:'start',actor:'a',rolls:{a:{total:16,faces:[15]},b:{total:11,faces:[10]}}}:
      {type:'manual',actor:'a',change:{op:'check',targets:['a'],dc:15,...at==='check'?{skill:'athletics'}:{save:'dex'}}},
      q=>q.kind==='reaction' && take?[q.options[0]!.id]:undefined);
    expect(result.path.some(q=>q.kind==='reaction' && q.who==='a')).toBe(true);
    expect(w.state.active.some(t=>t.ref==='effect:'+spell)).toBe(!take);
    expect(w.state.actors.a!.turn.reaction).toBe(1);
  }
});
function summon(spell:string,part:number,material?:string,x=4){
  const level=spell==='summon-fiend'?6:4;
  const w=game(fighter('a',0,{known:['spell:'+spell],slots:{[level]:1},items:[itemFor(spell)]}),fighter('b',x));
  run(w,use(w,'a',c=>c.art===spell && (c.command.part??0)===part,{slot:level,point:cell(2)}),q=>{
    if(material && q.kind==='choose'){
      const found=q.options.find(o=>o.id.endsWith(material));
      if(found) return [found.id];
    }
  });
  const spirit=Object.values(w.state.actors).find(a=>a.summonedBy==='a');
  expect(spirit).toBeDefined();
  expect(w.state.actors.a!.slots[level]).toBe(0);
  return {w,id:spirit!.id};
}
it.each(['ноль','отпустить'])('Агония демона при исчезновении · %s',way=>{
  const {w,id}=summon('summon-fiend',0);
  const hold=w.state.active.find(t=>t.kind==='being' && t.bearer===id)!;
  const cmd:Command=way==='ноль'?damage(id,51,'force'):{type:'manual',actor:'a',change:{op:'remove',key:hold.key}};
  const result=run(w,cmd,q=>answerRoll(q,{save:way==='ноль'?1:20,damage:1}));
  expect(w.state.actors[id]).toBeUndefined();
  expect(result.path.filter(q=>q.kind==='roll' && q.purpose==='save' && q.ability==='dex').map(q=>q.who).sort()).toEqual(['a','b']);
  expect(['a','b'].map(k=>100-w.state.actors[k]!.hp)).toEqual(way==='ноль'?[8,8]:[4,4]);
  expect(w.state.actors.a!.turn.reaction).toBe(1);
});
it.each(['metal','stone'])('Свойство конструкта · %s',type=>{
  const {w,id}=summon('summon-construct',0,type,3);
  next(w);
  next(w);
  if(type==='metal') {
    run(w,strike('b',id),q=>answerRoll(q,{attack:20}));
    expect(w.state.actors.b!.hp).toBeLessThan(100);
  } else expect(w.state.active.some(a=>a.ref==='effect:construct-stupor' && a.bearer==='b')).toBe(true);
});
it.each(['отказ','цель','подойти'])('Ответ глиняного конструкта · %s',mode=>{
  const {w,id}=summon('summon-construct',0,'clay',mode==='подойти'?8:3);
  const spirit=w.state.actors[id]!;
  const before=spirit.position.x;
  const decide=(q:Question)=>q.kind==='reaction' && q.who===id && mode!=='отказ'?[q.options[0]!.id]:undefined;
  const result=run(w,damage(id,1),decide);
  expect(result.path.some(q=>q.kind==='reaction' && q.who===id)).toBe(true);
  expect(w.state.actors[id]!.turn.reaction).toBe(Number(mode==='отказ'));
  expect(w.state.actors.a!.turn.reaction).toBe(1);
  expect(w.state.actors.b!.hp).toBe(mode==='цель'?90:100);
  expect(w.state.actors[id]!.position.x>before).toBe(mode==='подойти');
});
it.each([false,true])('Когти юголота и выбор телепортации после атаки · %s',jump=>{
  const {w,id}=summon('summon-fiend',2);
  run(w,use(w,'a',c=>c.command.actor===id && (c.part??c.name)==='Приказ'));
  next(w);
  expect(w.state.clock.current).toBe(id);
  const result=run(w,use(w,id,c=>(c.part??c.name)==='Когти',{targets:['b']}),q=>{
    if(q.kind==='point') return cell(6,1);
    if(q.kind==='choose') return [q.options.find(o=>o.name===(jump?'Перенестись':'Остаться'))!.id];
    return answerRoll(q,{attack:jump?19:1});
  });
  expect(result.path.some(q=>q.kind==='point')).toBe(jump);
  expect(w.state.actors[id]!.position).toEqual(jump?cell(6,1):cell(2));
  expect(w.state.actors.a!.position).toEqual(cell(0));
  expect(w.state.actors.b!.hp).toBe(jump?89:100);
  expect(w.state.actors[id]!.turn).toMatchObject({action:0,attacks:2,reaction:1});
  expect(w.state.actors.a!.turn.reaction).toBe(1);
});
it.each(['slaad','star'])('Начало хода духа аберрации · %s',shape=>{
  const {w,id}=summon('summon-aberration',0,shape,3);
  run(w,damage(id,10));
  next(w);
  expect(w.state.clock.current).toBe(id);
  expect(w.state.actors[id]!.hp).toBe(shape==='slaad'?35:30);
  expect(w.state.actors.b!.hp).toBe(shape==='star'?96:100);
});
it.each(['союзник','нападение','нет цели'])('Ответ конструкта · %s',when=>{
  const {w,id}=summon('summon-construct',0,'clay',when==='нападение'?3:8);
  const attack=when==='нападение';
  if(when==='нет цели')w.state.actors.b!.hiddenFrom=[id];
  else w.state.actors.a!.position=cell(1);
  if(attack){next(w);next(w)}
  const result=run(w,attack?strike('b',id):damage(id,1),q=>{
    if(q.kind==='reaction' && q.who===id)return [q.options[0]!.id];
    if(q.kind==='roll' && q.purpose==='save')return answerRoll(q,{save:20});
    if(q.kind==='roll' && q.purpose==='other')return Array(q.count).fill(1);
  });
  const reacts=when!=='нет цели';
  expect(result.path.some(q=>q.kind==='reaction' && q.who===id)).toBe(reacts);
  expect(w.state.actors[id]!.turn.reaction).toBe(Number(!reacts));
  expect(w.state.actors.a!.hp).toBe(reacts?90:100);
  expect(w.state.actors.a!.turn.reaction).toBe(1);
  const second=run(w,damage(id,1));
  expect(second.path.some(q=>q.kind==='reaction' && q.who===id)).toBe(false);
});
it.each([
  {spell:'armor-of-agathys',level:1,type:'cold',n:5},
  {spell:'fire-shield',level:4,type:'cold',n:4},
  {spell:'fire-shield',level:4,type:'fire',n:4},
  {spell:'shadow-of-moil',level:4,type:'necrotic',n:4},
])('Ответ наложения · $spell · $type',({spell,level,type,n})=>{
  const w=game(fighter('a',0,{known:['spell:'+spell],slots:{[level]:1},items:[itemFor(spell)]}),fighter('b',1));
  run(w,use(w,'a',spell),q=>q.kind==='choose'?[q.options.find(o=>o.id.endsWith(type))?.id??q.options[0]!.id]:undefined);
  next(w);
  const r=run(w,strike('b','a'),q=>answerRoll(q,{attack:19,save:18}));
  expect(w.state.actors.b!.hp).toBe(100-n);
  expect(r.notices.filter(t=>t.kind==='damage' && t.to==='b')).toMatchObject([{damageType:type,amount:n}]);
  expect(w.state.actors.a!.turn.reaction).toBe(1);
});
it('Громовой клинок ждёт первого собственного шага',()=>{
  const a=fighter('a',0,{known:['spell:booming-blade']});
  a.items[0]!.gold=1;
  const w=game(a,fighter('b',1));
  run(w,use(w,'a','booming-blade',{targets:['b']}));
  next(w);
  const hp=w.state.actors.b!.hp;
  run(w,{type:'move',actor:'b',to:cell(1,1)});
  expect(w.state.actors.b!.hp).toBe(hp-4);
  run(w,{type:'move',actor:'b',to:cell(1,2)});
  expect(w.state.actors.b!.hp).toBe(hp-4);
});
