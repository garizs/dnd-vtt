import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { planMove } from '@vtt/shared/table/movement.ts';
import { colors, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { TurnControls } from './TurnControls.tsx';

const hero: Token = {
  name: 'Мира', kind: 'hero', id: 'hero', x: 0, y: 0, portrait: null, color: colors[0],
  movement: { speed: 30, spent: 0 },
};
function panel(actor: Token, turn: string | null, tokens = [actor], disabled = false) {
  const view: View = { turn, tokens, map: null, initiativeRevision: 4 };
  if (turn) view.initiative = { round: 1, revision: 4, order: [hero.id, 'other'] };
  return renderToStaticMarkup(<TurnControls actor={actor} view={view} plan={planMove(tokens, actor, turn)}
    send={vi.fn()} disabled={disabled} />);
}

describe('movement controls', () => {
  it('keeps free movement available outside combat and hides unavailable speeds', () => {
    const html = panel(hero, null);
    expect(html).toContain('data-testid="movement-mode"');
    expect(html).toContain('Плавание · 30 фт');
    expect(html).toContain('Лазание · 30 фт');
    expect(html).not.toMatch(/Полёт|Копание|action-dash/);
    expect(panel(hero, 'other')).not.toContain('movement-mode');
    expect(panel(hero, hero.id, [hero], true)).toMatch(/<select [^>]*disabled/);
  });

  it('shows one shared debit and previews each available speed after a dash', () => {
    const html = panel({
      ...hero, actions: { action: 'dash', bonus: false, reaction: false, prone: false, revision: 2 },
      movement: { speed: 30, speeds: { fly: 60 }, spent: 35, mode: 'fly', byMode: { walk: 15, fly: 20 } },
    }, hero.id);
    expect(html).toContain('85 / 120 фт');
    expect(html).toContain('Ходьба · осталось 25 фт');
    expect(html).toContain('Плавание ×2 · осталось 25 фт');
    expect(html).toContain('ходьба 15 фт, полёт 20 фт');
  });

  it('applies conditions to the stand cost and names only a projected source of fear', () => {
    const source = { ...hero, id: 'other', x: 4, name: 'Вожак' };
    const prone: Token = {
      ...hero, fearSource: source.id, actions: { action: null, bonus: false, reaction: false, prone: true, revision: 1 },
      movement: { speed: 30, spent: 0, conditions: { exhaustion: 2 } },
    };
    expect(panel(prone, hero.id)).not.toMatch(/Источник страха|Вожак/);
    const html = panel(prone, hero.id, [prone, source]);
    expect(html).toContain('Вожак · E1');
    expect(html).toContain('−7 фт');
    expect(html).toContain('добавить 15 фт движения');
    const immobile = { ...prone, movement: { speed: 30, spent: 0, conditions: { grappled: true } } };
    expect(panel(immobile, hero.id)).toMatch(/data-testid="action-stand"[^>]*disabled/);
  });
});
