import { Run } from '@garizs/dnd-core/engine/runtime';
import { defencesOf } from '@garizs/dnd-core/engine/damage';
import { isImmune } from '@garizs/dnd-core/engine/life';
import { ref } from '@garizs/dnd-core/engine/book';
import { entering } from '@garizs/dnd-core/engine/bodies';
import { inside, mods, paused, skips } from '@garizs/dnd-core/engine/sources';
import { withSites } from '@garizs/dnd-core/engine/sites';
import { plainMap } from './battle-map.ts';
import { effectGroups } from '@garizs/dnd-core/engine/effect-order';
import { createHash } from 'node:crypto';
import { signsOf } from '@garizs/dnd-core/engine/signs';
import { badge, heroMarks, states } from '@garizs/dnd-core/engine/heroMarks';
import { conditions, stats } from '@garizs/dnd-core/skills/kit/index';
import { statSpeed, value } from '@garizs/dnd-core/engine/value';
import { conditions as stateNames } from '@garizs/dnd-core/data/states';
import type { Manual, State, World } from '@garizs/dnd-core/engine/world';
import type { ActiveEffect } from '@garizs/dnd-core/mechanic';
import type { Token } from '@vtt/shared/table/protocol.ts';
import { modeOf, shownMovement } from '@vtt/shared/table/movement-speed.ts';
import type { Campaign, Scene } from './locations.ts';
import { battleBook, tableWorld } from './battle-world.ts';

export const clockOf = (campaign: Pick<Campaign, 'clock'>, scene?: Scene) =>
  (campaign.clock ?? 0) + (scene?.initiative?.round ?? 0);

export function armorOf(campaign: Campaign, scene: Scene, id: string, fallback: number) {
  const world = tableWorld(campaign, scene);
  return world.state.actors[id] ? value(world, stats.ac, id).value ?? fallback : fallback;
}

/** PHB 2014, с. 189. Застигнут врасплох и ещё не закончил первый ход. */
export const caught = (scene: Scene, id: unknown) =>
  !!scene.engine?.active.some(a => a.bearer === id && a.ref === ref(conditions.surprised));

/** Защиты фигур для мастера: чему существо невосприимчиво и какой урон режет. Удар волшебным оружием
 * стол считает сам в бою, а здесь правка мастера без оружия, поэтому считаем её же. */
export function wardsIn(campaign: Campaign, scene: Scene) {
  const r = new Run(tableWorld(campaign, scene, true));
  return (id: string): Token['wards'] => {
    if (!r.has(id)) return;
    const damage = defencesOf(r, id), hurt = Object.keys(damage).length > 0;
    const immune = stateNames.filter(key => isImmune(r, id, conditions[key]));
    return hurt || immune.length ? { ...(hurt && { damage }), ...(immune.length && { states: immune }) } : undefined;
  };
}

/** Состояния, которые мастер ставит, а существо их не примет: свойство существа или его защиты. */
export function untouched(world: World, actor: string, change: Manual): string[] {
  const wanted = change.op === 'apply' ? [change.ref] : change.op === 'conditions' ? [...change.states.flatMap(s => s.active ? [s.ref] : []),
    ...(change.fear ? [ref(conditions.frightened)] : [])] : [];
  const r = new Run(world), targets = 'targets' in change && change.targets || [actor];
  return targets.flatMap(id => wanted.flatMap(key => {
    const effect = world.book.of('effect', key);
    return effect && r.has(id) && isImmune(r, id, effect) ? [`${r.actor(id).name}: «${effect.name}» не действует, невосприимчивость`] : [];
  }));
}

/** У записи своё условие: «Дубинке» нужна дубинка в руке, статуей становится убитый холодом. Мастер иначе ждал бы эффекта, которого нет. */
export function nothingLaid(world: World, change: Manual, after: State): string[] {
  if (change.op !== 'apply' || after.active.some(a => !world.state.active.some(was => was.key === a.key))) return [];
  const name = world.book.get(change.ref)?.name;
  return name ? [`«${name}»: новых наложений нет. Уже действует или не выполнено условие`] : [];
}

