import { Circle, Crown, Diamond, Heart, Moon, Star, Triangle, Zap } from 'lucide-react';
import type { Token, View } from '@vtt/shared/table/protocol.ts';

const symbols = [Star, Heart, Diamond, Moon, Crown, Triangle, Zap, Circle];
const visibleHero = (token: Token) => token.kind === 'hero' && !token.hidden;

// A GM's private roster can include heroes behind fog. Number only the public
// frame, in roster order, regardless of who is online or whose turn it is.
export function HeroSymbol({ token, view, display }: {
  token: Token; view: Pick<View, 'tokens' | 'preview' | 'locationId'>; display?: boolean;
}) {
  if (!visibleHero(token)) return null;
  const roster = view.preview && view.preview.locationId === view.locationId ? view.preview : view;
  const Icon = symbols[roster.tokens.filter(visibleHero).findIndex(t => t.id === token.id)];
  if (!Icon) return null;
  const facing = token.figure?.facing ?? 0;
  return <Icon className={display ? 'display-symbol' : 'hero-symbol'}
    data-flip={facing >= 20 && facing <= 75 || undefined} aria-hidden="true" />;
}
