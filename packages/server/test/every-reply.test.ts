import { expect, it } from 'vitest';
import { both, choice, owns } from './every-reply-turn.ts';
import { fighter, game, mob, next, run, strike } from './battle-cases.ts';

it('в книге представлены все семейства ответов',()=>{
  expect(owns('parry')).toHaveLength(6);
  expect(owns('legendary-resistance')).toHaveLength(23);
  expect(owns('regeneration')).toHaveLength(5);
});
it.each(owns('parry'))('Парирование · %s',kind=>{
  for(const take of both) {
    const m=mob(kind);
    const a=fighter('a',0,{prof:3});
    const w=game(a,m);
    const reply=choice('skill:mob:parry',take,'m',{attack:m.ac!-5});
    const result=run(w,strike('a','m'),reply.decide);
    reply.verify();
    expect(w.state.actors.m!.turn.reaction).toBe(Number(!take));
    expect(result.notices.some(n=>n.kind===(take?'miss':'hit') && n.to==='m')).toBe(true);
  }
});
it.each(owns('legendary-resistance'))('Провал спасброска и дневная цена · %s',kind=>{
  const w=game(mob(kind),fighter('a',-1));
  for(const take of [false,true,true,true,false]) {
    const reply=choice('skill:mob:legendary-resistance',take);
    const before=Object.values(w.state.actors.m!.stock).reduce((n,t)=>n+t.used,0);
    const result=run(w,{type:'manual',actor:'m',change:{op:'check',save:'dex',dc:30,targets:['m']}},reply.decide);
    if(before<3) reply.verify();
    else expect(result.path.some(q=>q.kind==='reaction' && q.source==='skill:mob:legendary-resistance')).toBe(false);
    expect(result.notices.find(n=>n.kind==='save' && n.actor==='m')?.pass).toBe(take);
    expect(Object.values(w.state.actors.m!.stock).reduce((n,t)=>n+t.used,0)).toBe(before+Number(take));
    expect(w.state.actors.m!.turn.reaction).toBe(1);
  }
});
it.each(owns('regeneration'))('Регенерация в начале хода · %s',kind=>{
  const m=mob(kind);
  m.hp-=5;
  const w=game(fighter('a',0),m);
  const result=next(w);
  expect(w.state.actors.m!.hp).toBe(m.maxHp);
  expect(result.notices.some(n=>n.kind==='heal' && n.to==='m')).toBe(true);
});
it.each(['troll','vampire','vampire-spawn'])('Запрет регенерации ровно на один ход · %s',kind=>{
  const w=game(fighter('a',0),mob(kind));
  run(w,{type:'manual',actor:'m',change:{op:'damage',n:5,damageType:kind==='troll'?'fire':'radiant'}});
  const hp=w.state.actors.m!.hp;
  next(w);
  expect(w.state.actors.m!.hp).toBe(hp);
  next(w);
  next(w);
  expect(w.state.actors.m!.hp).toBeGreaterThan(hp);
});
it('Щит стража оплачивает страж, защищён хозяин',()=>{
  for(const take of both) {
    const g=mob('shield-guardian','g',2);
    g.summonedBy='m';
    const w=game(fighter('a',0,{prof:3}),fighter('m',1),g);
    const reply=choice('skill:mob:shield',take,'g',{attack:7});
    const result=run(w,strike('a','m'),reply.decide);
    reply.verify();
    expect(w.state.actors.g!.turn.reaction).toBe(Number(!take));
    expect(w.state.actors.m!.turn.reaction).toBe(1);
    expect(result.notices.some(n=>n.kind===(take?'miss':'hit') && n.to==='m')).toBe(true);
  }
});
it.each(['fire-elemental','azer','remorhaz'])('Ответный урон при ударе вплотную · %s',kind=>{
  const w=game(fighter('a',0),mob(kind));
  const result=run(w,strike('a','m'));
  expect(result.notices.some(n=>n.kind==='damage' && n.to==='a')).toBe(true);
  expect(w.state.actors.a!.hp).toBeLessThan(100);
});
it.each(['medusa','basilisk'])('Взгляд при начале чужого хода · %s',kind=>{
  const w=game(mob(kind),fighter('a',0));
  const result=next(w,q=>q.kind==='reaction' && q.who==='m'?[q.options[0]!.id]:undefined);
  expect(result.path.some(q=>q.kind==='reaction' && q.who==='a')).toBe(true);
  expect(result.path.some(q=>q.kind==='roll' && q.who==='a' && q.purpose==='save')).toBe(true);
});