/** Предел хитов с другим основанием: «Подмога» и истощение остаются в силе. PHB RU, с. 257, 291. */
export function maximumOf(campaign: Campaign, scene: Scene, id: string, base: number) {
  const world = tableWorld(campaign, scene);
  const u = world.state.actors[id];
  if (!u) return base;
  world.state.actors[id] = { ...u, maxHp: base, hpOverride: undefined };
  return value(world, stats.maxHp, id).value ?? base;
}

const placeBooks = new WeakMap<NonNullable<Scene['field']>, typeof battleBook>();
export function bookOf(scene:Scene) {
  const {field,engine}=scene;
  if (!field?.length || !engine) return battleBook;
  const known=placeBooks.get(field);
  if (known) return known;
  const {book}=withSites({book:battleBook,state:engine,map:plainMap(scene)},field);
  placeBooks.set(field,book);
  return book;
}

/** База фигуры остаётся в сцене. Скорость в действующей ауре нужна только
 * в представлении мастера и хозяина, не в исходных числах следующего хода. */
export function travelView(scene:Scene,t:Token,master=false): Partial<Token> {
  const shown=shownMovement(t), state=scene.engine;
  if (!shown.movement || !state?.actors[t.id]) return shown;
  const world={book:bookOf(scene),map:plainMap(scene),state};
  if (t.kind==='hero') {
    const run=new Run(world,{},true);
    if (skips(run,t.id,'standCost')) shown.movement.quickRise=true;
    if (skips(run,t.id,'climbCost')) shown.movement.freeClimb=true;
  }
  if (!state.active.length && !state.actors[t.id]!.exhaustion) return shown;
  const walking=value(world,statSpeed('walk'),t.id).value;
  if (walking!==null) shown.movement.speed=walking;
  const speeds={...t.stats?.creature?.speeds,...shown.movement.speeds};
  for (const way of ['fly','climb','burrow','swim'] as const) {
    const n=value(world,statSpeed(way),t.id).value;
    if (n!==null && (n || way in speeds)) speeds[way]=n;
  }
  if (Object.keys(speeds).length) shown.movement.speeds=speeds;
  if (master && t.stats?.creature?.speeds) shown.stats={...t.stats,creature:{...t.stats.creature,speeds}};
  return shown;
}

/** За кем не бьют, пока он летит. Высоту даёт выбранный способ движения, поэтому свойство проверяем как в полёте. */
export function flybyOf(scene:Scene): string[] {
  const state=scene.engine;
  if (!state) return [];
  let run: Run | undefined;
  return scene.tokens.filter(t=>state.actors[t.id] && t.movement?.speeds?.fly).map(t=>t.id).filter(id=>
    skips(run??=new Run({book:bookOf(scene),map:{...plainMap(scene),aloft:()=>true},state},{},true),id,'opportunity'));
}

/** В чьё место фигура входит своим умением: stop — и остаётся, pass — только проходит. Считаем для тех, кого сейчас ведут. */
export function entersOf(scene: Scene, ids: readonly (string | null | undefined)[], visible?: ReadonlySet<string>): Record<string, { stop?: string[]; pass?: string[] }> | undefined {
  const state = scene.engine;
  if (!state) return;
  const run = new Run({ book: bookOf(scene), map: plainMap(scene), state }, {}, true), out: Record<string, { stop?: string[]; pass?: string[] }> = {};
  for (const id of new Set(ids)) {
    if (!id || !state.actors[id]) continue;
    const others = scene.tokens.filter(t => t.id !== id && state.actors[t.id] && !t.defeated && (!visible || visible.has(t.id))).map(t => t.id);
    const stop = others.filter(other => entering(run, id, other)), pass = others.filter(other => !stop.includes(other) && entering(run, id, other, true));
    if (stop.length || pass.length) out[id] = { ...(stop.length && { stop }), ...(pass.length && { pass }) };
  }
  return Object.keys(out).length ? out : undefined;
}

