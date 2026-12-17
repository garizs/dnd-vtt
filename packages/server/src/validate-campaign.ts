import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { movementState } from '@vtt/shared/table/movement-speed.ts';
import { lighting } from '@vtt/shared/table/lighting.ts';
import { formulaLimit, parseFormula, rollCommand, rollDice, type Roll } from '@vtt/shared/table/dice.ts';
import { validateFog } from '@vtt/shared/table/fog.ts';
import { groupCollision, groupCommand, mobGroups } from '@vtt/shared/table/groups.ts';
import { healthLimit } from '@vtt/shared/table/health.ts';
import { editInitiative } from '@vtt/shared/table/initiative.ts';
import { initiativeResult } from '@vtt/shared/table/collection.ts';
import { maxWalls, onGrid, strictness, wall } from '@vtt/shared/table/terrain.ts';
import { reliefFits, reliefSchema, spansExcluded } from '@vtt/shared/table/relief.ts';
import { creature } from '@vtt/shared/table/bestiary.ts';
import { figure, fits, span } from '@vtt/shared/table/footprint.ts';
import { dossier, reveal } from '@vtt/shared/table/reveal.ts';
import { markChange } from '@vtt/shared/table/marks.ts';
import { heroProfile, profileId, sessionResult, transferId } from '@vtt/shared/table/profile.ts';
import { area, camera, cell, colors, defaultGrid, grid, inBounds, maxAxis, maxHeroes, type Token } from '@vtt/shared/table/protocol.ts';
import { buildTag } from '@vtt/shared/table/reconcile.ts';
import { configureSlots, slotLevels, slotLimit } from '@vtt/shared/table/slots.ts';
import { youtubeTrack } from '@vtt/shared/table/youtube.ts';
import { visibleIds, type Campaign, type Scene } from './locations.ts';
import { savedHero, validSavedHero } from './saved-hero.ts';

const id = z.uuid();
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const count = z.int().nonnegative();
const revision = count.lt(Number.MAX_SAFE_INTEGER);
const flag = z.boolean().optional();
const name = (limit: number) => z.string().min(1).max(limit).refine(s => s === s.trim());
const cells = maxAxis ** 2;
const music = youtubeTrack.strict().nullable();
const unique = (values: string[]) => new Set(values).size === values.length;

// Check sizes before descending into entries. A Zod record alone silently
// drops "__proto__", which must not pass as a valid id in an archive.
const list = <T extends z.ZodType>(item: T, limit: number) =>
  z.custom<z.input<T>[]>(v => Array.isArray(v) && v.length <= limit).pipe(z.array(item));
function record<T extends z.ZodType>(key: z.ZodType<string, string>, item: T, limit: number) {
  const schema = z.record(key, item);
  return z.custom<z.input<typeof schema>>(v => !!v && typeof v === 'object' && !Array.isArray(v)
    && !Object.hasOwn(v, '__proto__') && Object.keys(v).length <= limit).pipe(schema);
}

const points = count.max(healthLimit);
const health = z.strictObject({ current: points, max: points, temp: points })
  // A migrated 0/0 denotes an unknown maximum.
  .refine(h => h.current <= h.max && (h.max > 0 || !h.temp));
const slot = z.strictObject({
  level: count.min(1).max(slotLevels), max: count.min(1).max(slotLimit), current: count.max(slotLimit),
}).refine(s => s.current <= s.max);
const slots = z.strictObject({
  revision, levels: list(slot, slotLevels).refine(rows => rows.every((row, i) => !i || rows[i - 1]!.level < row.level)),
});
// A profile can grant at most one additional action per ability (256 cards).
const extraLimit = 256;
const actions = z.strictObject({
  action: z.enum(['used', 'dash', 'disengage']).nullable(), dashes: count.positive().max(1 + extraLimit).optional(),
  interaction: flag, ready: z.enum(['pending', 'released']).optional(),
  bonus: z.boolean(), reaction: z.boolean(), prone: z.boolean(), revision,
}).refine(a => !a.dashes || a.action === 'dash' || a.action === 'disengage')
  .refine(a => !a.ready || (!!a.action && (a.ready !== 'released' || a.reaction)));
