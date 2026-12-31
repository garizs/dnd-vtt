import { expect, it } from 'vitest';
import type { CombatEvent, CombatRoll } from '@vtt/shared/table/combat-result.ts';
import type { LogEntry } from '@vtt/shared/table/game-log.ts';
import { colors, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { journalOf, mergeLog } from './journal.ts';

const token = (id: string, kind: Token['kind'], ac?: number): Token =>
  ({ id, name: id, kind, portrait: null, color: colors[0], x: 1, y: 1, ...(ac && { stats: { ac, note: '' } }) });
const roll = (formula: string, total: number, groups: { sign: number; values: number[]; dropped?: number }[], natural?: number): CombatRoll =>
  ({ kind: 'digital', formula, mode: groups[0]!.dropped === undefined ? 'normal' : 'advantage', total, groups, natural });
const entry = (more: Partial<LogEntry> = {}): LogEntry =>
  ({ n: 1, id: 'e', at: 0, kind: 'fight', cause: 'creatureAttack', title: 'Атака', label: 'атаку', by: 'gm', actor: 'Гоблин', name: 'Гоблин', round: 2, ...more });
const strike = (row: Partial<CombatEvent['results'][number]>, more: Partial<CombatEvent> = {}): CombatEvent =>
  ({ id: 'e', actor: 'Гоблин', label: 'Атака оружием', results: [{ id: 'Лада', ...row }], ...more });
const hit = { attack: roll('1d20+4', 15, [{ sign: 1, values: [11] }, { sign: 1, values: [4] }], 11), hit: true, amount: 7, types: [{ type: 'slashing', amount: 7 }],
  damageParts: [{ type: 'slashing', roll: roll('1d6+2', 7, [{ sign: 1, values: [5] }, { sign: 1, values: [2] }]) as never }] };
const view = (log: LogEntry[], more: Partial<View> = {}): View => ({ tokens: [token('Гоблин', 'mob', 15), token('Лада', 'hero')], map: null, turn: null, fogRevision: 0,
  heroCards: { Лада: { level: 3, ac: 12, initiative: 1 } }, log, ...more });
const first = (e: LogEntry, more: Partial<View> = {}) => journalOf(view([e], more), new Map())[0]!;

it('shows a hit with its dice, its threshold and its damage by type', () => {
  expect(first(entry({ outcome: strike(hit) }))).toMatchObject({ id: 'e', kind: 'fight', round: 2, title: 'Атака оружием', who: { id: 'Гоблин' },
    dice: [{ d: 6, v: 5, type: 'slashing' }],
    targets: [{ unit: { id: 'Лада' }, d20: [{ d: 20, v: 11 }], total: 15, need: 12, mark: 'hit', parts: [{ amount: 7, type: 'slashing' }] }] });
});

it('keeps the threshold back when it is unknown or no longer agrees with the outcome', () => {
  const need = (more: Partial<View>, row = {}) => first(entry({ outcome: strike({ ...hit, ...row }) }), more).targets![0]!.need;
  expect(need({ heroCards: { Лада: { level: 3, ac: 17, initiative: 1 } } })).toBeUndefined();
  expect(need({ heroCards: { Лада: { level: 3, ac: 17, initiative: 1 } } }, { hit: false })).toBe(17);
  expect(need({ tokens: [] })).toBeUndefined();
  const gone = first(entry({ outcome: strike(hit, { participants: [{ id: 'Лада', name: 'Лада Ветрова' }] }) }), { tokens: [] });
  expect(gone).toMatchObject({ who: { name: 'Гоблин' }, targets: [{ unit: { name: 'Лада Ветрова' } }] });
});

it('tells a critical hit, a miss, a save and what follows a hit apart', () => {
  const advantage = roll('1d20+4', 24, [{ sign: 1, values: [6, 20], dropped: 0 }, { sign: 1, values: [4] }], 20);
  expect(first(entry({ outcome: strike({ ...hit, attack: advantage, critical: true }) })).targets![0])
    .toMatchObject({ mark: 'crit', d20: [{ d: 20, v: 6, dropped: true }, { d: 20, v: 20 }] });
  const miss = first(entry({ outcome: strike({ attack: hit.attack, hit: false, amount: 0 }) }), { heroCards: { Лада: { level: 3, ac: 18, initiative: 1 } } });
  expect(miss.targets![0]).toMatchObject({ mark: 'miss', total: 15, need: 18 });
  expect(miss.targets![0]).not.toHaveProperty('parts');
  const save = roll('1d20+2', 9, [{ sign: 1, values: [7] }, { sign: 1, values: [2] }], 7);
  expect(first(entry({ outcome: strike({ save, saved: false, amount: 5, types: [{ type: 'fire', amount: 5 }] }) })).targets)
    .toEqual([expect.objectContaining({ total: 9, mark: 'fail', parts: [{ amount: 5, type: 'fire' }] })]);
  expect(first(entry({ outcome: strike({ ...hit, after: { save, saved: false, prone: true } }) })).targets![1])
    .toMatchObject({ unit: { id: 'Лада' }, total: 9, mark: 'fail', status: { art: 'condition:prone' } });
  expect(first(entry({ outcome: strike({ healing: hit.attack, amount: 6 }) })).targets![0]).toMatchObject({ heal: true, parts: [{ amount: 6 }] });
  const temporary = first(entry({ cause: 'act', outcome: strike({ healing: hit.attack, amount: 6, temporary: true }) }));
  expect(temporary).toMatchObject({ sign: 'temp', targets: [{ temp: true, parts: [{ amount: 6 }] }] });
  expect(temporary.targets![0]).not.toHaveProperty('heal');
  // The former ones stay: a note says so, and nothing has been added.
  expect(first(entry({ cause: 'act', outcome: strike({ healing: hit.attack, amount: 6, temporary: true, kept: 9, applied: 0 }) })).targets![0]).not.toHaveProperty('parts');
});

it('gives the hint for the whole action once, and to one target its own', () => {
  const pending = 'Сверьте действие', both = first(entry({ outcome: strike({ pending }, { pending }) }));
  expect([both.pending, both.targets![0]!.pending]).toEqual([pending, undefined]);
  expect(first(entry({ outcome: strike({ pending }) })).targets![0]!.pending).toBe(pending);
});

it('shows what was thrown at an empty cell, and the target itself when there was one', () => {
  const missed = { attack: hit.attack, hit: false, critical: false, amount: 0, why: ['Помеха: Цели не видно'] };
  const at = { x: 3, y: 4 }, empty = first(entry({ cause: 'act', notes: ['Удар в пустую клетку'], outcome: strike({}, { results: [], blind: { at, ...missed } }) }));
  expect(empty).toMatchObject({ sign: 'swords', targets: [{ unit: { name: 'Пустая клетка' }, d20: [{ d: 20, v: 11 }], total: 15, mark: 'miss' }], note: 'Помеха: Цели не видно · Удар в пустую клетку' });
  expect(empty.targets![0]).not.toHaveProperty('need');
  expect(first(entry({ outcome: strike(missed, { blind: { at, ...missed } }) })).targets).toMatchObject([{ unit: { id: 'Лада' }, mark: 'miss' }]);
});

it('passes on what the server says about undoing and waiting', () => {
  expect(first(entry({ undone: true, outcome: strike(hit, { undone: true }) }))).toMatchObject({ undone: true });
  expect(first(entry({ locked: 'Бросок ничего не менял.' }))).toMatchObject({ locked: 'Бросок ничего не менял.', title: 'Атака' });
  const taken = first(entry({ cause: 'undo', title: 'Отмена · Атака', kept: ['хиты'], outcome: strike(hit) }));
  expect(taken).toMatchObject({ title: 'Отмена · Атака оружием', kept: ['хиты'] });
  expect(taken).not.toHaveProperty('targets');
  expect(first(entry({ outcome: strike({}, { waiting: true, private: true }) }))).toMatchObject({ waiting: true, secret: true });
  // The journal of the server gets the entry only after the answer.
  expect(journalOf(view([], { outcome: strike(hit, { waiting: true }) }), new Map())).toEqual([expect.objectContaining({ id: 'e', waiting: true, locked: expect.any(String) })]);
  expect(first(entry({ actor: 'Лада', answers: [{ id: 'Лада', name: 'Лада', label: 'Щит', byGm: true }] }))).toMatchObject({ by: 'ГМ', answers: ['Лада: Щит · ответил ГМ'] });
  // The attack and the damage with own dice are one thing to tell.
  const own = { id: 'Лада', name: 'Лада', byHand: true } as const;
  expect(first(entry({ actor: 'Лада', answers: [own, own, { id: 'Лада', name: 'Лада' }] })).answers).toEqual(['Лада: вручную']);
  // Only the GM reads a check against its difficulty.
  const check = (passed: boolean) => first(entry({ cause: 'answerPrompt', outcome: strike({ check: { kind: 'physical', total: 13 }, dc: 13, passed }) })).targets;
  expect([check(true), check(false)]).toMatchObject([[{ total: 13, need: 13, mark: 'ok' }], [{ total: 13, need: 13, mark: 'fail' }]]);
  expect(first(entry({ kind: 'field', cause: 'fog', title: 'Изменение тумана', actor: undefined }))).toEqual({ id: 'e', kind: 'field', title: 'Изменение тумана', round: 2 });
  expect(first(entry({ kind: 'show', title: 'Заставка' }))).toMatchObject({ kind: 'show' });
});

it('gives a move, a blow, a wound, a healing and the next turn a sign of their own', () => {
  const sign = (more: Partial<LogEntry>) => first(entry(more)).sign;
  const wound = sign({ cause: 'health', change: 'damage' }), heal = sign({ cause: 'health', change: 'heal' });
  expect(new Set([sign({ cause: 'move' }), sign({ outcome: strike(hit) }), wound, heal, sign({ cause: 'advance' })]).size).toBe(5);
  // A blow is a blow in the hands of a hero as well, and a spell that heals is a healing.
  expect(sign({ cause: 'act', outcome: strike(hit) })).toBe(sign({}));
  expect(sign({ cause: 'cast', outcome: strike({ healing: hit.attack, amount: 6 }) })).toBe(heal);
  // An entry of an earlier build does not say what became of the hit points.
  expect([wound, heal]).not.toContain(sign({ cause: 'health' }));
  expect(sign({ cause: 'rest' })).toBe(sign({ cause: 'time' }));
});

it('draws what happens by itself: a place with its own picture, an opportunity attack, a way', () => {
  const lava = first(entry({ cause: 'place', title: 'Место на поле', actor: 'Лада', outcome: strike({ amount: 9 }, { actor: 'Лада', label: 'Лава', cause: 'place', art: 'damage:fire' }) }));
  expect(lava).toMatchObject({ title: 'Лава', art: 'damage:fire', who: { id: 'Лада' } });
  for (const key of ['by', 'sign', 'chase']) expect(lava).not.toHaveProperty(key);
  expect(first(entry({ cause: 'chase', title: 'Удар вслед', outcome: strike(hit, { cause: 'chase' }) }))).toMatchObject({ sign: 'swords', chase: true });
  expect(first(entry({ cause: 'walk', title: 'Перемещение' }))).toMatchObject({ sign: 'run' });
});

it('marks the bookkeeping of a fight, and an undoing of it as well', () => {
  const log = [entry({ id: 'turn', cause: 'turn' }), entry({ id: 'order', cause: 'initiative' }), entry({ id: 'move', cause: 'move' }),
    entry({ id: 'back', cause: 'undo', undoes: 'turn' }), entry({ id: 'again', cause: 'undo', undoes: 'back' }), entry({ id: 'other', cause: 'undo', undoes: 'move' })];
  expect(journalOf(view(log), new Map()).filter(e => e.service).map(e => e.id)).toEqual(['turn', 'order', 'back', 'again']);
});

it('keeps what has been read while the view brings only the last entries', () => {
  const list = (...numbers: number[]) => numbers.map(n => entry({ n, id: 'e' + n })), ids = (log: LogEntry[]) => log.map(e => e.n);
  expect(ids(mergeLog(list(1, 2, 3), list(2, 3, 4)))).toEqual([1, 2, 3, 4]);
  expect(ids(mergeLog(list(1, 2), list(5, 6)))).toEqual([5, 6]);
  expect(ids(mergeLog(list(7, 8), list(1, 2)))).toEqual([1, 2]);
  const undo = entry({ n: 4, id: 'e4', undoes: 'e1' }), again = entry({ n: 5, id: 'e5', undoes: 'e4' });
  const undone = mergeLog(list(1, 2, 3), [...list(3), undo]);
  expect(undone[0]).toMatchObject({ n: 1, undone: true });
  expect(mergeLog(undone, [undo, again])[0]).not.toHaveProperty('undone');
});

it('takes the list anew after a return to a save, and what was left behind undoes nothing', () => {
  const [one, two, three] = [1, 2, 3].map(n => entry({ n, id: 'e' + n })), undo = entry({ n: 4, id: 'e4', undoes: 'e2' });
  const kept = mergeLog([one!, two!, three!], [three!, undo]);
  expect(kept[1]).toMatchObject({ undone: true });
  const left = { ...undo, past: true as const, locked: 'Это было до возврата' }, back = entry({ n: 5, id: 'e5', kind: 'scene', cause: 'return', back: 3 });
  const anew = mergeLog(kept, [three!, left, back]);
  expect(anew).toEqual([three, left, back]);
  // The rest is asked for again, and the undoing left behind strikes nothing out of it.
  const all = [one!, two!, ...anew], next = entry({ n: 6, id: 'e6' });
  expect(mergeLog(all, [back, next])).toEqual([...all, next]);
  expect(first(left)).toMatchObject({ note: 'До возврата', locked: 'Это было до возврата' });
  expect(first({ ...left, notes: ['а', 'б', 'в'] }).note).toBe('До возврата\nа\nб\nв');
  // Folded or «Только бой», the journal must not end with what has been left behind.
  expect(first(back)).toMatchObject({ kind: 'fight', sign: 'undo' });
  expect(first(back)).not.toHaveProperty('service');
  // One hero taken back in the middle of the fight is a part of it, outside he is not.
  const hero = entry({ n: 5, id: 'e5', kind: 'party', cause: 'heroBack', actor: 'Лада', round: 3 });
  expect(first(hero)).toMatchObject({ kind: 'fight', sign: 'undo' });
  expect(first({ ...hero, round: undefined })).toMatchObject({ kind: 'party' });
});

it('tells what an entry has changed, so that the GM knows which one to undo', () => {
  const title = (more: Partial<LogEntry>) => first(entry({ actor: 'Лада', ...more })).title;
  const health = (more: Partial<LogEntry>) => title({ cause: 'health', title: 'Изменение хитов', ...more });
  expect(first(entry({ cause: 'health', title: 'Изменение хитов', change: 'damage', amount: 7 }))).toMatchObject({ title: 'Урон 7', who: { id: 'Гоблин' } });
  expect(health({ change: 'heal', amount: 5 })).toBe('Лечение 5');
  expect(health({ change: 'set', hp: { from: { current: 24, max: 27, temp: 0 }, to: { current: 20, max: 27, temp: 0 } } })).toBe('Хиты: 24 → 20');
  expect(health({ change: 'deathSave', death: { roll: 1, ok: 0, fail: 2 } })).toBe('Спасбросок от смерти: 1, два провала');
  expect(health({ change: 'deathSave', death: { roll: 14, ok: 1, fail: 0, end: 'stable' } })).toBe('Спасбросок от смерти: 14, успех, стабилен');
  expect(health({ change: 'deathSave', death: { roll: 20, ok: 0, fail: 0, end: 'up' } })).toBe('Спасбросок от смерти: 20, приходит в себя');
  // Entries of an earlier build stay as they were.
  expect(health({})).toBe('Изменение хитов');
  expect(health({ change: 'damage' })).toBe('Изменение хитов');

  expect(title({ cause: 'without', title: 'Бой без ожидания', about: 'Мира, Лев' })).toBe('Без игрока: Мира, Лев');
  const goblin = { id: 'Гоблин', name: 'Гоблин' }, hero = { id: 'Лада', name: 'Лада' };
  const effect = (more: Partial<LogEntry>) => first(entry({ cause: 'effect', title: 'Эффекты', actor: undefined, about: 'Отравлен', ...more }));
  expect(effect({ change: 'add', on: [goblin] })).toMatchObject({ title: 'Отравлен → Гоблин' });
  expect(effect({ change: 'add', on: [goblin] })).not.toHaveProperty('targets');
  expect(effect({ change: 'add', on: [goblin, hero] })).toMatchObject({ title: 'Отравлен', targets: [{ unit: { id: 'Гоблин' } }, { unit: { id: 'Лада' } }] });
  expect(effect({ change: 'end', on: [goblin] }).title).toBe('Снято «Отравлен» · Гоблин');

  const manual = strike({}, { label: 'Заклинание', results: [] });
  expect(first(entry({ cause: 'cast', title: 'Заклинание', about: 'Приказ', on: [goblin], outcome: manual }))).toMatchObject({ title: 'Приказ', targets: [{ unit: { id: 'Гоблин' } }] });
  expect(title({ cause: 'act', title: 'Действие', about: 'Рывок' })).toBe('Рывок');
  // Окно листа: умение названо, стоит среди дел боя и отменяется под своим именем. Обычная правка — лист.
  const window = { cause: 'hero', title: 'Действие', about: 'Создать ячейку', actor: 'Лада', name: 'Лада', notes: ['запасы: Единицы чародейства 4 → 1'] };
  expect(first(entry(window))).toMatchObject({ kind: 'fight', title: 'Создать ячейку', sign: 'bolt', who: { name: 'Лада' }, note: 'запасы: Единицы чародейства 4 → 1' });
  expect(title({ ...window, cause: 'undo', title: 'Отмена · Действие' })).toBe('Отмена · Создать ячейку');
  expect(first(entry({ kind: 'party', cause: 'hero', title: 'Лист героя' }))).toMatchObject({ title: 'Лист героя' });
  expect(title({ cause: 'resolveCast', title: 'Решение по заклинанию', change: 'done', about: 'Приказ' })).toBe('Приказ: решено');
  const log = [entry({ id: 'a', actor: undefined, cause: 'effect', title: 'Эффекты', change: 'add', about: 'Отравлен', on: [goblin] }),
    entry({ id: 'b', actor: undefined, cause: 'undo', undoes: 'a', title: 'Отмена · Эффекты', change: 'add', about: 'Отравлен', on: [goblin] })];
  expect(journalOf(view(log), new Map())[1]!.title).toBe('Отмена · Отравлен → Гоблин');
  // The face at the beginning of the entry is the name already.
  expect(effect({ change: 'end', actor: goblin.id, on: [goblin] })).toMatchObject({ title: 'Снято «Отравлен»', who: { name: 'Гоблин' } });
});

it('много строк листа идут каждая со своей строки, две — в одну', () => {
  const note = (...notes: string[]) => journalOf(view([entry({ kind: 'party', cause: 'hero', title: 'Лист героя', notes })]), new Map())[0]!.note;
  expect(note('Лада: КД 13 → 16', '+ Факел')).toBe('Лада: КД 13 → 16 · +\u00a0Факел');
  expect(note('Лада: КД 13 → 16', '+ Факел', '− Сон')).toBe('Лада: КД 13 → 16\n+\u00a0Факел\n−\u00a0Сон');
  const own = entry({ kind: 'party', cause: 'hero', title: 'Новый уровень', name: 'Лада', notes: ['Лада: уровень 5 → 6', 'Лада: КД 13 → 16', 'Гоблин: ранен'] });
  expect(journalOf(view([own]), new Map())[0]!.note).toBe('Лада: уровень 5 → 6\nКД 13 → 16\nГоблин: ранен');
});

it('puts the answers to one request on one card, and each of them is undone by itself', () => {
  const answer = (id: string, who: string, total: number, passed: boolean, more: Partial<LogEntry> = {}) => entry({ id, cause: 'answerPrompt', title: 'Ответ', actor: who, name: who,
    outcome: { id, actor: who, label: 'Внимательность', request: 'r', results: [{ id: who, check: { kind: 'physical', total }, dc: 13, passed }] }, ...more });
  const log = [answer('a', 'Лада', 15, true), entry({ id: 'move', cause: 'move' }), answer('b', 'Гоблин', 9, false)];
  const cards = journalOf(view(log), new Map());
  expect(cards.map(({ id }) => id)).toEqual(['move', 'b']);
  expect(cards[1]).toMatchObject({ title: 'Внимательность', sign: 'ask', targets: [{ unit: { id: 'Лада' }, total: 15, need: 13, mark: 'ok', own: { id: 'a' } },
    { unit: { id: 'Гоблин' }, total: 9, need: 13, mark: 'fail', own: { id: 'b' } }] });
  expect(cards[1]).not.toHaveProperty('who');
  // One is taken back: the other one stays, and the undoing is an entry of its own.
  const undone = journalOf(view([{ ...log[0]!, undone: true }, log[2]!, { ...log[0]!, id: 'c', cause: 'undo', undoes: 'a' }]), new Map());
  expect(undone).toHaveLength(2);
  expect(undone[0]!.targets!.map(({ own }) => own)).toEqual([{ id: 'a', undone: true }, { id: 'b' }]);
  expect(undone[0]).not.toHaveProperty('undone');
  // A single answer looks like any other roll.
  expect(first(log[0]!)).toMatchObject({ who: { id: 'Лада' }, targets: [{ total: 15 }] });
  expect(first(log[0]!).targets![0]).not.toHaveProperty('own');
});

it('keeps the face of a companion that has fallen apart, and the folded journal tells what a step has followed from', () => {
  const wolf = { id: 'Волк', name: 'Волк', color: colors[1], art: 'badge:wolf', figure: { side: 'party', facing: 0, size: 'medium' } } as const;
  const [fell, step] = journalOf(view([entry({ cause: 'health', change: 'damage', amount: 9, actor: 'Волк', name: 'Волк', faces: [wolf] }), entry({ id: 'w', n: 2, cause: 'walk', title: 'Перемещение' })]), new Map());
  expect(fell).toMatchObject({ who: { name: 'Волк', art: 'badge:wolf', side: 'party' } });
  expect([fell!.follows, step!.follows]).toEqual([undefined, true]);
});
