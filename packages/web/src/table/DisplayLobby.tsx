import { msg } from './i18n.ts';
import type { ReactNode } from 'react';
import { UsersRound } from 'lucide-react';
import type { Token, View } from '../../../shared/src/table/protocol.ts';
import { Avatar } from './Board.tsx';
import { HeroSymbol, classNameOf } from './HeroSymbol.tsx';

type Props = { view: Pick<View, 'tokens' | 'online'>; images: Map<string, string> };
const text = { connected: msg('В сети'), waiting: msg('Ждём игроков') };

export function DisplayPortrait({ token, images }: Props & { token: Token }) {
  return <span className="display-portrait" aria-hidden="true">
    <Avatar token={token} images={images} />
    <HeroSymbol token={token} display />
  </span>;
}

export function DisplayLobby({ view, images, children }: Props & { children: ReactNode }) {
  // The GM preview shares an image cache with the private board. Only a
  // portrait reference in this public frame authorises its use on the TV.
  const heroes = view.tokens.filter(t => t.kind === 'hero' && !t.hidden && view.online?.includes(t.id));
  return <aside className="display-lobby" data-testid="display-lobby">
    {children}
    <section className="display-guests">
      <h3><UsersRound />{heroes.length ? text.connected + ' · ' + heroes.length : text.waiting}</h3>
      {!!heroes.length && <ul>
        {heroes.map(token => <li key={token.id} data-testid="display-hero">
          <DisplayPortrait {...{ token, view, images }} />
          <span>{token.name}{classNameOf(token) && <small>{classNameOf(token)}</small>}</span>
        </li>)}
      </ul>}
    </section>
  </aside>;
}
