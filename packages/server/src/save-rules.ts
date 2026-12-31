import type { SaveKind, SaveRow } from '@vtt/shared/table/saves.ts';

/* Which saves stay and which go: docs/rework/saves.md, «Сколько хранить». Only lists in and out: no disk and no clock here.
 * Hours and days are counted by play, not by the calendar: neither a month without a game nor the GM preparing alone
 * pushes the former games out. */

/** hash: the snapshot. apart: the texts kept beside it. played: milliseconds of play, a copy of a former build has none.
 * blobs: parts of the copy, a map is shared by many. size: its own description. missing: maps that did not fit. */
export type Kept = Pick<SaveRow, 'id' | 'row' | 'at' | 'day' | 'missing'> & {
  kind: SaveKind; hash: string; apart?: string; played?: number; blobs: { hash: string; bytes: number }[]; size: number;
};

const spell = 20 * 60_000, lately = 2 * 60 * 60_000, gameDays = 10, lastCopies = 3, libraryDays = 10;

const rank = (kind: SaveKind) => kind === 'own' ? 2 : kind === 'auto' ? 0 : 1;
const byName = (a: Kept, b: Kept) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
/** By the number of the action first: the clock of the computer can be set wrong for an evening. */
const newest = (a: Kept, b: Kept) => b.row - a.row || b.at - a.at || rank(b.kind) - rank(a.kind) || byName(a, b);
const poor = (r: Kept) => !!r.missing?.length;
const stronger = (a: Kept, b: Kept) => rank(b.kind) - rank(a.kind) || Number(poor(a)) - Number(poor(b)) || b.at - a.at || byName(a, b);
/** With the day: six in the morning is inside of the twenty minutes where the time zone has a half hour. */
const slot = (r: Kept) => `${r.day} ${Math.floor(r.at / spell)}`;

/** Newest first. Of one state every own one stays and one moment beside them: the GM deletes an own one, and «Перед боем» is
 * still there. An automatic one gives way to both. Of equal ones the latest stays.
 * Another day keeps its own copy of the same state, or a launch a month later would take the end of the last game.
 * A copy with all maps does not give way to one without them. */
function single(rows: readonly Kept[]): Kept[] {
  const whole = new Map<string, boolean>();
  return [...rows].sort(stronger).filter(r => {
    const state = [r.day, r.row, r.hash, r.apart].join(), own = `own ${state}`, rest = `rest ${state}`;
    const over = r.kind === 'own' ? [] : r.kind === 'auto' ? [own, rest] : [rest];
    if (over.some(key => whole.get(key)) || poor(r) && over.some(key => whole.has(key))) return false;
    const mine = r.kind === 'own' ? own : rest;
    whole.set(mine, whole.get(mine) || !poor(r));
    return true;
  }).sort(newest);
}

/** Never goes, whatever the room: own ones, the last three, the last one of every day. list: newest first. */
function always(list: readonly Kept[]): Set<string> {
  const days = new Set<string>();
  return new Set(list.filter((r, i) => {
    const last = !days.has(r.day);
    days.add(r.day);
    return last || i < lastCopies || r.kind === 'own';
  }).map(r => r.id));
}

/** What stays if there is room for everything. */
export function keep(rows: readonly Kept[]): Set<string> {
  const list = single(rows), out = always(list), now = list[0];
  if (!now) return out;
  // Play is counted by its growth: the clock of a campaign rebuilt from a copy starts anew, and its next games are still games.
  const games = new Set<string>(), played = new Map<string, number>();
  let total = 0, clock = 0;
  for (const r of list.toReversed()) {
    if (r.played === undefined || r.played > clock) games.add(r.day);
    total += Math.max(0, (r.played ?? clock) - clock);
    clock = r.played ?? clock;
    played.set(r.id, total);
  }
  // Ten days of play and everything after the first of them. Fewer have been played: every day so far.
  const seen = new Set<string>(), recent = new Set<string>(), slots = new Set<string>();
  let left = gameDays;
  for (const r of list) {
    const game = games.has(r.day);
    if (!seen.has(r.day)) {
      seen.add(r.day);
      if (left > 0) recent.add(r.day);
      if (game) left--;
    }
    if (!recent.has(r.day)) continue;
    if (r.kind !== 'auto') { out.add(r.id); continue; }
    // The GM alone: automatic copies serve only until the day is over.
    if (!game && r.day !== now.day) continue;
    const fresh = game ? total - played.get(r.id)! <= lately : now.at - r.at <= lately;
    if (fresh || !slots.has(slot(r))) out.add(r.id);
    slots.add(slot(r));
  }
  return out;
}

