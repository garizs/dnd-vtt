import { Axe, Music, Sun, Leaf, Swords, Hand, Shield, BowArrow, VenetianMask, Flame, Eye, BookOpen, Wrench } from 'lucide-react';
import type { Token } from '../../../shared/src/table/protocol.ts';
import type { ClassEmblem } from '../../../shared/src/table/footprint.ts';
import { testId } from '../../../shared/src/table/test-ids.ts';
import { msg } from './i18n.ts';

// Same motifs and primary class as the sheet portrait. No inference from
// prepared spells, a monster's name or its position in a filtered roster.
export const emblems = {
  barbarian: [Axe, msg('Варвар')], bard: [Music, msg('Бард')], cleric: [Sun, msg('Жрец')],
  druid: [Leaf, msg('Друид')], fighter: [Swords, msg('Воин')], monk: [Hand, msg('Монах')],
  paladin: [Shield, msg('Паладин')], ranger: [BowArrow, msg('Следопыт')], rogue: [VenetianMask, msg('Плут')],
  sorcerer: [Flame, msg('Чародей')], warlock: [Eye, msg('Колдун')], wizard: [BookOpen, msg('Волшебник')],
  artificer: [Wrench, msg('Изобретатель')],
} as const satisfies Record<ClassEmblem, readonly [typeof Axe, string]>;

export function classNameOf(token: Token) {
  return token.figure?.emblem && emblems[token.figure.emblem][1];
}

export function HeroSymbol({ token }: { token: Token }) {
  const id = token.figure?.emblem;
  if (!id) return null;
  const [Icon, name] = emblems[id];
  const facing = token.figure?.facing ?? 0;
  return <Icon className="hero-symbol" data-testid={testId('hero-emblem')} strokeWidth={2.6}
    data-emblem={id} data-flip={facing >= 20 && facing <= 75 || undefined} aria-hidden="true">
    <title>{name}</title>
  </Icon>;
}
