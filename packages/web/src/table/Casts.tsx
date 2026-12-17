import { msg } from './i18n.ts';
import { useState } from 'react';
import { Eye, Sparkles } from 'lucide-react';
import { span } from '@vtt/shared/table/footprint.ts';
import { SpellDistance } from './SpellDistance.tsx';
import { coord, type CastNotice, type CastPosition, type View } from '@vtt/shared/table/protocol.ts';
import type { Send } from './connection.ts';
import { Modal } from './Modal.tsx';

type Props = { view: View; send: Send; disabled: boolean; error: string };
const ability = { str: msg('СИЛ'), dex: msg('ЛОВ'), con: msg('ТЕЛ'), int: msg('ИНТ'), wis: msg('МДР'), cha: msg('ХАР') };
function describe(t: CastPosition) {
  const extent = span(t) - 1;
  const last = extent ? '–' + coord({ x: t.x + extent, y: t.y + extent }) : '';
  return t.name + ' · ' + coord(t) + last + (t.hidden ? msg(' · скрыт') : '') + (t.fogged ? msg(' · под туманом') : '');
}

export function CastDetails({ cast, view }: { cast: CastNotice; view: View }) {
  const snapshot = cast.snapshot;
  const actor = snapshot ? { ...snapshot.caster, portrait: null } : view.tokens.find(t => t.id === cast.id);
  const selected = cast.area ? [] : view.tokens.filter(t => cast.targets.includes(t.id));
  const targets = snapshot?.targets ?? selected;
  const kind = cast.ability ? msg('Умение') : cast.level ? msg('Уровень ') + cast.level : msg('Заговор');
  // A missing snapshot in an older journal cannot be reconstructed from today's board.
  const legacy = cast.area && !snapshot;
  return <>
    <p>{snapshot ? describe(snapshot.caster) : actor?.name ?? msg('Герой')} · {kind}</p>
    {cast.attack != null && <p>{cast.ability ? msg('Атака · ') : msg('Атака заклинанием · ')}{cast.attack >= 0 && '+'}{cast.attack}</p>}
    {cast.save && <p>{msg('Спасбросок · ')}{ability[cast.save.ability]}{msg(' · Сл ')}{cast.save.dc}</p>}
    {!cast.area && <p>{cast.partial ? msg('Осталось решить вручную') : msg('Выбранные цели')}</p>}
    {actor && !legacy && <SpellDistance actor={actor} origin={cast.area?.origin} targets={selected}
      range={cast.range} alternating={snapshot?.alternating ?? view.alternating} describe={describe} />}
    {legacy ? <p>{msg('В старом сохранении нет данных о фигурах в момент применения.')}</p> : <>
      {cast.area && <p>{cast.partial ? msg('В области · осталось решить вручную') : msg('В области при применении')}</p>}
      {(cast.area || !actor) && targets.length > 0 && <ul>{targets.map(t => <li key={t.id}>{describe(t)}</li>)}</ul>}
      {!targets.length && <p>{cast.area ? msg('В области не было фигур.') : msg('Нет отмеченных участников.')}</p>}
    </>}
    <p>{cast.partial ? msg('Расход записан. Остальные цели уже обработаны. Примените последствия только к перечисленным целям.')
      : cast.ability ? msg('Умение применено. Определите последствия для каждой цели и при необходимости измените хиты вручную.')
      : cast.area ? msg('Расход записан. Преграды, спасброски и урон определяет мастер.')
      : msg('Расход записан. Урон, спасброски и прочие последствия определяет мастер.')}</p>
  </>;
}

export function CastActions({ cast, view, send, disabled, done }: Omit<Props, 'error'> & { cast: CastNotice; done: () => void }) {
  function resolve(show: boolean) {
    send({ type: 'resolveCast', operation: cast.operation, revision: view.areaRevision!, show }, done);
  }
  return <div className="actions">
    <button disabled={disabled} onClick={() => resolve(false)}>{msg('Принято')}</button>
    {cast.area && <button className="primary" disabled={disabled} onClick={() => resolve(true)}>
      <Eye />{view.area ? msg('Заменить область') : msg('Показать область')}
    </button>}
  </div>;
}

export function Casts({ view, send, disabled, error }: Props) {
  const [active, select] = useState<string>();
  const entries = view.casts;
  if (!entries?.length) return null;
  const cast = entries.find(entry => entry.operation === active);
  const heading = entries.every(entry => entry.ability) ? msg('Умения игроков · ')
    : entries.some(entry => entry.ability) ? msg('Решения мастера · ') : msg('Заклинания игроков · ');
  return <>
    <button className="wide" data-testid="gm-casts" onClick={() => select(entries[0]!.operation)}>
      <Sparkles />{heading}{entries.length}
    </button>
    {cast && <Modal title={cast.label} close={() => select(undefined)}>
      <CastDetails cast={cast} view={view} />
      {error && <p role="alert">{error}</p>}
      <CastActions {...{ cast, view, send, disabled }} done={() => select(undefined)} />
    </Modal>}
  </>;
}
