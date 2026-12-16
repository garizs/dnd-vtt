import { msg } from './i18n.ts';
import { useState } from 'react';
import { Eye, Sparkles } from 'lucide-react';
import { areaCells } from '@vtt/shared/table/areas.ts';
import { areaTargets } from './Areas.tsx';
import { SpellDistance } from './SpellDistance.tsx';
import { coord, type Token, type View } from '@vtt/shared/table/protocol.ts';
import type { Send } from './connection.ts';
import { Modal } from './Editor.tsx';

type Props = { view: View; send: Send; disabled: boolean; error: string };
const ability = { str: msg('СИЛ'), dex: msg('ЛОВ'), con: msg('ТЕЛ'), int: msg('ИНТ'), wis: msg('МДР'), cha: msg('ХАР') };
const describe = (t: Token) => t.name + ' · ' + coord(t) + (t.hidden ? msg(' · скрыт') : '');

export function Casts({ view, send, disabled, error }: Props) {
  const [active, select] = useState<string>();
  const entries = view.casts;
  if (!entries?.length) return null;
  const cast = entries.find(entry => entry.operation === active);
  const actor = view.tokens.find(t => t.id === cast?.id);
  const targets = cast?.area ? areaTargets(view.tokens, areaCells(cast.area, view.grid))
    : view.tokens.filter(t => cast?.targets.includes(t.id));
  function resolve(show: boolean) {
    if (!cast) return;
    send({ type: 'resolveCast', operation: cast.operation, revision: view.areaRevision!, show }, () => select(undefined));
  }
  return <>
    <button className="wide" data-testid="gm-casts" onClick={() => select(entries[0]!.operation)}>
      <Sparkles />{msg('Заклинания игроков · ')}{entries.length}
    </button>
    {cast && <Modal title={cast.label} close={() => select(undefined)}>
      <p>{actor?.name ?? msg('Герой')} · {cast.level ? msg('Уровень ') + cast.level : msg('Заговор')}</p>
      {cast.attack != null && <p>{msg('Атака заклинанием · ')}{cast.attack >= 0 && '+'}{cast.attack}</p>}
      {cast.save && <p>{msg('Спасбросок · ')}{ability[cast.save.ability]}{msg(' · Сл ')}{cast.save.dc}</p>}
      {!cast.area && <p>{msg('Выбранные цели')}</p>}
      {actor && <SpellDistance actor={actor} origin={cast.area?.origin} targets={targets}
        range={cast.range} alternating={view.alternating} describe={describe} />}
      {cast.area && <p>{msg('Сейчас в области')}</p>}
      {(cast.area || !actor) && <ul>{targets.map(t => <li key={t.id}>{describe(t)}</li>)}</ul>}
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
