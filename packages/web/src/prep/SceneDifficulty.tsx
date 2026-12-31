import { challenge } from '@garizs/dnd-core/challenge';
import { Button, Segmented } from '@garizs/dnd-ui/Button';
import { Popover, Stepper, Switch } from '@garizs/dnd-ui/table/controls';
import { DifficultyMeter } from '@garizs/dnd-ui/table/Scenes';
import { Sign } from '@garizs/dnd-ui/table/Sign';
import { useState } from 'react';
import { maxHeroes, type View } from '@vtt/shared/table/protocol.ts';
import { testId } from '@vtt/shared/table/test-ids.ts';
import { msg } from '../table/i18n.ts';
import { kindsOf, reckon, setGroup, useGroup, type Part } from './difficulty.ts';
import { isBorn } from './scene-edits.ts';

/** How hard the scene is, over its editor: at once and after every edit. A press shows each wave, for whom it is counted and who is not. */
export function SceneDifficulty({ view, parts, wave, blocked, onMinor }: {
  view: View; parts: readonly Part[]; /** The part that is being arranged. */ wave: string | null; /** Why nothing can be changed now. */ blocked?: string; onMinor(ids: string[], on: boolean): void;
}) {
  const [open, setOpen] = useState(false), { chosen, side: { own, heroes, bare, levels } } = useGroup(view);
  const { parts: all, together, unknown, friends } = reckon(parts, { levels }), here = all.find(part => part.wave === wave) ?? all[0]!;
  const kinds = kindsOf(parts, cr => challenge(cr)?.xp ?? 0);
  const row = ({ name, value, none }: typeof here) => value ? <DifficultyMeter value={value} /> : <b className="prep-diff-none">{none}</b>;
  return <span className="tb-anchor prep-diff">
    <Button className="prep-diff-open" data-testid={testId('prep-difficulty')} aria-expanded={open} aria-label={msg`Сложность. ${here.name}: ${here.value?.name ?? here.none}`} onClick={() => setOpen(!open)}>
      {all.length > 1 && <small>{here.name}</small>}{row(here)}
    </Button>
    <Popover open={open} data-part="difficulty" label={msg('Сложность боя')} onClose={() => setOpen(false)}>
      <div className="prep-diff-panel">
        {all.map(part => <section key={part.wave ?? ''} data-part={part.wave === null ? 'now' : 'wave'}>
          {all.length > 1 && <h3>{part.name}</h3>}{row(part)}{part.value && <p>{part.value.about}</p>}
        </section>)}
        {together && <p className="prep-diff-warn" data-part="together"><Sign id="alert" size={18} /><span>{msg('Всё вместе тяжелее, чем каждая часть отдельно: передохнуть между волнами некогда.')}</span></p>}
        <section data-part="group">
          <h3>{msg('Для кого')}</h3>
          {!!heroes.length && <Segmented className="tb-two" layout="separate" label={msg('Для кого считать')} value={own ? 'own' : 'party'}
            options={[{ value: 'party', label: msg('Герои кампании') }, { value: 'own', label: msg('Своя группа') }]} onChange={to => setGroup({ own: to === 'own' })} />}
          {own ? <>
            {!heroes.length && <p>{msg('Уровней героев ещё нет. Назовите свою группу.')}</p>}
            <div className="prep-diff-line"><span>{msg('Героев')}</span><Stepper data-part="heroes" label={msg('Сколько героев')} value={chosen.heroes} min={1} max={maxHeroes} onChange={heroes => setGroup({ heroes })} /></div>
            <div className="prep-diff-line"><span>{msg('Уровень')}</span><Stepper data-part="level" label={msg('Уровень героев')} value={chosen.level} min={1} max={20} onChange={level => setGroup({ level })} /></div>
          </> : <p>{heroes.map(({ name, level }) => msg`${name}, уровень ${level}`).join(' · ')}</p>}
          {!!bare.length && <p data-part="bare">{own ? msg`Без листа, уровень неизвестен: ${bare.join(', ')}` : msg`Без листа, в расчёт не входят: ${bare.join(', ')}`}</p>}
        </section>
        {!!kinds.length && <section data-part="foes">
          <h3>{msg('Враги')}</h3>
          <p>{msg('Слабых, которые на исход боя не влияют, книга советует не считать.')}</p>
          {blocked && <p role="status">{blocked}</p>}
          {kinds.map(({ kind, name, cr, ids, minor }) => <div key={kind} className="prep-diff-line" data-kind={kind}>
            <span>{name}{ids.length > 1 && <b> ×{ids.length}</b>}<small>{cr === undefined ? msg('опасность неизвестна') : msg`опасность ${cr}`}</small></span>
            {/* The table gives a number to those who are still on their way there. */}
            <Switch on={minor} disabled={!!blocked || ids.some(isBorn)} onChange={on => onMinor(ids, on)}>{msg('Не считать')}</Switch></div>)}
        </section>}
        {!!unknown.length && <p data-part="unknown">{msg`Опасность неизвестна, в расчёт не входят: ${unknown.join(', ')}`}</p>}
        {friends > 0 && <p data-part="friends">{msg`Союзники и нейтральные не считаются врагами: ${friends}`}</p>}
      </div>
    </Popover>
  </span>;
}
