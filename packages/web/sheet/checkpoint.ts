import type { Character } from '@sheet/rules/character';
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
type Receipt = { self: string; table: string; local: string; updatedAt: number };
const memory = new Map<string, Receipt>();
const key = (id: string) => 'sheet.confirmed.v1.' + id;

export function lastReceipt(id: string, self: string, table: string) {
  let receipt = memory.get(id);
  if (!receipt) {
    try { receipt = JSON.parse(localStorage.getItem(key(id)) ?? 'null'); } catch { return; }
  }
  if (receipt?.self === self && receipt.table === table && typeof receipt.local === 'string'
      && Number.isSafeInteger(receipt.updatedAt)) return receipt;
}

export function rememberReceipt(hero: Character, self: string, table: string, local: string, durable: boolean) {
  const receipt = { self, table, local, updatedAt: hero.updatedAt };
  memory.set(hero.id, receipt);
  if (!durable) return;
  try { localStorage.setItem(key(hero.id), JSON.stringify(receipt)); }
  catch { /* The live session can continue. The sheet reports any failed hero write separately. */ }
}
