import { unbinds } from '@garizs/dnd-core/items';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import type { ActiveEffect } from '@garizs/dnd-core/mechanic';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { CombatEvent, CombatRoll } from '@vtt/shared/table/combat-result.ts';
import type { Roll } from '@vtt/shared/table/dice.ts';
import type { LogEntry, LogFace } from '@vtt/shared/table/game-log.ts';
import type { Command, View } from '@vtt/shared/table/protocol.ts';
import { unnumbered } from '@vtt/shared/table/scenes.ts';
import { costOf, same, type Patch } from './changes.ts';
import { commands, entryOf, type Cause } from './commands.ts';
import { assetsOf, described, type Asset } from './fields.ts';
import { currentScene, type Campaign, type Scene } from './locations.ts';
import { factsOf } from './log-facts.ts';
import { numberMobs } from './mob-names.ts';
import { artOf } from './srd/art.ts';
import { prepUndo } from './prep.ts';
import { returnTexts, type TextsChange } from './hero-store.ts';
import { compare, revertChanges, type Change, type Reverted } from './revert.ts';

/** The GM sees the last entries at once and asks for older ones. */
const shown = 20;
const page = 100;
/** About ten evenings. An older entry leaves together with the way to undo it. */
export const maxEntries = 5000;

const ended = 'Начала и конца у игры больше нет.';
/** What an earlier version has written down and the table does not do any more. The rows stay as they are,
 * the GM reads today's words. By the text of the cause: the entries outlive their commands. */
const former: Record<string, Pick<LogEntry, 'title' | 'label' | 'locked'>> = {
  startSession: { title: 'Начало игры', label: 'начало игры', locked: ended },
  finishSession: { title: 'Завершение игры', label: 'завершение игры', locked: ended },
};

type Item = NonNullable<HeroProfile['inventory']>[number];
/** Только действительные выдачи и расходы. Правка уже существующей метки здесь ничего не меняет. */
function permissions(changes: Change[]) {
  return changes.flatMap(c => {
    if (c.of !== 'token' || c.field !== 'effects' || c.patch.k !== 'p') return [];
    return Object.values(c.patch.in).flatMap(row => {
      if (row.k !== 'v' || row.from && row.to) return [];
      const effect = (row.from ?? row.to) as ActiveEffect | undefined;
      return effect?.unbind ? [{ effect, added: !row.from }] : [];
    });
  });
}

/** Ответ владельца и его отмена меняют настройку вместе с разрешением. Поздняя экипировка
 * остаётся, чужая копия не подставляется. Проверяем также итог, если журнал оставил более новый лист. */
function returningChoice(current: Campaign, changes: Change[]) {
  const marks = permissions(changes), checks: ((draft: Campaign) => boolean)[] = [];
  for (const c of changes) {
    if (c.of !== 'sheet' || c.field !== 'inventory' || c.patch.k !== 'p' || !c.id) continue;
    const id = c.id;
    for (const row of Object.values(c.patch.in)) {
      if (row.k !== 'v' || !row.from || !row.to) continue;
      const from = row.from as Item, to = row.to as Item;
      if (from.attuned === to.attuned) continue;
      const bound = from.attuned ? from : to;
      const answer = marks.find(m => m.added === to.attuned && unbinds([m.effect], id, bound));
      if (!answer) continue;
      const uid = answer.effect.uid, paired = marks.filter(m => m.effect.uid === uid);
      const token = (game: Campaign) => currentScene(game).tokens.find(t => t.id === id);
      const allowed = (game: Campaign) => token(game)?.effects?.find(e => e.uid === uid);
      const copy = (game: Campaign) => game.sheets?.[id]?.profile.inventory?.find(i => i.uid === bound.uid);
      const item = copy(current), mark = allowed(current);
      if (!item || item.magicId !== to.magicId || item.baseId !== to.baseId || item.attuned !== to.attuned
        || (paired[0]!.added ? !mark || !unbinds([mark], id, bound) : !!mark)) return;
      if (same({ ...from, attuned: to.attuned }, to)) {
        row.to = item;
        row.from = { ...item, attuned: from.attuned };
      }
      checks.push(draft => same(copy(draft), row.from) && !!allowed(draft) === !paired.at(-1)!.added);
    }
  }
  return (draft: Campaign) => checks.every(check => check(draft));
}

