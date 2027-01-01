import { redact } from '@garizs/dnd-core/engine/public';
import type { Notice } from '@garizs/dnd-core/engine/world';
import type { CombatEvent, CombatRoll } from '@vtt/shared/table/combat-result.ts';
import type { View } from '@vtt/shared/table/protocol.ts';
import type { Audience } from './vision.ts';
import { zoneId } from './places.ts';
import { battleBook } from './battle-world.ts';
import { ownerOf, spokenLine } from './guise.ts';
import { titleOf } from './commands.ts';
import { customBook } from './battle-custom.ts';
import type { Scene } from './locations.ts';
import type { Decision, OpenBattle } from './battle-run.ts';
import type { PendingBattle } from './battle-table.ts';
import { combinedRoll } from '@garizs/dnd-core/combat';
import type { RollPlan, RollResult } from '@garizs/dnd-core/mechanic';
import { rollOf } from './battle-roll.ts';

/** Команды, которые сами ничего не делают: весь их показ принадлежит тому, что сработало на границе хода. */
const turning: ReadonlySet<OpenBattle['command']['type']> = new Set(['start', 'next', 'stop']);

/** Черновик доступен мастеру до ответа. Тот же номер получит запись журнала. */
export function openEvent({ id, command, issued }: PendingBattle, tokens: Scene['tokens']): CombatEvent {
  const label = command.type === 'use' ? customBook(battleBook, tokens).get(command.skill)?.name
    : command.type === 'move' ? 'Движение' : command.type === 'manual' && command.change.op === 'check' ? 'Проверка'
    : turning.has(command.type) ? titleOf(issued.type) : undefined;
  return { id, actor: command.actor, label: label ?? 'Действие', secret: true, private: true, results: [] };
}

/** В журнале только показ ГМа. Исходные сообщения нужны до конца одной рассылки. */
const reports = new WeakMap<CombatEvent, Notice[]>();
const locations = new WeakMap<CombatEvent,string>();
/** Как это зовут игроки. Мастер видит название из записи. */
const aloud = new WeakMap<CombatEvent, (label: string) => string>();

/** Вид моба под чужим именем не выдаёт ни его приём, ни его яд на герое. Сработало само, а наложившего уже нет за столом:
 * проверить название не по кому, и его не говорят. */
function voice(event: CombatEvent, scenes: readonly Scene[]) {
  const used = reports.get(event)?.find(n => n.kind === 'use' && n.actor === event.actor && !n.gm), owner = ownerOf(scenes, event.actor, used?.source);
  if (owner === 'gone') { if (event.cause === 'aura') aloud.set(event, () => 'Эффект'); }
  else if (owner && owner.kind === 'mob') aloud.set(event, label => spokenLine(owner, label));
}

/** При нескольких попаданиях за путь запись одна, а броски и суммы отдельных клеток разные. */
export function markSite(event:CombatEvent, scene:Scene, previous?:Scene, command?:OpenBattle['command']) {
  voice(event, previous ? [scene, previous] : [scene]);
  if (event.cause === 'aura') return;
  // Действие скрытого мастером эффекта назвало бы сам эффект.
  const cause = command?.type === 'use' && command.active && previous?.engine?.active.find(a=>a.key===command.active);
  if (cause && cause.kind !== 'zone' && cause.hidden) event.private=event.secret=true;
  const notices = reports.get(event);
  const site = notices?.find(n=>n.site && n.kind !== 'reveal')?.site ??
    (previous && scene.engine?.active.find(a=>a.kind==='zone' && a.source===event.actor &&
      !previous.engine?.active.some(before=>before.key===a.key))?.key);
  if (!site) return;
  const drawn = scene.field?.find(s=>s.uid===site);
  const area = scene.engine?.active.find(a=>a.key===site && a.kind==='zone');
  const name = drawn?.what.name ?? (area && battleBook.get(area.origin)?.name);
  if (!name) return;
  event.cause='place';
  event.label=name;
  if (area) {
    event.actor=area.source;
    voice(event, previous ? [scene, previous] : [scene]);
    if (area.origin.startsWith('spell:')) event.art=area.origin;
  }
  locations.set(event,drawn ? site : zoneId({ key:site }));
  if (drawn?.what.disguised || area?.hidden) event.private=event.secret=true;
}

