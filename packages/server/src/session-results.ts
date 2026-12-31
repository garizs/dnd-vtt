export { reflectExhaustion } from './hero-exhaustion.ts';
import { carryAttacks } from '@garizs/dnd-core/engine/heroArms';
import { setHitDice } from '@garizs/dnd-core/engine/heroDice';
import { canJoin, heroHitDice } from '@garizs/dnd-core/engine/hero';
import { stats } from '@garizs/dnd-core/skills/kit/index';
import { value } from '@garizs/dnd-core/engine/value';
import { importEffects } from '@garizs/dnd-core/engine/migrate';
import { fromFlags } from '@garizs/dnd-core/legacy';
import { oldConcentration } from '@garizs/dnd-core/skills/old-numbers';
import type { ActiveEffect, Stamp } from '@garizs/dnd-core/mechanic';
import { unpackEffects } from '@garizs/dnd-core/travel';
import { clockOf, ownerView, publicStates } from './battle-flags.ts';
import { heroPredictions } from '@garizs/dnd-core/engine/heroPredictions';
import { battleBook, battleFocus, onBoard, tableWorld } from './battle-world.ts';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { incapacitates } from '@garizs/dnd-core/character';
import { incapacitated } from '@vtt/shared/table/movement-speed.ts';
import { attunementChange } from '@garizs/dnd-core/items';
import { keepsIssued } from '@garizs/dnd-core/weapons';
import { balance, heroProfile, recaption, resultConditions, type HeroNow, type HeroProfile } from '@vtt/shared/table/profile.ts';
import type { HeroFileOfTable } from '@vtt/shared/table/hero.ts';
import type { RestMark } from '@vtt/shared/table/rest.ts';
import type { Command, Token } from '@vtt/shared/table/protocol.ts';
import { baseHealth, buildTag, profileMovement, sameBuild, updateBuild } from '@vtt/shared/table/reconcile.ts';
import { currentScene, type Campaign, type Scene } from './locations.ts';
import { sight } from './vision.ts';
import { keepsBlade, unpack } from './saved-hero.ts';

const stampOf = (campaign: Campaign, scene: Scene): Stamp =>
  ({ round: clockOf(campaign, scene), turn: scene.turn ?? '', n: scene.engine?.clock.turn ?? 0 });

/** Номер источника не покидает сессию. Для героя открываем имя товарища,
 * для остальных фигур нужна открытая карта и видимость самого источника. */
function homeward(campaign: Campaign, scene: Scene, hero: Token, characterId: string) {
  const { visible } = sight(campaign, scene, { role: 'play', id: hero.id });
  const open = !campaign.curtain && !campaign.presentation && (hero.away || visible.has(hero.id));
  const names = new Map(scene.tokens.filter(t => t.id !== hero.id && t.reveal?.name !== false &&
    (t.kind === 'hero' || open && visible.has(t.id))).map(t => [t.id, t.name]));
  const marks = ownerView(scene, hero.id, new Set([hero.id, ...names.keys()])).filter(e => !e.unbind);
  const effects = unpackEffects(marks, hero.id, characterId, { round: 0, turn: '', n: 0 });
  return effects.map((effect, i) => {
    const original = scene.engine?.active.find(a=>a.key===marks[i]!.uid)?.importedFrom;
    if(original !== undefined) return effect;
    const source = marks[i]!.from;
    return source && source !== hero.id ? { ...effect, from: names.get(source) } : effect;
  });
}

