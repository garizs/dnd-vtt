import { permanentCompanion, permanentCompanions, type PermanentCompanion } from '@garizs/dnd-core/companions';
import { companionMax } from '@garizs/dnd-core/engine/heroCompanion';
import { heroActor } from '@garizs/dnd-core/engine/hero';
import { battleBook } from './battle-world.ts';
import { healthMark, heroMarks } from '@garizs/dnd-core/engine/heroMarks';
import { shiftedHealth } from '@garizs/dnd-core/engine/heroLegacy';
import { healthLimit } from '@vtt/shared/table/health.ts';
import type { Token } from '@vtt/shared/table/protocol.ts';
import type { Campaign, Scene } from './locations.ts';
import type { Binding } from './fields.ts';
import { unpack } from './saved-hero.ts';

type Pool = { current: number; temp: number };
const valid = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) >= 0 && Number(n) <= healthLimit;

function limitOf(binding: Binding, rule: PermanentCompanion) {
  const { profile, saved } = binding;
  if (!profile.abilities.some(card => (card.key ?? card.id.split('#')[0]) === rule)) return;
  const character = saved && JSON.parse(unpack(saved.character));
  const owner = heroActor(battleBook, profile.characterId, profile, { character });
  const maximum = character?.profiles?.ranger?.beast?.max ?? character?.companions?.[rule]?.max;
  const base = valid(maximum) ? maximum : undefined;
  return companionMax(battleBook, owner, rule, base);
}

function setPool(binding: Binding, rule: PermanentCompanion, { current, temp }: Pool) {
  const pools = binding.profile.companionHp ??= {};
  if (pools[rule]?.current === current && pools[rule]?.temp === temp) return;
  pools[rule] = { current, temp };
  binding.revision++;
}

const marksOf = (scene: Scene, t: Token) => heroMarks(battleBook, scene.engine, t.id, 0).map(e => healthMark(battleBook, e));
/** PHB RU, с. 257. Изменение предела принадлежит наложению на фигуре.
 * Без него у спутника может остаться ноль, хотя в бою он ещё на ногах. */
function reserveOf(scene: Scene, t: Token) {
  const hp = t.health;
  if (!hp) return;
  const { current } = shiftedHealth(marksOf(scene, t), [], t.id, hp);
  return { current, temp: hp.temp };
}

function setFigure(scene: Scene, t: Token, pool: Pool, base?: number) {
  const hp = t.health;
  if (!hp) return;
  const max = base ?? shiftedHealth(marksOf(scene, t), [], t.id, hp).max;
  const next = shiftedHealth([], marksOf(scene, t), t.id, { ...pool, max });
  if (hp.current === next.current && hp.temp === next.temp && hp.max === next.max) return;
  t.health = next;
  t.healthRevision = (t.healthRevision ?? 0) + 1;
}

/** Старые листы не посылали хиты спутника. Кличку и записи из закрытой копии не переносим.
 * Уже выставленная фигура важнее прежней копии. Сжатый файл ограничен при распаковке. */
export function restoreCompanions(campaign: Campaign, id: string, scene: Scene, _entering = false) {
  const binding = campaign.sheets?.[id];
  if (!binding) return;
  const hero = scene.tokens.find(t => t.id === id);
  if (!hero) return;
  const { profile, saved } = binding;
  if (!profile.companionHp && !profile.abilities.some(a => permanentCompanion(a.key ?? a.id.split('#')[0]!))) return;
  let old: Record<string, { hp?: unknown; temp?: unknown }> | undefined;
  if (!profile.companionHp && saved) {
    try {
      const data = JSON.parse(unpack(saved.character));
      if (data?.id === profile.characterId && data.v === 1) old = data.companions;
    } catch { /* Повреждённая копия не должна мешать вести бой. */ }
  }
  for (const rule of permanentCompanions) {
    const present = profile.companionHp?.[rule];
    const live = !present && [scene, ...campaign.scenes.filter(other => other !== scene && !other.prep)]
      .flatMap(place => place.tokens.filter(t => t.master?.id === id && t.master.rule === rule && !t.master.gone)
        .map(t => reserveOf(place, t)))[0];
    const prior = old?.[rule], hp = prior?.hp;
    const pool = present ?? (live || (valid(hp) && valid(prior?.temp ?? 0) ? { current: hp, temp: Number(prior?.temp ?? 0) } : undefined));
    if (!pool) continue;
    const body = limitOf(binding, rule);
    if (!body) continue;
    const current = Math.min(body, pool.current);
    setPool(binding, rule, { current, temp: current ? pool.temp : 0 });
  }
}

/** PHB RU, с. 186, 198. Долгий отдых лечит живых и заканчивает временные хиты. */
export function restCompanions(campaign: Campaign, hero: Token) {
  const binding = campaign.sheets?.[hero.id];
  if (!binding?.profile.companionHp) return;
  for (const rule of permanentCompanions) {
    const prior = binding.profile.companionHp[rule], body = prior && limitOf(binding, rule);
    if (prior && body) setPool(binding, rule, { current: prior.current ? body : 0, temp: 0 });
  }
}

/** Одно состояние на героя во всех местах. Меняют его только новая фигура,
 * изменение самой фигуры, отдых или закончившийся ремонт. */
export function syncCompanions(before: Campaign, draft: Campaign, source: Scene) {
  const was = before.scenes.find(s => s.id === source.id);
  for (const [id, binding] of Object.entries(draft.sheets ?? {})) {
    const prior = before.sheets?.[id], hero = source.tokens.find(t => t.id === id);
    if (!hero) continue;
    const rebuilt = prior?.build !== binding.build || prior?.n !== binding.n;
    const mates = source.tokens.filter(t => t.master?.id === id && !t.master.gone && permanentCompanion(t.master.rule));
    if (!binding.profile.companionHp && !mates.length && !prior?.profile.companionHp) continue;
    for (const rule of permanentCompanions) {
      const mate = mates.find(t => t.master!.rule === rule);
      const hp = mate && reserveOf(source, mate), last = hp && was?.tokens.find(t => t.id === mate!.id), old = last && reserveOf(was!, last);
      const changed = hp && (hp.current !== old?.current || hp.temp !== old?.temp);
      const body = rebuilt && limitOf(binding, rule);
      const base = body || undefined;
      const dead = !!mate && (!!mate.defeated || !!source.engine?.actors[mate.id]?.dead);
      // Живой зверь из листа приходит на поле со своими ранами. Павшего сменяет новый, с полными хитами: PHB RU, с. 93.
      const kept = mate && !last && prior?.profile.companionHp?.[rule];
      if (dead) setPool(binding, rule, { current: 0, temp: 0 });
      else if (kept && kept.current) setFigure(source, mate, kept, base);
      else if (changed) setPool(binding, rule, hp);

      const pool = binding.profile.companionHp?.[rule];
      if (!pool) continue;
      if (base !== undefined && pool.current > base) setPool(binding, rule, { ...pool, current: base });
      const next = binding.profile.companionHp![rule]!;
      const previous = prior?.profile.companionHp?.[rule];
      if (!rebuilt && next.current === previous?.current && next.temp === previous.temp) continue;
      for (const place of draft.scenes) for (const copy of place.tokens) {
        if (copy.master?.id !== id || copy.master.rule !== rule || copy.master.gone) continue;
        if (dead) copy.master.gone = true;
        else if (copy !== mate || !changed || rebuilt) setFigure(place, copy, next, base);
      }
    }
  }
}