type Thrown = { plan: RollPlan; result: RollResult };
/** Кости одного вида урона, которые вместе идут в один удар. */
type Pool = { thrown: Thrown[]; dealt?: true };
type Dice = Map<string, Pool>;
const sumOf = (pools: Pool[]): CombatRoll => {
  const rolls = pools.flatMap(p => p.thrown.map(t => rollOf(t.plan, t.result)));
  if (rolls.length === 1) return rolls[0]!;
  const seen = rolls.flatMap(roll => roll.kind === 'digital' ? [{ type: '', roll }] : []);
  if (seen.length === rolls.length) return combinedRoll(seen);
  return { kind: 'physical', total: rolls.reduce((n, roll) => n + roll.total, 0) };
};
/** Переброшенная грань встаёт на место прежней, а не показывается отдельным броском. */
function again(pool: Pool | undefined, { was, result, plan }: Notice) {
  const sides = plan?.groups[0]?.dice[0]?.d;
  was?.forEach((old, i) => {
    for (const thrown of pool?.thrown ?? []) {
      const dice = thrown.plan.groups.flatMap((g, at) => g.dice.map(die => ({ at, die }))), { faces } = thrown.result;
      const index = dice.findIndex(({ die }, k) => die.d === sides && faces?.[k] === old);
      if (index < 0) continue;
      const next = result!.faces![i]!, more = next - old;
      thrown.result = { ...thrown.result, total: thrown.result.total + more, faces: faces!.with(index, next),
        groups: thrown.result.groups.map((n, at) => at === dice[index]!.at ? n + more : n) };
      return;
    }
  });
}

