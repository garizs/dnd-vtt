import { expect, it } from 'vitest';
import { arena } from '@garizs/dnd-core/engine/arena';
import { monster } from '@garizs/dnd-core/engine/library';
import { applyChanges } from '@garizs/dnd-core/engine/changes';
import { manual } from '@garizs/dnd-core/engine/turns-manual';
import { Run } from '@garizs/dnd-core/engine/runtime';
import { numeric } from '@garizs/dnd-core/engine/value';
import { forecast } from '@garizs/dnd-core/engine/forecast';
import { openWorld, redact } from '@garizs/dnd-core/engine/public';
import { actor, type Answer, type Command, type Cover, type World } from '@garizs/dnd-core/engine/world';
import { abilities, stats, damages, resist, weakTo, type Mod } from '@garizs/dnd-core/skills/kit/index';
import { battleBook } from '../src/battle-world.ts';
import { playBattle, resumeBattle, type Decision } from '../src/battle-run.ts';
import { battleEvent } from '../src/battle-event.ts';

/** Старые resolveCombat и attackPlan удалены. Теперь броски, оплата,
 * закрытие чисел и ответ по сети работают на одном плане. */
const strike = { type:'attack', actor:'a', weapon:'sword', targets:['b'] } as const;
const access = { by:'gm', controls:()=>true, digital:()=>false };
const seed = ({ ranged=false, x=ranged?3:1, cover=0 as Cover, guards=[] }:{ranged?:boolean;x?:number;cover?:Cover;guards?:Mod[]}={}) => {
  const a=actor('a',{ hp:50, scores:{str:16,dex:16,con:12,int:16,wis:16,cha:16},
    items:[{ id:'sword', kind:'weapon', count:1, held:true, owner:'a', name:'Удар', weapon:{
      id:'sword', name:'Удар', mode:ranged?'ranged':'melee', tags:['weapon',ranged?'rangedWeapon':'meleeWeapon'],
      props:[], proficient:true, ability:ranged?'dex':'str', damage:'slashing', range:ranged?30:5,
      ...(ranged && {long:60}), dice:[1,8],
    }}] });
  const b=actor('b',{ hp:100, ac:15, position:{x,y:0}, species:'mob:target' });
  return arena(battleBook.extend([{ ...b,species:b.species!,guards,parts:[] }]),[a,b],{cover:()=>cover});
};
function imposed(w:World,who:string,ref:string,source=who) {
  const r=new Run(w);
  manual(r,source,{ op:'apply',ref,targets:[who],focus:false });
  w.state=r.state;
}
function ask(out:Decision) {
  if(out.kind!=='ask') throw Error(out.kind);
  return out.pending;
}
function first(w:World,cmd:Command=strike) {
  return ask(playBattle(w,cmd,access)).asked[0]!.question;
}
function run(w:World,cmd:Command, ...dice:Answer[]) {
  const before=structuredClone(w.state);
  let out=playBattle(w,cmd,access);
  for (const answer of dice) {
    const pending=ask(out);
    const {id,question}=pending.asked[0]!;
    expect(question.kind,question.title).toBe('roll');
    out=resumeBattle(w,pending,access,id,question.who,answer);
  }
  expect(w.state).toEqual(before);
  if(out.kind!=='done') throw Error(out.kind==='ask'?JSON.stringify(out.pending.asked):out.reason);
  expect(applyChanges(w.state,out.changes)).toEqual(out.state);
  return out;
}

it.each([
  [1,false,false,0],[9,false,false,0],[10,true,false,7],[19,true,false,7],[20,true,true,11],
] as const)('PHB RU с. 194, 196. КД 15 и атака +5, к20 = %i', (face,hit,critical,hurt)=>{
  const result=run(seed(),strike,face,...hit?[critical?[4,4]:[4]]:[]);
  const row=battleEvent(result)!.results[0]!;
  expect(row).toMatchObject({id:'b',hit,critical,attack:{natural:face,total:face+5}});
  expect(100-result.state.actors.b!.hp).toBe(hurt);
  if(!hit) expect(row.damage).toBeUndefined();
});

it.each([
  ['prone',false,'advantage'],['prone',true,'disadvantage'],['stunned',true,'advantage'],
  ['paralyzed',false,'advantage'],['restrained',false,'advantage'],['invisible',false,'disadvantage'],
] as const)('PHB RU с. 290–292. %s и дальний удар %s', (id,ranged,mode)=>{
  const w=seed({ranged});
  imposed(w,'b','effect:'+id);
  expect(first(w)).toMatchObject({purpose:'attack',count:2,plan:{mode}});
});

