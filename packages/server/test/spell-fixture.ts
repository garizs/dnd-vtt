import { expect, type Mock } from 'vitest';
import { battleBook } from '../src/battle-world.ts';
import { answer, play } from './battle-play.ts';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import { statesOf } from '@vtt/shared/table/effects.ts';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import type { Area, BattlePick, Command, Token } from '@vtt/shared/table/protocol.ts';
import { battle, profile, token, type Client } from './battle-fixture.ts';
import { ack } from './table-fixture.ts';

/* Стол для примеров заклинаний, которые что-то ставят на поле. Кости подменяет сам файл проверки. */

export function rowOf(id: string, attack = 7, classId = 'cleric'): HeroProfile['spells'][number] {
  const s = battleBook.of('spell', 'spell:' + id);
  if (!s) throw Error('Нет записи заклинания ' + id);
  const check = s.parts[0]?.check;
  const how = s.cast.kind === 'how' ? s.cast.id : undefined;
  const economy = how === 'bonus' ? 'bonus' : how === 'react' ? 'reaction' : 'action';
  const ability = check?.check === 'save' && 'id' in check.ability ? check.ability.id : 'dex';
  return { ...profile.spells[0]!, id, classId, level: s.level, economy, ability: 'wis', attack, dc: 15, mod: 4,
    save: { ability: ability as keyof typeof profile.checks, dc: 15 }, concentration: !!s.concentration };
}
export const holdOf = (t: Token) => t.effects?.find(e => e.concentration && e.from === t.id);
export const ball = (x: number, y: number, size: number, kind: 'sphere' | 'cylinder' = 'sphere'): Area => ({ kind, origin: { x, y }, size, width: size, angle: 0 });
export const box = (x: number, y: number, size: number): Area => ({ kind: 'cube', origin: { x, y }, size, width: size, angle: 0 });
type Cell = { x: number; y: number };
export type Cast = BattlePick & {
  part?: string; at?: Cell; area?: Area; spots?: Cell[]; chosen?: Record<string, string>; target?: string; act?: string; thing?: string; dismiss?: boolean;
  exempt?: string[]; prepare?: { when: 'manual' }; release?: { uid: string }; lift?: 'loose' | 'worn';
  resolve?: { mode: 'normal'; private?: boolean }; request?: object;
};

export function pickFor({ at, area, chosen, spots, exempt, target, ...extra }: Cast = {}, spell?: string): BattlePick {
  const lookup:Record<string,NonNullable<BattlePick['side']>> = {
    'heat-away':'left', 'heat-near':'right', 'ring-in':'inside', 'ring-out':'outside',
  };
  const card=spell && battleBook.of('spell','spell:'+spell);
  if (!chosen && spell==='spirit-guardians') chosen={type:'radiant'};
  const options:Record<string,string[]>={};
  for (const [k,v] of Object.entries(chosen ?? {})) {
    if (k==='wall' || k==='beast' || k==='place') continue;
    const choice = card && card.parts.flatMap(p=>p.choose ?? []).find(c=>c.id===k || c.from.some(o=>o.id===v));
    const opt = choice && choice.from.find(o=>o.id===v);
    if (choice && opt) options['choice:'+choice.id] = [opt.kind+':'+opt.id];
    else options[k]=[v];
  }
  return {
    targets: target ? [target] : extra.targets, point: extra.point ?? at, direction: extra.direction,
    area, side:extra.side ?? (chosen?.wall ? lookup[chosen.wall] : undefined), ring: extra.ring, place:extra.place ?? chosen?.place,
    options: extra.options ?? (Object.keys(options).length ? options : undefined), spare: extra.spare ?? exempt, cells: extra.cells ?? spots,
    form: extra.form ?? (chosen?.beast ? 'creature:'+chosen.beast : undefined), slot: extra.slot,
  };
}