export function report(id: string, actor: string, notices: readonly Notice[]): CombatEvent | undefined {
  const [used, ...then] = notices.filter(n => n.kind === 'use' && n.actor === actor && !n.gm).map(n => n.name);
  let label = used ?? notices.find(n => n.kind === 'use' && n.actor === actor)?.name;
  const results: CombatEvent['results'] = [];
  let blind: CombatEvent['blind'];
  const point = notices.find(n => n.actor === actor && n.at && (n.kind === 'hit' || n.kind === 'miss'));
  const rolls = new Map<string, CombatRoll>(), healed = new Map<string, Pool>();
  const thresholds = new Map<string, number>();
  const take = (id: string, purpose: string) => {
    const key = id + '/' + purpose;
    const roll = rolls.get(key);
    rolls.delete(key);
    return roll;
  };
  const target = (id: string, fresh = false) => {
    const before = results.findLast(row => row.id === id);
    if (before && !fresh) return before;
    const row: CombatEvent['results'][number] = { id };
    results.push(row);
    return row;
  };
  const damageBy = new Map<string, Dice>(), parts = new Map<object, Map<string, Pool>>();
  for (const n of notices) {
    if (n.kind === 'roll' && n.plan && n.result && n.purpose) {
      const key = n.actor + '/' + n.purpose;
      if (n.purpose === 'damage') {
        const type = n.damageType ?? '', entries: Dice = damageBy.get(n.actor) ?? new Map(), pool = entries.get(type);
        if (n.was) again(pool, n);
        // Тот же вид урона до попадания в хиты входит в тот же удар: скрытая атака к клинку. После — это уже другой снаряд.
        else if (pool && !pool.dealt) pool.thrown.push({ plan: n.plan, result: n.result });
        else entries.set(type, { thrown: [{ plan: n.plan, result: n.result }] });
        damageBy.set(n.actor, entries);
      }
      else if (n.was) {
        const pool = healed.get(key);
        again(pool, n);
        if (pool) rolls.set(key, rollOf(pool.thrown[0]!.plan, pool.thrown[0]!.result));
      }
      else {
        if (n.purpose === 'heal') healed.set(key, { thrown: [{ plan: n.plan, result: n.result }] });
        // Вторая к20 до исхода того же броска: её дало умение, и игроку говорят какое.
        const anew = n.purpose !== 'heal' && rolls.has(key) && n.name, roll = rollOf(n.plan, n.result);
        rolls.set(key, anew && roll.kind === 'digital' ? { ...roll, again: anew } : roll);
        if (n.dc !== undefined) thresholds.set(key,n.dc);
      }
    }
    if (n.dispelled !== undefined) {
      const row=target(n.to ?? n.actor);
      row.dispelled=n.dispelled;
      if (n.to && n.actor !== n.to) {
        const own=results.findLast(r => r.id===n.actor && r.check);
        if (own && Object.keys(own).every(k=>['id','check','why','dc','passed'].includes(k))) {
          const { id, ...details }=own;
          Object.assign(row,details);
          results.splice(results.indexOf(own),1);
        }
      }
    }
    if (n.kind === 'hit' || n.kind === 'miss') {
      damageBy.delete(n.actor);
      const row = target(n.to ?? n.actor, true), roll = take(n.actor, 'attack');
      row.hit = n.kind === 'hit';
      if (!row.hit) row.amount = 0;
      row.critical = !!n.crit;
      if ('why' in n && Array.isArray(n.why)) row.why = n.why;
      if (roll) row.attack = n.total === undefined || n.total === roll.total ? roll : { ...roll, total: n.total };
    }
    // Удар или огонь уже записан, а бросок идёт за ним: устоять на ногах, удержать концентрацию. Это отдельный шаг, прежний итог он не меняет.
    const struck = n.kind === 'save' ? results.findLast(row => row.id === n.actor) : undefined;
    if (n.kind === 'save' && struck && !struck.after && (n.focus || struck.hit !== undefined)) {
      const roll = take(n.actor, 'save'), key = n.actor + '/save', dc = n.dc ?? thresholds.get(key), why = [...n.focus ? ['Концентрация'] : [], ...'why' in n && Array.isArray(n.why) ? n.why : []];
      thresholds.delete(key);
      struck.after = { saved: n.pass, ...(n.focus && { focus: true as const }), ...(dc !== undefined && { dc }), ...(why.length && { why }),
        ...(roll && { save: n.total === undefined || n.total === roll.total ? roll : { ...roll, total: n.total } }) };
    }
    else if (n.kind === 'save' || n.kind === 'check') {
      const row = target(n.actor), roll = take(n.actor, n.kind);
      if (n.kind === 'save') row.saved = n.pass;
      const key = n.actor + '/' + n.kind, dc = n.dc ?? thresholds.get(key);
      if (dc !== undefined) { row.dc=dc; row.passed=n.pass; thresholds.delete(key); }
      if ('why' in n && Array.isArray(n.why)) row.why = n.why;
      if (roll) row[n.kind] = n.total === undefined || n.total === roll.total ? roll : { ...roll, total: n.total };
    }
    if (n.kind === 'damage' || n.kind === 'heal') {
      const id = n.to ?? n.actor;
      const row = target(id, !!n.site && results.some(r=>r.id===id && r.amount!==undefined));
      if (n.spared) row.spared = true;
      if (n.applied !== undefined) row.applied = (row.applied ?? 0) + n.applied;
      if (n.absorbed !== undefined) row.absorbed = (row.absorbed ?? 0) + n.absorbed;
      if (n.amount !== undefined) {
        row.amount = (row.amount ?? 0) + n.amount;
        if (n.damageType) (row.types ??= []).push({ type: n.damageType, amount: n.amount });
      }
      if (n.kind === 'damage') {
        const dice = damageBy.get(n.actor), type = n.damageType ?? '';
        // Вид урона могла сменить цель броска: тогда других костей у этого удара нет.
        const pool = dice?.get(type) ?? dice?.get('') ?? (dice?.size === 1 ? [...dice.values()][0] : undefined);
        if (pool) {
          pool.dealt = true;
          const mine = parts.get(row) ?? new Map<string, Pool>();
          if (!mine.has(type) && ![...mine.values()].includes(pool)) mine.set(type, pool);
          parts.set(row, mine);
        }
      }
      if (n.kind === 'heal') {
        // Регенерация и другое лечение готовым числом костей не бросает, но это тоже лечение, а не урон.
        const healing = take(n.actor, 'heal') ?? row.healing ?? (n.amount ? { kind: 'sum', total: n.amount } : undefined);
        if (healing) row.healing = healing;
        if (n.stable !== undefined) {
          row.stable = n.stable;
          const test = results.find(t => t !== row && t.id === n.actor && t.check);
          if (test?.check) {
            row.check = test.check;
            if (test.why?.length) row.why = test.why;
            if (test.dc !== undefined) { row.dc=test.dc; row.passed=test.passed; }
          }
          // В открытых данных сама проверка чужого существа уже закрыта.
          const only = results.find(t => t !== row && t.id === n.actor &&
            Object.keys(t).every(k => ['id','check','why','dc','passed'].includes(k)));
          if (only) results.splice(results.indexOf(only),1);
          if (n.name) label = n.name;
        }
      }
    }
  }
  // Один бросок на всех остаётся одним и тем же объектом: по нему видно, что кости общие.
  const sums = new Map<string, CombatRoll>(), ids = new Map<Pool, number>();
  for (const row of results) {
    const pools = [...parts.get(row)?.values() ?? []];
    if (!pools.length) continue;
    for (const pool of pools) if (!ids.has(pool)) ids.set(pool, ids.size);
    const key = pools.map(pool => ids.get(pool)).join();
    if (!sums.has(key)) sums.set(key, sumOf(pools));
    row.damage = sums.get(key);
  }
  if (point?.at) {
    const at = { x: point.at.x, y: point.at.y };
    const row = results.find(r => r.id === (point.to ?? actor) && r.hit !== undefined);
    const place = point.place && (/^[\da-f]{8}-[\da-f-]{27}$/i.test(point.place) ? point.place : zoneId({ key: point.place }));
    if (row) {
      const { attack, hit, critical, damage } = row;
      if (point.to && !point.place) row.why = ['Помеха: Цели не видно'];
      // Даже цель, скрытая за завесой, не меняет формат ответа. Числа защиты,
      // имя и фактический урон противнику в результат удара по клетке не попадают.
      const amount = damage?.total;
      const type = row.types?.[0]?.type;
      blind = { at, ...(place && { place }), attack, hit, critical, damage,
        ...(amount != null && { amount, ...(type && { types: [{ type, amount }] }) }) };
      if (!point.to) results.splice(results.indexOf(row), 1);
    }
  }
  if (!results.length && !label && !blind) return;
  // «Хитрое действие» само ничего не делает: в журнале нужно и выбранное.
  if (label && !blind && !results.some(r => r.hit !== undefined) && then.length === 1 && then[0] !== label) label += ': ' + then[0];
  const loose = !results.length && !blind ? [...damageBy.get(actor)?.values() ?? []] : [], empty = loose.length ? sumOf(loose) : undefined;
  const damage = results.find(row => row.damage && results.some(other => other !== row && other.damage === row.damage))?.damage;
  const shared = results.filter(row => row.damage === damage && damage);
  if (shared.length > 1) for (const row of shared) delete row.damage;
  return { id, actor, label: label ?? 'Действие', results, ...(blind && { blind }), ...(shared.length > 1 && { shared: damage }), ...(empty && {shared:empty}) };
}

