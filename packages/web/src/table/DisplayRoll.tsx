import { useEffect, useState, type CSSProperties } from 'react';
import { Crosshair, HeartCrack, HeartPulse, ShieldCheck, ShieldX, Sparkles, Swords, Undo2, X } from 'lucide-react';
import { parseFormula, type Roll } from '@vtt/shared/table/dice.ts';
import type { CombatRoll } from '@vtt/shared/table/combat-result.ts';
import type { View } from '@vtt/shared/table/protocol.ts';
import { description, naturalClass, participant } from './Dice.tsx';
import { combatFeed } from './DisplayFeed.ts';
import { DisplayDie } from './DisplayDie.tsx';
import { DisplayImpacts, type Impact } from './DisplayImpacts.tsx';
import { playback } from './DisplaySequence.ts';
import { msg } from './i18n.ts';

// Only animate confirmed faces. The server has already chosen the retained
// d20, modifiers and total. A physical result never goes through this path.
function RolledFaces({ roll }: { roll: Extract<CombatRoll, { kind: 'digital' }> }) {
  const terms = parseFormula(roll.formula)?.terms;
  const faces = roll.groups.flatMap((group, i) => group.values.map((value, j) => ({
    value, sides: terms?.[i]?.sides, sign: j === 0 ? group.sign : 0, dropped: group.dropped === j,
  })));
  // Bound the area of the map used by exceptional rolls (up to 50 dice).
  const shown = faces.slice(0, 8);
  return <div className="tv-faces" data-testid="tv-faces" data-many={shown.length > 4 || undefined}>
    {shown.map(({ value, sides, sign, dropped }, i) => <span className="tv-term" key={i}>
      {sign < 0 ? '−' : sign > 0 && i > 0 ? '+' : null}
      {sides ? <span className="tv-face" data-die={sides} data-dropped={dropped || undefined}
        style={{ '--order': i } as CSSProperties}>
        <DisplayDie sides={sides} index={i} dropped={dropped} />
        {dropped ? <s title={msg('Не учитывается')}>{value}</s> : <b>{value}</b>}
      </span> : <span className="tv-modifier">{value}</span>}
    </span>)}
    {faces.length > shown.length && <span className="tv-more">{msg('ещё ')}{faces.length - shown.length}</span>}
  </div>;
}

const stages = {
  attack: [Crosshair, msg('Атака')], save: [ShieldCheck, msg('Спасбросок')],
  damage: [HeartCrack, msg('Урон')], healing: [HeartPulse, msg('Лечение')], undone: [Undo2, msg('Отменено')],
} as const;
const verdicts = {
  hit: [Swords, msg('Попадание')], miss: [X, msg('Промах')], critical: [Sparkles, msg('Критическое попадание')],
  saved: [ShieldCheck, msg('Успех')], failed: [ShieldX, msg('Провал')],
} as const;

type Frame = NonNullable<ReturnType<typeof playback>>;

function effects({ kind, targets, event, until, roll }: Frame) {
  const effects: Impact[] = [];
  for (const { id: token, applied, absorbed, amount, healing, hit } of targets) {
    const base = { id: event.id, token, expiresAt: until };
    if (kind === 'undone') effects.push({ ...base, corrected: true,
      restored: applied === undefined || hit === false ? undefined : healing ? -applied : applied,
      temp: absorbed });
    if (applied === undefined) continue;
    if (kind === 'healing') effects.push({ ...base, healed: applied });
    if (kind === 'damage') effects.push({ ...base, lost: applied, absorbed: absorbed ?? 0,
      reduced: !!roll && amount !== undefined && amount < roll.total });
  }
  return effects;
}

