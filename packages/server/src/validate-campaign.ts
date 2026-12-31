import { heroActor } from '@garizs/dnd-core/engine/hero';
import { battleBook } from './battle-world.ts';
import { needsSource } from '@garizs/dnd-core/data/states';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { parseFormula, rollDice, type Roll } from '@vtt/shared/table/dice.ts';
import { validateFog } from '@vtt/shared/table/fog.ts';
import { mobGroups } from '@vtt/shared/table/groups.ts';
import { editInitiative } from '@vtt/shared/table/initiative.ts';
import { onGrid } from '@vtt/shared/table/terrain.ts';
import { reliefFits, spansExcluded } from '@vtt/shared/table/relief.ts';
import { fits, span } from '@vtt/shared/table/footprint.ts';
import { everHeroes } from '@vtt/shared/table/profile.ts';
import { defaultGrid, inBounds, type Token } from '@vtt/shared/table/protocol.ts';
import { buildTag } from '@vtt/shared/table/reconcile.ts';
import { configureSlots } from '@vtt/shared/table/slots.ts';
import { expected, offstage } from './entry.ts';
import { campaignFields, foreignKeys, partyKeys, sceneFields, shape } from './fields.ts';
import { rosterIds, type Campaign, type Scene } from './locations.ts';
import { validSavedHero } from './saved-hero.ts';

const unique = (values: string[]) => new Set(values).size === values.length;

// Only stable state is portable. No session keys, pendingMove, casts or operation receipts.
const scene = z.strictObject(shape(sceneFields));
const snapshot = z.strictObject({ ...shape(campaignFields), owners: z.strictObject({}).optional() });
/** What a save may still hold from the time when a fight ended with a reward. Nothing reads it any more. */
const retired = new Set(['spoils']);
const current = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value)
  ? Object.fromEntries(Object.entries(value).filter(([key]) => !retired.has(key))) : value;

function check(valid: unknown, reason: string): asserts valid {
  if (!valid) throw Error('Некорректная кампания. ' + reason);
}

function parse<T extends z.ZodType>(schema: T, value: unknown, label: string): z.output<T> {
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0]!;
    const field = [label, ...issue.path].join('.');
    throw Error('Некорректная кампания. ' + (issue.code === 'unrecognized_keys'
      ? 'Лишние поля в ' : 'Проверьте поле ') + field + '.');
  }
  return result.data;
}

function checkRolls(rolls: Roll[]) {
  check(unique(rolls.map(r => r.id)), 'Повторяется идентификатор броска.');
  const buckets = new Map<string, number>();
  for (const r of rolls) {
    // Historical rolls outlive a removed or renamed hero.
    const key = r.visibility === 'public' ? 'public' : r.authorId ?? 'gm';
    const n = (buckets.get(key) ?? 0) + 1;
    check(n <= (key === 'public' ? 12 : 6), 'Превышен размер журнала бросков.');
    buckets.set(key, n);
    if (r.kind === 'physical') continue;

    // A stored formula can be longer than the input: d6 becomes 1d6.
    const formula = r.formula.replace(/(^|[+-])1d/g, '$1d');
    const parsed = parseFormula(formula, r.mode);
    check(parsed && parsed.formula === r.formula, 'Неизвестная формула броска.');
    const faces = r.groups.flatMap((group, i) => parsed.terms[i]?.sides ? group.values : []);
    let index = 0;
    const replay = rollDice({ ...r, formula }, sides => {
      const face = faces[index++];
      check(face && face <= sides, 'Недопустимое значение на кости.');
      return face;
    })!;
    check(replay.natural === r.natural && replay.total === r.total && replay.groups.length === r.groups.length
      && replay.groups.every((g, i) => g.sign === r.groups[i]!.sign && g.dropped === r.groups[i]!.dropped
        && isDeepStrictEqual(g.values, r.groups[i]!.values)), 'Результат броска не совпадает с костями.');
  }
}

const sharedHero = (t: Token) => [t.id, partyKeys.map(key => t[key]), t.movement!.speed, t.movement!.speeds];

