// У старой фигуры может быть полная запись, только строки ударов либо запись
// книги с поправками. Рецепт хранится в библиотеке отдельно от живого существа.
import { isDeepStrictEqual } from 'node:util';
import type { Book, Template } from '@garizs/dnd-core/engine/book';
import { customId, customTemplate, sameRules, type Kin } from '@garizs/dnd-core/engine/custom';
import { creatures } from '@garizs/dnd-core/data/creatures';
import { monster } from '@garizs/dnd-core/engine/library';
import type { Creature } from '@garizs/dnd-core/mechanic';
import type { Actor } from '@garizs/dnd-core/engine/world';
import { buildMob, recipeOf, recipeOfOld } from '@garizs/dnd-core/mob';
import type { Token } from '@vtt/shared/table/protocol.ts';
import { editedPlain } from './mob-record.ts';
import { monsterDetails } from './srd/catalog.ts';

function record(t: Token) {
  if (t.kind !== 'mob') return;
  if (t.record) return t.record;
  const plain = t.stats?.creature;
  if (!plain) return;
  const from = plain.srd && monsterDetails(plain.srd);
  const hp = t.health?.max ?? null, ac = t.stats?.ac ?? null, speed = t.movement?.speed ?? 0;
  const face = { id: t.id, name: t.name };
  if (from) {
    // Поправки к хитам и КД забирает сама фигура. Не заменяем из-за них
    // действия из обновлённого бестиария плоскими строками прежней книги.
    if (isDeepStrictEqual(plain.attacks, from.mob.creature?.attacks)) return;
    const recipe = editedPlain(recipeOf(from.record), { ac, hp, speed, creature: plain });
    return buildMob(recipe, face);
  }
  const recipe = recipeOfOld({ ...plain, type: undefined, ac, hp, speed });
  return buildMob(editedPlain(recipe, { ac, hp, speed, creature: plain }), face);
}

/** Связи с книгой копия не хранит. Узнаём исходное существо по его действиям: у них остались ключ и страница. */
const acts = new Map<string, string[]>();
for (const c of Object.values(creatures)) for (const a of [...c.acts, ...c.traits ?? []]) {
  const row = 'source' in a ? a.id + '/' + a.source.page : 'trait/' + a.id;
  acts.set(row, [...acts.get(row) ?? [], c.id]);
}
const printed = new Map<string, Creature>(), found = new Map<string, string | undefined>();
const built = (id: string) => {
  let c = printed.get(id);
  if (!c) printed.set(id, c = buildMob(recipeOf(creatures[id]!), { id, name: creatures[id]!.name }));
  return c;
};
function kinOf(base: Book, c: Creature): Kin | undefined {
  const mark = JSON.stringify([c.acts, c.traits?.map(t => t.id)]);
  if (!found.has(mark)) {
    const score = new Map<string, number>();
    for (const a of c.acts) for (const id of a.source.homebrew ? [] : acts.get(a.id + '/' + a.source.page) ?? [])
      score.set(id, (score.get(id) ?? 0) + (sameRules(a, built(id).acts.find(b => b.id === a.id)) ? 3 : 1));
    for (const t of c.traits ?? []) for (const id of acts.get('trait/' + t.id) ?? []) if (score.has(id)) score.set(id, score.get(id)! + 1);
    let best: string | undefined;
    for (const [id, n] of score) if (best === undefined || n > score.get(best)!) best = id;
    if (found.size > 500) found.clear();
    found.set(mark, best);
  }
  const id = found.get(mark), template = id && base.creatures.get('creature:' + id);
  return template ? { template, record: built(id) } : undefined;
}

const ready = new Map<string, { base: Book; template: Template }>();
const shelf: { base: Book; templates: Template[]; book: Book }[] = [];
const key = (t: Token) => 'creature:' + customId(t.id);
export function customBook(base: Book, tokens: readonly Token[]): Book {
  const templates = tokens.flatMap(t => {
    const c = record(t);
    if (!c) return [];
    const mark = t.id + JSON.stringify(c);
    let made = ready.get(mark);
    if (!made || made.base !== base) {
      if (ready.size > 1000) ready.clear();
      ready.set(mark, made = { base, template: customTemplate(base, t.id, c, kinOf(base, c)) });
    }
    return [made.template];
  });
  if (!templates.length) return base;
  // Стол спрашивает книгу на каждом шаге, а свои мобы между шагами те же.
  const same = shelf.find(s => s.base === base && s.templates.length === templates.length && s.templates.every((t, i) => t === templates[i]));
  if (same) return same.book;
  const book = base.extend(templates);
  shelf.unshift({ base, templates, book });
  shelf.length = Math.min(shelf.length, 12);
  return book;
}
export function customActor(book: Book, t: Token, side: string): Actor | undefined {
  const template = book.creatures.get(key(t));
  if (!template) return;
  const u = monster(template, t.id, side, { x:t.x, y:t.y });
  const plain = t.stats?.creature;
  u.initiative = t.record?.initiative ?? plain?.initiative ?? u.initiative;
  if (plain) {
    u.size = plain.size;
    u.senses = { ...u.senses, darkvision: plain.darkvision };
    u.speed = { ...plain.speeds, ...(u.speed.hover && plain.speeds.fly && { hover: plain.speeds.fly }), walk: t.movement?.speed ?? u.speed.walk };
  }
  return u;
}
