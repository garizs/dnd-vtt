import type { SpellRange } from '../../../shared/src/table/casting.ts';
import type { Cell, Token } from '../../../shared/src/table/protocol.ts';
import { defaultReach } from '../../../shared/src/table/protocol.ts';
import { distanceToOrigin, distanceToTarget } from '../../../shared/src/table/spell-distance.ts';
import { msg } from './i18n.ts';
import './spell-distance.css';

const descriptions = {
  self: msg('От себя'), touch: msg('Касание'), sight: msg('В пределах видимости'),
  unlimited: msg('Без ограничений'), special: msg('Особая дальность'),
};

type Props = {
  actor: Token; targets: Token[]; origin?: Cell; range?: SpellRange; alternating?: boolean;
  describe?: (target: Token) => string;
};

// PHB 2014 pp. 202, 204–205. Measure to the origin of an area, not
// to each creature it affects. The GM adjudicates exceptions and sight.
export function SpellDistance({ actor, targets, origin, range, alternating, describe }: Props) {
  if (!origin && !targets.length) return null;
  const limit = typeof range === 'number' ? range : range === 'self' ? 0 : undefined;
  const label = typeof range === 'number' ? msg`Дальность ${range} фт` : range && descriptions[range];
  const rows = origin
    ? [{ id: 'origin', name: msg('До начала области'), feet: distanceToOrigin(actor, origin, alternating) }]
    : targets.map(t => ({ id: t.id, name: describe?.(t) ?? t.name, feet: distanceToTarget(actor, t, alternating) }));
  return <div className="spell-distances" data-testid="spell-distances" aria-live="polite">
    {label && <strong>{label}</strong>}
    {rows.map(({ id, name, feet }) => {
      const warning = limit !== undefined && feet > limit
        ? limit ? msg`Дальше на ${feet - limit} фт` : msg('Проверьте точку отсчёта')
        : range === 'touch' && feet > defaultReach ? msg('Проверьте досягаемость') : undefined;
      return <div key={id} className="spell-distance"><span>{name}</span> <b>{feet}{msg(' фт')}</b>
        {warning && <small data-testid="distance-warning">{warning}</small>}
      </div>;
    })}
  </div>;
}
