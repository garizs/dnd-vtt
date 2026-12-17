import type { Character } from '@sheet/rules/character';
import { sameTableResources } from '@sheet/state/store';
import { heroProfile as deriveProfile } from '@sheet/table/profile';
import { heroProfile } from '@vtt/shared/table/profile.ts';
import { buildTag } from '@vtt/shared/table/reconcile.ts';

export function localBuild(hero: Character) {
  try {
    const profile = heroProfile.parse(deriveProfile(hero));
    return { profile, tag: buildTag(profile) };
  } catch { return; }
}

// A GM adjustment of max HP or rage can change the derived profile itself.
// Remember both tags to recognise our own write on reconnect. Keep this small
// hint separate from the hero file. It contains no seat credential or resources.
type Receipt = { self: string; table: string; local: string; updatedAt: number; transferId?: string };
const memory = new Map<string, Receipt>();
const pending = new WeakMap<Character, Receipt>();
const key = (id: string) => 'sheet.confirmed.v1.' + id;

// The immutable character sent to the lobby is a baseline only for that request.
// A restored seat can predate its first checkpoint (reload while deciding, or a
// failed write). Without either baseline, differing values need an explicit choice.
export function needsResourceChoice(local: Character, current: Character, receipt?: Receipt, submitted?: Character) {
  const sent = submitted?.id === local.id ? submitted : undefined;
  const unverified = receipt ? receipt.updatedAt !== local.updatedAt : !sent;
  const edited = sent && sent !== local && !sameTableResources(sent, local);
  return !!(unverified || edited) && !sameTableResources(local, current);
}

export function lastReceipt(id: string, self: string, table: string,
  { transferId, previous }: { transferId?: string; previous?: string } = {}) {
  let receipt = memory.get(id);
  if (!receipt) {
    try { receipt = JSON.parse(localStorage.getItem(key(id)) ?? 'null'); } catch { return; }
  }
  if (receipt?.self === self && receipt.transferId === transferId && typeof receipt.local === 'string'
      && (receipt.table === table || receipt.local === previous)
      && Number.isSafeInteger(receipt.updatedAt)) return receipt;
}

export function rememberReceipt(hero: Character, self: string, table: string, local: string, durable: boolean) {
  const receipt = { self, table, local, updatedAt: hero.updatedAt, transferId: hero.transferId };
  memory.set(hero.id, receipt);
  pending.set(hero, receipt);
  if (durable) flushReceipt(hero);
}

// Only retry a receipt after the same version of the hero has reached storage.
export function flushReceipt(hero: Character) {
  const receipt = pending.get(hero);
  if (!receipt || memory.get(hero.id) !== receipt) return;
  try {
    localStorage.setItem(key(hero.id), JSON.stringify(receipt));
    pending.delete(hero);
  } catch { /* The live session can continue. The sheet reports any failed hero write separately. */ }
}