it.each(['paralyzed','unconscious','stunned'])('Отдельно проверяем крит в 5 футах для %s',condition=>{
  const w=seed();
  imposed(w,'b','effect:'+condition);
  const crit=condition!=='stunned';
  const result=run(w,strike,[10,11],crit?[4,4]:4);
  expect(battleEvent(result)!.results[0]).toMatchObject({critical:crit, amount:crit?11:7});
});

it.each([[1,'disadvantage'],[2,'normal'],[6,'normal'],[7,'disadvantage'],[12,'disadvantage']] as const)
  ('PHB RU с. 195. Дальность и соседство, %i клеток', (x,mode)=>{
    const w=seed({ranged:true,x});
    expect(first(w)).toMatchObject({purpose:'attack',plan:{mode}});
  });

it('Недосягаемая цель, чужой предмет и тот же удар без цены отвергнуты до вопроса',()=>{
  const w=seed({ranged:true,x:13});
  expect(playBattle(w,strike,access).kind).toBe('reject');
  expect(playBattle(seed(),{...strike,weapon:'other'},access).kind).toBe('reject');
  const paid=seed();
  paid.state=run(paid,strike,1).state;
  expect(playBattle(paid,strike,access).kind).toBe('reject');
});

it.each(['invisible','blinded','stunned'])('Стрельба в соседстве: %s',state=>{
  const w=seed({ranged:true});
  w.state.actors.c=actor('c',{position:{x:0,y:1}});
  expect(first(w)).toMatchObject({plan:{mode:'disadvantage'}});
  imposed(w,'c','effect:'+state);
  expect(first(w)).toMatchObject({plan:{mode:state==='invisible'?'disadvantage':'normal'}});
});

it('PHB RU с. 173. Число причин преимущества не отменяет помеху',()=>{
  const w=seed({ranged:true,x:8});
  imposed(w,'a','effect:invisible');
  imposed(w,'b','effect:restrained');
  expect(first(w)).toMatchObject({count:1,plan:{mode:'normal'}});
});

it.each([0,2,5] as const)('Укрытие %i к КД и спасброску Ловкости', cover=>{
  const w=seed({ranged:true,cover});
  const out=run(w,strike,10+cover,3);
  expect(out.state.actors.b!.hp).toBe(94);
  expect(run(w,strike,9+cover).state.actors.b!.hp).toBe(100);
  const predicted=forecast(w,strike);
  expect(predicted.targets[0]?.chance).toBeCloseTo((11-cover)/20);
});

it('Меткий стрелок обходит численное укрытие, но не полное',()=>{
  const w=seed({ranged:true,cover:5});
  w.state.actors.a!.known=['skill:sharpshooter'];
  expect(forecast(w,strike).targets[0]?.chance).toBeCloseTo(.55);
  w.map={...w.map,cover:()=> 'total'};
  expect(playBattle(w,strike,access).kind).toBe('reject');
});

it('Чужая защита и скрытый участник не входят в открытые числа',()=>{
  const w=seed(), out=run(w,strike,10,3);
  const open=openWorld(w,['a'],['a','b']);
  expect(forecast(open,strike).targets[0]?.chance??null).toBeNull();
  expect(open.state.actors.b?.ac).not.toBe(15);
  expect(openWorld(w,['a'],['a']).state.actors.b).toBeUndefined();
  const hidden=redact(out.notices,['a'],['a']);
  expect(hidden.some(n=>n.actor==='b'||n.to==='b')).toBe(false);
});

it.each([
  ['immune',0],['weak',14],['resist',3],
] as const)('PHB RU с. 197. Один удар 7 рубящего, защита %s', (how,hurt)=>{
  const w=seed({guards:[{m:'guard',how,to:[damages.slashing]}]});
  const result=run(w,strike,16,4);
  expect(result.state.actors.b!.hp).toBe(100-hurt);
});

it('Повторные сопротивления не делят повторно, затем применяется уязвимость',()=>{
  const w=seed({guards:[resist([damages.slashing]),resist([damages.slashing]),weakTo([damages.slashing])]});
  expect(run(w,strike,14,4).state.actors.b!.hp).toBe(94);
});

it.each([1,9,10,20])('Обычный спасбросок при ЛОВ +3, Сл 13, грань %i',face=>{
  const w=seed();
  w.state.actors.b!.saves.dex=3;
  const outcome=run(w,{type:'manual',actor:'b',change:{op:'check',targets:['b'],save:'dex',dc:13}},face);
  expect(outcome.notices.find(n=>n.kind==='save')).toMatchObject({total:face+3,pass:face>=10});
});