/** Публикуем уже решённую часть удара. Вопрос об оглушении ещё не меняет хиты.
 * При скрытом действии доступ к этому отчёту есть только у мастера. */
export function waitingEvent(open: OpenBattle & { issued: import('@vtt/shared/table/protocol.ts').Command }, notices: Notice[], id = open.id, actor = open.command.actor, closed = false) {
  const event = report(id, actor, notices);
  if (!event?.results.length) return;
  if (!closed) event.waiting = true;
  if (open.issued.type === 'battle' && open.issued.private) {
    event.private = true;
    if (open.by === 'gm') event.secret = true;
  }
  if (open.issued.type === 'askCheck' && open.issued.secret)
    event.secret = event.private = true;
  if (closed || open.asked.some(q => q.question.knockout) || event.results.some(r => r.hit != null && r.amount != null))
    reports.set(event, notices);
  return event;
}

/** part — отдельное последствие действия, см. battle-parts.ts. Своё правило карточки действия к нему не относится. */
export function battleEvent({ record, notices: all }: Extract<Decision, { kind: 'done' }>, part?: { id: string; actor?: string; main: boolean; notices: Notice[] }) {
  const notices = part?.notices ?? all, regular = notices.filter(n => !n.deathSave);
  const event = report(part?.id ?? record.id, part?.actor ?? record.command.actor, regular);
  if (event && part && !part.main) {
    for (const row of event.results) if (record.answered.some(r => r.who === row.id)) row.asked = true;
    reports.set(event, regular);
    return event;
  }
  if (event && record.command.type === 'manual' && record.command.change.op === 'check') {
    const asked = notices.find(n => n.kind === 'check' || n.kind === 'save');
    event.label = asked?.name ? (asked.kind === 'save' ? 'Спасбросок · ' : '') + asked.name : 'Проверка';
    const { dc, secret } = record.command.change;
    if (secret) event.secret = true;
    if (dc != null) for (const result of event.results) {
      const test = notices.find(n => n.actor === result.id && (n.kind === 'check' || n.kind === 'save'));
      if (test) { result.dc = dc; result.passed = test.pass; }
    }
    event.private = true;
  }
  if (event) {
    if (record.command.type === 'use' && (record.command.area || record.command.direction) &&
        event.results.length===1 && event.results[0]!.damage && event.results[0]!.saved !== undefined) {
      event.shared=event.results[0]!.damage;
      delete event.results[0]!.damage;
    }
    const targets = record.command.type === 'use' && record.command.targets;
    // После прямого спасброска без урона показываем этот исход без числа защиты.
    if (targets) for (const row of event.results)
      if (row.saved && row.amount == null && targets.includes(row.id)) row.amount=0;
    const direct = targets && event.results.find(r => targets.includes(r.id) &&
      regular.some(n => n.kind === 'heal' && n.to === r.id));
    if (direct && targets && !targets.includes(event.actor)) {
      const bonus = event.results.find(r => r.id === event.actor && r.amount && !r.hit && !r.damage && !r.save);
      if (bonus) {
        // Вознаграждение лечащего иногда приходит до основной цели.
        // Готовое число костей не бросало: брошенное достаётся тому, кого лечили.
        if (bonus.healing && bonus.healing.kind !== 'sum' && (!direct.healing || direct.healing.kind === 'sum')) {
          direct.healing=bonus.healing;
          bonus.healing={ kind: 'sum', total: bonus.amount! };
        }
        bonus.earned='all';
        event.results = [...event.results.filter(r => r !== bonus),bonus];
      }
    }
    for (const row of event.results) if (record.answered.some(r => r.who === row.id)) row.asked = true;
    reports.set(event, regular);
  }
  return event;
}