// The table, not the imported profile, owns current HP, inspiration, and
// ordinary slots. Convert remaining slots to spent slots once (SRD 5.1,
// pp. 100–101). Never include location, turn, spells, rolls, or owner keys.
function snapshot(draft: Campaign, { scene, figure, profile }: Present): HeroNow {
  const token = figure, actor = scene.engine?.actors[token.id];
  const hitDiceUsed = actor && heroHitDice(actor);
  const slotsUsed = profile.slots.max.map(() => 0);
  for (const row of token.slots!.levels) slotsUsed[row.level - 1] = Math.max(0, row.max - row.current);
  // The sheet knows from the hit points themselves that a hero at zero is unconscious.
  const states = new Set<string>(publicStates(scene, token.id));
  const conditions = resultConditions.filter(state => states.has(state));
  const { current, max, temp } = token.health!;
  return {
    characterId: profile.characterId, name: profile.name,
    hp: { current, max, temp }, inspiration: !!token.inspiration,
    ...(profile.companionHp && { companionHp: structuredClone(profile.companionHp) }),
    inventory: structuredClone(profile.inventory!), money: { ...profile.money! }, xp: profile.xp!,
    exhaustion: actor?.exhaustion ?? profile.travel?.conditions?.exhaustion ?? 0,
    ...(hitDiceUsed && Object.keys(hitDiceUsed).length && { hitDiceUsed }),
    deathSaves: !current && profile.deathSaves ? { ...profile.deathSaves } : undefined,
    slotsUsed, pactUsed: profile.pact?.used ?? 0,
    resources: profile.resources.map(({ id, used, copy, omen, portents }) => ({ id, used, ...(copy && { copy }), ...(omen && { omen }), ...(portents && { portents }) })),
    conditions, concentration: battleFocus(draft, token.id)?.concentration ?? profile.concentration,
    effects: homeward(draft, scene, token, profile.characterId), ...(token.raging && { raging: true as const }),
  };
}

type Present = { scene: Scene; figure: Token; profile: HeroProfile };
/** Everything the numbers of a hero for a file are made of. */
function atTable(campaign: Campaign, id: string): Present | undefined {
  const scene = currentScene(campaign), figure = scene.tokens.find(t => t.kind === 'hero' && t.id === id);
  const profile = campaign.sheets?.[id]?.profile;
  return figure?.health && figure.slots && profile?.inventory ? { scene, figure, profile } : undefined;
}
/** The hero as he is now, at any moment. He stays at the table and nothing changes there. */
export function heroNow(campaign: Campaign, id: string): HeroNow | undefined {
  const found = atTable(campaign, id);
  return found && snapshot(campaign, found);
}
/** The table keeps a copy of his sheet, enough for a file. */
export const hasFile = (campaign: Campaign, id: string) => !!campaign.sheets?.[id]?.saved && !!atTable(campaign, id);
/** The hero for the GM to give to his player: the copy, the books and the picture, with the numbers of this moment.
 * The records of the player are for the player alone, and he saves the hero with them from his own sheet. */
export function heroFile(campaign: Campaign, id: string, { books, portrait, rests }: {
  books(hash: string): string | undefined; portrait(hash: string): string | undefined; rests: RestMark[] | undefined;
}): HeroFileOfTable | undefined {
  const live = heroNow(campaign, id), saved = campaign.sheets?.[id]?.saved;
  if (!live || !saved) return;
  const picture = currentScene(campaign).tokens.find(t => t.id === id)?.portrait, data = saved.books && books(saved.books);
  const { inventory, money, xp } = live;
  return { kind: 'dnd-hero', version: 1, file: randomUUID(), saved: Date.now(), from: 'gm', live, ...(rests?.length && { rests }), character: {
    ...JSON.parse(unpack(saved.character)) as object, inventory, money, xp, ...(live.hitDiceUsed && { hitDiceUsed: live.hitDiceUsed }), portrait: picture ? portrait(picture) ?? null : null,
    ...(data && { supplement: JSON.parse(data) as object }),
  } };
}

/** Наложения из прежнего файла приходят как номера. Движок принимает только известные правила. */
function arrive(draft: Campaign, id: string, profile: HeroProfile, packed?: ActiveEffect[]): ActiveEffect[] {
  const now = stampOf(draft, currentScene(draft));
  const flags = profile.travel?.conditions;
  const marks = packed?.length ? unpackEffects(packed, profile.characterId, id, now)
    .filter(e => e.on === id && !e.unbind && !e.hide && (e.key !== oldConcentration || e.from === id)).map(e => {
      if (e.from === id) return e;
      // Номер чужой концентрации и источник состояния существуют
      // только за тем столом, откуда вернулся персонаж.
      const { concentration: _held, from: label, ...rest } = e;
      return { ...rest, until: e.until.filter(t => !('concentration' in t)),
        ...(label && !e.conditions.some(c => c === e.key) && { from:label }) };
    })
    : fromFlags(id, flags ?? {}, undefined, id);
  if (!profile.hp.current || (!packed?.length && incapacitated(flags)) || marks.some(e=>e.conditions.some(incapacitates)))
    return marks.filter(e => !e.concentration);
  const focus = profile.concentration;
  const label = profile.effectLabels?.find(e => e.concentration?.startsWith('feature:'));
  const rule = focus?.id ?? label?.concentration;
  if (rule && !marks.some(e => e.uid === e.concentration)) {
    const uid = randomUUID();
    marks.push({ uid, key: oldConcentration, on: id, from: id, since: now, concentration: uid,
      power: focus?.slot ?? 0, rule, art: rule, name: label?.name ?? rule, conditions: [], mods: [], until: [{ manual: true }] });
  }
  return marks;
}

