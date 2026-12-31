import { Button } from '@garizs/dnd-ui/Button';
import { ToolButton } from '@garizs/dnd-ui/table/controls';
import { Sign } from '@garizs/dnd-ui/table/Sign';
import { useState } from 'react';
import type { StuckMob } from '@vtt/shared/table/library.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { msg } from '../table/i18n.ts';
import { openPrep, readPrep, usePrep } from './address.ts';
import { explain } from './book-list.ts';
import { mobLibrary, mobSaves, type MobLine } from './mob-saves.ts';
import { useMobSaves } from './own-mobs.ts';

const shown = 4;
export const stuckText = ({ name, place, why }: Pick<StuckMob, 'name' | 'place' | 'why'>) => why === 'size' ? msg`${name}, «${place}»: новый размер не помещается`
  : msg`${name}, «${place}»: атаки переписаны на самой фигуре`;

function Trouble({ line: { mob: { id, name }, trouble, past } }: { line: MobLine }) {
  const [error, setError] = useState(''), [busy, setBusy] = useState(false), kind = trouble!.kind;
  async function anew() {
    const { id: gone, updatedAt, usedAt, ...input } = mobSaves.line(id)!.mob;
    setBusy(true);
    try {
      const made = await mobLibrary.create(input);
      const here = readPrep(location.search)?.mob === gone;
      mobSaves.forget(gone);
      mobSaves.touch(made.id);
      if (here) openPrep({ page: 'mobs', mob: made.id }, true);
    } catch (problem) { setError(explain(problem)); setBusy(false); }
  }
  return <div className="prep-alert prep-line" role="alert" data-testid={testId('prep-mob-line')} data-trouble={kind}>
    <Sign id="alert" size={18} />
    <span>{error || (kind === 'gone' ? msg`«${name}» удалён в другом окне. Последняя правка не сохранена.`
      : trouble!.kind === 'refused' ? msg`«${name}»: не сохранилось. ${trouble!.why}` : msg`«${name}»: не сохранилось. Повторим сами, как только стол ответит.`)}</span>
    {kind === 'gone' ? <>
      <Button variant="secondary" data-part="anew" disabled={busy} onClick={() => void anew()}>{msg('Сохранить как нового')}</Button>
      <Button variant="secondary" data-part="drop" onClick={() => mobSaves.forget(id)}>{msg('Отбросить правки')}</Button>
    </> : <>
      <Button variant="secondary" data-part="retry" onClick={() => void mobSaves.flush(id)}>{msg('Повторить')}</Button>
      {kind === 'refused' && !!past.length && <Button variant="secondary" data-part="undo" onClick={() => mobSaves.undo(id)}>{msg('Отменить правку')}</Button>}
    </>}
  </div>;
}

/** What has gone wrong with the GM's own mobs, over every page of the preparation. closed: over the table only what is not saved. */
export function MobLines({ closed }: { closed?: boolean }) {
  const saves = useMobSaves(), stuck = closed ? [] : saves.stuck(), clashed = closed ? [] : saves.clashed();
  const troubled = saves.troubled(), at = usePrep();
  if (!troubled.length && !stuck.length && !clashed.length) return null;
  return <div className="prep-mob-lines">
    {troubled.map(line => <Trouble key={line.mob.id} line={line} />)}
    {(!!stuck.length || !!clashed.length) && <div className="prep-alert prep-line" role="alert" data-testid={testId('prep-mob-stuck')}>
      <Sign id="alert" size={18} />
      <span>{clashed.map(({ mob }) => <span key={mob.id} className="prep-stuck">{msg`«${mob.name}»: в другом окне меняли то же самое. Осталась правка этого окна.`}</span>)}
        {!!stuck.length && <span className="prep-stuck">{msg('Остались прежними:')}</span>}
        {stuck.slice(0, shown).map((one, i) => <span key={i} className="prep-stuck">{stuckText(one)}</span>)}
        {stuck.length > shown && <span className="prep-stuck">{msg`И ещё ${stuck.length - shown}`}</span>}</span>
      {stuck[0] && !(at?.page === 'scene' && at.scene === stuck[0].scene) && <Button variant="secondary" data-part="scene" onClick={() => openPrep({ page: 'scene', scene: stuck[0]!.scene })}>{msg('Открыть сцену')}</Button>}
      <ToolButton data-part="close" sign="close" signSize={18} hint={msg('Закрыть')} onClick={() => saves.dismiss()} />
    </div>}
  </div>;
}
