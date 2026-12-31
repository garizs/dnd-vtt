import { isDeepStrictEqual } from 'node:util';

/** How a field returns when the GM undoes an entry of the journal. fields.ts
 * names one for every field. Later edits always win over the undone one:
 * - value: returns only if nobody has changed it since.
 * - amount: gives back the difference, so later damage stays. Never below zero.
 * - balance: the same, but tells the GM when a part has already been spent.
 * - list: only the entries this edit added or removed.
 * - mask: only the cells this edit changed. The flag is the meaning of an absent mask.
 * - record, rows, parts: every key separately. rows takes the key from the entry. With drop an
 *   added entry leaves even if somebody has changed it since.
 * - cost: only until the creature has acted again. `move` is spent by walking too.
 * - group: fields that make sense only together, handled in game-log.ts. */
export type Undo = false | 'value' | 'amount' | 'balance' | 'list'
  | { mask: boolean }
  | { record: Undo; optional?: true }
  // The key function receives entries of the described field.
  | { rows: (row: any) => string | number; parts?: Record<string, Undo>; drop?: true; optional?: true; ordered?: true }
  | { parts: Record<string, Undo>; empty?: object }
  | { cost: Undo; move?: true }
  | { group: 'place' | 'fight' | 'board' };

/** What one edit changed, small enough to keep: v is a whole value, n a
 * difference, p nested keys, l entries of a list, m a stretch of a mask. */
export type Patch =
  | { k: 'v'; from?: unknown; to?: unknown; at?: number }
  | { k: 'n'; by: number }
  | { k: 'p'; in: Record<string, Patch> }
  | { k: 'l'; out: [number, unknown][]; put: [number, unknown][] }
  | { k: 'm'; at: number; from: string; to: string; size: number };

type Dict = Record<string, unknown>;
const key = (value: unknown) => JSON.stringify(value) ?? '';
const plain = (value: unknown) => value && typeof value === 'object' ? JSON.parse(JSON.stringify(value)) as unknown : value;
/** A saved value has no undefined keys, a draft may. */
export const same = (a: unknown, b: unknown) => a === b
  || !!a && !!b && typeof a === 'object' && typeof b === 'object' && (isDeepStrictEqual(a, b) || isDeepStrictEqual(plain(a), plain(b)));

function whole(from: unknown, to: unknown): Patch | undefined {
  return same(from, to) ? undefined : { k: 'v', from, to };
}

function maskPatch(before: unknown, after: unknown, open: boolean): Patch | undefined {
  const size = String(before ?? after ?? '').length;
  const text = (mask: unknown) => String(mask ?? (open ? 'f' : '0').repeat(size)).toLowerCase();
  const from = text(before), to = text(after);
  // Another size is another map. Return the old mask only as a whole.
  if (from.length !== to.length) return whole(before, after);
  let at = 0, end = size;
  while (at < end && from[at] === to[at]) at++;
  while (end > at && from[end - 1] === to[end - 1]) end--;
  if (at < end) return { k: 'm', at, size, from: from.slice(at, end), to: to.slice(at, end) };
}

function listPatch(from: unknown[], to: unknown[]): Patch | undefined {
  const equal = (a: unknown, b: unknown) => a === b || key(a) === key(b);
  let at = 0, end = 0;
  const shorter = Math.min(from.length, to.length);
  while (at < shorter && equal(from[at], to[at])) at++;
  while (end < shorter - at && equal(from[from.length - 1 - end], to[to.length - 1 - end])) end++;
  // Cutting a doorway rebuilds every wall after it. Only real differences count.
  const count = new Map<string, number>();
  const middle = to.slice(at, to.length - end);
  for (const item of middle) count.set(key(item), (count.get(key(item)) ?? 0) + 1);
  const take = (item: unknown) => {
    const n = count.get(key(item)) ?? 0;
    if (n) count.set(key(item), n - 1);
    return !!n;
  };
  const out = from.slice(at, from.length - end).flatMap((item, i): [number, unknown][] => take(item) ? [] : [[at + i, item]]);
  const put = middle.flatMap((item, i): [number, unknown][] => take(item) ? [[at + i, item]] : []);
  if (out.length || put.length) return { k: 'l', out, put };
}

