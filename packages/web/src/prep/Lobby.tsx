import { Button } from '@garizs/dnd-ui/Button';
import { ToolButton } from '@garizs/dnd-ui/table/controls';
import { useRef, useState, type ReactNode } from 'react';
import { groupOf, maxHeroes } from '@vtt/shared/table/protocol.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { Address, CheckWindow, elsewhereOf, InviteSwitch, Players } from '../gm/GmPlayers.tsx';
import { playerRows } from '../gm/players.ts';
import { SaveMark } from '../gm/SaveMark.tsx';
import { About } from '../table/About.tsx';
import type { Pictures } from '../table/battle-model.ts';
import type { Send } from '../table/connection.ts';
import { msg } from '../table/i18n.ts';
import { Invite } from '../table/Invite.tsx';
import { ru } from '../table/ru.ts';
import { closePrep } from './address.ts';
import { HeroForm } from './HeroForm.tsx';
import type { PrepPart } from './PrepTop.tsx';
import './lobby.css';

/** «Игроки» as a page over the table, from the rail of the GM: who sits here, how to come in, and a hero made by hand.
 * It is the same in a fight, under the curtain and behind a picture. */
export function Lobby({ view, images, send, disabled }: PrepPart & { images: Pictures; send: Send }): ReactNode {
  const [making, make] = useState(false), [made, told] = useState<string>(), [checking, check] = useState(false), opener = useRef<HTMLButtonElement>(null);
  const part = { view, send, disabled }, heroes = view.tokens.filter(({ kind }) => kind === 'hero');
  const blocked = elsewhereOf(view) ?? (groupOf(heroes, view.aside).length >= maxHeroes ? msg`За столом уже ${maxHeroes} героев, больше не помещается` : undefined);
  /** Told until a player has taken the new hero. */
  const free = made && playerRows(view, images).some(row => row.face.name === made && row.seat === 'gm');
  function close(name?: string) {
    make(false);
    told(name);
    opener.current?.focus();
  }
  return <>
    <header className="prep-top prep-lobby-top">
      <SaveMark over view={view} disabled={disabled} />
      <h1>{ru.players}</h1>
      <ToolButton ref={opener} sign="plus" data-testid={testId('lobby-new-hero')} expanded={making} disabled={disabled && !making} blocked={making ? undefined : blocked}
        hint={msg('Герой без листа: имя, портрет и скорость. Вести его можете вы или любой игрок')} onClick={() => making ? close() : (told(undefined), make(true))}>{msg('Новый герой')}</ToolButton>
      <ToolButton className="prep-back" data-testid={testId('prep-close')} sign="back" hint={msg('К столу')} hotkey="Esc" onClick={closePrep}>{msg('К столу')}</ToolButton>
    </header>
    <main className="prep-lobby">
      <div className="prep-lobby-people">
        {making && <HeroForm send={send} disabled={disabled} blocked={blocked} taken={heroes.map(({ color }) => color)} onClose={close} />}
        {free && <p className="prep-lobby-made" role="status">{msg`${made!} в списке`}</p>}
        <Players {...part} images={images} />
      </div>
      <aside className="prep-lobby-invite" aria-label={ru.invitation}>
        <div className="gm-players-invite">
          {view.invite && <Invite key={view.invite} url={view.invite} />}
          <Address {...part} />
          <InviteSwitch {...part} />
        </div>
        <div className="gm-players-more">
          <Button data-testid={testId('readiness-open')} onClick={() => check(true)}>{msg('Проверить связь и файлы')}</Button>
          <About />
        </div>
      </aside>
    </main>
    {checking && <CheckWindow {...part} error="" onClose={() => check(false)} />}
  </>;
}