function checkScene(s: Scene, campaign: Campaign, heroes: Map<string, Token>, mobs: Set<string>, known: { ids: Set<string>; holds: Set<string> }) {
  const board = s.grid ?? defaultGrid;
  if (s.lighting) {
    check(s.lighting.sources.every(source => inBounds(source.at, board)), 'Источник света вне поля.');
    check(Object.keys(s.lighting.darkvision).every(id => heroes.has(id)), 'Указано зрение неизвестного героя.');
  }
  const marks = s.marks ?? [];
  check(!!s.asset === !!s.grid && !(s.asset && s.map), 'Проверьте карту и её сетку.');
  check(s.fog === undefined || validateFog(s.fog, board), 'Туман не соответствует сетке.');
  check(s.entry === undefined || validateFog(s.entry, board), 'Зона входа не соответствует сетке.');
  check(s.cover === undefined || validateFog(s.cover, board), 'Укрытия не соответствуют сетке.');
  if (s.terrain) {
    check(s.terrain.walls.every(w => onGrid(w.from, board) && onGrid(w.to, board)), 'Преграда вне карты.');
    check(s.terrain.difficult === undefined || validateFog(s.terrain.difficult, board), 'Проверьте трудную местность.');
    check(!s.terrain.relief || reliefFits(s.terrain.relief, board), 'Разметка рельефа выходит за пределы карты.');
  }
  check(!s.area || (s.area.origin.x <= board.cols && s.area.origin.y <= board.rows), 'Начало области вне карты.');
  check(marks.every(m => inBounds(m, board)) && unique(marks.map(m => m.x + ',' + m.y)), 'Проверьте клетки меток.');
  check((s.field ?? []).every(one => !one.concentration || known.holds.has(one.concentration)), 'Место держится на концентрации, которой нет.');
  check(unique(s.tokens.map(t => t.id)), 'Повторяется идентификатор участника.');
  // Two in one cell are no fault: a question or a fall stops a figure in the space of another, and the game goes on from there.
  check(unique([...mobGroups(s.tokens).keys()].map(k => k.normalize().toLowerCase())), 'Совпадают названия групп.');
  let party = 0;
  const waves = s.waves ?? [], reserve = waves.flatMap(w => w.tokens);
  check(unique([...s.tokens, ...reserve].flatMap(t => t.effects?.map(e => e.uid) ?? [])), 'Повторяется идентификатор эффекта.');
  function checkToken(t: Token) {
    for (const e of t.effects ?? []) {
      check(e.on === t.id, 'Эффект записан не на том участнике.');
      // A hero can still fear a creature of another scene. Nobody fears a creature that is gone.
      check(!e.from || !e.conditions.some(needsSource) || (e.from !== t.id && known.ids.has(e.from)), 'Неверный источник испуга.');
      check(!e.concentration || known.holds.has(e.concentration), 'Эффект держится на концентрации, которой нет.');
    }
    check(t.away || fits(t, board), 'Участник вне карты.');
    const foreign = foreignKeys(t);
    check(!foreign.length, (t.kind === 'mob' ? 'У моба указаны поля героя: ' : 'У героя указаны поля моба: ') + foreign.join(', ') + '.');
    if (t.kind !== 'mob') return;
    check(!mobs.has(t.id) && !heroes.has(t.id), 'Идентификатор моба уже занят.');
    mobs.add(t.id);
  }
  check(unique(waves.map(w => w.id)), 'Повторяется волна.');
  for (const t of reserve) {
    check(t.kind === 'mob', 'В волне может быть только моб.');
    checkToken(t);
  }
  for (const t of s.tokens) {
    checkToken(t);
    check(!expected(campaign, t) || offstage(s), 'Герой не на карте, хотя сцена уже показана.');
    check(t.away || !spansExcluded(s.terrain?.relief, t, span(t)), 'Участник за границей игрового поля.');
    if (t.kind === 'hero') {
      party++;
      const original = heroes.get(t.id);

      check(original && isDeepStrictEqual(sharedHero(original), sharedHero(t)), 'Данные героя различаются в локациях.');
    }
    check(t.raging === undefined || campaign.sheets?.[t.id]?.profile, 'Для действий героя не найден лист.');
  }
  check(party === heroes.size, 'Состав группы различается в локациях.');
  check(!!s.turn === !!s.initiative, 'Ход и очередь не согласованы.');
  if (s.initiativeCall) {
    const entries = Object.entries(s.initiativeCall.entries);
    check(!s.initiative && unique(entries.map(([, row]) => row.id)), 'Неверный сбор инициативы.');
    const eligible = new Set(s.tokens.filter(t => !t.defeated).map(t => t.id));
    // The bonus of a roll is not compared with the sheet: it may have changed since.
    check(entries.every(([id]) => eligible.has(id)), 'Инициатива недоступного участника.');
  }
  if (s.initiative) {
    const { order, scores, round } = s.initiative;
    const queued = new Set(order);
    check(s.tokens.some(t => t.id === s.turn && queued.has(t.id) && !t.defeated), 'Неверный текущий участник.');
    // Earlier versions kept the hidden out of the queue. They join it when the campaign opens.
    const absent = new Set(s.tokens.filter(t => t.hidden && !queued.has(t.id)).map(t => t.id));
    const roster = rosterIds(s).filter(id => !absent.has(id));
    check(editInitiative({ order: roster, round, scores }, order, scores), 'Неверная очередь инициативы.');
  }
}

