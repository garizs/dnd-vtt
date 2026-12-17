import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { colors, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { enemyFor } from '@vtt/shared/table/reveal.ts';
import { Board } from './Board.tsx';
import { boardMarkers } from './ConditionRing.tsx';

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

describe('board conditions and health', () => {
  it('shows private markers only on the GM board and the owner’s own piece', () => {
    const normal = render(view(basic));
    expect(render(view(privateMob))).toBe(normal);
    expect(render(view({ ...basic, enemy: enemyFor(privateMob) }))).toBe(normal);
    const hp = { current: 15, max: 20, temp: 113 };
    const own: Token = { ...basic, kind: 'hero', actions: privateMob.actions, health: hp,
      movement: { speed: 30, spent: 0, conditions: { restrained: true } } };
    const player = render({ ...view(own), self: own.id });
    expect(player).toContain('Лёжа · Опутан · Хиты 15/20');
    expect(player).toContain('data-condition="both"');
    expect(player).toContain('width:75%');
    expect(player).not.toMatch(/113|token-locked/);
    for (const html of [render(view(own)), render({ ...view(own), self: 'other' })]) {
      expect(html).not.toMatch(/condition-ring|Опутан|token-health|15\/20/);
    }
    const gm = render({ ...view({ ...privateMob, health: hp }), preview: view(basic) });
    expect(gm).toContain('token-locked');
    expect(gm).toContain('Состояния скрыты · Хиты скрыты');
    expect(gm).toContain('Лёжа · Окутан инеем · Хиты 15/20');
    expect(gm).not.toMatch(/113|Секрет|Тайна/);
  });

  it('uses the matching public preview for the GM and the same labels for phones and TV', () => {
    const enemy = enemyFor({ ...privateMob, reveal: { conditions: true } });
    const publicView = view({ ...basic, enemy });
    const gm = { ...view(privateMob), preview: publicView };
    expect(render(gm)).not.toContain('token-locked');
    for (const html of [render(gm), render(publicView, true)]) {
      expect(html).toContain('data-condition="both"');
      expect(html).toMatch(/aria-description="[^"]*Лёжа · Окутан инеем"/);
      expect(html).not.toMatch(/Секрет|Тайна/);
    }
    expect(render(publicView, true)).toContain('aria-label="Карточка · ??? · A1"');
    expect(render({ ...gm, preview: { ...publicView, tokens: [] } })).toContain('Состояния скрыты');
    expect(render({ ...gm, preview: { ...publicView, locationId: 'other' } })).toContain('Состояния скрыты');
    expect(boardMarkers(view({ ...basic, enemy, hidden: true })).size).toBe(0);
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

  it('keeps the stable figure title and draws only the permitted health resolution', () => {
    const raw = { ...privateMob, health: { current: 31, max: 40, temp: 113 } };
    const status = render(view({ ...raw, enemy: enemyFor({ ...raw, reveal: { health: 'status' } }) }));
    expect(status).toContain('Ранен');
    expect(status).not.toMatch(/token-health|31\/40|Окутан/);
    const coarse = view({ ...basic, enemy: enemyFor({ ...raw, reveal: { health: 'bar', conditions: true } }) });
    for (const html of [render(coarse), render(coarse, true)]) {
      expect(html).toContain('title="??? · A1 · Противники"');
      expect(html).toContain('data-mode="bar"');
      expect(html).toContain('width:80%');
      expect(html).not.toMatch(/31\/40|77\.5|token-locked/);
    }
    const gm = render({ ...view(raw), preview: coarse });
    expect(gm).toContain('Только полоса хитов');
    expect(gm).not.toContain('Состояния скрыты');
    expect(gm).toContain('width:77.5%');
    const exact = render(view({ ...basic, enemy: enemyFor({ ...raw, reveal: { health: 'exact' } }) }));
    expect(exact).toContain('Хиты 31/40');
    expect(exact).toContain('width:77.5%');
    expect(exact).not.toMatch(/113|Окутан/);
  });

  it('clamps the fill, omits unknown maxima and keeps zero distinct from defeat', () => {
    for (const [current, percent] of [[-1, 0], [0, 0], [15, 100]] as const) {
      const html = render(view({ ...basic, enemy: { hp: { mode: 'exact', current, max: 10 } } }));
      expect(html).toContain('width:' + percent + '%');
      expect(html).not.toContain('Повержен');
    }
    for (const max of [0, -1, NaN, Infinity]) {
      const html = render(view({ ...basic, enemy: { hp: { mode: 'exact', current: 0, max } } }));
      expect(html).not.toMatch(/token-health|NaN|Infinity/);
    }
  });
});
