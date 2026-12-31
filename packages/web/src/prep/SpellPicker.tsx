import type { SpellAct } from '@garizs/dnd-core/mob-spells';
import type { MobRecipe } from '@garizs/dnd-core/mob';
import { casterOf, type ActParts } from '@garizs/dnd-core/mob-acts';
import { Art } from '@garizs/dnd-ui/Art';
import { Button } from '@garizs/dnd-ui/Button';
import { SearchField } from '@garizs/dnd-ui/Fields';
import { Pick, Stepper, TableWindow } from '@garizs/dnd-ui/table/controls';
import { Sign } from '@garizs/dnd-ui/table/Sign';
import { useEffect, useMemo, useRef, useState } from 'react';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { msg } from '../table/i18n.ts';
import { abilityNames, mechanicRow } from '../table/mechanic-row.ts';

type Limit = ActParts['limit'];
const plain = (text: string) => text.toLowerCase().replaceAll(/* i18n-data */ 'ё', /* i18n-data */ 'е');
/** «огн», «fire» and the circle narrow the list together. */
export const spellsBy = (list: readonly SpellAct[], query: string, circle: number | null): readonly SpellAct[] => {
  const words = plain(query).split(/\s+/).filter(Boolean);
  return list.filter(({ name, spell }) => (circle === null || spell.level === circle) && words.every(word => plain(name + ' ' + spell.en).includes(word)));
};

/** The catalogue of spells: one of them becomes an act of the mob, for a slot, so many times a day or as often as it likes. */
export function SpellPicker({ recipe, onPick, onClose }: { recipe: MobRecipe; onPick(spell: SpellAct, limit: Limit): void; onClose(): void }) {
  const [list, setList] = useState<readonly SpellAct[]>(), [failed, setFailed] = useState(false), [attempt, again] = useState(0);
  const [query, setQuery] = useState(''), [circle, setCircle] = useState<number | null>(null), [way, setWay] = useState<'slot' | 'day' | 'none'>('slot'), [times, setTimes] = useState(1);
  // The window opens on its cross: whoever begins to type would close it with the first space.
  const top = useRef<HTMLDivElement>(null);
  useEffect(() => top.current?.querySelector('input')?.focus(), []);
  useEffect(() => {
    let live = true;
    setFailed(false);
    // The catalogue of the whole book.
    import('@garizs/dnd-core/mob-spells').then(({ spells }) => { if (live) setList(Object.values(spells).sort((a, b) => a.spell.level - b.spell.level || a.name.localeCompare(b.name, 'ru'))); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [attempt]);
  const shown = useMemo(() => list && spellsBy(list, query, circle), [list, query, circle]), has = new Set(recipe.acts.flatMap(({ act }) => act.spell ? [act.id.replace(/-\d+$/, '')] : []));
  const limitOf = ({ spell }: SpellAct): Limit => way === 'day' ? { kind: 'day', count: times } : way === 'slot' && spell.level ? { kind: 'slot', count: spell.level } : { kind: 'none', count: 0 };
  return <TableWindow open wide className="prep-spells" title={msg('Заклинание моба')} subtitle={msg`Числа считаются от ${abilityNames[casterOf(recipe)]}. Характеристику можно сменить потом.`} onClose={onClose} data-testid={testId('prep-spells')}>
    <div className="prep-spells-top" ref={top}>
      <SearchField aria-label={msg('Поиск заклинания')} placeholder={msg('Название')} value={query} onValueChange={setQuery} />
      <span className="tb-picks" role="group" aria-label={msg('Чем платит')}>
        <Pick data-id="slot" on={way === 'slot'} hint={msg('За ячейку, заговоры сколько угодно')} onClick={() => setWay('slot')}><Sign id="book" size={20} /></Pick>
        <Pick data-id="day" on={way === 'day'} hint={msg('Несколько раз в день')} onClick={() => setWay('day')}><Sign id="sun" size={20} /></Pick>
        <Pick data-id="none" on={way === 'none'} hint={msg('Сколько угодно')} onClick={() => setWay('none')}><Sign id="infinity" size={20} /></Pick></span>
      {way === 'day' && <Stepper label={msg('Раз в день')} value={times} min={1} max={99} show={'×' + times} onChange={setTimes} />}
    </div>
    <div className="tb-picks prep-spells-circles" role="group" aria-label={msg('Круг')}>
      <Pick data-id="all" on={circle === null} hint={msg('Все круги')} onClick={() => setCircle(null)}>{msg('Все')}</Pick>
      {Array.from({ length: 10 }, (_, i) => <Pick key={i} data-id={String(i)} on={circle === i} hint={i ? msg`${i} круг` : msg('Заговоры')} onClick={() => setCircle(circle === i ? null : i)}>{i}</Pick>)}
    </div>
    {failed ? <div className="prep-wait"><p role="alert">{msg('Каталог заклинаний не открылся.')}</p><Button variant="secondary" onClick={() => again(n => n + 1)}>{msg('Повторить')}</Button></div>
      : !shown ? <p className="prep-wait" role="status">{msg('Открываем заклинания…')}</p>
        : !shown.length ? <p className="prep-wait" role="status">{msg('Такого заклинания нет')}</p>
          : <ul className="prep-spells-list">{shown.map(act => { const { level } = act.spell; return <li key={act.id}>
            <Button data-id={act.id} onClick={() => onPick(act, limitOf(act))}><Art art={mechanicRow(act).art} size={36} />
              <span><b>{act.name}</b><small>{level ? msg`${level} круг` : msg('Заговор')}{has.has(act.id) && ' · ' + msg('уже есть')}</small></span>
              {act.manual && <span className="prep-spells-gm" role="img" aria-label={msg('Последствия решает ГМ')} data-hint={msg('Последствия решает ГМ')}><Sign id="crown" size={16} /></span>}</Button></li>; })}</ul>}
  </TableWindow>;
}