type Paid = 'move' | 'act';
/** What stays in memory of an entry. Its changes are read when it is undone. */
type Head = LogEntry & {
  /** Creatures and locations it has changed, not counting what they paid. */
  touched: string[];
  /** Whether the acting creature paid, by walking only or by more than that. */
  paid?: Paid;
  /** Others who paid within the same act: a reaction and a slot for the Shield. */
  payers?: Record<string, Paid>;
  healthTarget?: string;
  /** The blow whose question this entry has answered. It goes back together with the blow. */
  follows?: string;
  /** Связь выдачи с ответом в листе. В журнале только номера наложений, без данных описи. */
  grants?: string[];
  redeemed?: true;
  /** The first blow of what the entry it follows has put on the map, or what the change of the turn has set off. It was one press, so either of the two takes back both. */
  joined?: true;
  /** The heroes with a new sheet, and those of them who have reached a new level. */
  rebuilt?: string[];
  grown?: string[];
  /** A return: questions of the save → their new numbers. Never leaves the server. */
  renamed?: Record<string, string>;
};
/** A row of the journal as it lies in the database. */
export type LogRow = { id: number; event: string; changes: string };
/** older: entries that lead to a save and are not in this database any more. They come back under their own numbers. */
export type Draft = { head: Omit<Head, 'n'>; changes: Change[]; older?: LogRow[] };
type Undone = Draft & { draft: Campaign };
type Event = {
  cause: Cause; cmd?: Command;
  /** Whose act a link is. A command tells it by itself. */
  actor?: string;
  by: string; scene: string; outcome?: CombatEvent; roll?: Roll;
  /** The dice of a death save. */
  death?: CombatRoll;
  /** What the rules have refused or done by themselves. Only for the GM. */
  notes?: string[];
  /** What has changed outside of the campaign. */
  aside?: TextsChange[] };

const renumbered = (patch: Patch) => patch.k === 'v' && typeof patch.from === 'string' && typeof patch.to === 'string' && unnumbered(patch.from) === unnumbered(patch.to);

function touch(changes: Change[], pays = false) {
  const touched = new Set<string>();
  const payers: Record<string, Paid> = {}, rebuilt: string[] = [], grown: string[] = [];
  for (const change of changes) {
    if (change.of === 'creature') { touched.add(change.id); touched.add(change.scene); continue; }
    if (change.of === 'location' || change.of === 'seat' || change.of === 'copy' || change.of === 'grow' || change.of === 'texts') { touched.add(change.id); continue; }
    if (change.of === 'hero') {
      touched.add(change.id);
      rebuilt.push(change.id);
      if (change.up) grown.push(change.id);
      continue;
    }
    if (change.of !== 'scene' && change.of !== 'token' && change.of !== 'sheet') continue;
    const undo = described[change.of][change.field]?.undo;
    // The table numbers namesakes by itself, and that keeps nobody from taking the figure back.
    if (change.of === 'token' && change.field === 'name' && renumbered(change.patch as Patch)) continue;
    const { cost, other } = undo ? costOf(undo, change.patch as Patch) : { cost: undefined, other: true };
    if (pays && cost && change.id && payers[change.id] !== 'act') payers[change.id] = cost;
    if (!other) continue;
    if (change.id) touched.add(change.id);
    if (change.scene) touched.add(change.scene);
  }
  return { touched: [...touched], payers, rebuilt: rebuilt.length ? rebuilt : undefined, grown: grown.length ? grown : undefined };
}

const ofRow = ({ id, event }: Pick<LogRow, 'id' | 'event'>): Head => ({ ...JSON.parse(event) as Draft['head'], n: id });
/** Whether the database has this picture or this map. */
export function assetsIn(db: DatabaseSync): (asset: Pick<Asset, 'id' | 'kind'>) => boolean {
  const image = db.prepare('SELECT 1 FROM images WHERE hash=?'), map = db.prepare('SELECT 1 FROM map_sources WHERE id=?');
  return ({ id, kind }) => !!(kind === 'map' ? map : image).get(id);
}

