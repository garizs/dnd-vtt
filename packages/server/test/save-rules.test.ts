import { describe, expect, it } from 'vitest';
import { dayOf, saveAction, type SaveKind } from '@vtt/shared/table/saves.ts';
import { fit, keep, leaving, toSecond, type Kept } from '../src/save-rules.ts';

const minute = 60_000, hour = 60 * minute, KB = 1024, MB = 1024 * KB;
const map = { hash: 'карта', bytes: MB };
/** 19:00 недели week от 1 октября по местным часам: тест не зависит от пояса машины. */
const evening = (day: number, h = 19, m = 0) => new Date(2026, 9, 1 + day, h, m).getTime();

type Copy = Kept & { name?: string };
let number = 0;
function copy(at: number, kind: SaveKind, row: number, more: Partial<Copy> = {}): Copy {
  const id = `к${String(++number).padStart(5, '0')}`;
  return { id, row, at, day: dayOf(at), kind, hash: `снимок ${row}`, played: 0, blobs: [map, { hash: id, bytes: 32 * KB }], size: 2 * KB, ...more };
}

/** Стол целиком: копия раз в 4 минуты, каждая пятая — момент, после каждой чистка. */
class Table {
  rows: Kept[] = []; row = 0; played = 0;
  add(at: number, kind: SaveKind = 'auto', more: Partial<Kept> = {}) {
    const made = copy(at, kind, ++this.row, { played: this.played, ...more });
    const all = [...this.rows, made], stay = keep(all);
    this.rows = all.filter(r => stay.has(r.id));
    return made;
  }
  /** play: телефоны на связи. Нет — ГМ готовится один. */
  sit(from: number, hours: number, play = true) {
    for (let i = 0; i < hours * 15; i++) {
      if (play) this.played += 4 * minute;
      this.add(from + i * 4 * minute, i % 5 === 4 ? 'fight' : 'auto');
    }
    return this;
  }
  of(at: number) { return this.rows.filter(r => r.day === dayOf(at)); }
  get moments() { return this.rows.filter(r => r.kind !== 'auto'); }
}
const games = (count = 10) => { const table = new Table(); for (let n = 0; n < count; n++) table.sit(evening(n * 7), 4); return table; };
const ids = (rows: Iterable<Kept>) => [...rows].map(r => r.id).sort();
const left = (rows: readonly Kept[]) => { const stay = keep(rows); return rows.filter(r => stay.has(r.id)); };
const weigh = (rows: readonly Kept[]) => [...new Map(rows.flatMap(r => r.blobs).map(b => [b.hash, b.bytes])).values()].reduce((a, b) => a + b, 0) + rows.reduce((a, r) => a + r.size, 0);

describe('день', () => {
  it('кончается в шесть утра', () => {
    const night = [[24, 23, 50], [25, 2, 10], [25, 5, 59], [25, 6, 0], [25, 6, 5]].map(([d, h, m]) => dayOf(new Date(2026, 11, d!, h, m).getTime()));
    expect(night).toEqual(['2026-12-24', '2026-12-24', '2026-12-24', '2026-12-25', '2026-12-25']);
    expect(dayOf(new Date(2027, 0, 1, 1).getTime())).toBe('2026-12-31');
  });
});

