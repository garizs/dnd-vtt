import { Face } from '@garizs/dnd-ui/table/base';
import type { ReactNode } from 'react';
import type { Token, View } from '@vtt/shared/table/protocol.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { faceOf, type Pictures } from './battle-model.ts';
import { classNameOf } from './HeroSymbol.tsx';
import { msg } from './i18n.ts';
import { Invite } from './Invite.tsx';
import { GmUi } from './Ui.tsx';
import '../tv/tv-lobby.css';

type Props = { view: View; images: Pictures };

/** Who is on the line. Under the curtain the table sends the faces alone, and the GM's own frame has the heroes themselves.
 * The GM preview shares an image cache with the private board: only a hero of this public frame shows a portrait here. */
function guestsOf(view: View): Token[] {
  return view.faces?.map(face => ({ ...face, kind: 'hero' as const, x: 0, y: 0 })) ?? view.tokens.filter(t => t.kind === 'hero' && !t.hidden && view.online?.includes(t.id));
}
function Guests({ view, images }: Props) {
  const heroes = guestsOf(view);
  return <section className="tv-guests">
    <h2>{heroes.length ? msg`За столом · ${heroes.length}` : msg('Ждём игроков')}</h2>
    {!!heroes.length && <ul role="list">{heroes.map(token => {
      const { side: _, fate: __, ...face } = faceOf(token, images);
      return <li key={token.id} data-testid={testId('display-hero')}><Face unit={face} size={96} /><span><b>{token.name}</b>{classNameOf(token) && <small>{classNameOf(token)}</small>}</span></li>;
    })}</ul>}
  </section>;
}

/** Beside the map: the QR and the faces under it. */
export function DisplayLobby({ view, images }: Props): ReactNode {
  return <aside className="display-lobby" data-testid={testId('display-lobby')}>
    <GmUi screen="tv" className="tv-lobby">
      {view.invite && <Invite key={view.invite} url={view.invite} />}
      <Guests {...{ view, images }} />
    </GmUi>
  </aside>;
}

/** The shared screen while the map is closed: the words, and beside them the QR with the faces, when the GM keeps it on the TV. */
export function Intermission({ view, images }: Props): ReactNode {
  return <main className="intermission" data-testid={testId('intermission')}>
    <GmUi screen="tv" className="tv-pause" data-part="pause" data-invite={!!view.invite || undefined}>
      <div className="tv-pause-words" role="status">
        <svg className="tv-pause-mark" viewBox="0 0 120 120" fill="none" aria-hidden="true">
          <path d="M60 7 106 34v52l-46 27L14 86V34Z" />
          <path d="m60 28 27 32-27 32-27-32Z" />
          <path d="M60 7v21m46 6L87 60l19 26M60 92v21M14 86l19-26-19-26M33 60h54" />
          <circle cx="60" cy="60" r="5" />
        </svg>
        <h1>{msg('Небольшая пауза')}</h1>
        {view.invite && <Guests {...{ view, images }} />}
      </div>
      {view.invite && <Invite key={view.invite} url={view.invite} />}
    </GmUi>
  </main>;
}
/** What the GM sees of it in the small frame. The own frame of the GM knows the address even when the QR is off the TV. */
export const pauseOf = (view: View): View => ({ ...view, invite: view.qr ? view.invite : undefined });
