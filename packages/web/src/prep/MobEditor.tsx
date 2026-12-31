import { Button } from '@garizs/dnd-ui/Button';
import { ToolButton } from '@garizs/dnd-ui/table/controls';
import { Sign } from '@garizs/dnd-ui/table/Sign';
import { StatBlock } from '@garizs/dnd-ui/table/StatBlock';
import { useEffect, useMemo, useRef, useState } from 'react';
import { LibraryError } from '@vtt/shared/table/library.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { SaveMark } from '../gm/SaveMark.tsx';
import { msg } from '../table/i18n.ts';
import { openPrep } from './address.ts';
import { ownCard } from './book-card.ts';
import { explain } from './book-list.ts';
import { MobActs } from './MobActs.tsx';
import { MobBody, type MobEdit } from './MobBody.tsx';
import { MobDanger } from './MobDanger.tsx';
import { keepPage } from './mob-file.ts';
import { mobLibrary, mobSaves } from './mob-saves.ts';
import { point } from './MobsPage.tsx';
import { isFresh, known, useMake, useMobSaves } from './own-mobs.ts';
import type { PrepPart } from './PrepTop.tsx';
import { Trial, TryButton } from './Trial.tsx';

const field = 'input, textarea, select, [contenteditable], [role="textbox"]';

/** One mob of the GM. It saves itself, and every prepared scene where it stands follows. The scene the GM came from is in the address. */
export function MobEditor({ id, at, view, disabled }: PrepPart & { id: string }) {
  const saves = useMobSaves(), line = saves.line(id), mob = line?.mob, [error, setError] = useState(''), [attempt, again] = useState(0), [lost, lose] = useState(false), [trying, tryIt] = useState(false);
  const { busy, error: failed, run } = useMake(), [fresh] = useState(() => isFresh(id));
  const { scene } = at, back = () => scene ? openPrep({ page: 'scene', scene }) : openPrep({ page: 'mobs' });
  useEffect(() => {
    let live = true;
    setError('');
    known();
    point(id);
    mobSaves.open(id).catch(problem => {
      if (!live) return;
      lose(problem instanceof LibraryError && problem.status === 404);
      setError(explain(problem));
    });
    return () => { live = false; };
  }, [id, attempt]);
  useEffect(() => {
    // Another computer may have changed it meanwhile.
    const look = () => void mobSaves.open(id).catch(() => {});
    addEventListener('focus', look);
    return () => {
      removeEventListener('focus', look);
      void mobSaves.flush(id);
    };
  }, [id]);
  const edit: MobEdit = (change, key) => mobSaves.edit(id, change, key), undo = () => mobSaves.undo(id);
  const copy = () => void run(async () => {
    // The copy is made from what the library has, so the last edit goes there first.
    await mobSaves.flush(id);
    if (mobSaves.unsaved(id)) throw Error(msg('Сначала нужно сохранить последнюю правку.'));
    return mobLibrary.make({ own: id });
  }, { ...(scene && { scene }) });

  function key(event: KeyboardEvent) {
    const target = event.target instanceof Element ? event.target : undefined;
    // A window or a panel over the editor keeps its keys.
    if (event.isComposing || event.altKey || document.querySelectorAll('dialog[open]').length > 1 || document.querySelector('dialog.prep .tb-popover')) return;
    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.code === 'KeyZ') {
      event.preventDefault();
      undo();
    } else if (event.key === 'Escape' && !event.repeat && !target?.closest('[data-esc]')) {
      event.preventDefault();
      // The first one leaves the field, the next one the editor.
      if (target?.closest(field)) (target as HTMLElement).blur();
      else back();
    }
  }
  const latest = useRef(key);
  latest.current = key;
  useEffect(() => {
    // The preparation stops the keys on their way to the table under it, so the editor listens before that.
    const listen = (event: KeyboardEvent) => latest.current(event);
    document.addEventListener('keydown', listen, true);
    return () => document.removeEventListener('keydown', listen, true);
  }, []);

  const card = useMemo(() => mob && ownCard(mob), [mob]), bad = !!line?.trouble, waits = saves.unsaved(id);
  // A picture thrown past the body must not replace the table in the browser.
  return <div className="prep-mob" data-testid={testId('prep-mob-editor')} onDragOver={keepPage} onDrop={keepPage}>
    <header className="tb-editor prep-mob-bar">
      <ToolButton className="tb-editor-back" data-part="back" sign="back" hint={scene ? msg('К сцене') : msg('Мои мобы')} hotkey="Esc" onClick={back}>{scene ? msg('К сцене') : msg('Мои мобы')}</ToolButton>
      {mob?.from && <span className="prep-from" data-hint={msg('Шаблон остался без изменений')}><Sign id="copy" size={15} /><span>{mob.from}</span></span>}
      {mob && <>
        <ToolButton data-part="undo" sign="undo" hint={msg('Отменить правку')} hotkey="Ctrl + Z" disabled={!line!.past.length} onClick={undo} />
        <ToolButton data-part="copy" sign="copy" hint={msg('Дублировать моба')} disabled={busy} onClick={copy} />
        <span className="prep-saved" role="status" data-part="saved" data-state={bad ? 'bad' : waits ? 'busy' : 'ok'}>
          <Sign id={bad ? 'alert' : waits ? 'clock' : 'check'} size={16} />{bad ? msg('Не сохранилось') : waits ? msg('Сохраняем…') : msg('Сохранено')}</span>
        <MobDanger recipe={mob.recipe} onEdit={edit} />
      </>}
      <SaveMark over view={view} disabled={disabled} />
      {mob && <TryButton disabled={disabled} onClick={() => tryIt(true)} />}
    </header>
    {trying && mob && <Trial id={id} name={mob.name} onClose={() => tryIt(false)} />}
    {failed && <p className="prep-gone" role="alert" data-part="make"><Sign id="alert" size={18} /><span>{failed}</span></p>}
    {mob && card ? <div className="prep-mob-work">
      <MobBody mob={mob} onEdit={edit} fresh={fresh} />
      <MobActs key={mob.id} mob={mob} onEdit={edit} />
      <aside className="prep-card" aria-label={msg('Карточка')} data-testid={testId('prep-card')}><StatBlock view={card} /></aside>
    </div> : <main className="prep-none">{lost ? <p role="alert">{msg('Этого моба вы уже удалили. Его фигуры на картах остались и играют как прежде.')}</p>
      : error ? <><p role="alert">{error}</p><Button variant="secondary" onClick={() => again(n => n + 1)}>{msg('Повторить')}</Button></>
      : <p role="status">{msg('Открываем моба…')}</p>}</main>}
  </div>;
}