/** Лия в (2, 4), Ивар в (2, 6), враг в (3, 4) или где сказано. У врага 100 хитов. Бонус атаки 7, Сл 15, модификатор 4. */
export async function table(ids: string[], { at, calm, ...options }: Parameters<typeof battle>[0] & { at?: [number, number]; /** Накладывают до боя: на это нужны минуты. */ calm?: true } = {}) {
  const more: Partial<HeroProfile> = { slots: { max: [4, 3, 3, 3, 3, 2, 0, 0, 0], used: Array(9).fill(0) }, spells: [...profile.spells, ...ids.map(id => rowOf(id))] };
  const game = await battle({ ...options, more: { ...more, ...options.more }, foe: { hp: 100, ...options.foe } }), { gm, player, hero, foe } = game;
  if (at) await game.put(foe, ...at);
  const fight = async () => { ack(await gm.send({ type: 'turn', id: hero }));
    ack(await gm.send({ type: 'initiative', order: [hero, foe, game.friend], scores: {}, revision: gm.view.initiative!.revision })); };
  if (!calm) await fight();
  const turnOf = (id: string) => ({ context: gm.view.locationId, revision: actionsOf(token(gm, id)).revision, initiativeRevision: gm.view.initiative?.revision ?? null });
  return {
    ...game,
    /** Ходы по очереди до этого существа: раунды идут, границы ходов срабатывают у всех. */
    turn: async (id: string) => { if (!gm.view.turn) await fight(); if (calm && gm.view.turn === id) return; do ack(await gm.send({ type: 'advance', id: gm.view.turn!, revision: gm.view.initiative!.revision })); while (gm.view.turn !== id); },
    cast: async (id: string, extra: Cast = {}, level = rowOf(id).level, by: Client = player) => {
      const result=await play(by, hero, extra.part ? c => c.art===id && c.part===extra.part : id, { ...pickFor(extra,id), ...(level && { slot: level }) });
      if(result.type!=='ack') return result;
      if (extra.chosen?.wall==='straight' && by.view.prompts?.some(q=>q.kind==='choose' && q.choices.some(c=>c.label?.includes('Стена'))))
        return answer(by,/Стена/);
      if(gm.view.prompts?.some(q=>q.to==='gm' && q.choices.some(c=>c.label==='Камень'))) return answer(gm,'Камень');
      return result;
    },
    order: (extra: Cast, by: Client = player) =>
      play(by, hero, c => c.category === 'effect' && (!extra.dismiss || /отмен|снять|рассе|прекрат|убрать/i.test(c.part ?? c.name)) && (!extra.act || c.art === extra.act || c.name === extra.act || c.part===extra.act) && (!extra.part || c.part===extra.part), pickFor(extra)),
    escape: (id: string) => play(gm, id, /вырваться|освобод|покинуть/i),
    walk: (id: string, x: number, y: number) => gm.send({ type: 'move', id, turn: gm.view.turn, from: { x: token(gm, id).x, y: token(gm, id).y }, at: { x, y }, ...turnOf(id) } as Command),
    hp: (id: string) => token(gm, id).health!.current,
    states: (id: string) => statesOf(token(gm, id)),
    names: (id: string) => token(gm, id).effects?.map(e => e.name) ?? [],
    spot: (id: string) => [token(gm, id).x, token(gm, id).y],
    /** Удар по первому месту на поле, рукой мастера. */
    blow: async (extra: { at: { x: number; y: number }; amount: number; type?: 'fire' }) => ack(await gm.send({ type: 'place', context: gm.view.locationId, revision: gm.view.fieldRevision!, change: { kind: 'hit', uid: gm.view.field![0]!.uid, ...extra } })),
    held: () => holdOf(token(gm, hero))?.name,
    place: () => gm.view.field?.[0],
    undo: async (id = gm.view.undo!.id) => ack(await gm.send({ type: 'undo', id })),
  };
}
/** Ни одной кости за это время. */
export const still = (random: Mock) => async (act: () => Promise<unknown>) => { random.mockClear(); await act(); expect(random).not.toHaveBeenCalled(); };
