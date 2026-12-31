import { expect, it } from 'vitest';
import { bookCreatures } from '@garizs/dnd-core/book';
import { ref } from '@garizs/dnd-core/engine/book';
import { fighter, game, hand, list, mob, run, use } from './battle-cases.ts';
import { playBattle } from '../src/battle-run.ts';
import { battleBook } from '../src/battle-world.ts';

it('реакция и легендарный ответ не предлагаются как свободные удары своего хода', () => {
  let off=0;
  for (const {id} of bookCreatures) {
    const a=mob(id),w=game(a,fighter('hero',0)), shown=list(w,a.id);
    const t = battleBook.creatures.get(a.species!)!;
    const hidden=[...t.card!.reactions,...(t.card!.legendaryResistance?[t.card!.legendaryResistance.skill]:[])];
    const unavailable = new Set(hidden.map(ref));
    expect(shown.filter(c=>unavailable.has(c.command.skill)),id).toEqual([]);
    off+=hidden.length+(t.card!.legendary?.parts.length??0);
    for (const p of t.card!.legendary?.parts??[]) {
      const part=t.parts.indexOf(p);
      expect(part,id).toBeGreaterThanOrEqual(0);
      expect(playBattle(w,{type:'use',actor:a.id,skill:t.species,part,targets:['hero']},hand()).kind,id).toBe('reject');
    }
    expect(w.state.actors.hero!.hp).toBe(100);
  }
  expect(off).toBeGreaterThan(100);
},120_000);

it('каждое из 317 существ делает ход, последствия и траты целиком отменяются', () => {
  const struck:string[]=[], dodged:string[]=[], burnt:string[]=[], asked:string[]=[];
  const problems:string[]=[];
  for (const {id} of bookCreatures) {
    const a=mob(id),b=fighter('hero',0,{hp:500,maxHp:500});
    const w=game(a,b), t=battleBook.creatures.get(a.species!)!;
    try {
      // На поле нет зеркала. За отражение самой медузы отвечает мастер.
      const atStart=run(w,{type:'start',actor:a.id,existing:true},q=>
        q.kind==='choose'&&q.options.some(o=>o.id==='no') ? ['no'] : undefined);
      if (w.state.actors.hero!.hp<b.hp)burnt.push(id);
      if(atStart.path.some(q=>q.kind==='reaction'))asked.push(id);
      const all = list(w,a.id);
      const blows=all.filter(c=>{
        const e=battleBook.action(c.command.skill);
        return !c.reason && e && 'variants' in e && battleBook.partsFor(e,t.species)[c.command.part??0]?.check?.check==='attack';
      });
      const strike=blows.find(c=>c.aim.targets?.includes(b.id))??blows[0];
      if(strike && !strike.aim.targets?.includes(b.id) && (strike.aim.range===0 || t.card!.traits.some(v=>v.id==='mob:swarm')))w.state.actors[a.id]!.position={...b.position};
      const cmd = strike ? {...strike.command,targets:[b.id]} : use(w,a.id,/Уклонение/);
      const done=run(w,cmd);
      expect(w.state.actors[a.id]!.turn.action,id).toBe(0);
      if(strike) {
        expect(done.notices.some(n=>n.kind==='hit' && n.to===b.id),id).toBe(true);
        struck.push(id);
      } else dodged.push(id);
    } catch(e) { problems.push(id+' '+String(e).slice(0,245)); }
  }
  expect(problems).toEqual([]);
  expect(struck.length+dodged.length).toBe(317);
  expect(dodged.sort()).toEqual(['frog','sea-horse','shrieker']);
  expect(burnt).toEqual(['balor']);
  expect(asked).toContain('shrieker');
},120_000);