/** Shared initialisation for a fresh player and a hero coming back outside combat. */
export function bindSheet(draft: Campaign, id: string, imported: HeroProfile) {
  const { effects: packed, ...profile } = structuredClone(imported);
  draft.sheets ??= {};
  if (!profile.hp.current) profile.deathSaves ??= { ok: 0, fail: 0 };
  else delete profile.deathSaves;
  delete profile.inspiration;
  const effects = arrive(draft, id, profile, packed);
  // PHB 203. Держат что-то одно: подпись прежней концентрации не остаётся рядом с нынешней.
  const held = effects.find(e => e.uid === e.concentration)?.rule;
  keepLabels(profile, on => !on || on === held);
  profile.concentration = null;
  profile.hp = { ...baseHealth(imported) };
  const previous = draft.sheets[id];
  draft.sheets[id] = { profile, revision: previous ? previous.revision + 1 : 0, build: buildTag(profile) };
  return {
    health: { ...imported.hp }, movement: profileMovement(profile), effects: effects.length ? effects : undefined,
    inspiration: imported.inspiration || undefined,
    slots: { revision: 0, levels: profile.slots.max.flatMap((max, i) =>
      max ? [{ level: i + 1, max, current: max - profile.slots.used[i]! }] : []) },
  };
}

export function keepLabels(profile: HeroProfile, test: (concentration?: string) => boolean) {
  const kept = profile.effectLabels?.filter(e => test(e.concentration));
  if (kept?.length) profile.effectLabels = kept;
  else delete profile.effectLabels;
}

export function endLabels(campaign: Campaign) {
  const actors = campaign.scenes.find(s => s.id === campaign.activeId)?.engine?.actors;
  for (const [id, { profile }] of Object.entries(campaign.sheets ?? {})) {
    if (!actors?.[id] || !profile.effectLabels) continue;
    const held = battleFocus(campaign, id);
    keepLabels(profile, on => !on || on === held?.concentration?.id || on === held?.focus?.replace(/^skill:/, 'feature:'));
  }
}

/** Обновить постоянные поля из принятого листа. Текущий ход и наложения принадлежат столу.
 * Замена файлом вне боя, наоборот, восстанавливает и личные остатки. */
