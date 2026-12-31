import { Button } from '@garizs/dnd-ui/Button';
import { Disclosure, DisclosureSummary } from '@garizs/dnd-ui/Disclosure';
import { ToolButton } from '@garizs/dnd-ui/table/controls';
import { UserRoundX } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Command, View } from '@vtt/shared/table/protocol.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import type { Send } from '../table/connection.ts';
import { msg } from '../table/i18n.ts';
import { waitText } from '../table/links.ts';
import { ru } from '../table/ru.ts';
import { GmUi } from '../table/Ui.tsx';

type Hold = NonNullable<View['hold']>;
/** From now on the GM acts and answers for all of them, until their phones return. */
export const goOnCommand = (hold: Hold): Command => ({ type: 'without', ids: hold.map(hero => hero.id) });

/** Whom the fight waits for, and how to go on without them: the GM plays for the hero, or the hero leaves the map. */
export function GmPause({ view, send, disabled }: { view: View; send: Send; disabled: boolean }): ReactNode {
  const { hold = [] } = view, [first] = hold, wait = waitText(view);
  if (!first) return null;
  const why = hold.length > 1 ? undefined : first.why;
  return <GmUi className="gm-pause" data-testid={testId('wait-panel')}>
    <span role="status">{why === 'turn' ? msg`${wait} · ходит` : why === 'question' ? msg`${wait} · вопрос` : wait}</span>
    <Button data-testid={testId('wait-go-on')} disabled={disabled} onClick={() => send(goOnCommand(hold))}>
      {msg('Веду я')}</Button>
    {hold.length === 1 && <Button data-testid={testId('wait-aside')} disabled={disabled} title={msg('Убрать героя с карты и из очереди. Он останется в кампании')}
      onClick={() => send({ type: 'aside', id: first.id, on: true })}>{ru.aside}</Button>}
  </GmUi>;
}

/** Whom the GM has put aside. They are off the map and out of the row above it, in a fight and between fights, so this is their only place on the screen. */
export function GmAside({ view, send, disabled, blocked }: { view: View; send: Send; disabled: boolean; /** Why nobody can come back now. */ blocked?: string }): ReactNode {
  const heroes = view.tokens.filter(t => view.aside?.includes(t.id));
  if (!heroes.length) return null;
  const rows = heroes.map(({ id, name }) => <p key={id} data-id={id}>
    <UserRoundX size={18} aria-hidden="true" /><span>{msg`${name}: не с нами`}</span>
    <ToolButton data-testid={testId('aside-back')} data-id={id} label={msg`Снова с нами: ${name}`} hint={msg('Вернуть героя на карту. В бою он бросит инициативу')}
      blocked={blocked} disabled={disabled} onClick={() => send({ type: 'aside', id, on: false })}>{ru.asideBack}</ToolButton>
  </p>);
  const words = ru.aside + ': ' + heroes.map(hero => hero.name).join(', ');
  // They may be away for the whole evening, and a line on the map would lie on the figures under it. The button is one of the rail.
  return <section className="gm-aside" aria-label={ru.aside} data-testid={testId('aside-heroes')}>
    <Disclosure><DisclosureSummary className="tb-rail-tool" title={words} aria-label={words} data-testid={testId('aside-open')}>
      <UserRoundX size={19} aria-hidden="true" /><b>{rows.length}</b></DisclosureSummary><div>{rows}</div></Disclosure>
  </section>;
}
