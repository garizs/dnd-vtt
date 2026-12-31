import { hitDieRoll } from '@garizs/dnd-core/rest';
import { Button } from '@garizs/dnd-ui/Button';
import { HpBar } from '@garizs/dnd-ui/Face';
import { RolledDie } from '@garizs/dnd-ui/RolledDice';
import { Stepper } from '@garizs/dnd-ui/table/controls';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { Health } from '@vtt/shared/table/health.ts';
import type { View } from '@vtt/shared/table/protocol.ts';
import type { HitDie, RestChange, RestDie } from '@vtt/shared/table/rest.ts';
import type { Pictures } from './battle-model.ts';
import type { Send } from './connection.ts';
import { heroOf } from './hero-walk.ts';
import { msg } from './i18n.ts';
import { RestDice } from './RestDice.tsx';
import { RestAsk, RestScreen } from './RestWait.tsx';
import { useToast } from './toast.ts';
import { TableUi } from './Ui.tsx';

const hitDice: readonly HitDie[] = [6, 8, 10, 12];
const [leastCon, bestCon] = [-5, 10], conKey = 'dnd.guest.con.v1', none: readonly RestDie[] = [];
const signed = (n: number) => (n < 0 ? '−' : '+') + Math.abs(n);

/** PHB RU p. 186: every die with Constitution, never less than nothing. The song goes with the first one, p. 54. */
export const guestHeal = (dice: readonly RestDie[], con: number, song?: RestDie): number =>
  dice.reduce((sum, { face, respite }, i) => sum + hitDieRoll(face, con, i ? 0 : (song?.face ?? 0) + (respite ?? 0)).healing, 0);

/** The table does not know the Constitution of such a hero, so this phone remembers it. */
function savedCon(id: string): number {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(conKey) ?? '{}')[id];
    return Number.isInteger(value) ? Math.min(bestCon, Math.max(leastCon, value as number)) : 0;
  } catch { return 0; }
}
function saveCon(id: string, con: number) {
  try { localStorage.setItem(conKey, JSON.stringify({ [id]: con })); } catch { /* A private window. The number lives as long as the page. */ }
}

/** The page of a guest shows refusals under a window, so the window has to tell about them itself: an answer
 * that has come without a confirmation is a refusal, and silence longer than any answer is a lost connection. */
function useReplies(send: Send, disabled: boolean): { send: Send; notice?: string } {
  const waiting = useRef(false), [refused, refuse] = useState(false), [silent, fall] = useState(false);
  useEffect(() => {
    if (!disabled) {
      fall(false);
      if (waiting.current) refuse(true);
      waiting.current = false;
      return;
    }
    const timer = window.setTimeout(() => fall(true), 1800);
    return () => window.clearTimeout(timer);
  }, [disabled]);
  return {
    send(command, done) {
      if (disabled) return;
      refuse(false);
      waiting.current = true;
      send(command, id => {
        waiting.current = false;
        done?.(id);
      });
    },
    notice: silent ? msg('Нет связи со столом.') : refused ? msg('Стол не принял ответ. Проверьте выбор и повторите.') : undefined,
  };
}

/** Hit dice of a hero without a sheet. The number of them and Constitution are known only to the player. */
export function GuestDice({ dice = none, song, health, con, disabled, onCon, onDie, onDone }: {
  dice?: readonly RestDie[]; song?: RestDie; health?: Health; con: number; disabled: boolean;
  onCon(con: number): void; onDie(die: HitDie): void; onDone(heal: number): void;
}) {
  const heal = guestHeal(dice, con, song), known = !!health?.max, down = known && !health.current;
  const after = known ? Math.min(health.max, health.current + heal) : 0, full = known && after >= health.max;
  return <div className="rest-guest" data-part="rest-guest">
    <div className="rest-guest-line">
      {known && <HpBar health={{ kind: 'exact', current: after, max: health.max, temp: health.temp }} label={msg('Хиты после отдыха')} />}
      <Stepper label={msg('Прибавка Телосложения')} value={con} min={leastCon} max={bestCon} show={msg`ТЕЛ ${signed(con)}`} disabled={disabled} onChange={onCon} />
    </div>
    {down ? <p>{msg('Ноль хитов. Кости хитов не тратят, сначала нужно лечение.')}</p> : <>
      <div className="rest-guest-dice" role="group" aria-label={msg('Бросить кость хитов')}>{hitDice.map(die => <Button key={die} data-part="rest-die" data-id={'d' + die}
        disabled={disabled || full} onClick={() => onDie(die)}>{msg`к${die}`} {con ? signed(con) : ''}</Button>)}</div>
      <p>{full ? msg('Хиты полны.') : msg('Стол не знает, сколько костей у вас осталось. Вычеркните их на бумаге.')}</p>
    </>}
    {dice.length > 0 && <div className="rest-guest-rolls" role="status">
      {dice.map(({ die, face }, i) => <RolledDie key={i} face={{ d: die, v: face }} />)}
      {song && <><span>{msg('Песнь отдыха')}</span><RolledDie face={{ d: song.die, v: song.face }} /></>}
      <strong>{msg`Хиты +${heal}`}</strong>
    </div>}
    <footer><Button data-part="rest-done" variant="primary" disabled={disabled} onClick={() => onDone(heal)}>{msg('Готово')}</Button></footer>
  </div>;
}

