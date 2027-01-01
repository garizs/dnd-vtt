import { typeArt } from '@vtt/shared/table/bestiary.ts';
import type { Token } from '@vtt/shared/table/protocol.ts';
import type { Scene } from '../locations.ts';
import { bookCreatures } from '@garizs/dnd-core/book';

// Keys of the drawings registry of @garizs/dnd-ui. The server only names a drawing, the
// screens hold the files. art.test.ts checks every key against the registry.

/** Creatures that look like a beast or a class although their type says nothing about it. */
const faces: Readonly<Record<string, string>> = {
  'hell-hound': 'beast:mastiff', 'death-dog': 'beast:mastiff', 'winter-wolf': 'beast:dire-wolf', worg: 'beast:dire-wolf',
  werewolf: 'beast:wolf', 'phase-spider': 'beast:giant-spider', ettercap: 'beast:giant-wolf-spider',
  'swarm-of-bats': 'beast:bat', 'swarm-of-rats': 'beast:rat', 'swarm-of-ravens': 'beast:raven',
  'swarm-of-poisonous-snakes': 'beast:poisonous-snake', 'swarm-of-insects': 'beast:giant-centipede', 'swarm-of-quippers': 'beast:quipper',
  'air-elemental': 'beast:air-elemental', 'earth-elemental': 'beast:earth-elemental', 'water-elemental': 'beast:water-elemental',
  // The only two beasts of the SRD without a drawing of their own.
  'giant-ape': 'beast:ape', 'tyrannosaurus-rex': 'beast:giant-lizard',
  'cult-fanatic': 'badge:trickery', cultist: 'badge:trickery', mage: 'badge:wizard', archmage: 'badge:wizard',
  priest: 'badge:cleric', acolyte: 'badge:cleric', druid: 'badge:druid', berserker: 'badge:barbarian',
  assassin: 'badge:rogue', spy: 'badge:rogue', scout: 'badge:ranger',
};
const typeOf = new Map(bookCreatures.map(m => [m.id, m.type]));

/** type is the one of the SRD in English: «beast», «undead». */
export const creatureArt = (srd: string, type: string): string | undefined =>
  faces[srd] ?? (type === 'beast' ? 'beast:' + srd : typeArt(type));

/** Чужой облик виден всем: превращённый в медведя стоит на поле медведем, пока облик не спадёт. */
export function shapeArt(scene: Pick<Scene, 'engine'>, id: string): string | undefined {
  const form = scene.engine?.active.find(a => a.kind === 'form' && a.bearer === id && !a.hidden);
  if (form?.kind !== 'form') return;
  const srd = form.into.replace(/^creature:/, ''), type = typeOf.get(srd);
  return type && creatureArt(srd, type);
}

export function artOf({ id, kind, stats, record }: Pick<Token, 'id' | 'kind' | 'stats' | 'record'>, scene?: Pick<Scene, 'engine'>): string | undefined {
  if (kind === 'mob' && record) return record.art ?? typeArt(record.type);
  const srd = kind === 'mob' ? stats?.creature?.srd : undefined, type = srd && typeOf.get(srd);
  if (type) return creatureArt(srd, type);
  // Духа из описания заклинания в бестиарии нет: рисунок ему даёт вид существа.
  const called = kind === 'mob' ? scene?.engine?.actors[id] : undefined;
  return called?.summonedBy && !called.species ? typeArt(called.type) : undefined;
}