describe('десять игр по четыре часа', () => {
  it('моменты целы все, последние два часа игры — все, раньше — одна на двадцать минут', () => {
    const { rows, moments, played } = games();
    expect(rows.length).toBeGreaterThanOrEqual(250);
    expect(rows.length).toBeLessThanOrEqual(290);
    expect(moments).toHaveLength(120);
    expect(rows.filter(r => played - r.played! <= 2 * hour)).toHaveLength(31);
    const first = rows.filter(r => r.day === '2026-10-01' && r.kind === 'auto').map(r => Math.floor(r.at / (20 * minute)));
    expect(new Set(first).size).toBe(first.length);
  });

  it('десять вечеров подготовки в одиночку прежних игр не трогают', () => {
    const table = games(), before = ids(table.rows), last = evening(63);
    expect(table.of(last)).toHaveLength(42);
    for (let n = 1; n <= 10; n++) table.sit(evening(63 + n), 3, false);
    expect(ids(table.rows.filter(r => r.at < evening(64)))).toEqual(before);
    // У прошедшего вечера подготовки — моменты и последняя: здесь она и есть момент.
    for (let n = 1; n < 10; n++) expect(table.of(evening(63 + n)).map(r => r.kind)).toEqual(Array(9).fill('fight'));
    // Последний вечер ещё идёт: за два часа всё, раньше по одной на двадцать минут.
    expect(table.of(evening(73)).filter(r => r.kind === 'auto').length).toBeGreaterThan(24);
  });

  it('одиннадцатая игра оставляет от первой последнюю копию, остальные целы', () => {
    const table = games(), end = table.of(evening(0)).at(-1)!, second = ids(table.of(evening(7)));
    table.sit(evening(70), 4);
    expect(table.of(evening(0))).toEqual([end]);
    expect(ids(table.of(evening(7)))).toEqual(second);
  });

  it('перерыв в сорок дней ничего не стирает, даже если первым сохранилось обновление той же строки', () => {
    const table = games();
    table.add(evening(63, 23, 5), 'closed');
    const before = ids(table.rows);
    table.row--;
    const update = table.add(evening(103), 'update');
    expect(ids(table.rows)).toEqual([...before, update.id].sort());
    const auto = table.add(evening(103, 19, 4));
    expect(ids(table.rows)).toEqual([...before, update.id, auto.id].sort());
  });

  it('игра через полночь — один день', () => {
    const table = games(9).sit(evening(63, 22), 6);
    expect(new Set(table.rows.map(r => r.day)).size).toBe(10);
    expect(table.of(evening(63)).at(-1)!.at).toBe(evening(64, 3, 56));
    expect(table.moments).toHaveLength(9 * 12 + 18);
  });

  it('подготовка до первой игры хранит моменты, как любая другая', () => {
    const table = new Table().sit(evening(-2), 2, false).sit(evening(0), 4);
    expect(table.of(evening(-2)).map(r => r.kind)).toEqual(Array(6).fill('fight'));
  });
});

describe('часы, которые ошиблись', () => {
  it.each([['отстали на годы', 2015], ['убежали вперёд', 2041]])('на один вечер %s: прошлые игры целы, новые копии остаются', (_, year) => {
    const table = games(5), before = table.moments.length;
    table.sit(new Date(year, 0, 1, 19).getTime(), 4);
    table.sit(evening(42), 4);
    expect(table.moments).toHaveLength(before + 24);
    for (let n = 0; n < 5; n++) expect(table.of(evening(n * 7)).filter(r => r.kind === 'auto').length).toBeGreaterThanOrEqual(12);
    expect(table.of(evening(42))).toHaveLength(42);
    // Подготовка после этого видит сегодняшний день, а не 2041 год.
    table.sit(evening(43), 1, false);
    expect(table.of(evening(43))).toHaveLength(15);
  });

  it('часы игры начались заново после починки базы: следующие игры — всё ещё игры', () => {
    const table = games(5);
    table.played = 0;
    for (let n = 5; n < 10; n++) table.sit(evening(n * 7), 4);
    expect(table.moments).toHaveLength(120);
    expect(table.rows.length).toBeGreaterThanOrEqual(250);
    expect(table.of(evening(63))).toHaveLength(42);
  });
});

