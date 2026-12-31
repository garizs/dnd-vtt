import { randomUUID } from 'node:crypto';
import { addSpell } from '@garizs/dnd-core/mob-acts';
import { spells } from '@garizs/dnd-core/mob-spells';
import { libraryClient } from '@vtt/shared/table/library.ts';
import type { Command } from '@vtt/shared/table/protocol.ts';
import type { battle } from './battle-fixture.ts';
import { ack } from './table-fixture.ts';
import { bind } from '@garizs/dnd-core/engine/life';
import { Run } from '@garizs/dnd-core/engine/runtime';
import { seed } from '@garizs/dnd-core/engine/frame';
import { area } from '@garizs/dnd-core/engine/targets';
import type { Place, Point } from '@garizs/dnd-core/engine/world';
import { putWorld, tableWorld } from '../src/battle-world.ts';
import type { Campaign, Scene } from '../src/locations.ts';

/** Изолированные проверки движения и вида. Ставим уже созданную область
 * по её записи, в том числе обрезанную до указанных клеток. */
export function onField(campaign: Campaign, scene: Scene, from: string, id: string,
  cells?: Point[], spare = [from], origin?: Point) {
  const world = tableWorld(campaign, scene), r = new Run(world);
  const spell = r.book.of('spell', 'spell:' + id);
  if (!spell || !('parts' in spell)) throw Error(id);
  const part = spell.parts[0]!, d = part.do?.find(step => step.do === 'place');
  if (!d) throw Error(id);
  const f = seed(r, from);
  f.part = part;
  f.entry = f.spell = spell;
  f.slot = spell.level;
  f.cast = randomUUID();
  if (spell.concentration) f.focus = r.actor(from).focus = randomUUID();
  for (const c of part.choose ?? []) f.picks['choice:' + c.id] = [c.from[0]!.kind + ':' + c.from[0]!.id];
  const zone: Place = { ...bind(f, d.what, from, d.lasts, d), key: randomUUID(), kind:'zone',
    area: cells && cells.length > 1 ? { s:'cells', size:5, cells } : area(f, d.what.shape),
    at: origin ?? cells?.[0] ?? r.actor(from).position, spare, dc:15, ...(d.what.follows && {follows:from}) };
  if (d.what.single) r.state.active = r.state.active.filter(a => a.source !== from || a.ref !== zone.ref);
  r.state.active.push(zone);
  putWorld(campaign, scene, world.state, r.state);
}

/** Для старших кругов мастер заводит своего заклинателя через библиотеку. */
export async function masterCaster(game: Awaited<ReturnType<typeof battle>>, spell:string, slot:number, at:Point) {
  const library=libraryClient(async (url,init={})=>{
    const answer=await game.app.inject({method:(init.method ?? 'GET') as 'GET', url, payload:init.body as string|undefined,
      headers:{ ...init.headers as Record<string,string>, authorization:'Bearer '+game.key }});
    return new Response(answer.statusCode===204 ? null : answer.body, {status:answer.statusCode});
  });
  const made=await library.make({blank:true});
  const {recipe,id}=addSpell(made.recipe,spells[spell]!,{kind:'slot',count:slot});
  await library.save({...made,name:'Заклинатель',recipe});
  const {recipe:_,image,updatedAt,usedAt,kind,from,art,...face}=await library.mob(made.id);
  const caster=ack(await game.gm.send({...face,type:'add',at,hidden:false,origin:{id:made.id,version:updatedAt}} as Command)).id!;
  await game.turn(caster);
  return {caster, art:'/act/'+encodeURIComponent(id)};
}