export function refreshActor(campaign: Campaign, scene: Scene, id: string, replace = false, hitDiceUsed?: Record<string, number>) {
  const token = scene.tokens.find(t => t.id === id), profile = campaign.sheets?.[id]?.profile;
  if (!token || !profile) return;
  const state = scene.engine ?? tableWorld(campaign, scene).state;
  const was = state.actors[id], fresh = onBoard(campaign, token);
  fresh.exhaustion = profile.travel?.conditions?.exhaustion ?? fresh.exhaustion;
  if (token.health) { fresh.hp = token.health.current; fresh.temp = token.health.temp; }
  if (!replace && was) {
    if (state.active.some(a => a.kind === 'form' && a.bearer === id)) return;
    if (!profile.inventory) fresh.exhaustion = was.exhaustion;
    if (was.restChoices) fresh.restChoices = was.restChoices;
    if (was.hpOverride !== undefined && was.level === fresh.level && fresh.hpOverride === undefined &&
      (was.maxHp === fresh.maxHp || was.hpOverride === fresh.maxHp)) {
      // Видимый максимум стола мог вернуться с очередной копией. Он отдельно от базового.
      fresh.hpOverride = was.hpOverride;
      fresh.maxHp = was.maxHp;
    }
    fresh.turn = was.turn;
    if (was.turn.attacks || was.turn.action) carryAttacks(tableWorld(campaign,scene,true),fresh);
    fresh.initiative = was.initiative;
    fresh.focus = was.focus;
    fresh.hiddenFrom = was.hiddenFrom;
    fresh.mount = was.mount;
    fresh.tempSource = was.tempSource;
    fresh.plane = was.plane;
    fresh.flags = was.flags;
    fresh.lastSpells = was.lastSpells;
    fresh.orders = was.orders;
    if (was.level === fresh.level) {
      for (const [k, v] of Object.entries(was.stock)) if (k.startsWith('hitDice:') && fresh.stock[k]?.max === v.max) fresh.stock[k] = v;
      if (Object.entries(was.stock).filter(([k]) => k.startsWith('hitDice:')).every(([k, v]) => fresh.stock[k] === v)) fresh.diceLeft = was.diceLeft;
    }
    for (const [k, v] of Object.entries(was.stock)) if (!Object.hasOwn(fresh.stock, k) && !k.startsWith('hitDice:')) fresh.stock[k] = v;
    for (const [k, n] of Object.entries(was.slots)) if (n > (was.slotMax[k] ?? 0)) fresh.slots[k] = n;
  }
  if (hitDiceUsed) {
    const pools = Object.entries(fresh.stock).flatMap(([k, v]) => {
      if (!v.die || k !== 'hitDice:' + v.die) return [];
      const used = hitDiceUsed[v.die] ?? 0;
      if (!Number.isSafeInteger(used) || used < 0 || used > v.max) throw new Error('Проверьте потраченные кости хитов');
      return [{ die: v.die, total: v.max, used }];
    });
    if (pools.length) setHitDice(fresh, pools);
  }
  state.actors[id] = JSON.parse(JSON.stringify(fresh)) as typeof fresh;
  if (replace) state.active = state.active.filter(a => a.source !== id && a.bearer !== id);
  const effects = token.effects?.map(e => ({ ...e, rule: e.rule?.replace(/^feature:/, 'skill:') })) ?? [];
  scene.engine = effects.length ? importEffects(battleBook, state, { character:id, round: clockOf(campaign, scene), effects }).state : state;
  heroPredictions(scene.engine,id,profile.resources);
  delete token.effects;
  scene.battleRevision = (scene.battleRevision ?? 0) + 1;
  syncMaximum(campaign, scene, token);
}
export function syncMaximum(campaign: Campaign, scene: Scene, token: Token) {
  if (!scene.engine) return;
  const { id } = token;
  const world = tableWorld(campaign, scene);
  if (token.health && world.state.actors[id]) {
    const max = value(world, stats.maxHp, id).value;
    if (max !== null && (max !== token.health.max || token.health.current > max)) {
      token.health.max = max;
      scene.engine.actors[id]!.hp = token.health.current = Math.min(max, token.health.current);
      token.healthRevision = (token.healthRevision ?? 0) + 1;
    }
  }
}

export function acceptBuild(campaign: Campaign, scene: Scene, token: Token, updated: { profile: HeroProfile; token: Token }) {
  const { effects: _packed, ...profile } = updated.profile;
  profile.hp = baseHealth(updated.profile);
  const binding = campaign.sheets![token.id]!;
  profile.companionHp = binding.profile.companionHp;
  binding.profile = profile;
  binding.build = buildTag(profile);
  Object.assign(token, updated.token);
  refreshActor(campaign, scene, token.id);
}

/** Under the number of the file he has come with. The phones keep their keys under it, so an edit or another file
 * does not change it. */
export function numbered({ transferId: _sent, ...profile }: HeroProfile, { transferId }: HeroProfile): HeroProfile {
  return transferId ? { ...profile, transferId } : profile;
}

/** Герой помнит выборы так, как их поняла программа, при которой он сел. Новая знает больше: после обновления он собирается
 * заново из своего листа, ход и потраченное остаются. Перерождённого не трогаем: новую расу дала игра, в листе её ещё нет.
 * Пока стол ждёт ответа, числа вопроса не меняются. */