/** В памяти каждого сокета хранится уже открытый для него отчёт.
 * При смене видимости или отмене из него дополнительно убираются исчезнувшие фигуры. */
/** Только ТВ получает отдельный бросок. У владельца и ГМа грань на фигуре. */
export function deathEvent(done: Extract<Decision, { kind: 'done' }>): CombatEvent | undefined {
  const n = done.notices.find(n => n.kind === 'save' && n.deathSave);
  if (!n?.die || n.total == null) return;
  return { id: done.record.id, actor: n.actor, label: 'Спасбросок от смерти',
    results: [{ id: n.actor, saved: n.pass, save: { kind: 'physical' as const, natural: n.die, total: n.total } }] };
}

export function combatFor(event: CombatEvent, seat: Audience, view: View): CombatEvent | undefined {
  if (seat.role === 'gm') return event;
  if (view.paused || event.secret || event.private && (seat.role !== 'play' || event.actor !== seat.id)) return;
  const ids = new Set(view.tokens.map(t => t.id));
  if (event.unseen) {
    const results = event.results.filter(row => ids.has(row.id));
    return results.length ? { ...event,results } : undefined;
  }
  if (!ids.has(event.actor)) return;
  if (seat.role === 'play' && seat.id === event.actor && !event.shared && !event.blind)
    for (const t of view.atHand ?? []) ids.add(t.id);
  if (event.blind?.place && !showsPlace(view, event.blind)) return;
  return { ...event, results: event.results.filter(t => ids.has(t.id)) };
}

