import { sizeNames } from '@vtt/shared/table/bestiary.ts';
import { visibleToken } from '@vtt/shared/table/fog.ts';
import { sizeOf } from '@vtt/shared/table/footprint.ts';
import { defaultGrid, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { msg } from './i18n.ts';
import { ru } from './ru.ts';
import './hero-card.css';

export function HeroCard({ token, view }: { token: Token; view: View }) {
  if (token.kind !== 'hero') return null;
  const card = view.heroCards?.[token.id];
  // The phone still sees the active location while the GM prepares a new one.
  const fogged = view.activeId === view.locationId && view.online?.includes(token.id)
    && !visibleToken(view.fog, view.grid ?? defaultGrid, token);
  if (!card && !fogged) return null;
  const size = sizeOf(token);
  return <div className="gm-hero-card" data-testid="gm-hero-card">
    {fogged && <p role="status" data-testid="gm-hero-fog">
      {msg('Герой под туманом. Откройте все клетки фигуры или переместите её в видимую часть карты.')}
    </p>}
    {card && <dl aria-label={msg("Из листа героя")}>
      <div><dt>{msg('Уровень')}</dt><dd>{card.level}</dd></div>
      <div><dt>{ru.ac}</dt><dd>{card.ac}</dd></div>
      <div><dt>{msg('Инициатива')}</dt><dd>{card.initiative >= 0 && '+'}{card.initiative}</dd></div>
      {card.passivePerception != null && <div>
        <dt>{msg('Пассивное Восприятие')}</dt><dd>{card.passivePerception}</dd>
      </div>}
      {card.darkvision != null && <div>
        <dt>{msg('Тёмное зрение')}</dt><dd>{card.darkvision} {ru.feet}</dd>
      </div>}
      {card.size && <div><dt>{msg('Размер в листе')}</dt><dd>{sizeNames[card.size]}</dd></div>}
      {card.size && card.size !== size && <div><dt>{msg('На карте')}</dt><dd>{sizeNames[size]}</dd></div>}
    </dl>}
  </div>;
}
