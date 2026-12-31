// Одна серверная очередь для проверок серий ударов, ответов, заклинаний и состояний.
// Повторяем грани на очередном настоящем вопросе, не меняя результат броска.
import { expect } from 'vitest';
import { actor, initial, type Actor, type Answer, type Command, type Question, type Use, type World } from '@garizs/dnd-core/engine/world';
import { arena } from '@garizs/dnd-core/engine/arena';
import { applyChanges } from '@garizs/dnd-core/engine/changes';
import { cards, type Card } from '@garizs/dnd-core/engine/forecast';
import { monster } from '@garizs/dnd-core/engine/library';
import { battleBook } from '../src/battle-world.ts';
import { playBattle, resumeBattle, type Decision } from '../src/battle-run.ts';
import { battlePrompts, type BattleSeat } from '../src/battle-prompts.ts';

export const cell = (x:number,y=0)=>({x,y});
export const fighter = (id:string,x:number,more:Partial<Actor>={})=> actor(id,{
  name:id,position:cell(x),side:id,level:5,ac:12,hp:100,maxHp:100,casting:'int',spellDc:15,
  scores:{str:14,dex:12,con:12,int:16,wis:14,cha:16},slots:{1:4,2:3,3:2},
  items:[{id:id+'/sword',kind:'weapon',name:'Меч',count:1,held:true,weapon:{
    id:id+'/sword',name:'Меч',mode:'melee',tags:['meleeWeapon'],props:[],ability:'str',
    range:5,proficient:true,dice:[1,8],damage:'slashing',
  }}],...more,
});
export function mob(kind:string,id='m',x=1,side='enemy') {
  const t=battleBook.creatures.get('creature:'+kind);
  if(!t) throw Error('Не найдено существо '+kind);
  return monster(t,id,side,cell(x));
}
export const game = (...units:Actor[]):World => arena(battleBook,units);
export const hand = (by='gm'): BattleSeat => ({
  by,controls:id=>by==='gm'||id===by,digital:()=>false,visible:()=>true,effect:(id,key)=>id===by?'Действие':undefined,
});
export const strike = (id='a',target='b'): Command => ({type:'attack',actor:id,weapon:id+'/sword',targets:[target]});
export const list = (w:World,id:string)=>cards(w,id);
export function use(w:World,id:string,which:string|RegExp|((c:Card)=>boolean),aim:Partial<Use>={}):Use {
  const all=list(w,id);
  const choices=all.filter(c=>(aim.slot===undefined||c.command.slot===aim.slot) &&
    (typeof which==='function'?which(c):typeof which==='string'?[c.art,c.name,c.command.skill].includes(which):which.test(c.name)));
  const c=choices.find(c=>!c.reason) ?? choices[0];
  if(!c) throw Error('Нет карточки '+String(which)+' : '+JSON.stringify(all.map(c=>[c.name,c.art,c.reason])));
  return {...c.command,...aim};
}
export function answerRoll(q:Question,faces:{attack?:number;save?:number;damage?:number;check?:number}={}):Answer {
  if(q.kind==='roll'){
    const n=q.purpose==='save'?faces.save??1:q.purpose==='attack'?faces.attack??19:q.purpose==='damage'?faces.damage??2:faces.check??15;
    return q.plan?.groups.flatMap(g=>g.dice.map(({d})=>Math.min(n,d))) ?? Array(q.count).fill(Math.min(n,q.sides));
  }
  if(q.kind==='number')return q.min;
  if(q.kind==='point')return cell(q.from.x,q.from.y+1);
  const n=q.kind==='reaction'?0:q.min;
  return Array.from({length:n},(_,i)=>q.options[q.repeat?0:i]!.id);
}
export function wait(d:Decision) {
  if(d.kind!=='ask')throw Error('Ждали вопрос, пришло '+d.kind);
  return d.pending;
}
export type DecisionMaker = (q:Question,index:number)=>Answer|undefined;
export function run(w:World,c:Command,choose:DecisionMaker=()=>undefined) {
  const before=structuredClone(w.state);
  const path:Question[]=[];
  let d=playBattle(w,c,hand());
  while(d.kind==='ask'){
    if(path.length>128)throw Error('Вопросы не завершились');
    const open=d.pending,entry=open.asked[0]!,q=entry.question;
    const by=hand(q.who), answer=choose(q,path.length)??answerRoll(q);
    expect(battlePrompts(open,by).some(t=>t.id===entry.id)).toBe(true);
    expect(battlePrompts(open,hand('other'))).toEqual([]);
    const saved=JSON.parse(JSON.stringify(open));
    path.push(q);
    d=resumeBattle(w,saved,by,entry.id,q.who,answer);
  }
  if(d.kind!=='done')throw Error(JSON.stringify({c,reason:d.reason,questions:path.map(q=>[q.kind,q.title])}));
  expect(w.state).toEqual(before);
  expect(applyChanges(d.state,structuredClone(d.changes),true)).toEqual(before);
  w.state=d.state;
  return {...d,path};
}
export const next=(w:World,choose?:DecisionMaker)=>run(w,{type:'next',actor:w.state.clock.current},choose);
export const reset = (w:World,...actors:Actor[])=>{ w.state=initial(actors); };