function CombatBanner({ view, frame }: { view: View; frame: Frame }) {
  const { event, verdict, targets, kind, roll } = frame;
  const [Icon, title] = verdict ? verdicts[verdict] : stages[kind];
  const [Stage, action] = stages[kind];
  const shared = kind === 'damage' && event.shared;
  const names = new Map(view.tokens.map(token => [token.id, token.name]));
  const subject = targets.map(t => names.get(t.id)).join(', ');
  return <section className="dice-display tv-combat" data-testid="dice-display"
    data-stage={kind} data-verdict={verdict} role="status">
    <div className="tv-combat-heading">
      <strong>{names.get(event.actor)}{subject && ' → ' + subject}</strong>
      <small>{event.label}{kind === 'save' && verdict && msg(' · Спасбросок')}</small>
    </div>
    <div className="tv-stage">
      {verdict && roll?.kind === 'digital' &&
        <strong className="tv-rolling" aria-hidden="true"><Stage />{action}</strong>}
      <strong className="tv-verdict"><Icon aria-hidden="true" />{shared ? msg('Общий урон') : title}</strong>
    </div>
    {roll && <div className="tv-combat-roll">
      <div className="tv-sum"><small>{msg('Итог')}</small><strong className="dice-value">{roll.total}</strong></div>
      <div className="tv-throw">
        <small>{description(roll, msg('к'))}</small>
        {roll.kind === 'digital' && <RolledFaces roll={roll} />}
      </div>
    </div>}
  </section>;
}

function ManualBanner({ view, roll }: { view: View; roll: Roll }) {
  return <div className={'dice-display' + naturalClass(roll)} data-testid="dice-display" role="status">
    <div className="tv-sum"><small>{msg('Итог')}</small><strong className="dice-value">{roll.total}</strong></div>
    <div className="tv-caption"><strong>{participant(view, roll)}</strong><small>{description(roll, msg('к'))}</small></div>
    {roll.kind === 'digital' && (roll.natural === 1 || roll.natural === 20) &&
      <span className="dice-natural">{msg('На кубе ')}{roll.natural}</span>}
    {roll.kind === 'digital' && <RolledFaces roll={roll} />}
  </div>;
}

export function DisplayRoll({ view }: { view: View }) {
  const [, refresh] = useState(0);
  const now = Date.now();
  const feed = combatFeed(view);
  const frame = playback(feed, now);
  const latest = view.rolls?.[0];
  const visible = (id?: string) => !id || view.tokens.some(token => token.id === id && !token.hidden);
  const roll = latest?.visibility === 'public' && latest.at + 5500 > now
    && visible(latest.authorId) && visible(latest.targetId) ? latest : undefined;
  const impacts = view.impacts?.filter(hit => hit.expiresAt > now) ?? [];
  const until = Math.min(frame?.until ?? Infinity, roll ? roll.at + 5500 : Infinity,
    ...impacts.map(hit => hit.expiresAt));
  useEffect(() => {
    if (!Number.isFinite(until)) return;
    const timer = window.setTimeout(() => refresh(n => n + 1), Math.max(0, until - Date.now()) + 1);
    return () => window.clearTimeout(timer);
  }, [until]);
  // Never fall back to a GM's unfiltered state when rendering a preview.
  if (view.activeId || view.paused || view.curtain || view.presentation || view.fogged || view.self) return null;
  if (frame) {
    const targets = frame.targets.map(t => t.id);
    const key = [frame.event.id, frame.kind, frame.event.shared && frame.kind === 'damage' ? '' : targets[0]].join('/');
    return <>
      <CombatBanner view={view} frame={frame} key={key} />
      <DisplayImpacts impacts={[...impacts, ...effects(frame)]} tokens={view.tokens} actor={frame.event.actor}
        targets={targets} afterRoll={frame.roll?.kind === 'digital'} />
    </>;
  }
  if (!roll && !impacts.length) return null;
  return <>
    {roll && <ManualBanner view={view} roll={roll} key={roll.id} />}
    <DisplayImpacts impacts={impacts} tokens={view.tokens} actor={roll?.authorId}
      targets={roll?.targetId ? [roll.targetId] : []} />
  </>;
}
