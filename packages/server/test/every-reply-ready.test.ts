import { expect, it } from 'vitest';
import type { Effect, Question, World } from '@garizs/dnd-core/engine/world';
import { answerRoll, cell, fighter, game, list, mob, next, run, strike, use } from './battle-cases.ts';

const magic='Волшебная стрела';
const known='spell:magic-missile';
const causes=['step','nearer','attack','cast','seen','manual'] as const;
const choices=causes.flatMap(when=>[false,true].flatMap(npc=>[false,true].flatMap(spell=>
  (when==='manual'?[true]:[false,true]).map(take=>({when,npc,spell,take})))));
const held=(w:World)=>w.state.active.find((e):e is Effect=>e.kind==='effect'&&!!e.ready);
const release=(q:Question)=>q.kind==='reaction'&&q.options.some(o=>o.id==='release');
const answer=(q:Question,take:boolean)=>{
  if (release(q))return take?['release']:[];
  if(q.kind==='target') {
    const aim=q.who==='a'?'b':'a';
    if (q.options.some(o=>o.id===aim)) return Array(q.repeat?q.max:1).fill(aim);
  }
  return answerRoll(q,{attack:18,damage:q.who==='b'?1:2,save:19});
};

// PHB 2014, с. 193. Один и тот же приказ на стороне игрока и на стороне ГМа.
// Потратить действие и ячейку сейчас, выбрать цель и потратить реакцию после повода.
it.each(choices)('$when · моб $npc · чары $spell · выпуск $take',({when,npc,spell,take})=>{
  const name=spell?magic:npc?'Скимитар':'Меч';
  const a=npc?mob(spell?'mage':'goblin','a',0):fighter('a',0,{known:[known]});
  const b=fighter('b',when==='nearer'||when==='step'?3:1,{known:[known]});
  const w=game(a,b);
  const owner=()=>w.state.actors.a!;
  const enemy=()=>w.state.actors.b!;
  const before=owner().slots[1]??0;
  let invisible:string|undefined;
  if(when==='seen'){
    run(w,{type:'manual',actor:'b',change:{op:'apply',ref:'effect:invisible'}});
    invisible=w.state.active.find(e=>e.bearer==='b')!.key;
  }
  const prepare=run(w,use(w,'a','Подготовка'),q=>{
    if(q.kind!=='choose')return;
    if(q.title==='Подготовить'){
      const choice=q.options.find(o=>o.name===name);
      expect(choice,q.options.map(o=>o.name).join(', ')).toBeDefined();
      return [choice!.id];
    }
    if(q.title==='Повод')return [when];
    if(q.title==='Следить')return ['any'];
    return;
  });
  expect(prepare.path.some(q=>q.kind==='target')).toBe(false);
  expect(held(w)?.ready?.when).toBe(when);
  expect(owner().turn.action).toBe(0);
  expect(!!owner().focus).toBe(spell);
  expect(owner().turn.reaction).toBe(1);
  next(w);
  const answerOne=(q:Question)=>answer(q,take);
  const result=when==='cast'?run(w,use(w,'b',known,{slot:1,targets:['a','a','a']}),answerOne):
    when==='attack'?run(w,strike('b','a'),answerOne):
    when==='seen'?run(w,{type:'manual',actor:'b',change:{op:'remove',key:invisible!}},answerOne):
    when==='manual'?run(w,use(w,'a','Сейчас'),answerOne):
      run(w,{type:'move',actor:'b',to:cell(1)},answerOne);
  expect(result.path.filter(release)).toHaveLength(Number(when!=='manual'));
  expect(result.path.filter(release).every(q=>q.who==='a')).toBe(true);
  expect(enemy().hp<100).toBe(take);
  expect(owner().turn.reaction).toBe(Number(!take));
  expect(owner().slots[1]??0).toBe(before-Number(spell));
  expect(!!held(w)).toBe(!take);
  expect(!!owner().focus).toBe(spell&&!take);
  if(!take) {
    next(w);
    expect(held(w)).toBeUndefined();
    expect(owner().focus).toBeUndefined();
    expect(owner().slots[1]??0).toBe(before-Number(spell));
  }
});

it('Отказ от ответа и провал концентрации убирают подготовленное заклинание без возврата ячейки',()=>{
  const w=game(fighter('a',0,{known:[known]}),fighter('b',1,{known:[known]}));
  run(w,use(w,'a','Подготовка'),q=>{
    if (q.kind==='choose'&&q.title==='Подготовить')return [q.options.find(o=>o.name===magic)!.id];
    if (q.kind==='choose'&&q.title==='Повод')return ['cast'];
    return;
  });
  next(w);
  const result=run(w,use(w,'b',known,{slot:1,targets:['a','a','a']}));
  expect(result.path.filter(release)).toHaveLength(1);
  expect(held(w)).toBeUndefined();
  expect(w.state.actors.a!.focus).toBeUndefined();
  expect(w.state.actors.a!.slots[1]).toBe(3);
  expect(list(w,'a').some(c=>c.name==='Сейчас')).toBe(false);
});