export function diff(undo: Undo, from: unknown, to: unknown): Patch | undefined {
  if (!undo || from === to) return;
  if (undo === 'value') return whole(from, to);
  if (undo === 'amount' || undo === 'balance') {
    return typeof from === 'number' && typeof to === 'number' ? { k: 'n', by: to - from } : whole(from, to);
  }
  if (undo === 'list') return listPatch((from ?? []) as unknown[], (to ?? []) as unknown[]);
  if ('cost' in undo) return diff(undo.cost, from, to);
  if ('mask' in undo) return maskPatch(from, to, undo.mask);
  if ('group' in undo) return;
  const inner: Record<string, Patch> = {};
  if ('rows' in undo) {
    const index = (rows: unknown) => new Map(((rows ?? []) as unknown[]).map((row, at) => [String(undo.rows(row)), { row, at }]));
    const before = index(from), after = index(to);
    // У перестановки значения строк неизменны. Запоминаем только порядок
    // ключей, чтобы при отмене не трогать поздние изменения самих эффектов.
    if (undo.ordered && before.size === after.size && [...before].every(([id, a]) => {
      const b = after.get(id);
      return b && same(a.row, b.row);
    })) return whole([...before.keys()], [...after.keys()]);
    for (const id of new Set([...before.keys(), ...after.keys()])) {
      const a = before.get(id), b = after.get(id);
      const patch = a && b && undo.parts ? diff({ parts: undo.parts }, a.row, b.row) : whole(a?.row, b?.row);
      if (patch) inner[id] = patch.k === 'v' && a && !b ? { ...patch, at: a.at } : patch;
    }
  } else {
    const parts = 'parts' in undo ? undo.parts : undefined;
    const empty = 'parts' in undo ? undo.empty : {};
    if (!empty && (!from || !to)) return whole(from, to);
    const before = (from ?? empty) as Dict, after = (to ?? empty) as Dict;
    for (const id of parts ? Object.keys(parts) : new Set([...Object.keys(before), ...Object.keys(after)])) {
      const patch = diff(parts ? parts[id]! : (undo as { record: Undo }).record, before[id], after[id]);
      if (patch) inner[id] = patch;
    }
  }
  if (Object.keys(inner).length) return { k: 'p', in: inner };
}

/** Whether an edit only spent something, and what: walking or more than that. */
export function costOf(undo: Undo, patch: Patch): { cost?: 'move' | 'act'; other: boolean } {
  if (undo && typeof undo === 'object') {
    if ('cost' in undo) return { cost: undo.move ? 'move' : 'act', other: false };
    if (patch.k === 'p') {
      const each = Object.entries(patch.in).map(([id, inner]) => costOf(
        // For rows, id identifies a resource or slot level. Its fields are one step deeper.
        'rows' in undo ? (undo.parts && inner.k === 'p' ? { parts: undo.parts } : 'value')
          : 'record' in undo ? undo.record : 'parts' in undo ? undo.parts[id] ?? 'value' : 'value', inner));
      const costs = each.map(e => e.cost);
      return { cost: costs.includes('act') ? 'act' : costs.find(Boolean), other: each.some(e => e.other) };
    }
  }
  return { other: true };
}

export type Reverting = {
  /** Somebody has changed this since. It stays as it is. */
  later(): void;
  /** A part of the award is already spent. */
  short(): void;
  /** Whether what the creature paid may return. */
  refund(move: boolean): boolean;
};