/** Кого может вести это место за столом: мастер — того, чей ход, а без ходов любого, игрок — себя и своих. */
export const walkers = (scene: Scene, seat: { role: string; id?: string }) => seat.role === 'gm' ? scene.turn ? [scene.turn] : scene.tokens.map(t => t.id) :
  scene.tokens.filter(t => t.id === seat.id || t.master && t.master.id === seat.id).map(t => t.id);

/** Кто идёт: те же скорость, состояния и цена шага, что видит на экране хозяин фигуры.
 * В сцене лежит только база, наложения живут у исполнителя. */
export const traveller=(scene:Scene,t:Token): Token=>({...t,...travelView(scene,t),states:publicStates(scene,t.id),effects:masterView(scene,t.id)});

/** Каким способом фигура идёт сейчас. Полёт и рытьё могла дать магия, а в самой фигуре лежит только своё. */
export const travelMode=(scene:Scene,t:Token)=>modeOf(t.movement?.mode==='fly' || t.movement?.mode==='burrow' ? traveller(scene,t) : t);

const grantedStates=(run:Run,id:string)=>mods(run,id,'has');

export function publicStates(scene: Scene, id: string) {
  const state=scene.engine;
  if (!state?.active.length || !state.actors[id]) return;
  const book=bookOf(scene), run=new Run({book,state,map:plainMap(scene)},{},true);
  const list=state.active.flatMap(a=>a.bearer===id && !a.hidden && a.kind==='effect' && !paused(run,a)
    ? states(book.of('effect',a.ref)) : []);
  if (state.active.some(a=>a.kind==='zone' && !a.hidden && book.of('zone',a.ref)?.mods.some(m=>m.m==='has')))
    for (const {mod,f} of grantedStates(run,id))
      if (f.live?.kind==='zone' && !f.live.hidden && !book.of('zone',f.live.ref)?.hidden) list.push(...states(mod.what));
  // Отдельно показываем только исходные состояния. Остальные запреты
  // исполнитель по-прежнему получает из всей цепочки (PHB 290–292).
  const visible = [...new Set(list)].filter(id => !list.some(other =>
    other !== id && Object.hasOwn(conditions,other) && states(conditions[other as keyof typeof conditions]).includes(id)));
  return visible.length ? visible.sort() : undefined;
}

/** Список на экране не участвует в расчётах. Форма берёт хиты тела,
 * а присутствие внутри ауры проверяется заново при каждом перемещении. */
function displayMarks(scene: Scene, id: string, now: number, rows: ActiveEffect[], visible?: ReadonlySet<string>) {
  const state=scene.engine, actor=state?.actors[id];
  if (!state || !actor) return rows;
  const book=bookOf(scene);
  let run: Run | undefined;
  let granted: ReturnType<typeof grantedStates> | undefined;
  for (const a of state.active) {
    if (a.kind==='form' && a.bearer===id && (!visible || !a.hidden)) {
      const form=rows.find(row=>row.uid===a.key);
      if (form) form.form={kind:a.origin.startsWith('spell:') ? 'spell' : 'wild',
        id:a.into.replace(/^creature:/,''),current:actor.hp,max:actor.maxHp};
    }
    if (a.kind!=='zone') continue;
    const zone=book.of('zone',a.ref);
    if (!zone?.mods.length || visible && (a.hidden || a.unseen || zone.hidden)) continue;
    run ??= new Run({book,state,map:plainMap(scene)},{},true);
    if (!inside(run,a,id)) continue;
    const held=zone.mods.some(m=>m.m==='has') ?
      (granted ??= grantedStates(run,id)).filter(x=>x.f.live?.key===a.key).flatMap(x=>states(x.mod.what)) : [];
    if ((!a.follows || a.source===id) && !held.length) continue;
    const mark=badge(book,a,now,state.clock.turn,visible);
    // Числа чужой ауры остаются у мастера.
    const signs=!visible || state.actors[a.source]?.side==='party' ? signsOf(run,a) : [];
    const uid=createHash('sha256').update(a.key+'/'+id).digest('hex');
    const obscure=visible && !visible.has(a.follows ?? a.source);
    rows.push({ key:obscure ? 'aura' : mark.key,uid,on:id,name:obscure ? 'Аура' : mark.name,art:obscure ? '' : mark.art,from:mark.from,
      power:0,conditions:held,mods:[],...(signs.length && {signs}),since:{round:now,turn:'',n:0},until:[] });
  }
  return rows;
}