/** The journal of one campaign, in its own table beside the snapshots. An entry
 * is written in the same transaction as the state it describes and never
 * rewritten: undoing adds an entry that names the one it has undone. */
export class GameLog {
  readonly #db: DatabaseSync;
  readonly #heads: Head[];
  /** The entries of the present game. A return to a save leaves the others behind, and they only can be read. */
  #present: Head[] = [];
  #undone = new Set<string>();

  constructor(db: DatabaseSync) {
    this.#db = db;
    this.#heads = db.prepare('SELECT id, event FROM log ORDER BY id').all()
      .map(row => ofRow({ id: Number(row.id), event: String(row.event) }));
    this.#count();
  }

  /** The present game goes from the last return on, then back from the place it has led to, and so on. */
  #line(): [from: number, to: number][] {
    const line: [number, number][] = [];
    for (let to = Infinity;;) {
      const turn = this.#heads.findLast(h => h.back !== undefined && h.n <= to);
      line.push([turn?.n ?? 0, to]);
      if (!turn) return line;
      to = turn.back!;
    }
  }
  // An undone undo gives its entry back.
  #count() {
    const line = this.#line();
    this.#present = this.#heads.filter(({ n }) => line.some(([from, to]) => from <= n && n <= to));
    this.#undone = new Set();
    for (const { id, undoes } of this.#present.toReversed()) if (undoes && !this.#undone.has(id)) this.#undone.add(undoes);
    for (const { id, follows } of this.#present) if (follows && this.#undone.has(follows)) this.#undone.add(id);
  }
  #active(from = 0) {
    return this.#present.filter(h => h.n > from && !h.undoes && !this.#undone.has(h.id));
  }

  compose(before: Campaign, after: Campaign, { cause: step, cmd, actor: whose, by, scene: main, outcome, roll, death, notes, aside = [] }: Event): Draft | undefined {
    const cause = step;
    const entry = cmd ? commands[cmd.type].entry : entryOf(cause);
    if (!entry) return;
    const told = cmd ? entry.told?.(cmd, before, after) : undefined;
    const locked = typeof entry.locked === 'function' ? cmd && entry.locked(cmd) : entry.locked;
    const changes = [...locked ? [] : compare(before, after, main), ...aside];
    // A level taken has used up the leave of the GM, and its undo takes back both. A file has only met it on the way.
    if (cmd?.type === 'hero') for (const change of changes.filter(c => c.of === 'hero')) {
      if (!change.up) continue;
      change.leave = true;
      const at = changes.findIndex(c => c.of === 'grow' && c.id === change.id);
      if (at >= 0) changes.splice(at, 1);
    }
    if (!changes.length && !outcome && !locked && !notes?.length) return;
    const old = before.scenes.find(s => s.id === main), scene = after.scenes.find(s => s.id === main) ?? old;
    const actor = entry.whole ? undefined
      : outcome?.actor ?? whose ?? (cmd && 'id' in cmd && typeof cmd.id === 'string' ? cmd.id : roll?.authorId ?? (by === 'gm' ? undefined : by));
    const creature = actor && (scene?.tokens.find(t => t.id === actor) ?? old?.tokens.find(t => t.id === actor));
    // The GM acts here, not the creature it happens to. Only its name helps to find the entry.
    const single = cmd?.type === 'effect' && cmd.change.kind === 'add' && cmd.change.targets.length === 1 ? cmd.change.targets[0] : undefined;
    const { touched, payers, rebuilt, grown } = touch(changes, entry.pays);
    // Выбор можно отменить отдельно. При отмене самого наложения он возвращается раньше него.
    const marks = permissions(changes);
    const grants = marks.flatMap(m => m.added ? [m.effect.uid] : []);
    const redeemed = cause === 'inventory' || cause === 'hero' ? marks.find(m => !m.added)?.effect.uid : undefined;
    const issued = redeemed && this.#present.findLast(h => h.grants?.includes(redeemed) && !this.#undone.has(h.id))?.id;
    const about = new Set([creature ? creature.id : single, ...outcome?.results.map(row => row.id) ?? []]), now = scene === old ? [] : scene?.tokens ?? [];
    const faces = [...now, ...old?.tokens.filter(t => !now.some(one => one.id === t.id)) ?? []].filter(t => t.master && about.has(t.id))
      .map((t): LogFace => ({ id: t.id, name: t.name, color: t.color, art: artOf(t), figure: t.figure }));
    const { [creature ? creature.id : '']: paid, ...others } = payers;
    return { changes, head: {
      id: outcome?.id ?? randomUUID(), at: Date.now(), kind: cmd && entry.fights?.(cmd, before, after) ? 'fight' : entry.kind, cause, title: told ?? entry.title,
      label: outcome ? 'результат боя' : told ? told[0]!.toLowerCase() + told.slice(1) : entry.label!, by, actor: creature ? creature.id : undefined,
      name: creature ? creature.name : scene?.tokens.find(t => t.id === single)?.name, scene: main,
      round: old?.initiative?.round ?? scene?.initiative?.round,
      notes: notes?.length ? notes : undefined,
      payers: Object.keys(others).length ? others : undefined,
      locked: locked ?? (changes.length ? undefined : 'Отменять нечего.'), outcome, roll, ...(faces.length && { faces }), touched, paid, rebuilt, grown,
      ...(cmd?.type === 'health' && { healthTarget: cmd.id }),
      ...(grants.length && { grants }), ...(redeemed && { redeemed: true as const }),
      follows: issued, ...factsOf(cmd, main, before, after, outcome, death),
    } };
  }


  /** PHB RU, с. 67. У зверя свои хиты. Здесь меняется только прочитанная копия записи.
   * При отмене превращения снимаем тот же облик и раненым. При отмене ранения
   * не воскрешаем снятый отменой облик. Поздний урон своему телу остаётся. */
  #restoring(current: Campaign, target: Head) {
    const changes = this.#changes(target);
    if (!changes) return;
    const cancelled = (id: string, uid: string) => this.#present.some(h =>
      h.n < target.n && h.id !== target.undoes && this.#undone.has(h.id) && h.touched.includes(id)
      && this.#changes(h)?.some(c => {
        if (c.of !== 'token' || c.id !== id || c.field !== 'effects' || c.patch.k !== 'p') return false;
        const add = c.patch.in[uid];
        return add?.k === 'v' && add.from === undefined && add.to !== undefined;
      }));
    for (const c of changes) {
      if (c.of !== 'token' || !c.id || c.field !== 'effects' || c.patch.k !== 'p') continue;
      for (const [uid, row] of Object.entries(c.patch.in)) {
        if (row.k !== 'v') continue;
        const form = (row.from ?? row.to) as ActiveEffect | undefined;
        if (!form?.form) continue;
        const scene = current.scenes.find(s => s.id === c.scene) ?? currentScene(current);
        const active = scene.tokens.find(t => t.id === c.id)?.effects?.find(e => e.form);
        if (row.from === undefined && active?.uid === uid) row.to = active;
        if (row.to === undefined && (active && active.uid !== uid || cancelled(c.id, uid))) delete c.patch.in[uid];
      }
    }
    return changes;
  }

  /** События снятой записи и того, что сработало вместе с ней. Возврат отменённого их не повторяет. */
  shownBy(id: string): CombatEvent[] {
    return this.#present.filter(h => !h.undoes && this.#undone.has(h.id) && (h.id === id || h.joined && h.follows === id))
      .flatMap(h => h.outcome ? [{ ...h.outcome, undone: true }] : []);
  }

  /** Take back one entry, however old, keeping everything done after it.
   * renewed: the same state with the figures that have to follow their mobs again, see mob-shelf.ts. */
  undo(current: Campaign, id: string, main: string, renewed?: (draft: Campaign) => Campaign | undefined): Undone | { kept: string[] } | 'stale' | 'full' | 'picture' {
    const target = this.#present.find(h => h.id === id);
    if (!target || target.locked || this.#undone.has(id)) return 'stale';
    if (target.joined && target.follows) return this.undo(current, target.follows, main, renewed);
    const made = this.#restoring(current, target);
    if (!made) return 'stale';
    // Смена хода и обновление счетчиков составляют одну запись.
    if (target.cause === 'advance') for (const c of made) {
      if (c.of !== 'scene' || c.field !== 'fight' || c.patch.k !== 'v') continue;
      const scene = current.scenes.find(s => s.id === (c.scene ?? main));
      const { turn, initiative } = c.patch.to as Pick<Scene, 'turn' | 'initiative'>;
      if (scene?.turn !== turn || scene?.initiative?.round !== initiative?.round)
        return { kept: ['Ход уже ушёл дальше, очередь осталась как есть'] };
    }
    // A concentration lost because of the blow has an entry of its own: the newest goes back first.
    let ground = current;
    const answered: Reverted[] = [];
    const led = new Set([id]), later = this.#active(target.n);
    for (const { id: own, follows } of later) if (follows && led.has(follows)) led.add(own);
    for (const one of later.filter(h => h.follows && led.has(h.follows)).toReversed()) {
      const undone = this.#revert(ground, this.#restoring(ground, one) ?? [], one.scene ?? main, one.n, one.actor, led);
      if (typeof undone === 'string') return undone;
      ground = undone.draft;
      answered.unshift(undone);
    }
    const back = (from: Campaign) => this.#revert(from, made, target.scene ?? main, target.n, target.actor, led);
    const result = back(ground);
    if (typeof result === 'string') return result;
    let { draft } = result;
    const changes = [result, ...answered].flatMap(part => part.changes);
    const kept = [...new Set([...answered.flatMap(part => part.kept), ...result.kept])];
    if (!changes.length) return { kept };
    const followed = renewed?.(draft);
    if (followed) {
      // Done last, so a return takes it back first.
      changes.unshift(...compare(draft, followed, target.scene ?? main));
      draft = followed;
    }
    // Whoever comes back or out of hiding by an undo gets a number as well.
    numberMobs(current, draft);
    // A number without its data breaks the screen. The hero plays without the books.
    const has = assetsIn(this.#db), shown = new Set([...assetsOf(current)].map(a => a.id));
    if ([...assetsOf(draft)].some(a => !a.books && !shown.has(a.id) && !has(a))) return 'picture';
    for (const texts of made) {
      if (texts.of !== 'texts') continue;
      const back = returnTexts(this.#db, texts);
      if (back.change) changes.push(back.change);
      if (back.kept) kept.push((currentScene(draft).tokens.find(t => t.id === texts.id)?.name ?? 'Участник') + ': записи, изменённые позже, остались');
    }
    const { touched } = touch(changes);
    const { kind, title, label, actor, name, scene, change, amount, hp, death, about, on } = target;
    const again = !!target.undoes;
    return { draft, changes, head: {
      id: randomUUID(), at: Date.now(), kind, cause: 'undo', title: (again ? 'Возврат · ' : 'Отмена · ') + title.replace(/^Отмена · /, ''),
      label: again ? 'возврат' : 'отмену', by: 'gm', actor, name, scene, round: currentScene(draft).initiative?.round,
      undoes: id, kept: kept.length ? kept : undefined,
      touched, change, amount, hp, death, about, on,
      outcome: target.outcome && { ...target.outcome, undone: again ? undefined : true },
    } };
  }

  #changes({ n }: Head): Change[] | undefined {
    const row = this.#db.prepare('SELECT changes FROM log WHERE id=?').get(n);
    if (!row) return;
    // Every return after this entry has given the questions other numbers, one after another.
    let text = String(row.changes);
    for (const { n: at, renamed = {} } of this.#present) if (at > n) {
      for (const [from, to] of Object.entries(renamed)) text = text.replaceAll(from, to);
    }
    return JSON.parse(text) as Change[];
  }
  #revert(current: Campaign, changes: Change[], scene: string, from: number, actor?: string, undoing?: ReadonlySet<string>): Reverted | 'stale' | 'full' {
    // Продолжения уже возвращены с этим ударом. Запрещают возврат только оставшиеся позже действия.
    const after = this.#active(from).filter(h => !undoing?.has(h.id));
    const acted = (id: string) => {
      const costs = after.flatMap(h => [h.actor === id ? h.paid : undefined, h.payers?.[id]]).filter(Boolean);
      return costs.includes('act') ? 'act' : costs[0];
    };
    const accepts = returningChoice(current, changes);
    if (!accepts) return 'stale';
    const result = revertChanges(current, changes, scene, {
      acted, touched: id => after.some(h => h.touched.includes(id)),
      rebuilt: id => after.some(h => h.rebuilt?.includes(id)),
      replaced: id => after.some(h => h.rebuilt?.includes(id) && (h.cause === 'heroFile' || h.cause === 'heroBack')),
    });
    if (typeof result === 'string') return result;
    if (!accepts(result.draft)) return 'stale';
    // A phone repeating the undone request must learn that it no longer counts.
    const binding = actor && !acted(actor) && result.draft.sheets?.[actor];
    if (binding) delete binding.operation;
    return result;
  }

  /** The entry of a return to a save. back: the last entry of the journal that belongs to it. */
  returned(campaign: Campaign, { title, back, renamed }: { title: string; back: number; renamed: Record<string, string> }): Draft {
    const scene = currentScene(campaign);
    return { changes: [], head: {
      id: randomUUID(), at: Date.now(), kind: 'scene', cause: 'return', title: 'Возврат · ' + title, label: 'возврат', by: 'gm',
      scene: scene.id, round: scene.initiative?.round, locked: 'Передумали — вернитесь на «Перед возвратом»', back, renamed, touched: [],
    } };
  }

  /** The number of the last entry, to tell what came later. */
  get last() { return this.#heads.at(-1)?.n ?? 0; }

  /** Called with the number the saved entry has received. */
  saved({ head, older }: Draft, n: number) {
    if (older) {
      this.#heads.push(...older.map(ofRow));
      this.#heads.sort((a, b) => a.n - b.n);
    }
    this.#heads.push({ ...head, n });
    this.#heads.splice(0, this.#heads.length - maxEntries);
    this.#count();
  }

  #shown(heads: Head[]): LogEntry[] {
    const present = new Set(this.#present);
    return heads.map(head => {
      const { touched, paid, payers, healthTarget, follows, joined, rebuilt, grown, renamed, grants, redeemed, ...entry } = head;
      return { ...entry, ...former[entry.cause], ...!present.has(head) ? { past: true, locked: 'Это было до возврата' }
        : this.#undone.has(entry.id) && { undone: true } };
    });
  }

  /** The part of the master's view that comes from the journal. The quick undo
   * takes the GM's own last edit, the last result of a fight, a death saving throw or what the whole group
   * has done, and passes over what players did for themselves. Any other entry is undone by its id.
   * It stops at a return: the GM who wants to take the return itself back would lose an old strike instead. */
  view(): Pick<View, 'log' | 'undo' | 'combatUndo'> {
    const open = this.#active(this.#present.findLast(h => h.back !== undefined)?.n).filter(h => !h.locked);
    const whole = (cause: string) => Object.hasOwn(commands, cause) && commands[cause as Command['type']].entry?.whole;
    // A level that has been taken since is undone by its own entry. The leave for it would only be refused, for ever.
    const taken = (h: Head) => h.cause === 'level' && h.touched.every(id => open.some(later => later.n > h.n && later.grown?.includes(id)));
    const quick = open.findLast(h => (h.by === 'gm' || h.outcome || h.death || h.redeemed || whole(h.cause)) && !taken(h));
    // The turn is not taken from whoever has already moved or paid in it: the newest goes back first.
    const last = quick?.cause === 'advance' ? open.findLast(h => h.kind === 'fight') : quick;
    return {
      log: this.#shown(this.#heads.slice(-shown)),
      undo: last && { id: last.id, label: last.label, healthTarget: last.healthTarget },
      combatUndo: open.findLast(h => h.outcome)?.id,
    };
  }

  /** What the preparation takes back: see prep.ts. */
  prep(scene: string): ReturnType<typeof prepUndo> {
    const from = this.#present.findLast(h => h.back !== undefined)?.n ?? 0;
    return prepUndo(this.#present.filter(h => h.n > from), this.#undone, scene);
  }

  /** Entries before this number, oldest first. */
  page(before = Infinity): LogEntry[] {
    return this.#shown(this.#heads.filter(h => h.n < before).slice(-page));
  }
}
