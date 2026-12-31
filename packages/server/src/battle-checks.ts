import { randomUUID } from 'node:crypto';
import type { World } from '@garizs/dnd-core/engine/world';
import type { Command, View } from '@vtt/shared/table/protocol.ts';
import { approvedCorrection, carryQuestions, type OpenBattle, type BattleAccess } from './battle-run.ts';
import { tableWorld } from './battle-world.ts';
import type { Campaign, Scene } from './locations.ts';

type Request = Extract<Command,{ type:'askCheck' }>;
export type Check = OpenBattle & { issued:Request; request:string };

/** Просьба мастера не тратит ход. За каждого участника свой обычный вызов Core:
 * у каждого свои кости, возможное применение умения и собственный откат ответа.
 * Возвращает тех, чей исход известен без броска: их решает общая команда. */
export function openChecks(scene:Scene, world:World, command:Request, seat:BattleAccess) {
  const ids = new Set(command.ids);
  if (!ids.size || [...ids].some(id => !scene.tokens.some(t => t.kind === 'hero' && t.id === id))) return;
  const request = randomUUID(), checks:Check[] = [], settled:string[] = [];
  for (const actor of ids) {
    const issued = { ...command,ids:[actor] };
    const result = approvedCorrection(world,{type:'manual', actor, change:{
      op:'check',targets:[actor],save:command.save,skill:command.skill,secret:command.secret,dc:command.dc ?? undefined,
    }},seat);
    if (result.kind === 'ask') checks.push({ ...result.pending,issued,request });
    else if (result.kind === 'done') settled.push(actor);
    else return;
  }
  if (!checks.length) return;
  scene.checks = [...scene.checks?.filter(q => !ids.has(q.command.actor)) ?? [], ...checks];
  return settled;
}

export function refreshChecks(before:Campaign, prior:Scene, after:Campaign, scene:Scene, notes:string[]) {
  if (!scene.checks?.length) return;
  const was=tableWorld(before,prior), now=tableWorld(after,scene);
  scene.checks=structuredClone(scene.checks).filter(q => {
    if (q.sequence===now.state.clock.sequence && !prior.checks?.some(p=>p.id===q.id)) return true;
    if (now.state.actors[q.command.actor] && carryQuestions(was,now,q)) return true;
    const name=prior.tokens.find(t=>t.id===q.command.actor)?.name;
    if (name) notes.push(name + ' — проверка отозвана');
    return false;
  });
  if (!scene.checks.length) delete scene.checks;
}

/** ГМ видит одну незавершённую просьбу на всех, отменяет ещё не данные ответы. */
export function pendingChecks(view:View, scene:Scene) {
  if (!scene.checks?.length) return;
  const requests=new Map(scene.checks.map(q => [q.request,q]));
  const log=[...view.log ?? []];
  for (const [id,q] of requests) {
    const title='Просьба о проверке';
    log.push({id,n:log.at(-1)?.n ?? 0,at:q.asked[0]!.at,kind:'fight',cause:'askCheck',by:'gm',
      title,label:'просьбу о проверке',scene:scene.id,
      outcome:{id,actor:q.command.actor,label:title,waiting:true,private:true,secret:true,results:[]}});
  }
  view.log=log.sort((a,b) => a.at-b.at);
}