describe('одно состояние', () => {
  const at = evening(0), rest = [1, 2, 3].map(n => copy(at + n * hour, 'fight', 10 + n));
  const both = (a: Copy, b: Copy) => { const stay = keep([a, b, ...rest]); return [a, b].filter(r => stay.has(r.id)).map(r => r.name ?? r.kind); };

  it('своя и момент остаются оба, автоматическая уступает им, из моментов — поздний, свои остаются все', () => {
    expect(both(copy(at, 'auto', 5), copy(at + minute, 'fight', 5))).toEqual(['fight']);
    expect(both(copy(at, 'fight', 5), copy(at + minute, 'auto', 5))).toEqual(['fight']);
    expect(both(copy(at, 'closed', 5), copy(at + minute, 'return', 5))).toEqual(['return']);
    expect(both(copy(at, 'fight', 5), copy(at + minute, 'own', 5))).toEqual(['fight', 'own']);
    expect(both(copy(at, 'own', 5), copy(at + minute, 'fight', 5))).toEqual(['own', 'fight']);
    expect(both(copy(at, 'own', 5), copy(at + minute, 'auto', 5))).toEqual(['own']);
    expect(both(copy(at, 'auto', 5), copy(at + minute, 'own', 5))).toEqual(['own']);
    expect(both(copy(at, 'own', 5, { name: 'Перед драконом' }), copy(at + minute, 'own', 5, { name: 'Запас' }))).toEqual(['Перед драконом', 'Запас']);
  });

  it('ГМ удалил своё сохранение — «Перед боем» той же строки на месте', () => {
    const own = copy(at + minute, 'own', 5), all = [copy(at, 'auto', 5), copy(at + 1, 'scene', 5), copy(at + 2, 'fight', 5), own, copy(at + 2 * minute, 'auto', 5), ...rest];
    const stay = left(all);
    expect(stay.filter(r => r.row === 5).map(r => r.kind)).toEqual(['fight', 'own']);
    expect(left(stay.filter(r => r !== own)).filter(r => r.row === 5).map(r => r.kind)).toEqual(['fight']);
  });

  it('другие тексты — другая копия', () => {
    expect(both(copy(at, 'fight', 5, { apart: 'а' }), copy(at, 'scene', 5, { apart: 'б' }))).toEqual(['fight', 'scene']);
  });

  it('копия с картами не уступает копии без карт', () => {
    const poor = { missing: ['Склеп'] };
    expect(both(copy(at, 'fight', 5, poor), copy(at, 'fight', 5, { name: 'полная' }))).toEqual(['полная']);
    expect(both(copy(at, 'fight', 5, { name: 'полная' }), copy(at + minute, 'return', 5, poor))).toEqual(['полная']);
    expect(both(copy(at, 'fight', 5), copy(at + minute, 'own', 5, poor))).toEqual(['fight', 'own']);
  });
});

describe('копии прежней сборки', () => {
  it('их день — день игры: подготовка их не вытесняет, новая игра прореживает', () => {
    const table = new Table();
    for (let i = 0; i < 12; i++) table.add(evening(0, 19, i * 4), 'auto', { played: undefined });
    for (let n = 1; n <= 10; n++) table.sit(evening(n), 1, false);
    expect(table.of(evening(0))).toHaveLength(12);
    table.sit(evening(14), 4);
    expect(table.of(evening(0))).toHaveLength(3);
  });
});

describe('предел', () => {
  it('меньше того, что не уходит никогда: остаётся ровно оно', () => {
    const table = games(3), own = table.add(evening(14, 23), 'own');
    for (let i = 1; i < 4; i++) table.add(evening(14, 23, i * 4));
    const stay = fit(table.rows, 1);
    const ends = [0, 7].map(day => table.of(evening(day)).at(-1)!), last = table.rows.slice(-3);
    expect([...stay].sort()).toEqual(ids([...ends, own, ...last]));
    expect(leaving(table.rows).filter(id => stay.has(id))).toEqual([]);
    expect(fit([], 0)).toEqual(new Set());
  });

  it('карта, общая у всех, весит один раз', () => {
    const { rows } = games(), stay = rows.filter(r => fit(rows, 3 * MB).has(r.id));
    expect(weigh(stay)).toBeLessThanOrEqual(3 * MB);
    // 2 МБ на состояния по 34 КБ.
    expect(stay).toHaveLength(Math.floor(2 * MB / (34 * KB)));
  });

  it('первыми уходят частые автоматические, потом остальные, потом старые моменты', () => {
    const { rows } = games(2), order = leaving(rows).map(id => rows.find(r => r.id === id)!);
    const kinds = order.map(r => r.kind === 'auto' ? 0 : 1);
    expect(kinds).toEqual([...kinds].sort());
    expect(order[0]!.day).toBe(dayOf(evening(7)));
    const roomy = rows.filter(r => fit(rows, weigh(rows) - 1).has(r.id));
    expect(ids(rows.filter(r => !roomy.includes(r)))).toEqual([order[0]!.id]);
    const moments = order.filter(r => r.kind !== 'auto');
    expect(moments).toEqual([...moments].sort((a, b) => a.at - b.at));
  });

  it('копия с картой, которой нет места, не уносит с собой остальные', () => {
    const table = games(2), rows = table.rows.map(r => r.row === 10 ? { ...r, blobs: [...r.blobs, { hash: 'огромная', bytes: 90 * MB }] } : r);
    const stay = fit(rows, 20 * MB);
    expect(rows.filter(r => !stay.has(r.id)).map(r => r.row)).toEqual([10]);
  });
});

