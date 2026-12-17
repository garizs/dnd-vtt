import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { View } from '@vtt/shared/table/protocol.ts';
import { Lobby } from './Lobby.tsx';

const scene: View = {
  map: null, turn: null, tokens: [], curtain: true,
  locations: [{ id: 'A', name: 'Мост', music: null }, { id: 'B', name: 'Тайник', music: null }],
  locationId: 'B', activeId: 'A', locationName: 'Тайник',
  lobby: { moderated: false, requests: [], sheetHeroes: [] },
};
const invite = 'http://localhost/j/4711';
function render(patch: Partial<View> = {}, disabled = false) {
  return renderToStaticMarkup(<Lobby view={{ ...scene, ...patch }} send={() => {}}
    images={new Map()} disabled={disabled} />);
}

it('names only the active scene and keeps a new campaign closed until explicit admission', () => {
  const paused = render();
  expect(paused).toContain('Открыть игрокам «Мост»');
  expect(paused).not.toMatch(/Тайник|lobby-start|lobby-stop|Вход по коду|Вход с одобрением/);
  const shown = render({ curtain: false });
  expect(shown).toContain('Вход закрыт');
  expect(shown).toContain('lobby-start');
  expect(shown).not.toContain('lobby-resume');
});

it('describes both saved invitation modes without displaying a paused room code', () => {
  for (const moderated of [false, true]) {
    const lobby = { ...scene.lobby!, moderated };
    const paused = render({ invite, lobby });
    expect(paused).toContain(moderated ? 'одобрять заявки' : 'без одобрения');
    expect(paused).toContain('lobby-stop');
    expect(paused).not.toMatch(/4711|lobby-start|Вход по коду|Вход с одобрением/);
    expect(render({ invite, lobby, curtain: false })).toContain(moderated ? 'Вход с одобрением' : 'Вход по коду');
  }
});

it('never offers the draft as a fallback, releases a handout, or enables controls offline', () => {
  expect(render({ locations: undefined })).not.toMatch(/Тайник|lobby-resume/);
  expect(render({ locations: undefined, activeId: 'B' })).toContain('Открыть игрокам «Тайник»');
  expect(render({ paused: true, presentation: { image: 'a', caption: '' }, invite }))
    .not.toMatch(/lobby-resume|lobby-start|lobby-stop|4711/);
  const buttons = render({ invite }, true).match(/<button [^>]+>/g) ?? [];
  expect(buttons).toHaveLength(2);
  for (const button of buttons) expect(button).toContain('disabled');
});

it('shows only the identified private result after restarting a closed session', () => {
  const html = render({ sessionResults: [{
    kind: 'dnd-result', version: 1, characterId: 'hero-private', transferId: 'file-private', name: 'Мира',
    hp: { current: 5, max: 14, temp: 0 }, slotsUsed: [1, 0, 0, 0, 0, 0, 0, 0, 0], inspiration: false,
    pactUsed: 0, resources: [], conditions: [], concentration: null,
    xp: 90, money: { gp: 40, sp: 0, ep: 0, cp: 0, pp: 0 }, inventory: [],
  }] });
  expect(html).toContain('Скачать итоги · Мира');
  expect(html).toContain('Опыт 90 · Золото 40 зм');
  expect(html).not.toMatch(/lobby-finish|hero-private|file-private/);
  expect(render({ activeTransfers: 1 })).toContain('lobby-finish');
});
