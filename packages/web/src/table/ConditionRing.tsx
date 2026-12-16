import type { View } from '@vtt/shared/table/protocol.ts';

export type RingKind = 'prone' | 'effect' | 'both' | 'defeated';
type Marker = { kind: RingKind; label: string };

// On the GM's board the raw roster includes secrets. Use the public
// preview for this scene, exactly as in the separate display window.
// A player's own actions and the GM's notes are never sources for rings.
export function publicRings(view: Pick<View, 'locationId' | 'tokens' | 'preview'>) {
  const rings = new Map<string, Marker>();
  const projected = view.preview ?? view;
  if (projected.locationId !== view.locationId) return rings;
  for (const token of projected.tokens) {
    if (token.hidden) continue;
    const text = token.enemy?.conditions?.trim();
    if (!text && !token.defeated) continue;
    // enemyFor adds the explicit prone marker before the GM's free text.
    // Do not guess individual conditions from a sentence or comma list.
    const kind: RingKind = !text ? 'defeated' : text === 'Лёжа' ? 'prone'
      : text.startsWith('Лёжа · ') ? 'both' : 'effect';
    const label = [token.defeated && 'Повержен', text].filter(Boolean).join(' · ');
    rings.set(token.id, { kind, label });
  }
  return rings;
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