describe('вторая папка', () => {
  const pass = (main: readonly Kept[], second: readonly Kept[], room: number) => {
    const { copy, drop } = toSecond(main, second, room);
    return { copy, drop, second: [...second.filter(r => !drop.includes(r.id)), ...copy.map(id => main.find(r => r.id === id)!)] };
  };

  it('едут свои, моменты и одна автоматическая на двадцать минут, новые первыми', () => {
    const at = evening(0), main = [copy(at, 'auto', 1), copy(at + 4 * minute, 'fight', 2), copy(at + 8 * minute, 'auto', 3), copy(at + 21 * minute, 'auto', 4)];
    expect(toSecond(main, [], Infinity)).toEqual({ copy: [main[3]!.id, main[1]!.id, main[0]!.id], drop: [] });
    const later = [...main, copy(at + 25 * minute, 'auto', 5), copy(at + 26 * minute, 'fight', 6)];
    expect(toSecond(later, [main[0]!, main[1]!, main[3]!], Infinity)).toEqual({ copy: [later[5]!.id], drop: [] });
  });

  it('автоматическая уступила моменту той же строки: место в двадцати минутах свободно сразу, а не со второго раза', () => {
    const at = evening(0), auto = copy(at, 'auto', 1), main = [copy(at + minute, 'fight', 1), copy(at + 4 * minute, 'auto', 2)];
    const first = pass(main, [auto], Infinity);
    expect([first.copy, first.drop]).toEqual([[main[1]!.id, main[0]!.id], [auto.id]]);
    expect(toSecond(main, first.second, Infinity)).toEqual({ copy: [], drop: [] });
  });

  it('своя и момент одной строки едут обе, второй проход пуст', () => {
    const at = evening(0), auto = copy(at, 'auto', 1), main = [copy(at + minute, 'fight', 1), copy(at + 2 * minute, 'own', 1), copy(at + 4 * minute, 'auto', 2)];
    const first = pass(main, [auto], Infinity);
    expect([ids(first.second), first.drop]).toEqual([ids(main), [auto.id]]);
    expect(toSecond(main, first.second, Infinity)).toEqual({ copy: [], drop: [] });
  });

  it('тяжёлая копия ушла, и на её место влезла лёгкая из тех же двадцати минут: тоже за один проход', () => {
    const at = evening(0), heavy = copy(at, 'auto', 1, { blobs: [{ hash: 'старая карта', bytes: 50 * MB }] }), last = [1, 2, 3].map(n => copy(at + n * hour, 'fight', 10 + n));
    const main = [copy(at + 4 * minute, 'auto', 2), ...last], first = pass(main, [heavy], 20 * MB);
    expect([ids(first.second), first.drop]).toEqual([ids(main), [heavy.id]]);
    expect(toSecond(main, first.second, 20 * MB)).toEqual({ copy: [], drop: [] });
  });

  it.each([1, 2 * MB, 3 * MB, 6 * MB])('без новых копий второй проход ничего не пишет и не удаляет, места %d', room => {
    const main = games().rows, old = games(4).rows;
    for (const start of [[], old]) {
      let { second } = pass(main, start, room);
      const before = ids(second);
      for (let n = 0; n < 3; n++) { const next = pass(main, second, room); expect([next.copy, next.drop]).toEqual([[], []]); second = next.second; }
      expect(ids(second)).toEqual(before);
    }
  });

  it('маленькая флешка за десять игр и десять вечеров: ни одна копия не пишется дважды, предел держится', () => {
    const table = new Table(), written = new Map<string, number>(), room = 4 * MB;
    let second: Kept[] = [];
    const tick = () => {
      const next = pass(table.rows, second, room);
      for (const id of next.copy) written.set(id, (written.get(id) ?? 0) + 1);
      second = next.second;
      expect(weigh(second)).toBeLessThanOrEqual(room);
    };
    for (let n = 0; n < 20; n++) for (let i = 0; i < 60; i++) {
      if (n % 2 === 0) table.played += 4 * minute;
      table.add(evening(n * 4) + i * 4 * minute, i % 5 === 4 ? 'fight' : 'auto');
      tick();
    }
    expect([...written.values()].filter(times => times > 1)).toEqual([]);
    expect(new Set(second.map(r => r.day)).size).toBe(20);
  });

  it('флешки месяц не было: недостающее доезжает, лежавшее раньше не пишется снова', () => {
    const table = games(4), { second } = pass(table.rows, [], Infinity);
    for (let n = 4; n < 8; n++) table.sit(evening(n * 7), 4);
    const back = pass(table.rows, second, Infinity);
    expect(back.copy.filter(id => second.some(r => r.id === id))).toEqual([]);
    expect(back.second.filter(r => r.kind !== 'auto')).toHaveLength(8 * 12);
    for (let n = 0; n < 8; n++) expect(back.second.filter(r => r.day === dayOf(evening(n * 7)) && r.kind === 'auto').length).toBeGreaterThanOrEqual(12);
  });

  it('первая папка пуста или не прочиталась — вторая цела; копия прежней сборки не едет', () => {
    const { rows } = games(3), stay = left(rows);
    expect(toSecond([], stay, Infinity)).toEqual({ copy: [], drop: [] });
    expect(toSecond([copy(evening(0), 'auto', 1, { played: undefined })], [], Infinity).copy).toEqual([]);
  });
});

