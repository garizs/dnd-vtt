import { createHash } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import { z } from 'zod';
import { nickname, type Admission, type Command } from '@vtt/shared/table/protocol.ts';
import type { Campaign } from './locations.ts';
import { resultFor } from './session-results.ts';

type Binding = NonNullable<Campaign['sheets']>[string];
type Request = Extract<Command, { type: 'returnHero' }>;
const limit = 1024 * 1024;
const fold = (name: string) => name.normalize('NFKC').toLowerCase();
const digest = (key: string, scope: string) => createHash('sha256').update(scope).update('\0').update(key).digest('hex');
const fields = new Set([
  'v', 'id', 'name', 'createdAt', 'updatedAt', 'raceId', 'subraceId', 'backgroundId', 'customBackground',
  'classes', 'base', 'raceBonusChoice', 'hpMethod', 'asi', 'skills', 'expertise', 'extraProfs', 'languages',
  'choices', 'spells', 'hp', 'hitDiceUsed', 'deathSaves', 'slotsUsed', 'pactUsed', 'used', 'conditions',
  'exhaustion', 'concentration', 'concentrationSlot', 'inspiration', 'toggles', 'supplement',
]);
const privateField = new Set(['__proto__', 'prototype', 'constructor', 'notes', 'story', 'log', 'owners', 'password', 'sessionKey']);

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
function unpack(source: string) {
  return inflateRawSync(Buffer.from(source, 'base64'), { maxOutputLength: limit }).toString('utf8');
}
export const savedHero = z.strictObject({
  nickname, exportedAt: z.int().nonnegative(), character: z.string().min(1).max(2 * limit),
});
export function validSavedHero(binding: Binding) {
  try {
    return !binding.saved || !!binding.profile.inventory
      && validSource(unpack(binding.saved.character), binding.profile.characterId);
  } catch { return false; }
}

// A proof only works for the exact hero in this active campaign. A claim
// without a matching credential takes the same waiting path for every name.
export function knownSeat(campaign: Campaign, { nickname, proof, borrow }: Request, scope: string) {
  if (!proof || borrow) return;
  const binding = campaign.sheets?.[proof.hero];
  if (binding?.saved && fold(binding.saved.nickname) === fold(nickname)
      && binding.profile.characterId === proof.characterId && binding.access === digest(proof.key, scope)) return proof.hero;
}

export function validLogin(binding: Binding | undefined, key: string, scope: string) {
  return !binding?.saved || binding.access === digest(key, scope);
}

export function candidates(campaign: Campaign, name: string, borrow?: boolean) {
  const busy = new Set(Object.values(campaign.owners));
  return Object.entries(campaign.sheets ?? {}).flatMap(([id, binding]) => binding.saved
    && (borrow ? !binding.access && !busy.has(id) : fold(binding.saved.nickname) === fold(name))
    ? [{ id, characterId: binding.profile.characterId }] : []);
}

export function continueSeat(campaign: Campaign, hero: string, name: string) {
  const binding = campaign.sheets![hero]!;
  if (resultFor(campaign, hero)) binding.continued = true;
  delete binding.closed;
  binding.saved!.nickname = name;
}

export function grantSeat(campaign: Campaign, hero: string, key: string, scope: string) {
  for (const [k, owner] of Object.entries(campaign.owners)) if (owner === hero) delete campaign.owners[k];
  campaign.owners[key] = hero;
  const binding = campaign.sheets?.[hero];
  if (binding?.saved) binding.access = digest(key, scope);
}

export function admission(campaign: Campaign, campaignId: string, hero: string, returning: boolean, portrait?: string): Admission | undefined {
  const binding = campaign.sheets?.[hero];
  if (!binding?.saved) return;
  const { nickname, character, exportedAt } = binding.saved;
  const { characterId, transferId, name } = binding.profile;
  return {
    nickname, characterId, name, transferId, exportedAt, campaignId, campaign: campaign.name ?? 'Первая кампания',
    ...(returning && { character: unpack(character), portrait }),
  };
}