/** Nothing to choose: the table returns the hits and the slots by itself, so the phone answers at once. */
function GuestSleep({ rest, disabled, onDone }: { rest: string; disabled: boolean; onDone(): void }) {
  const answered = useRef('');
  useEffect(() => {
    if (disabled || answered.current === rest) return;
    answered.current = rest;
    onDone();
  });
  return <div className="rest-guest">
    <p>{msg('Стол сам вернёт хиты и ячейки, когда закончат остальные.')}</p>
    <footer><Button data-part="rest-done" variant="primary" disabled={disabled} onClick={onDone}>{msg('Готово')}</Button></footer>
  </div>;
}

/** A rest on the phone of a hero without a sheet. In a fight only the word about a broken one is left. */
export function RestGuest({ view, images, send, disabled, asking, ask }: { view: View; images: Pictures; send: Send; disabled: boolean;
  /** The window with both rests is open: the button that opens it belongs to the map, see PlayGuest. */ asking?: boolean; ask?(on: boolean): void;
}): ReactNode {
  const me = heroOf(view), { rest } = view, id = me?.id ?? '';
  const [own, throwOwn] = useState<HitDie>(), [toast, say] = useToast();
  const [con, setCon] = useState(() => savedCon(id)), replies = useReplies(send, disabled), { notice } = replies;
  // A half-named die belongs to the moment in which it has been taken.
  const moment = [rest?.id, rest?.phase, rest?.heroes.find(hero => hero.id === id)?.state, rest?.dice?.length].join();
  useEffect(() => throwOwn(undefined), [moment]);
  const open = rest?.phase === 'gather' || rest?.phase === 'rest', fight = !!(view.initiative || view.initiativeCall || view.muster);
  // Somebody else has called first. The question must not come back over what that rest has given.
  useEffect(() => { if (open || fight) ask?.(false); }, [open, fight]);
  if (!me) return null;

  const tell = (change: RestChange, done?: () => void) => replies.send({ type: 'rest', id, change }, done);
  const finish = (heal: number, done = true) => tell({ kind: 'result', rest: rest!.id, result: { heal }, done });
  const roll = (die: HitDie, faces?: { face: number; song?: number }) => tell({ kind: 'die', rest: rest!.id, die, ...(faces && { roll: faces }) }, () => throwOwn(undefined));
  const short = rest?.kind === 'short';
  return <TableUi surface="play" style={{ display: 'contents' }}>
    {asking && !open && !fight && <RestAsk wait={view.restWait} down={!!me.health?.max && !me.health.current} disabled={disabled} error={notice}
      onPick={what => tell({ kind: 'call', what }, () => ask?.(false))} onClose={() => ask?.(false)} />}
    <RestScreen {...{ view, images, disabled, notice, say }} send={replies.send}
      epilogue={me.health?.max ? undefined : short && rest.dice ? msg`Прибавьте хиты сами: +${guestHeal(rest.dice, con, rest.song)}. На столе их нет.` : msg('Впишите хиты сами: на столе их нет.')}
      onBack={short ? () => finish(guestHeal(rest.dice ?? none, con, rest.song), false) : undefined}
      choice={shown => short ? <>
        <GuestDice dice={rest.dice} song={rest.song} health={me.health} con={con} disabled={disabled} onDone={finish}
          onCon={next => { setCon(next); saveCon(id, next); }} onDie={die => me.dice && me.dice !== 'table' ? throwOwn(die) : roll(die)} />
        {shown && own && <RestDice die={own} song={rest.sings} disabled={disabled} error={notice} onRoll={faces => roll(own, faces)} onClose={() => throwOwn(undefined)} />}
      </> : <GuestSleep rest={rest!.id} disabled={disabled} onDone={() => finish(0)} />} />
    {toast && <p className="rest-guest-toast" role="status">{toast}</p>}
  </TableUi>;
}