function showsPlace(view: View, blind: NonNullable<CombatEvent['blind']>) {
  return view.field?.some(p => p.uid === blind.place && p.cells?.some(c => c.x === blind.at.x && c.y === blind.at.y));
}

export function shownBattle(event: CombatEvent, seat: Audience, view: View) {
  const notices = reports.get(event);
  if (seat.role === 'gm') return event;
  if (!notices) return;
  if (view.paused || event.secret || event.private && (seat.role !== 'play' || event.actor !== seat.id)) return;
  const place = locations.get(event), said = aloud.get(event);
  if (place && !view.field?.some(p=>p.uid===place)) return;
  const visible = view.tokens.map(t => t.id);
  const mine = seat.role === 'play' ? [seat.id] : [];
  if (seat.role === 'play' && seat.id === event.actor && !event.shared && !event.blind)
    visible.push(...view.atHand?.map(t => t.id) ?? []);
  const publicNotices=notices.filter(n=>!n.gm);
  // Назначение итогов по порядку ударов ниже должно работать на тех же
  // открытых строках, иначе в обычный удар попадёт урон от тайной реакции.
  if (notices.some(n=>n.gm && n.kind !== 'tell')) {
    const publicEvent=report(event.id,event.actor,publicNotices);
    if (!publicEvent) return;
    event={...publicEvent,private:event.private,waiting:event.waiting,cause:event.cause};
  }
  const shown = redact(publicNotices, mine, visible);
  if (!visible.includes(event.actor)) {
    // Слышно попадание по видимому герою, но не имя, кости и координаты
    // скрытого нападающего. Чужой спасбросок здесь не показываем.
    const rows = event.results.filter(r => visible.includes(r.id) &&
      ((r.hit != null || (r.amount ?? 0) > 0) && view.tokens.some(t => t.kind === 'hero' && t.id === r.id) ||
        mine.includes(r.id) && r.save != null))
      .map(({ id, save, saved, amount, hit, critical, types }) => ({
        id, ...(mine.includes(id) && save && { save, saved }), ...(hit !== undefined && { hit,critical }),
        ...(amount !== undefined && { amount }), ...(types && { types }),
      }));
    if (!rows.length) return;
    const hazard=place && view.field?.find(p=>p.uid===place);
    if (hazard) return {id:event.id, actor:rows[0]!.id, label:hazard.name,cause:'place' as const, results:rows};
    return { id:event.id,actor:'',unseen:true as const,label:'Удар из завесы',results:rows,...(event.waiting && {waiting:true as const}) };
  }
  if (event.blind) {
    if (event.blind.place && !showsPlace(view, event.blind)) return;
    const hero = view.tokens.some(t => t.id === event.actor && t.kind === 'hero');
    const { at, place, hit, critical } = event.blind;
    return { id: event.id, actor: event.actor, label: hero ? event.label : 'Удар', results: [],
      blind: hero ? event.blind : { at, place, hit, critical } };
  }
  if (event.results.length && !event.results.some(r => visible.includes(r.id) && r.earned !== 'all')) return;
  const projected = report(event.id, event.actor, shown);
  if (projected) for (const row of projected.results) {
    delete row.why;
    delete row.dc;
    delete row.passed;
    if (row.after) {
      delete row.after.why; delete row.after.dc;
      // Что держит враг, знает только мастер.
      if (!view.tokens.some(t => t.id === row.id && t.kind === 'hero')) delete row.after.focus;
    }
  }
  if (projected) {
    // У существа на открытом столе виден только итог броска.
    // Имя берём от объявленного действия, а не от наложения или применённой защиты.
    if (place) { projected.label=event.label; projected.cause='place'; projected.art=event.art; }
    const actor = view.tokens.find(t => t.id === event.actor);
    const hero = !place && actor?.kind === 'hero';
    const direct = notices.find(n => n.kind === 'use' && n.actor === event.actor && !n.gm);
    if (direct?.name && !shown.some(n => n.kind === 'heal' && n.stable !== undefined && n.name))
      projected.label = hero || direct.source?.startsWith('skill:custom/') ? direct.name : direct.name.replace(/ \([^)]*\)$/u, '');
    if (hero && direct?.name && event.label.startsWith(direct.name + ': ')) projected.label = event.label;
    if (event.cause === 'chase') projected.cause = 'chase';
    if (event.private && mine.includes(event.actor)) projected.label = event.label;
    if (said) projected.label = said(projected.label);
    const open = (roll: CombatRoll): CombatRoll => hero ? roll : { kind:'sum',total:roll.total };
    // Привязываем по порядку, так как у одного противника может быть несколько ударов.
    const count = new Map<string,number>();
    if (place) {
      projected.results = event.results.filter(row=>visible.includes(row.id)).map(({id,amount,save,saved,types}) => ({id,amount,types,saved,...(mine.includes(id)&&save&&{save})}));
    }
    for (const row of projected.results) {
      const n = count.get(row.id) ?? 0;
      count.set(row.id,n + 1);
      const source = event.results.filter(r => r.id === row.id)[n];
      if (!source) continue;
      const otherHero = view.tokens.some(t => t.id === row.id && t.kind === 'hero');
      if (source.attack && (hero || !source.critical && source.hit)) row.attack = open(source.attack);
      if (source.damage && hero) row.damage = open(source.damage);
      if (source.revived) row.revived = true;
      if (source.healing) row.healing = open(source.healing);
      if (source.check && hero && !event.private) row.check = source.check;
      if ((otherHero || hero && (source.hit !== undefined || source.saved !== undefined)) && source.amount != null && !event.private) {
        row.amount = source.amount;
        if (source.types) row.types = source.types;
      }
      if (source.stable !== undefined) {
        row.stable = source.stable;
        if (hero && source.check) row.check = source.check;
        projected.label = said?.(event.label) ?? event.label;
      }
      if (source.asked) row.asked = true;
    }
    if (event.shared) projected.shared = open(event.shared);
    for (const row of projected.results) {
      if (row.saved && row.amount === undefined && event.results.some(r=>r.id===row.id && r.amount===0)) row.amount=0;
    }
    if (event.results.some(t => t.earned === 'all')) {
      const first = event.results.find(r => r.healing && visible.includes(r.id));
      if (!first) return;
      const rows = projected.results.filter(r => r.id !== event.actor);
      const extra = event.results.find(r => r.earned === 'all');
      if (extra) rows.push({id:extra.id, amount:extra.amount, ...(extra.healing && {healing:open(extra.healing)})});
      for (const row of rows) if (row.id === first.id) row.amount = first.amount;
      projected.results = rows;
    }
    for (const r of event.results) if (r.stable !== undefined) {
      const result = projected.results.find(t => t.id === r.id);
      if (!result) continue;
      delete result.amount;
      projected.results = projected.results.filter(t => t.id !== event.actor || t.attack || t.amount !== undefined);
    }
  }
  if (projected && event.waiting) projected.waiting = true;
  const study = event.results.find(t => t.opened);
  if (projected && study && visible.includes(study.id)) {
    projected.label = event.label;
    const row = projected.results.find(r => r.id === event.actor);
    if (row) Object.assign(row, { id: study.id, opened: study.opened });
  }
  return projected;
}