export function masterView(scene: Scene, id: string, now = 0, standing = scene) {
  const list = heroMarks(bookOf(scene), scene.engine, id, now);
  for (const row of list) {
    const live = scene.engine?.active.find(a => a.key === row.uid);
    const clock = scene.engine?.clock;
    const start = live && clock?.marks.find(m => m.turn === live.created);
    if (start && clock) row.since = { ...row.since, round:now-(clock.round-start.round) };
    const site = live?.expiry.find(e=>e.site)?.site;
    const place = site && scene.field?.find(p=>p.uid===site);
    if (place) { row.zone = place.uid; row.name = place.what.name; }
  }
  const actor = scene.engine?.actors[id];
  if (actor?.stable && 'stableUntil' in actor && typeof actor.stableUntil === 'number' && scene.engine) {
    const minutes = Math.ceil((actor.stableUntil - scene.engine.clock.elapsed) / 60);
    list.unshift({ key:'stable', uid:'stable:' + id, art:'condition:unconscious', name:'Стабилен', on:id,
      since:{round:now, turn:'', n:0}, until:[{minutes}], conditions:[], mods:[], power:0 });
  }
  displayMarks(standing,id,now,list);
  return list.length ? list : undefined;
}

export function orderFor(scene: Scene, id: string, shown?: readonly ActiveEffect[]) {
  if (!scene.engine) return;
  const allowed = shown && new Set(shown.map(e => e.uid));
  const order = effectGroups(battleBook, scene.engine, id).flatMap(group => {
    const uids = allowed ? group.uids.filter(uid => allowed.has(uid)) : group.uids;
    return uids.length > 1 ? [{ ...group, uids }] : [];
  });
  return order.length ? order : undefined;
}

export function ownerView(scene: Scene, id: string, visible: ReadonlySet<string>, now = 0): ActiveEffect[] {
  const rows=heroMarks(bookOf(scene), scene.engine, id, now, visible, effect => {
    // Открытое наложение другого видимого героя с той же стороны.
    const from = effect.from;
    if (from && visible.has(from) && scene.tokens.some(t => t.id === from && t.kind === 'hero') &&
        scene.engine?.actors[from]?.side === 'party' && scene.engine.actors[id]?.side === 'party') return effect;
    // Скрыты вид вражеского умения, сила, точный срок и внутренний номер действия.
    const status = effect.conditions[0];
    if (!status) return;
    return { key: status, uid: createHash('sha256').update(effect.uid).digest('hex'), on: id,
      name: conditions[status].name, art: 'condition:' + status, conditions: effect.conditions, mods: [],
      from: effect.from, power: 0, since: { round: now, turn: '', n: 0 }, until: [] };
  });
  return displayMarks(scene,id,now,rows,visible);
}

export function laidOn(scene: Scene, id: string, visible: ReadonlySet<string>, now = 0) {
  const own = new Set(scene.tokens.filter(t => t.kind === 'hero' && visible.has(t.id)).map(t => t.id));
  // Состояние, которое мастер отметил рукой, видно всем, а от кого оно — его пометка.
  const list = scene.engine?.active.filter(a => a.bearer === id && a.source !== id && !a.hidden && !(a.origin === a.ref && a.ref.startsWith('effect:')) &&
    !a.provenance && own.has(a.source) && a.kind === 'effect').map(a => badge(battleBook, a, now, scene.engine!.clock.turn, visible));
  return list?.length ? list : undefined;
}
