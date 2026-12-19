import { msg } from './i18n.ts';
import type { Token, View } from '../../../shared/src/table/protocol.ts';
import { conditionText, exactHealth, type Enemy } from '../../../shared/src/table/reveal.ts';

type RingKind = 'prone' | 'effect' | 'both' | 'defeated';
export type Marker = {
  kind?: RingKind;
  label: string;
  gauge?: { mode: 'bar' | 'exact'; percent: number };
  restriction?: string;
};

const statuses = { whole: msg('Цел'), wounded: msg('Ранен'), defeated: msg('Повержен') };

function healthMarker(hp: Enemy['hp'] | Token['health']): Pick<Marker, 'label' | 'gauge'> | undefined {
  if (!hp) return;
  if ('mode' in hp && hp.mode === 'status') return { label: statuses[hp.value] };
  if ('mode' in hp && hp.mode === 'bar') {
    if (!Number.isFinite(hp.percent)) return;
    const percent = Math.max(0, Math.min(100, hp.percent));
    return { label: msg`Хиты: около ${percent}%`, gauge: { mode: 'bar', percent } };
  }
  const exact = exactHealth(hp);
  if (exact) return {
    label: msg`Хиты ${exact.current}/${exact.max}`,
    gauge: { mode: 'exact', percent: 100 * exact.current / exact.max },
  };
}

// The GM window also hosts the TV preview. Only its private board has a
// nested projection. The display and every other player's piece may use
// only the already redacted enemy card, even if raw fields are present.
export function boardMarkers(view: Pick<View, 'locationId' | 'tokens' | 'preview' | 'self'>) {
  const markers = new Map<string, Marker>();
  const preview = view.self ? undefined : view.preview;
  const shared = preview && preview.locationId === view.locationId
    ? new Map(preview.tokens.filter(t => !t.hidden).map(t => [t.id, t.enemy])) : undefined;
  for (const token of view.tokens) {
    if (!preview && token.hidden) continue;
    const full = !!preview || (token.kind === 'hero' && token.id === view.self);
    const enemy = token.kind === 'mob' ? (preview ? shared?.get(token.id) : token.enemy) : undefined;
    const text = full ? conditionText(token) : enemy?.conditions?.trim();
    const health = healthMarker(full ? token.health : enemy?.hp);
    if (!text && !token.defeated && !health) continue;
    // Only the explicit leading "Лёжа" marker has a dedicated shape.
    const kind = !text ? token.defeated ? 'defeated' : undefined : text === /* i18n-data */ 'Лёжа' ? 'prone'
      : text.startsWith(/* i18n-data */ 'Лёжа · ') ? 'both' : 'effect';
    const label = [token.defeated && msg('Повержен'), text,
      !(token.defeated && health?.label === msg('Повержен')) && health?.label].filter(Boolean).join(' · ');
    const restricted: string[] = [];
    if (preview) {
      if (text && text !== enemy?.conditions) restricted.push(msg('Состояния скрыты'));
      if (health && enemy?.hp?.mode !== 'exact') restricted.push(enemy?.hp?.mode === 'bar'
        ? msg('Только полоса хитов') : enemy?.hp?.mode === 'status' ? msg('Только состояние здоровья') : msg('Хиты скрыты'));
    }
    markers.set(token.id, { kind, label, gauge: health?.gauge, restriction: restricted.join(' · ') });
  }
  return markers;
}

const mint = '#85f7df', lilac = '#ebbdff', ink = '#0b111b';
const style = {
  position: 'absolute', inset: 0, width: '100%', height: '100%',
  pointerEvents: 'none', overflow: 'visible', forcedColorAdjust: 'none',
} as const;

// The portrait's inner edge leaves the turn glow, facing and faction
// markers intact. The opaque dark rim keeps the same contrast in both
// sheet themes, on photographs and on bright maps. No animation is needed.
export function ConditionRing({ kind, facing }: { kind: RingKind; facing: number }) {
  const color = kind === 'defeated' ? '#ff998e' : kind === 'prone' ? mint : lilac;
  const dashes = { prone: '20 5', effect: '7 3', both: '7 3', defeated: '10 15' };
  // Move the badge below the portrait when the bearing points down-right.
  const marker = facing >= 78 && facing < 145 ? 'translate(50 87)' : 'translate(89 70)';
  return <svg className="condition-ring" data-condition={kind} viewBox="0 0 100 100" style={style}
    aria-hidden="true" focusable="false" fill="none">
    <circle cx="50" cy="50" r="45.5" stroke={ink} strokeWidth="9" />
    <circle cx="50" cy="50" r="45.5" stroke={color} strokeWidth="5" pathLength="100"
      strokeDasharray={dashes[kind]} />
    {kind === 'both' && <circle cx="50" cy="50" r="45.5" stroke={mint} strokeWidth="5" pathLength="100"
      strokeDasharray="20 5 20 55" />}
    {kind !== 'defeated' && <g transform={marker}>
      <circle r="18" fill={ink} />
      {kind === 'prone' ? <path d="M-9 -5 0 4 9 -5" stroke={mint} strokeWidth="6" strokeLinecap="round" />
        : kind === 'both' ? <path d="M-10 0H10M0 -10V10" stroke={mint} strokeWidth="6" strokeLinecap="round" />
        : <path d="M0 -14 4 -4 14 0 4 4 0 14 -4 4 -14 0 -4 -4Z" fill={lilac} />}
    </g>}
  </svg>;
}
