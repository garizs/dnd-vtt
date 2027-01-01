import { useEffect, useState } from 'react';
import type { Command, HeroChoice } from '../../../shared/src/table/protocol.ts';
import type { Send } from './connection.ts';
import { ru } from './ru.ts';

type Request = Extract<Command, { type: 'returnHero' }>;

/** What this page has asked with last: the sheet goes on from here, see useSheetWay. */
export const called: { code?: string; nickname?: string } = {};

/** Back to a hero of this campaign: by the nickname of the player or the name of the hero, or to a free hero of the GM.
 * Several fit, and the table answers with a list to choose from. */
export function useReturn({ code, send, disabled, error, choices }: {
  code: string; send: Send; disabled: boolean; error: string; choices?: HeroChoice[];
}) {
  const [asked, ask] = useState<Request>();
  const [closed, close] = useState<HeroChoice[]>();
  const [picked, pick] = useState(false);
  const [late, setLate] = useState(false);
  function request(what: Pick<Request, 'nickname' | 'free'>) {
    const command: Request = { type: 'returnHero', code, ...what };
    Object.assign(called, { code, nickname: what.nickname });
    ask(command);
    setLate(false);
    send(command);
  }
  function choose(hero: string, nickname?: string) {
    pick(true);
    send({ type: 'returnHero', code, ...asked, ...(nickname && { nickname }), hero });
  }
  // Somebody has been quicker. Show who is left.
  useEffect(() => {
    if (!picked || disabled) return;
    pick(false);
    if (error !== ru.stale || !asked) return;
    setLate(true);
    send(asked);
  }, [picked, disabled, error, asked, send]);
  return { asked: !!asked, free: !!asked?.free, late, list: choices && choices !== closed ? choices : undefined,
    request, choose, back: () => close(choices) };
}