describe('команда', () => {
  const game = crypto.randomUUID(), id = 'a'.repeat(64);
  it('проходит', () => {
    for (const cmd of [{ kind: 'save' }, { kind: 'save', name: 'Перед драконом' }, { kind: 'delete', id }, { kind: 'return', id: 's:128' }, { kind: 'hero', id, hero: crypto.randomUUID() },
      { kind: 'apart', id }, { kind: 'apart', id, path: 'D:\\Копии' }, { kind: 'limit', gb: 1 }, { kind: 'second', path: null }, { kind: 'second', path: '/media/usb' },
      { kind: 'find', path: '/media/usb' }, { kind: 'repair', of: 'home', id }]) for (const open of ['home', game]) expect(saveAction.safeParse({ game: open, ...cmd }).success, cmd.kind).toBe(true);
  });
  it('не проходит', () => {
    for (const cmd of [{ kind: 'save' }, { game: '../x', kind: 'save' }, { game, kind: 'save', name: 'я'.repeat(61) }, { game, kind: 'save', name: 'а\nб' }, { game, kind: 'delete', id: '../x' }, { game, kind: 'delete', id: 'A'.repeat(64) },
      { game, kind: 'return', id: 's:0' }, { game, kind: 'return', id: 's:' }, { game, kind: 'limit', gb: 0 }, { game, kind: 'limit', gb: 1001 }, { game, kind: 'find', path: 'D:\\а\u0000б' },
      { game, kind: 'second', path: 'я'.repeat(1025) }, { game, kind: 'second' }, { game, kind: 'save', force: true }]) expect(saveAction.safeParse(cmd).success, JSON.stringify(cmd)).toBe(false);
  });
});