export function revert(undo: Undo, now: unknown, patch: Patch, on: Reverting): unknown {
  if (!undo) return now;
  if (typeof undo === 'object' && 'cost' in undo) {
    // A budget refreshed by a new turn has nothing to return and nothing to report.
    return on.refund(!!undo.move) ? revert(undo.cost, now, patch, { ...on, later() {} }) : now;
  }
  const refuse = () => { on.later(); return now; };
  switch (patch.k) {
    case 'v':
      if (typeof undo === 'object' && 'rows' in undo && undo.ordered &&
          Array.isArray(now) && Array.isArray(patch.from) && Array.isArray(patch.to)) {
        const old = patch.from, newer = patch.to;
        const members = new Set(old);
        if (members.size !== old.length || newer.length !== old.length || !newer.every(id => members.has(id))) return refuse();
        const retained = now.filter(e => members.has(undo.rows(e)));
        const current = retained.map(undo.rows);
        if (same(current, old)) return now;
        if (!same(current, newer)) return refuse();
        const map = new Map(retained.map(e => [undo.rows(e), e]));
        let i = 0;
        return now.map(e => members.has(undo.rows(e)) ? map.get(old[i++]) : e);
      }
      if (same(now, patch.to)) return patch.from;
      return same(now, patch.from) ? now : refuse();
    case 'n':
      if (typeof now !== 'number') return refuse();
      if (undo === 'balance' && now < patch.by) on.short();
      return Math.max(0, now - patch.by);
    case 'm': {
      const { at, size, from, to } = patch;
      const mask = String(now ?? (typeof undo === 'object' && 'mask' in undo && undo.mask ? 'f' : '0').repeat(size)).toLowerCase();
      if (mask.length !== size) return refuse();
      const digit = (text: string, i: number) => Number.parseInt(text[i]!, 16);
      const part = Array.from(from, (_, i) => {
        const changed = digit(from, i) ^ digit(to, i);
        return ((digit(mask, at + i) & ~changed) | (digit(from, i) & changed)).toString(16);
      }).join('');
      return mask.slice(0, at) + part + mask.slice(at + from.length);
    }
    case 'l': {
      const list = [...(now ?? []) as unknown[]];
      const places = new Map<string, number[]>();
      if (patch.put.length) list.forEach((item, i) => {
        const id = key(item), known = places.get(id);
        if (known) known.push(i); else places.set(id, [i]);
      });
      const gone = new Set<number>();
      for (const [, item] of patch.put) {
        const at = places.get(key(item))?.pop();
        if (at === undefined) on.later(); else gone.add(at);
      }
      const result = list.filter((_, i) => !gone.has(i));
      for (const [at, item] of patch.out) result.splice(Math.min(at, result.length), 0, item);
      return result;
    }
    case 'p': {
      if (typeof undo !== 'object') return refuse();
      if ('rows' in undo) {
        const list = [...(now ?? []) as unknown[]];
        for (const [id, inner] of Object.entries(patch.in)) {
          const at = list.findIndex(row => String(undo.rows(row)) === id);
          const row = at < 0 ? undefined : list[at];
          if (inner.k === 'v') {
            const old = undo.drop && inner.from === undefined ? undefined : revert('value', row, inner, on);
            if (old === row) continue;
            if (old === undefined) list.splice(at, 1);
            else if (at < 0) list.splice(Math.min(inner.at ?? list.length, list.length), 0, old);
            else list[at] = old;
          } else if (row === undefined || !undo.parts) on.later();
          else list[at] = revert({ parts: undo.parts }, row, inner, on);
        }
        return (now === undefined || undo.optional) && !list.length ? undefined : list;
      }
      if (!('parts' in undo) && !('record' in undo)) return refuse();
      const empty = 'parts' in undo ? undo.empty : {};
      if (now == null && !empty) return refuse();
      const result: Dict = { ...(now ?? empty) as Dict };
      for (const [id, inner] of Object.entries(patch.in)) {
        const value = revert('parts' in undo ? undo.parts[id] ?? false : undo.record, result[id], inner, on);
        if (value === undefined) delete result[id];
        else result[id] = value;
      }
      return 'record' in undo && undo.optional && !Object.keys(result).length ? undefined : result;
    }
  }
}
