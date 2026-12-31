import { bladeOf } from '@garizs/dnd-core/weapons';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import type { Admission } from '@vtt/shared/table/protocol.ts';
import { heroSourceLimit as limit } from './fields.ts';
import type { Campaign } from './locations.ts';

type Binding = NonNullable<Campaign['sheets']>[string];
/** Names are compared without case and without what only looks different. */
export const fold = (name: string) => name.normalize('NFKC').toLowerCase();
const fields = new Set([
  'v', 'id', 'name', 'createdAt', 'updatedAt', 'raceId', 'subraceId', 'backgroundId', 'customBackground',
  'classes', 'base', 'raceBonusChoice', 'hpMethod', 'asi', 'skills', 'expertise', 'extraProfs', 'languages',
  'choices', 'spells', 'spellSets', 'hp', 'hitDiceUsed', 'deathSaves', 'slotsUsed', 'pactUsed', 'used', 'conditions',
  'exhaustion', 'concentration', 'concentrationSlot', 'inspiration', 'toggles', 'supplement',
  'vitals', 'profiles', 'resourceEffects', 'tableRest',
  'created', 'startingGear', 'companions', 'resourceHistory', 'log',
]);
// The texts of the owner have a way of their own and never come inside this copy.
const privateField = new Set(['__proto__', 'prototype', 'constructor', 'notes', 'story', 'owners', 'password', 'sessionKey']);

// Opaque build choices are not a source of game statistics. The receiving
// sheet validates its catalogue and calculates the build again before use.
export function validSource(text: string, id: string) {
  if (Buffer.byteLength(text) > limit) return false;
  try {
    const data = JSON.parse(text, (key, value) => {
      if (privateField.has(key)) throw Error();
      return value;
    });
    return data?.v === 1 && data.id === id && typeof data.name === 'string'
      && Array.isArray(data.classes) && data.classes.length > 0 && Object.keys(data).every(key => fields.has(key));
  } catch { return false; }
}

// Avoid repeating portraits, possessions or uncompressed catalogue data
// in each journal entry. A ZIP is untrusted, so bound decompression too.
export function packSource(text: string) {
  return deflateRawSync(text).toString('base64');
}
export function unpack(source: string) {
  return inflateRawSync(Buffer.from(source, 'base64'), { maxOutputLength: limit }).toString('utf8');
}
/** PHB RU, с. 107. В закрытой копии нас интересует лишь выбор клинка. У созданного предмета
 * номер из описи свежее этой копии, в частности после смены формы посреди хода. */
function bladeChoice(character: string) {
  const choice = JSON.parse(character)?.profiles?.powers?.blade;
  return typeof choice === 'string' ? choice : undefined;
}
function previousBlade({ saved, profile }: Binding) {
  if (saved) {
    try { return bladeChoice(unpack(saved.character)); }
    catch { return; } // Повреждённая личная копия не останавливает бой и не даёт новую атаку.
  }
  return profile.attacks.find(arm => arm.pactWeapon)?.id;
}
export function restoreBlade(binding: Binding) {
  const { profile } = binding;
  if (!profile.attacks.some(a => a.pactWeapon || a.magical)) return;
  const blade = bladeOf(profile, previousBlade(binding));
  for (const arm of profile.attacks) {
    if (arm.id === blade) arm.pactWeapon = true;
    else delete arm.pactWeapon;
  }
}
/** Правка героя, инвентаря и отдых не являются ритуалом смены привязки. */
export function keepsBlade(binding: Binding, profile: Binding['profile'], character?: string) {
  const previous = previousBlade(binding);
  const uid = profile.attacks.find(a => a.pactWeapon)?.id;
  if (bladeOf(profile, previous) !== uid) return false;
  if (!uid && previous && profile.attacks.some(a => a.id === previous) && binding.profile.attacks.some(a => a.id === previous && a.pactWeapon)) return false;
  if (character === undefined) return true;
  const choice = bladeChoice(character);
  return choice === previous || choice === uid || !choice && !uid;
}

/** The books of the owner have a place of their own beside the copy. Without any the text stays as it is. */
export function splitSource(text: string): { character: string; books?: string } {
  const { supplement, ...character } = JSON.parse(text) as Record<string, unknown>;
  return supplement === undefined ? { character: text } : { character: JSON.stringify(character), books: JSON.stringify(supplement) };
}
/** A new copy from a phone that sends the books inside. The table that keeps them apart does not need them twice. */
export const copyFor = ({ saved }: Binding, character: string) => packSource(saved?.books ? splitSource(character).character : character);

export function validSavedHero(binding: Binding) {
  try {
    return !binding.saved || !!binding.profile.inventory
      && validSource(unpack(binding.saved.character), binding.profile.characterId);
  } catch { return false; }
}

export function admission(campaign: Campaign, campaignId: string, hero: string, returning: boolean, portrait?: string): Admission | undefined {
  const binding = campaign.sheets?.[hero];
  if (!binding?.saved) return;
  const { characterId, transferId, name } = binding.profile;
  // Without a nickname the name of the hero opens the seat as well.
  const { nickname = name, character, exportedAt } = binding.saved;
  return {
    nickname, characterId, name, transferId, exportedAt, campaignId, campaign: campaign.name ?? 'Первая кампания',
    ...(returning && { character: unpack(character), portrait }),
  };
}
