import { Segmented } from '@garizs/dnd-ui/Button';
import { TableWindow } from '@garizs/dnd-ui/table/controls';
import type { ReactNode } from 'react';
import type { View } from '@vtt/shared/table/protocol.ts';
import { msg } from '../table/i18n.ts';
import { chaseCommand, chaseOf, chases } from './chase.ts';
import type { Part } from './GmTurn.tsx';
import { terrainCommand } from './map-tool.ts';
import './gm-table.css';

type Strictness = NonNullable<View['strictness']>;
const paths: { value: Strictness; label: string; about: string }[] = [
  { value: 'block', label: msg('Не пускать'), about: msg('Действуют преграды и запас движения.') },
  { value: 'warn', label: msg('Предупреждать'), about: msg('Можно превысить запас движения. Преграды остаются.') },
  { value: 'off', label: msg('Не проверять'), about: msg('Остаются запреты на туман и занятую конечную клетку.') },
];
const struck = { table: msg('Мобы бьют уходящих сами'), gm: msg('Кто бьёт вслед, каждый раз решаете вы'), off: msg('Уходить можно без ответного удара') } as const;

/** Why the rules cannot be changed now: the server asks for a map that is played and for no path under a question. */
export const rulesWhy = (view: View): string | undefined => view.paused ? msg('Сначала верните карту')
  : view.pendingMove ? msg('Сначала перемещение') : undefined;

/** The rules of the whole campaign, not of one scene. */
export function TableRules({ view, send, disabled, error, onClose }: Omit<Part, 'images'> & { error: string; onClose(): void }): ReactNode {
  const { alternating = false, strictness = 'block' } = view, why = rulesWhy(view), off = disabled || !!why, chase = chaseOf(view);
  const walk = (alternating: boolean, strictness: Strictness) => send(terrainCommand(view, { kind: 'rules', alternating, strictness }));
  return <TableWindow open title={msg('Правила стола')} subtitle={msg('Действуют во всей кампании')} onClose={onClose}>
    <div className="gm-rules">
      {why && <p className="gm-rules-why" role="status">{why}</p>}
      {error && <p className="gm-players-error" role="alert">{error}</p>}
      {/* PHB 2014 p. 192 (grid), DMG 2014 pp. 251–252 (alternating diagonals). */}
      <section data-part="diagonals">
        <h3>{msg('Диагонали')}</h3>
        <Segmented label={msg('Диагонали')} layout="separate" value={alternating ? 'alternate' : 'plain'} disabled={off} onChange={value => walk(value === 'alternate', strictness)}
          options={[{ value: 'plain', label: msg('Все по 5 футов') }, { value: 'alternate', label: msg('5, 10, 5 футов') }]} />
        <small>{alternating ? msg('Каждая вторая клетка по диагонали стоит 10 футов. DMG 2014, с. 251–252') : msg('Любая соседняя клетка стоит 5 футов. PHB 2014, с. 192')}</small>
      </section>
      <section data-part="strictness">
        <h3>{msg('Проверка пути игроков')}</h3>
        <Segmented label={msg('Проверка пути игроков')} layout="separate" value={strictness} disabled={off} onChange={value => walk(alternating, value)} options={paths} />
        <small>{paths.find(({ value }) => value === strictness)!.about}</small>
      </section>
      <section data-part="chase">
        <h3>{msg('Удары вслед')}</h3>
        <Segmented label={msg('Удары вслед')} layout="separate" value={chase} disabled={off} onChange={by => send(chaseCommand(by))} options={chases} />
        <small>{struck[chase]}</small>
      </section>
    </div>
  </TableWindow>;
}
