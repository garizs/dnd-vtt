import { speedAfterExhaustion } from '@garizs/dnd-core/character';
import { buildTag } from '@vtt/shared/table/reconcile.ts';
import type { Campaign } from './locations.ts';

// For the portable sheet, mirror the table-owned condition into its build
// comparison. Speed is halved once, never once per reconnect (PHB 2014 p. 291).
export function reflectExhaustion(binding: NonNullable<Campaign['sheets']>[string], amount = 0) {
  const { profile } = binding;
  if (!profile.inventory || (profile.travel?.conditions?.exhaustion ?? 0) === amount) return;
  const travel = profile.travel ??= { walk: profile.speed };
  travel.conditions = { ...travel.conditions, exhaustion: amount || undefined };
  profile.speed = speedAfterExhaustion(travel.walk, amount);
  binding.build = buildTag(profile);
  binding.revision++;
}
