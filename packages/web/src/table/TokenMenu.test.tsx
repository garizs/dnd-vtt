import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { colors, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { Board } from './Board.tsx';
import { TokenMenu, type TokenMenuAction } from './TokenMenu.tsx';

vi.mock('./connection.ts', () => ({ mode: 'gm' }));

const mob: Token = { name: 'Wolf', kind: 'mob', id: 'm', x: 0, y: 0, color: colors[0], portrait: null };
const hero: Token = { ...mob, kind: 'hero', id: 'h', name: 'Mira', health: { current: 5, max: 10, temp: 0 } };
const table: View = {
  map: null, blank: true, tokens: [hero, mob], turn: null, locationId: 'a', activeId: 'a',
  lobby: { moderated: false, requests: [], sheetHeroes: [hero.id] }, gmHeroes: [],
};
const combat = { turn: hero.id, initiative: { order: [hero.id, mob.id], round: 1, revision: 1 } };

function menu(token: Token, view: Partial<View> = {}, disabled = false) {
  const html = renderToStaticMarkup(<TokenMenu token={token} view={{ ...table, ...view }} x={0} y={0}
    disabled={disabled} close={() => {}} onAction={() => {}} />);
  return (action: TokenMenuAction) => {
    const button = html.match(new RegExp('<button [^>]*data-testid="token-menu-' + action + '"[^>]*>'))?.[0];
    return !button ? 'absent' : button.includes('disabled=') ? 'disabled' : 'enabled';
  };
}

describe('GM token menu', () => {
  it('does not expose commands on the preview or while measuring', () => {
    const props = { images: new Map(), view: table };
    const interactive = { ...props, tokenMenu: vi.fn() };
    const shortcut = 'aria-keyshortcuts="Shift+F10"';
    expect(renderToStaticMarkup(<Board {...interactive} />)).toContain(shortcut);
    expect(renderToStaticMarkup(<Board {...props} />)).not.toContain(shortcut);
    expect(renderToStaticMarkup(<Board {...interactive} signals={{ add() {}, controls: null, points: [] }} />))
      .not.toContain(shortcut);
  });

  it('keeps revealing, returning to combat and starting a turn distinct', () => {
    expect(menu(mob)('turn')).toBe('enabled');
    const hidden = menu({ ...mob, hidden: true }, combat);
    expect(hidden('visibility')).toBe('enabled');
    expect(hidden('turn')).toBe('absent');
    const defeated = menu({ ...mob, defeated: true }, combat);
    expect(defeated('revive')).toBe('enabled');
    expect(defeated('turn')).toBe('absent');
    const call = { id: 'collect', entries: {}, bonuses: {}, revision: 3 };
    expect(menu(mob, { initiativeCall: call })('turn')).toBe('disabled');
  });

  it('exposes assignment for free heroes and access management for assigned heroes', () => {
    const free = menu(hero, { gmHeroes: [hero.id] });
    expect(free('owner')).toBe('enabled');
    expect(free('lobby')).toBe('absent');
    const assigned = menu(hero);
    expect(assigned('owner')).toBe('enabled');
    expect(assigned('lobby')).toBe('enabled');
    expect(assigned('visibility')).toBe('absent');
    expect(assigned('heal')).toBe('enabled');
    expect(menu(mob)('owner')).toBe('absent');
    expect(menu(mob)('heal')).toBe('absent');
  });

  it('respects preparation and connection locks', () => {
    const prepared = menu(hero, { activeId: 'b' });
    expect(prepared('damage')).toBe('disabled');
    expect(prepared('conditions')).toBe('disabled');
    expect(prepared('owner')).toBe('disabled');
    expect(prepared('size')).toBe('enabled');
    expect(menu(hero, {}, true)('size')).toBe('disabled');
    expect(menu(mob, { paused: true })('visibility')).toBe('disabled');
  });
});