/** In which order they go when there is no room: automatic ones with another in the same twenty minutes, the other
 * automatic ones, then moments. The oldest first. What never goes is not here. */
export function leaving(rows: readonly Kept[]): string[] {
  const safe = always(single(rows)), near = new Map<string, number>();
  for (const r of rows) if (r.kind === 'auto') near.set(slot(r), (near.get(slot(r)) ?? 0) + 1);
  const close: string[] = [], alone: string[] = [], moments: string[] = [];
  for (const r of [...rows].sort(newest).reverse()) {
    if (safe.has(r.id)) continue;
    const count = near.get(slot(r)) ?? 0;
    if (r.kind !== 'auto') moments.push(r.id);
    else if (count > 1) { close.push(r.id); near.set(slot(r), count - 1); }
    else alone.push(r.id);
  }
  return [...close, ...alone, ...moments];
}

/** What stays within the room. The one that would go last is placed first, so a copy with a heavy map that does not fit
 * takes nothing else with it. A part shared by several copies is weighed once. */
export function fit(rows: readonly Kept[], room: number): Set<string> {
  const ids = keep(rows), left = new Map(rows.filter(r => ids.has(r.id)).map(r => [r.id, r]));
  const order = leaving([...left.values()]).reverse(), optional = new Set(order);
  const out = new Set<string>(), parts = new Set<string>();
  let used = 0;
  const place = (r: Kept, must: boolean) => {
    const more = new Map(r.blobs.filter(b => !parts.has(b.hash)).map(b => [b.hash, b.bytes]));
    const size = [...more.values()].reduce((sum, bytes) => sum + bytes, r.size);
    if (!must && used + size > room) return;
    used += size;
    for (const hash of more.keys()) parts.add(hash);
    out.add(r.id);
  };
  for (const r of left.values()) if (!optional.has(r.id)) place(r, true);
  for (const id of order) place(left.get(id)!, false);
  return out;
}

/** The library: the last three copies and the last one of each of the ten last days there are. */
export function keepLibrary(rows: readonly Kept[]): Set<string> {
  const days = new Set<string>();
  return new Set([...rows].sort(newest).filter((r, i) => {
    const last = !days.has(r.day) && days.size < libraryDays;
    if (last) days.add(r.day);
    return last || i < lastCopies;
  }).map(r => r.id));
}
/** The same in the second folder. Copies of the library are small and few, so they go whatever the limit. */
export function libraryToSecond(main: readonly Kept[], second: readonly Kept[]): { copy: string[]; drop: string[] } {
  const has = new Set(second.map(r => r.id)), more = main.filter(r => !has.has(r.id)), stay = keepLibrary([...second, ...more]);
  return { copy: more.filter(r => stay.has(r.id)).sort(newest).map(r => r.id), drop: second.filter(r => !stay.has(r.id)).map(r => r.id) };
}

/** The second folder: own ones, moments and one automatic copy in twenty minutes. copy: newest first, the stick may be pulled out halfway. */
export function toSecond(main: readonly Kept[], second: readonly Kept[], room: number): { copy: string[]; drop: string[] } {
  // Copies of former builds hold the keys of the phones themselves and never leave this computer.
  const ours = main.filter(r => r.played !== undefined);
  let there: Kept[] = [...second];
  // What has gone can make room for what did not fit. Settled here, or the next pass would write again without anything new.
  // Four turns were the most in 120 000 random pairs of folders, the limit is only against hanging.
  for (let turn = 0; turn < 20; turn++) {
    const has = new Set(there.map(r => r.id)), live = single([...there, ...ours.filter(r => !has.has(r.id))]);
    const taken = new Set(live.filter(r => r.kind === 'auto' && has.has(r.id)).map(slot));
    const all = [...there];
    for (const r of live.toReversed()) {
      if (has.has(r.id) || r.kind === 'auto' && taken.has(slot(r))) continue;
      if (r.kind === 'auto') taken.add(slot(r));
      all.push(r);
    }
    const stay = fit(all, room);
    if (stay.size === has.size && there.every(r => stay.has(r.id))) break;
    there = all.filter(r => stay.has(r.id));
  }
  const before = new Set(second.map(r => r.id)), after = new Set(there.map(r => r.id));
  return { copy: there.filter(r => !before.has(r.id)).sort(newest).map(r => r.id), drop: second.filter(r => !after.has(r.id)).map(r => r.id) };
}
