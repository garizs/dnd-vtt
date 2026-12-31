import { Button } from '@garizs/dnd-ui/Button';
import { PlaceList } from '@garizs/dnd-ui/table/CreatureTiles';
import { ToolButton } from '@garizs/dnd-ui/table/controls';
import { Sign } from '@garizs/dnd-ui/table/Sign';
import { useState } from 'react';
import type { StuckMob } from '@vtt/shared/table/library.ts';
import type { View } from '@vtt/shared/table/protocol.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { msg } from '../table/i18n.ts';
import { openPrep } from './address.ts';
import { stuckText } from './MobLines.tsx';
import type { OwnRow } from './own-mobs.ts';
import type { Place } from './places.ts';
import type { PrepQueue } from './queue.ts';

type Fight = { run: string; name: string };
const most = 4;

/** Where the mob stands, and «Обновить» for a fight that goes on by its former numbers: a question before, the way back after. */
export function Renew({ view, queue, disabled, mob, places }: { view: View; queue: PrepQueue; disabled: boolean; mob: OwnRow; places: readonly Place[] }) {
  const [asked, ask] = useState<Fight>(), [done, setDone] = useState<Fight & { stuck: Pick<StuckMob, 'name' | 'why'>[]; /** The last entry before it. */ after: number }>();
  const busy = queue.waits('renew'), entry = done && view.log?.find(one => one.n > done.after && one.cause === 'renewMob' && !one.undone && !one.locked);
  const still = asked && places.some(({ run, stale }) => run === asked.run && stale);
  function renew({ run, name }: Fight) {
    const after = view.log?.at(-1)?.n ?? 0;
    ask(undefined);
    setDone(undefined);
    queue.push({ key: 'renew', ask: () => ({ type: 'renewMob', scene: run, mob: mob.id }), done: (_, reply) => setDone({ run, name, stuck: reply?.stuck ?? [], after }) });
  }
  const back = (id: string) => queue.push({ key: 'renew', ask: ({ log }) => log?.some(one => one.id === id && !one.undone) ? { type: 'undo', id } : undefined, done: () => setDone(undefined) });
  return <>
    <PlaceList places={places} onOpen={scene => openPrep({ page: 'scene', scene, mob: mob.id })} onRefresh={id => {
      const place = places.find(one => one.id === id);
      if (place?.run && !busy) ask({ run: place.run, name: place.name });
    }} />
    {still && <div className="prep-sure" role="alert" data-tone="ask" data-testid={testId('prep-renew')}>
      <Sign id="refresh" size={19} />
      <span>{msg`Обновить «${mob.name}» в бою «${asked.name}»? Числа, действия и вид станут новыми. Место, раны, состояния и скрытость останутся.`}</span>
      <Button variant="primary" data-part="renew" disabled={disabled} onClick={() => renew(asked)}>{msg('Обновить')}</Button>
      <Button variant="secondary" data-part="keep" onClick={() => ask(undefined)}>{msg('Не сейчас')}</Button>
    </div>}
    {busy && <p className="prep-wait" role="status">{msg('Обновляем бой…')}</p>}
    {done && !busy && <div className="prep-sure" role="status" data-tone="done" data-part="renewed">
      <Sign id={done.stuck.length ? 'alert' : 'check'} size={19} />
      <span>{done.stuck.length ? msg('Остались прежними:') : msg`Бой «${done.name}» взял новые числа.`}
        {done.stuck.slice(0, most).map((one, i) => <span key={i} className="prep-stuck">{stuckText({ ...one, place: done.name })}</span>)}
        {done.stuck.length > most && <span className="prep-stuck">{msg`И ещё ${done.stuck.length - most}`}</span>}</span>
      {entry && <Button variant="secondary" data-part="return" disabled={disabled} onClick={() => back(entry.id)}>{msg('Вернуть')}</Button>}
      <ToolButton data-part="close" sign="close" signSize={18} hint={msg('Закрыть')} onClick={() => setDone(undefined)} />
    </div>}
  </>;
}