it.each([
  ['skeleton','poison',0],['skeleton','bludgeoning',14],['skeleton','piercing',7],
  ['fire-elemental','fire',0],['fire-elemental','cold',7],['goblin','slashing',7],
] as const)('SRD 5.1. %s, семь единиц урона %s',(id,damageType,hurt)=>{
  const template=[...battleBook.creatures.values()].find(t=>t.card!.creature.id===id)!;
  const target=monster(template,'b','foe',{x:1,y:0});
  target.hp=target.maxHp=100;
  const w=arena(battleBook,[actor('a'),target]);
  expect(run(w,{ type:'manual',actor:'b',change:{op:'damage',damageType,n:7} }).state.actors.b!.hp).toBe(100-hurt);
});

it('Все 317 шаблонов. Сохранены напечатанные бонусы, в том числе нулевой, и условные защиты',()=>{
  let count=0;
  for(const t of battleBook.creatures.values()){
    if(!t.card) continue;
    count++;
    const r=new Run(arena(battleBook,[monster(t,'b','foe',{x:0,y:0})]));
    for(const [what,n] of t.card.stats.saves)
      expect(r.actor('b').saves[what.id],t.name+' '+what.name).toBe(n);
    for(const a of Object.values(abilities))
      expect(Number.isFinite(numeric(r,stats.save(a),'b')),t.name+' '+a.name).toBe(true);
    expect(t.guards,t.name).toEqual(t.card.guards);
  }
  expect(count).toBe(317);
});

it('Два отдельных вида урона у магического оружия. Сопротивление холоду, крит и промах',()=>{
  const w=seed({guards:[resist([damages.cold])]});
  const item=w.state.actors.a!.items[0]!;
  item.magic=true;
  item.weapon!.extra=[{dice:[1,6],type:'cold'}];
  expect(run(w,strike,9).state.actors.b!.hp).toBe(100);
  expect(run(w,strike,10,4,5).state.actors.b!.hp).toBe(91);
  expect(run(w,strike,20,[4,4],[5,5]).state.actors.b!.hp).toBe(84);
});

it.each([3,4,5,6])('Огненный шар %i круга. Одни кости и спасбросок каждой цели, PHB RU с. 244',slot=>{
  const a=actor('a',{ known:['spell:fireball'],spellDc:15,slots:{[slot]:1} });
  const b=actor('b',{hp:100,position:{x:10,y:0}});
  const c=actor('c',{hp:100,position:{x:11,y:0}});
  const w=arena(battleBook,[a,b,c]);
  const cmd={ type:'use',actor:'a',skill:'spell:fireball',slot,point:{x:10,y:0} } as const;
  let out=playBattle(w,cmd,access);
  const seen:string[]=[];
  let damageDice=0;
  for(let i=0;i<5&&out.kind==='ask';i++){
    const {id,question:q}=out.pending.asked[0]!;
    if(q.kind!=='roll') throw Error(q.title);
    seen.push(q.purpose);
    if(q.purpose==='damage') {
      expect(q.sides).toBe(6);
      damageDice+=q.count;
    }
    out=resumeBattle(w,out.pending,access,id,q.who,q.purpose==='damage'?Array(q.count).fill(4):q.who==='b'?15:14);
  }
  if(out.kind!=='done') throw Error(out.kind);
  expect(seen.filter(p=>p!=='damage')).toEqual(['save','save']);
  expect(damageDice).toBe(5+slot);
  expect([out.state.actors.b!.hp,out.state.actors.c!.hp]).toEqual([100-(5+slot)*2,100-(5+slot)*4]);
  expect(out.state.actors.a!.slots[slot]).toBe(0);
  expect(w.state.actors.a!.slots[slot]).toBe(1);
});

it('Вопрос о чужой цели нельзя оплатить или переадресовать подставным ответом',()=>{
  const w=seed(), firstAsk=ask(playBattle(w,strike,access));
  const id=firstAsk.asked[0]!.id, original=structuredClone(firstAsk);
  expect(resumeBattle(w,firstAsk,access,id,'b',[20]).kind).toBe('reject');
  expect(resumeBattle(w,firstAsk,access,id,'a',[21]).kind).toBe('reject');
  expect(firstAsk).toEqual(original);
  expect(w.state.actors.a!.turn.action).toBe(1);
  expect(w.state.actors.b!.hp).toBe(100);
});
