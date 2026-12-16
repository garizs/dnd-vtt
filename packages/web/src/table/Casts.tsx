import { msg } from './i18n.ts';
import { useState } from 'react';
import { Eye, Sparkles } from 'lucide-react';
import { areaCells } from '@vtt/shared/table/areas.ts';
import { coord, type View } from '@vtt/shared/table/protocol.ts';
import type { Send } from './connection.ts';
import { Modal } from './Editor.tsx';

type Props = { view: View; send: Send; disabled: boolean; error: string };

export function Casts({ view, send, disabled, error }: Props) {
  const [active, select] = useState<string>();
  const entries = view.casts;
  if (!entries?.length) return null;
  const cast = entries.find(entry => entry.operation === active);
  const cells = new Set(cast?.area ? areaCells(cast.area, view.grid).map(coord) : []);
  const targets = view.tokens.filter(t => cast?.targets.includes(t.id) || cells.has(coord(t)));
  function resolve(show: boolean) {
    if (!cast) return;
    send({ type: 'resolveCast', operation: cast.operation, revision: view.areaRevision!, show }, () => select(undefined));
  }
  return <>
    <button className="wide" data-testid="gm-casts" onClick={() => select(entries[0]!.operation)}>
      <Sparkles />{msg('Заклинания игроков · ')}{entries.length}
    </button>
    {cast && <Modal title={cast.label} close={() => select(undefined)}>
      <p>{view.tokens.find(t => t.id === cast.id)?.name ?? msg('Герой')} · {cast.level ? msg('Уровень ') + cast.level : msg('Заговор')}</p>
      <p>{cast.area ? msg('Сейчас в области') : msg('Выбранные цели')}</p>
      <ul>{targets.map(t => <li key={t.id}>{t.name} · {coord(t)}{t.hidden ? msg(' · скрыт') : ''}</li>)}</ul>
      {!targets.length && <p>{msg('Нет отмеченных участников.')}</p>}
      <p>{msg('Расход записан. Урон, спасброски и прочие последствия определяет мастер.')}</p>
      {error && <p role="alert">{error}</p>}
      <div className="actions">
        <button disabled={disabled} onClick={() => resolve(false)}>{msg('Принято')}</button>
        {cast.area && <button className="primary" disabled={disabled} onClick={() => resolve(true)}>
          <Eye />{view.area ? msg('Заменить область') : msg('Показать область')}
        </button>}
      </div>
    </Modal>}
  </>;
}
