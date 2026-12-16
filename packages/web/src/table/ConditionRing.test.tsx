import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { colors, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { enemyFor } from '@vtt/shared/table/reveal.ts';
import { Board } from './Board.tsx';
import { publicRings } from './ConditionRing.tsx';

vi.mock('./connection.ts', () => ({ mode: 'play' }));

const basic: Token = { name: '???', kind: 'mob', id: 'm', x: 0, y: 0, portrait: null, color: colors[0] };
const privateMob: Token = {
  ...basic, actions: { prone: true, action: null, bonus: false, reaction: false, revision: 1 },
  dossier: { conditions: 'Окутан инеем', features: 'Секрет', defenses: 'Тайна' },
};
const view = (token: Token): View => ({ locationId: 'map', blank: true, map: null, turn: null, tokens: [token] });
function render(data: View, phone = false) {
  return renderToStaticMarkup(<Board view={data} images={new Map()}
    signals={phone ? { controls: null, add() {} } : undefined} />);
}

describe('public condition rings', () => {
  it('does not derive a ring from the private sheet, an unrevealed mob or GM notes', () => {
    const normal = render(view(basic));
    expect(render(view(privateMob))).toBe(normal);
    expect(render(view({ ...basic, enemy: enemyFor(privateMob) }))).toBe(normal);
    expect(render({ ...view(privateMob), preview: view(basic) })).toBe(normal);
    const own: Token = { ...basic, kind: 'hero', actions: privateMob.actions };
    expect(render({ ...view(own), self: own.id })).not.toContain('condition-ring');
  });

  it('uses the matching public preview for the GM and the same labels for phones and TV', () => {
    const enemy = enemyFor({ ...privateMob, reveal: { conditions: true } });
    const publicView = view({ ...basic, enemy });
    const gm = { ...view(privateMob), preview: publicView };
    expect(render(gm)).toBe(render(publicView));
    for (const html of [render(gm), render(publicView, true)]) {
      expect(html).toContain('data-condition="both"');
      expect(html).toMatch(/aria-description="[^"]*Лёжа · Окутан инеем"/);
      expect(html).not.toMatch(/Секрет|Тайна/);
    }
    expect(render(publicView, true)).toContain('aria-label="Карточка · ??? · A1"');
    expect(render({ ...gm, preview: { ...publicView, tokens: [] } })).not.toContain('condition-ring');
    expect(render({ ...gm, preview: { ...publicView, locationId: 'other' } })).not.toContain('condition-ring');
    expect(publicRings(view({ ...basic, enemy, hidden: true })).size).toBe(0);
  });

  it('distinguishes custom text, prone and defeat by shape and retains exact public wording', () => {
    const occupied = view({ ...basic, enemy: { conditions: 'Лёжа' } });
    const other = view({ ...basic, enemy: { conditions: 'Сон, замедление' } });
    expect(render(occupied)).toContain('data-condition="prone"');
    expect(render(other)).toContain('data-condition="effect"');
    expect(render(other)).toContain('Сон, замедление');
    expect(render(view({ ...basic, defeated: true }))).toContain('data-condition="defeated"');
    const both = render(view({ ...basic, enemy: { conditions: 'Лёжа' }, defeated: true }));
    expect(both).toContain('Повержен · Лёжа');
    expect(both).toContain('defeated-mark');
    expect(render(view({ ...basic, enemy: { conditions: '  ' } }))).not.toContain('condition-ring');
  });
});
