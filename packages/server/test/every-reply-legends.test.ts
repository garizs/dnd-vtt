import { expect, it } from 'vitest';
import type { Question } from '@garizs/dnd-core/engine/world';
import { battleBook } from '../src/battle-world.ts';
import { answerRoll, cell, fighter, game, hand, list, mob, next, run } from './battle-cases.ts';
import { playBattle } from '../src/battle-run.ts';

/** Все легендарные действия существа стол предлагает одним вопросом. Когда годится одно, оно и стоит в заголовке. */
const legend=(q:Question,who:string,name:string)=>q.kind!=='reaction'||q.who!==who ? undefined :
  q.options.find(o=>o.name===name) ?? (q.title===name ? q.options[0] : undefined);

// Один проход по каждой выданной части. Альтернативы продолжений из
// нескольких ударов и заклинаний выбирает уже активное существо.
const variants = [...battleBook.creatures.values()].flatMap(t=>
  (t.card?.legendary?.parts??[]).map((p,index)=>({
    kind:t.card!.creature.id,name:p.name,part:t.parts.indexOf(p),index,
    cost:p.cost!.find(c=>c.c==='legendary')!.n,max:t.card!.legendary!.max,
  })));

it('каждый легендарный ответ имеет своё место, событие и цену',()=>{
  const keys = variants.map(v=>v.kind+'/'+v.part);
  expect(keys).toHaveLength(93);
  expect(new Set(keys).size).toBe(keys.length);
  for(const row of variants) {
    const p=battleBook.creatures.get('creature:'+row.kind)!.parts[row.part]!;
    expect([p.on!].flat().some(h=>h.at==='turnEnd'&&h.by.id==='other')).toBe(true);
    expect(row.cost).toBeGreaterThan(0);
    expect(row.cost).toBeLessThanOrEqual(row.max);
  }
});

it.each(variants)('$kind · $name · цена $cost',({kind,name,part,cost,max})=>{
  const a=fighter('hero',0,{hp:300,maxHp:300}), d=mob(kind,'foe',1);
  const w=game(a,fighter('next',-2),d);
  d.turn.legendary=max;
  d.hp-=10;
  if(kind==='kraken') d.flags=['underwater'];
  if(kind==='aboleth')run(w,{type:'manual',actor:d.id,change:{op:'apply',ref:'effect:charmed',targets:[a.id]}});
  // Оглядеться предлагают, только пока кто-то прячется.
  if(name==='Обнаружение')w.state.actors.hero!.hiddenFrom=[d.id];
  if(kind==='vampire')run(w,{type:'manual',actor:d.id,change:{op:'apply',ref:'effect:grappled',targets:[a.id]}});
  const actor=()=>w.state.actors.foe!;
  const before=actor().turn.action;
  let accepted=0;
  const result=next(w,(q:Question)=>{
    if(q.kind==='reaction') {
      const selected=legend(q,d.id,name);
      if(!selected)return [];
      expect(selected.costs?.find(c=>c.kind==='legendary')?.count).toBe(cost);
      accepted++;
      return [selected.id];
    }
    if(q.kind==='point')return cell(q.from.x+(name==='Телепортация'?5:1),q.from.y);
    if(q.kind==='target' && q.options.some(o=>o.id==='hero'))return ['hero'];
    return answerRoll(q);
  });
  expect(accepted).toBe(1);
  if(name==='Перемещение'||name==='Телепортация'||name==='Атака крыльями'){
    expect(actor().position.x).toBe(name==='Телепортация'?6:2);
    expect(w.state.actors.hero!.position.x).toBe(0);
    expect(actor().turn.moved).toBe(0);
  }
  expect(result.notices.some(n=>n.kind==='use'&&n.actor===d.id&&n.name===name)).toBe(true);
  expect(actor().turn.legendary).toBe(max-cost);
  expect(actor().turn.action).toBe(before);
  expect(w.state.clock.current).toBe('next');
  // Заново после того же хода вызвать часть напрямую нельзя.
  expect(list(w,d.id).some(c=>c.command.skill===d.species&&c.command.part===part)).toBe(false);
  expect(playBattle(w,{type:'use',actor:d.id,skill:d.species!,part},hand()).kind).toBe('reject');
  expect(actor().turn.legendary).toBe(max-cost);
});

