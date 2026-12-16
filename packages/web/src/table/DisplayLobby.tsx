import { msg } from './i18n.ts';
import type { ReactNode } from 'react';
import { Circle, Crown, Diamond, Heart, Moon, Star, Triangle, UsersRound, Zap } from 'lucide-react';
import type { Token, View } from '@vtt/shared/table/protocol.ts';
import { Avatar } from './Board.tsx';

type Props = { view: Pick<View, 'tokens' | 'online'>; images: Map<string, string> };
const text = { connected: msg('В сети'), waiting: msg('Ждём игроков') };
const symbols = [Star, Heart, Diamond, Moon, Crown, Triangle, Zap, Circle];
const publicHero = (token: Token) => token.kind === 'hero' && !token.hidden;

// Two heroes may share a colour, an initial or even the same portrait. Assign
// symbols in public roster order, independent of initiative and connectivity.
export function DisplayPortrait({ token, view, images }: Props & { token: Token }) {
  const Symbol = publicHero(token)
    ? symbols[view.tokens.filter(publicHero).findIndex(t => t.id === token.id)] : undefined;
  return <span className="display-portrait" aria-hidden="true">
    <Avatar token={token} images={images} />
    {Symbol && <Symbol className="display-symbol" />}
  </span>;
}

export function DisplayLobby({ view, images, children }: Props & { children: ReactNode }) {
  // The GM preview shares an image cache with the private board. Only a
  // portrait reference in this public frame authorises its use on the TV.
  const heroes = view.tokens.filter(t => publicHero(t) && view.online?.includes(t.id));
  return <aside className="display-lobby" data-testid="display-lobby">
    {children}
    <section className="display-guests">
      <h3><UsersRound />{heroes.length ? text.connected + ' · ' + heroes.length : text.waiting}</h3>
      {!!heroes.length && <ul>
        {heroes.map(token => <li key={token.id} data-testid="display-hero">
          <DisplayPortrait {...{ token, view, images }} />
          <span>{token.name}</span>
        </li>)}
      </ul>}
    </section>
  </aside>;
}