export function renewHeroes(campaign: Campaign, scene: Scene) {
  if (!scene.engine || scene.waiting) return;
  for (const token of scene.tokens) {
    const was = scene.engine.actors[token.id];
    if (!was?.build || token.kind !== 'hero' || !campaign.sheets?.[token.id]?.saved) continue;
    const { build = {}, known, items } = onBoard(campaign, token), marks = new Map(was.items.map(i => [i.id, i.enchantments ?? []]));
    if (build.race !== was.build.race || !isDeepStrictEqual(build.ancestry, was.build.ancestry)) continue;
    if (!isDeepStrictEqual(build, was.build) || known.some(k => !was.known.includes(k)) ||
      items.some(i => i.enchantments?.some(e => marks.get(i.id)?.includes(e) === false))) refreshActor(campaign, scene, token.id);
  }
}

export function trimTurn(campaign: Campaign, id: string) {
  for (const scene of campaign.scenes) {
    if (scene.id === campaign.activeId || scene.engine?.actors[id]) refreshActor(campaign, scene, id);
  }
}

/** PHB RU, с. 278. Разрешение принадлежит живому наложению на владельце, а не присланной копии листа.
 * При отказе весь черновик откатывается вместе с расходом. */
export function acceptAttunement(draft: Campaign, token: Token, inventory: HeroProfile['inventory']) {
  const paid = attunementChange(draft.sheets?.[token.id]?.profile.inventory, inventory, token.effects, token.id);
  if (paid === false) return false;
  if (paid && token.effects) token.effects = token.effects.filter(e => e.uid !== paid);
  return true;
}

/** All changes share one optimistic revision, including awards issued by a GM
 * while the player edits the pack. A stale tab cannot refund a payment. */
export function changePossessions(
  draft: Campaign, token: Token, cmd: Extract<Command, { type: 'reward' | 'inventory' }>,
) {
  const binding = draft.sheets?.[token.id];
  if (!binding) return 'access';
  const { profile } = binding;
  if (!profile.money || !profile.inventory || profile.xp === undefined) return 'access';
  if (cmd.revision !== binding.revision) return 'stale';
  if (cmd.type === 'reward') {
    if ((!cmd.xp && !cmd.gp) || !balance.safeParse(profile.xp + cmd.xp).success
        || !balance.safeParse(profile.money.gp + cmd.gp).success) return 'range';
    profile.money.gp += cmd.gp;
    profile.xp += cmd.xp;
  } else {
    if (!keepsIssued(profile.inventory, cmd.inventory) || !acceptAttunement(draft, token, cmd.inventory)) return 'invalid';
    const incoming = cmd.profile;
    if (incoming && (!canJoin(incoming) || incoming.characterId !== profile.characterId
        || incoming.level !== profile.level || incoming.name !== profile.name)) return 'access';
    if (incoming && (!keepsBlade(binding, incoming) || !isDeepStrictEqual(incoming.inventory, cmd.inventory)
        || !isDeepStrictEqual(incoming.money, cmd.money))) return 'invalid';
    if (incoming && !sameBuild(profile, incoming)) {
      if (currentScene(draft).waiting) return 'answer';
      if (cmd.healthRevision !== (token.healthRevision ?? 0) || cmd.slotRevision !== token.slots?.revision) return 'stale';
      // New armour does not change what was active on the hero.
      const updated = updateBuild(profile, token, { ...numbered(incoming, profile), effectLabels: profile.effectLabels });
      if (!updated) return 'spendingConflict';
      acceptBuild(draft, currentScene(draft), token, updated);
      binding.n = (binding.n ?? 0) + 1;
    } else if (incoming) {
      // A new name of a weapon makes no new build, but the strikes have to say it too.
      recaption(profile, incoming);
    } else {
      // The sheet needs to recalculate attacks, armour, etc. when a worn
      // item changes. An ordinary backpack or money edit needs no build.
      const worn = (item: typeof cmd.inventory[number]) => item.equipped || item.attuned;
      if (!isDeepStrictEqual(cmd.inventory.filter(worn), profile.inventory.filter(worn))) return 'invalid';
    }
    binding.profile.inventory = cmd.inventory;
    binding.profile.money = cmd.money;
    binding.profile.xp = profile.xp;
    trimTurn(draft, token.id);
  }
  if (!heroProfile.safeParse(binding.profile).success) return 'invalid';
  binding.revision++;
}