const uses = count.positive().max(99);
const turnActs = z.strictObject({
  attacks: uses.optional(), attacking: flag, extraActions: count.max(extraLimit).optional(),
  pool: z.strictObject({ abilityId: profileId, left: uses, kind: z.literal('unarmed').optional() }).optional(),
  once: record(profileId, uses, extraLimit).optional(),
});
const token = z.strictObject({
  ...cell.shape, id, kind: z.enum(['hero', 'mob']), name: name(32), color: z.enum(colors), portrait: hash.nullable(),
  movement: movementState, fearSource: id.optional(), reach: count.max(999).optional(),
  health: health.optional(), healthRevision: revision.optional(), defeated: flag, hidden: flag,
  inspiration: flag, inspirationRevision: revision.optional(),
  reveal: reveal.optional(), revealRevision: revision.optional(), dossier: dossier.optional(),
  figure: figure.optional(), figureRevision: revision.optional(),
  stats: z.strictObject({ ac: count.max(999).nullable(), note: z.string().max(400), creature: creature.optional() }).optional(),
  group: groupCommand.shape.name.unwrap().optional(), slots: slots.optional(), actions: actions.optional(),
  raging: flag, turnActs: turnActs.optional(),
  turnSpells: list(z.strictObject({
    economy: z.enum(['action', 'bonus', 'reaction']), level: count.max(slotLevels),
  }), 3 + extraLimit).optional(),
});
const scene = z.strictObject({
  lighting: lighting.optional(), lightingRevision: revision.optional(),
  id, name: name(48), blank: z.boolean(), music, revision,
  asset: hash.optional(), map: hash.nullable(), grid: grid.strict().optional(), mapRevision: revision.optional(),
  camera: camera.optional(), cameraRevision: revision.optional(),
  terrain: z.strictObject({
    walls: list(wall, maxWalls), difficult: z.string().max(Math.ceil(cells / 4)).optional(), relief: reliefSchema.optional(),
  }).optional(),
  terrainRevision: revision.optional(),
  fog: z.string().max(Math.ceil(cells / 4)).optional(), fogRevision: revision.optional(),
  marks: list(markChange.shape.mark.unwrap(), cells).optional(), markRevision: revision.optional(),
  area: area.strict().extend({ origin: area.shape.origin.strict() }).optional(), areaRevision: revision.optional(),
  tokens: list(token, 2 * cells), turn: id.nullable(),
  initiativeCall: z.strictObject({ id, revision, entries: record(id, initiativeResult, cells) }).optional(),
  postponed: z.strictObject({ round: count.positive(), ids: list(id, cells) }).optional(),
  initiative: z.strictObject({
    round: count.positive(), order: list(id, cells), scores: record(id, z.int().min(-999).max(999), cells),
  }).nullable(),
});

const meta = {
  targetId: id.optional(),
  id, authorId: id.optional(), author: name(32), at: count.max(8_640_000_000_000_000),
  visibility: rollCommand.shape.visibility,
};
const [digital, physical] = rollCommand.shape.roll.options;
const roll = z.discriminatedUnion('kind', [
  physical.extend(meta),
  z.strictObject({
    ...meta, kind: digital.shape.kind, mode: digital.shape.mode, formula: z.string().max(2 * formulaLimit),
    total: z.int(), natural: count.optional(),
    groups: list(z.strictObject({
      sign: z.int(), values: list(count, 51), dropped: count.optional(),
    }), formulaLimit),
  }),
]);

// Only stable state is portable. No session keys, pendingMove, casts or operation receipts.
const snapshot = z.strictObject({
  edition: z.literal('2014'), name: name(80).regex(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u).optional(),
  rules: z.string().max(2000).optional(),
  open: z.boolean(), moderated: flag, curtain: flag, opportunities: flag, owners: z.strictObject({}).optional(),
  sessionResults: list(sessionResult, maxHeroes).optional(),
  retiredTransfers: z.array(transferId).optional(),
  strictness: strictness.optional(), alternating: flag,
  activeId: id, selectedId: id, soundtrack: music,
  presentation: z.strictObject({ image: hash, caption: z.string().max(80) }).optional(),
  sheets: record(id, z.strictObject({
    profile: heroProfile, revision, build: z.string().regex(/^[0-9a-f]{8}$/).optional(), closed: z.literal(true).optional(),
    saved: savedHero.optional(), continued: z.literal(true).optional(),
  }), maxHeroes).optional(),
  rolls: list(roll, 12 + 6 * (maxHeroes + 1)).optional(),
  // Parse one scene at a time. The archive limits bytes, not the number of locations.
  scenes: z.custom<unknown[]>(v => Array.isArray(v) && v.length > 0),
});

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