export function parseCampaign(value: unknown): Campaign {
  const data = parse(snapshot, current(value), 'игра');
  const scenes = data.scenes.map((s, i) => parse(scene, s, 'локация ' + (i + 1)));
  const campaign: Campaign = { ...data, scenes, owners: {} };
  const ids = scenes.map(s => s.id);
  // A started copy keeps the name of its draft.
  check(unique(ids) && unique(scenes.filter(s => !s.template).map(s => s.name.toLowerCase())), 'Повторяется локация.');
  check(ids.includes(data.activeId) && ids.includes(data.selectedId), 'Не найдена активная или выбранная локация.');
  const heroes = new Map(scenes[0]!.tokens.filter(t => t.kind === 'hero').map(t => [t.id, t]));
  check(heroes.size <= everHeroes, 'Слишком много героев.');
  const { aside = [] } = campaign;
  check(unique(aside) && aside.every(id => heroes.has(id)), 'Не с нами записан не герой.');
  const mobs = new Set<string>(), figures = scenes.flatMap(s => s.tokens);
  const known = { ids: new Set(figures.map(t => t.id)),
    holds: new Set(figures.flatMap(t => t.effects?.filter(e => e.uid === e.concentration).map(e => e.uid) ?? [])) };
  for (const s of scenes) checkScene(s, campaign, heroes, mobs, known);
  const bindings = Object.entries(campaign.sheets ?? {});
  check(unique(bindings.map(([, b]) => b.profile.characterId)), 'Лист привязан к нескольким героям.');
  const receipts = campaign.sessionResults ?? [];
  const retired = campaign.retiredTransfers ?? [];
  check(unique(receipts.map(r => r.characterId)) && unique([...retired, ...receipts.map(r => r.transferId)]),
    'Повторяется итог прежней игры.');
  for (const [id, binding] of bindings) {
    check(validSavedHero(binding), 'Повреждена игровая копия героя.');
    const hero = heroes.get(id);
    check(hero?.health?.max && hero.slots, 'Лист должен ссылаться на героя с заданными хитами и ячейками.');
    // The token owns live HP and expenditure. Only ordinary slot capacities
    // stay tied to the profile until the next build update.
    const levels = hero.slots.levels;
    check(isDeepStrictEqual(levels, configureSlots(levels, binding.profile.slots.max)),
      'Максимумы ячеек расходятся с листом героя.');
    // У ранней версии листа единственным источником классовых умений был список карточек.
    if (!binding.saved) {
      const linked = new Set(heroActor(battleBook, id, binding.profile).known);
      for (const { engine } of campaign.scenes) {
        const actor = engine?.actors[id];
        if (!actor || engine?.active.some(a => a.kind === 'form' && a.bearer === id)) continue;
        for (const key of actor.known) {
          const entry = battleBook.of('skill', key);
          if (entry && 'from' in entry && ('cls' in entry.from || 'sub' in entry.from))
            check(linked.has(key), 'На листе нет указанного умения класса.');
        }
      }
    }
    if (binding.build !== undefined) binding.build = buildTag(binding.profile);
  }
  checkRolls(campaign.rolls ?? []);
  return campaign;
}