// Заклинания из книжного списка существа выбираются вторым вопросом.
// Долгое чтение, реакция и произнесение вне боя исключены из списка.
const spells=variants.flatMap(v=>{
  const t=battleBook.creatures.get('creature:'+v.kind)!;
  const steps=t.parts[v.part]!.do??[];
  if(!steps.some(d=>d.do==='again' && d.what.some(k=>!('kind' in k))))return [];
  return t.card!.spells!.flatMap(g=>g.parts.flatMap(p=>{
    const d=p.do?.[0];
    if(d?.do!=='again')return [];
    const s=d.what[0];
    if(!s || !('kind'in s) || s.kind!=='spell')return [];
    const spell=battleBook.of('spell','spell:'+s.id)!;
    if(v.kind==='lich' && spell.level)return [];
    return [{ ...v,spell:s.id,title:s.name,level:spell.level,
      outside: spell.use!=='fight' || spell.cast.kind==='long' || spell.cast.id==='react' }];
  }));
});
it('Учтены все 33 строки магии легендарных ответов',()=>{
  expect(spells).toHaveLength(33);
  expect(new Set(spells.map(s=>s.kind+'/'+s.spell))).toHaveLength(33);
});
it.each(spells)('$kind · $title',({kind,name,max,cost,title,spell,level,outside})=>{
  const d=mob(kind,'foe',1), a=fighter('hero',0,{hp:spell==='spare-the-dying'?0:100,maxHp:100});
  d.turn.legendary=max;
  a.languages=d.languages?.slice(0,1);
  const w=game(a,fighter('next',-2),d);
  if(spell==='greater-restoration')a.exhaustion=1;
  if(spell==='lesser-restoration')run(w,{type:'manual',actor:'hero',change:{op:'apply',ref:'effect:poisoned'}});
  const before=w.state.actors.foe!.slots[level];
  let answered=false;
  const result=next(w,q=>{
    if(q.kind==='reaction')return [legend(q,d.id,name)?.id??[]].flat();
    if(q.kind==='choose' && q.title===name && !answered){
      answered=true;
      const option=q.options.find(o=>o.name===title);
      expect(!!option).toBe(!outside);
      return [option?.id??q.options[0]!.id];
    }
    if(q.kind==='target' && q.options.some(o=>o.id==='hero'))return ['hero'];
    if(q.kind==='point')return cell(-1,0);
    if(q.kind==='choose' && q.options.some(o=>o.name==='Состояние'))return [q.options.find(o=>o.name==='Состояние')!.id];
  });
  expect(answered).toBe(true);
  expect(result.notices.some(n=>n.kind==='use'&&n.source==='spell:'+spell)).toBe(!outside);
  expect(w.state.actors.foe!.turn).toMatchObject({action:1,legendary:max-cost});
  if(level && !outside)expect(w.state.actors.foe!.slots[level]).toBe(before!-1);
  if(spell==='spare-the-dying')expect(w.state.actors.hero!.stable).toBe(true);
  if(spell==='lesser-restoration')expect(w.state.active.some(t=>t.ref==='effect:poisoned')).toBe(false);
  if(spell==='greater-restoration')expect(w.state.actors.hero!.exhaustion??0).toBe(0);
});

const branches = variants.flatMap(v => {
  const p=battleBook.creatures.get('creature:'+v.kind)!.parts[v.part]!;
  return (p.do??[]).flatMap(d => d.do!=='again'||d.what.length<2 ? [] : d.what.flatMap(w=>{
    if(!('kind' in w)||w.kind!=='skill')return [];
    const skill='skill:'+w.id,record=battleBook.action(skill)!;
    return [{...v,skill,title:battleBook.partsFor(record,'creature:'+v.kind)[0]!.name}];
  }));
});
it('Закрытые пары кракена, мумии и тараска',()=>{
  expect(branches.map(b=>b.skill).sort()).toEqual([
    'tentacle','fling','rotting-fist','dreadful-glare','claw','tail','bite','swallow',
  ].map(id=>'skill:mob:'+id).sort());
});
it.each(branches)('$kind · $name → $title',({kind,name,part,title,skill,max,cost})=>{
  const d=mob(kind,'m',1);
  const w=game(fighter('hero',0,{hp:300,maxHp:300}),fighter('next',-2, {hp:300,maxHp:300}),d);
  if(kind==='kraken'||name==='Хватка')run(w,{type:'manual',actor:'m',change:{op:'apply',ref:'effect:grappled',targets:['hero']}});
  let selected=false;
  const done=next(w,q=>{
    if(q.kind==='reaction')return [legend(q,'m',name)?.id??[]].flat();
    if(q.kind==='choose' && q.title===name && !selected){
      expect(q.options).toHaveLength(2);
      selected=true;
      return [q.options.find(o=>o.name===title)!.id];
    }
    if(q.kind==='target'&&q.options.some(o=>o.id==='hero'))return ['hero'];
  });
  expect(selected).toBe(true);
  expect(done.notices.some(n=>n.kind==='use' && n.source===skill)).toBe(true);
  expect(w.state.actors.m!.turn).toMatchObject({legendary:max-cost,action:1,reaction:1});
  expect(playBattle(w,{type:'use',actor:'m',skill:d.species!,part},hand()).kind).toBe('reject');
  if(skill==='skill:mob:fling')expect(w.state.actors.hero!.position).not.toEqual(cell(0));
  if(skill==='skill:mob:swallow')expect(done.notices.some(n=>n.kind==='use' && n.source==='skill:mob:bite')).toBe(true);
});