function sharedHero(t: Token) {
  const { id, name, color, portrait, reach, health, healthRevision, slots, defeated } = t;
  return { id, name, color, portrait, reach, health, healthRevision, slots, defeated,
    inspiration: t.inspiration, inspirationRevision: t.inspirationRevision,
    speed: t.movement!.speed, speeds: t.movement!.speeds };
}

function checkScene(s: Scene, campaign: Campaign, heroes: Map<string, Token>, mobs: Set<string>) {
  const board = s.grid ?? defaultGrid;
  if (s.lighting) {
    check(s.lighting.sources.every(source => inBounds(source.at, board)), 'Источник света вне поля.');
    check(Object.keys(s.lighting.darkvision).every(id => heroes.has(id)), 'Указано зрение неизвестного героя.');
  }
  const marks = s.marks ?? [];
  check(!!s.asset === !!s.grid && !(s.asset && s.map), 'Проверьте карту и её сетку.');
  check(s.fog === undefined || validateFog(s.fog, board), 'Туман не соответствует сетке.');
  if (s.terrain) {
    check(s.terrain.walls.every(w => onGrid(w.from, board) && onGrid(w.to, board)), 'Преграда вне карты.');
    check(s.terrain.difficult === undefined || validateFog(s.terrain.difficult, board), 'Проверьте трудную местность.');
    check(!s.terrain.relief || reliefFits(s.terrain.relief, board), 'Разметка рельефа выходит за пределы карты.');
  }
  check(!s.area || (s.area.origin.x <= board.cols && s.area.origin.y <= board.rows), 'Начало области вне карты.');
  check(marks.every(m => inBounds(m, board)) && unique(marks.map(m => m.x + ',' + m.y)), 'Проверьте клетки меток.');
  check(unique(s.tokens.map(t => t.id)), 'Повторяется идентификатор участника.');
  check(!groupCollision(s.tokens, new Set(), false) && !groupCollision(s.tokens, new Set(), true),
    'Несколько участников занимают одну клетку на одном слое.');
  check(unique([...mobGroups(s.tokens).keys()].map(k => k.normalize().toLowerCase())), 'Совпадают названия групп.');
  let party = 0;
  const sourceIds = new Set(s.tokens.map(t => t.id));
  for (const t of s.tokens) {
    check(!t.fearSource || (t.fearSource !== t.id && sourceIds.has(t.fearSource)), 'Неверный источник испуга.');
    check(fits(t, board), 'Участник вне карты.');
    check(!spansExcluded(s.terrain?.relief, t, span(t)), 'Участник за границей игрового поля.');
    if (t.kind === 'mob') {
      check(!mobs.has(t.id) && !heroes.has(t.id), 'Идентификатор моба уже занят.');
      mobs.add(t.id);
      check(!t.slots, 'У моба не может быть ячеек героя.');
      check(t.inspiration == null && t.inspirationRevision == null, 'У моба не может быть Вдохновения.');
    } else {
      party++;
      const original = heroes.get(t.id);
      check(!t.hidden && !t.stats && !t.group && !t.reveal && !t.dossier && t.revealRevision == null, 'У героя указаны поля моба.');
      check(original && isDeepStrictEqual(sharedHero(original), sharedHero(t)), 'Данные героя различаются в локациях.');
    }
    if (t.raging !== undefined || t.turnActs || t.turnSpells) {
      const profile = campaign.sheets?.[t.id]?.profile;
      check(profile, 'Для действий героя не найден лист.');
      check(!t.turnSpells || t.id === s.turn, 'Заклинания записаны вне хода героя.');
      const acts = t.turnActs;
      if (acts) {
        check(s.turn && (s.turn === t.id || !(acts.attacks || acts.extraActions || acts.pool)),
          'Действия записаны вне хода героя.');
        check(!!acts.attacking === !!acts.attacks && (acts.attacks ?? 0) <= profile.attacksPerAction,
          'Число атак расходится с листом героя.');
        const cards = profile.abilities;
        check(!acts.pool || cards.some(a => a.id === acts.pool!.abilityId), 'Не найдена способность героя.');
        check((acts.extraActions ?? 0) <= cards.filter(a => a.addsAction).length,
          'Дополнительных действий больше, чем даёт лист героя.');
        const keys = new Set(cards.map(a => a.key ?? a.id.replace(/#\d+$/, '')));
        check(Object.keys(acts.once ?? {}).every(key => keys.has(key)), 'Не найдена применённая способность героя.');
      }
    }
  }
  check(party === heroes.size, 'Состав группы различается в локациях.');
  check(!!s.turn === !!s.initiative, 'Ход и очередь не согласованы.');
  if (s.initiativeCall) {
    const entries = Object.entries(s.initiativeCall.entries);
    check(!s.initiative && unique(entries.map(([, row]) => row.id)), 'Неверный сбор инициативы.');
    const eligible = new Set(s.tokens.filter(t => !t.hidden && !t.defeated).map(t => t.id));
    for (const [id, row] of entries) {
      check(eligible.has(id), 'Инициатива недоступного участника.');
      const bonus = campaign.sheets?.[id]?.profile.initiative;
      check(row.kind !== 'digital' || bonus == null || row.bonus === bonus, 'Неверный бонус инициативы.');
    }
  }
  if (s.postponed) {
    const { round, ids } = s.postponed;
    const roster = new Set(s.initiative?.order);
    check(s.initiative?.round === round && ids.length && unique(ids) && ids.every(id => roster.has(id)), 'Неверная задержка хода.');
  }
  if (s.initiative) {
    const { order, scores, round } = s.initiative;
    check(s.tokens.some(t => t.id === s.turn && !t.hidden && !t.defeated), 'Неверный текущий участник.');
    check(editInitiative({ order: visibleIds(s), round, scores }, order, scores), 'Неверная очередь инициативы.');
  }
}

export function parseCampaign(value: unknown): Campaign {
  const data = parse(snapshot, value, 'игра');
  const scenes = data.scenes.map((s, i) => parse(scene, s, 'локация ' + (i + 1)));
  const campaign: Campaign = { ...data, scenes, owners: {} };
  const ids = scenes.map(s => s.id);
  check(unique(ids) && unique(scenes.map(s => s.name.toLowerCase())), 'Повторяется локация.');
  check(ids.includes(data.activeId) && ids.includes(data.selectedId), 'Не найдена активная или выбранная локация.');
  const heroes = new Map(scenes[0]!.tokens.filter(t => t.kind === 'hero').map(t => [t.id, t]));
  check(heroes.size <= maxHeroes, 'Слишком много героев.');
  const mobs = new Set<string>();
  for (const s of scenes) checkScene(s, campaign, heroes, mobs);
  const bindings = Object.entries(campaign.sheets ?? {});
  check(unique(bindings.map(([, b]) => b.profile.characterId)), 'Лист привязан к нескольким героям.');
  const receipts = campaign.sessionResults ?? [];
  const retired = campaign.retiredTransfers ?? [];
  check(unique(receipts.map(r => r.characterId)) && unique([...retired, ...receipts.map(r => r.transferId)]),
    'Повторяется итог сессии.');
  const transfers = bindings.flatMap(([, b]) => b.profile.transferId ? [b.profile.transferId] : []);
  check(unique([...retired, ...transfers]), 'Файл героя уже использован.');
  for (const [id, binding] of bindings) {
    check(validSavedHero(binding), 'Повреждена игровая копия героя.');
    check(!binding.continued || (!!binding.saved && receipts.some(r => r.transferId === binding.profile.transferId)),
      'Нет исходного итога для продолжения встречи.');
    check(!binding.closed || (!!binding.profile.inventory && !binding.profile.transferId), 'Некорректное завершение сессии.');
    check(!receipts.some(r => r.transferId === binding.profile.transferId && r.characterId !== binding.profile.characterId),
      'Итог сессии принадлежит другому герою.');
    const hero = heroes.get(id);
    check(hero?.health?.max && hero.slots, 'Лист должен ссылаться на героя с заданными хитами и ячейками.');
    // The token owns live HP and expenditure. Only ordinary slot capacities
    // stay tied to the profile until the next build update.
    const levels = hero.slots.levels;
    check(isDeepStrictEqual(levels, configureSlots(levels, binding.profile.slots.max)),
      'Максимумы ячеек расходятся с листом героя.');
    if (binding.build !== undefined) binding.build = buildTag(binding.profile);
  }
  checkRolls(campaign.rolls ?? []);
  return campaign;
}
