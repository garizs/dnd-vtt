import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { Roll } from '@vtt/shared/table/dice.ts';
import { colors, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { SessionFeed, updateSessionFeed, useSessionFeed } from './SessionFeed.tsx';

const hero: Token = { kind: 'hero', id: 'a', name: 'Ира', color: colors[0], portrait: null, x: 0, y: 1 };
const mob: Token = { ...hero, kind: 'mob', id: 'b', name: 'Вожак', stats: { ac: 9, note: 'Записка мастера' } };
const preview: View = { map: null, tokens: [hero, { ...mob, name: '???', stats: undefined }], turn: null };
const campaign = { id: 'one', name: 'Горы', rules: 'Правила мастера', version: 1 };
const gm: View = {
  ...preview, tokens: [hero, mob], campaign, preview, locationId: 'scene', activeId: 'scene',
  locationName: 'Мост', displayKey: 'broadcast-key',
};
const round = (turn: string, n = 1): View => ({
  ...gm, turn, initiative: { order: [hero.id, mob.id], round: n, revision: n },
});
const roll = (id: string, total = 0): Roll => ({
  kind: 'physical', visibility: 'public', author: 'Ира', authorId: hero.id, targetId: mob.id, total, id, at: 10,
});
const secret: Roll = {
  kind: 'digital', mode: 'advantage', formula: '1d20+7', groups: [{ sign: 1, values: [5, 20], dropped: 0 }],
  id: 'secret', visibility: 'gm', author: 'Тайный автор', targetId: mob.id, total: 27, at: 11,
};
const start = updateSessionFeed(undefined, gm)!;
function Mount({ view }: { view: View }) { return useSessionFeed(view); }

it('only uses GM views and starts with no events, even for an existing combat and saved roll', () => {
  const saved = { ...round(hero.id, 5), rolls: [secret] };
  const initial = updateSessionFeed(undefined, saved)!;
  expect(initial.entries).toEqual([]);
  expect(updateSessionFeed(initial, structuredClone(saved))).toBe(initial);
  const html = renderToStaticMarkup(<Mount view={saved} />);
  expect(html).toContain('aria-label="События сеанса"');
  expect(html).not.toMatch(/session-feed-latest|Тайный автор|Вожак|1d20/);
  for (const view of [preview, { ...saved, self: hero.id }, { ...saved, preview: undefined }]) {
    expect(updateSessionFeed(initial, view)).toBeUndefined();
    expect(renderToStaticMarkup(<Mount view={view} />)).toBe('');
  }
});

it('records changes of turn, round and combat without repeating a turn on initiative edits', () => {
  const first = updateSessionFeed(start, round(hero.id))!;
  expect(first.entries[0]?.detail).toBe('Бой начат · Раунд 1 · Мост');
  expect(first.entries[0]?.summary).toBe('Раунд 1 · Ходит Ира');
  const sorted = { ...round(hero.id), initiative: { order: ['b', 'a'], revision: 7, round: 1 } };
  expect(updateSessionFeed(first, sorted)).toBe(first);
  const second = updateSessionFeed(first, round(mob.id))!;
  expect(second.entries[0]?.summary).toBe('Раунд 1 · Ходит ???');
  const next = updateSessionFeed(second, { ...round(mob.id, 2), preview: { ...preview, tokens: [hero] } })!;
  const collapsed = renderToStaticMarkup(<SessionFeed entries={next.entries} />);
  expect(collapsed).toContain('Раунд 2 · Скрытый ход');
  expect(collapsed).not.toContain('Вожак');
  const end = updateSessionFeed(next, gm)!;
  expect(end.entries.map(e => e.heading)).toEqual(['Бой завершён', 'Ходит Вожак', 'Ходит Вожак', 'Ходит Ира']);
});

it('resets the baseline when preparing, pausing or changing locations and discards old campaigns', () => {
  const live = updateSessionFeed(start, round(hero.id))!;
  for (const frame of [
    { ...gm, locationId: 'other' }, { ...gm, locationId: 'other', activeId: 'other' },
    { ...gm, paused: true }, { ...gm, curtain: true },
  ]) {
    const back = updateSessionFeed(updateSessionFeed(live, frame), round(mob.id))!;
    expect(back.entries).toEqual(live.entries);
  }
  const switched = updateSessionFeed(live, { ...round(mob.id), campaign: { ...campaign, id: 'two' }, rolls: [secret] })!;
  expect(switched.entries).toEqual([]);
  expect(updateSessionFeed(switched, round(hero.id))!.entries).toEqual([]);
});

it('keeps the newest batch in order and reveals private rolls only inside the GM list', () => {
  const loaded = updateSessionFeed(undefined, { ...gm, rolls: [roll('saved')] })!;
  const frame = { ...gm, rolls: [secret, roll('zero'), roll('saved')] };
  const feed = updateSessionFeed(loaded, frame)!;
  expect(feed.entries[0]).toMatchObject({
    kind: 'roll', visibility: 'gm', heading: 'Тайный автор → Вожак', detail: '1d20+7 · Преимущество', total: 27,
  });
  expect(feed.entries[1]).toMatchObject({ heading: 'Ира → ???', total: 0, summary: '0 · Ира · Физический бросок' });
  expect(JSON.stringify(feed)).not.toMatch(/broadcast-key|Записка мастера|Правила мастера/);
  const collapsed = renderToStaticMarkup(<SessionFeed entries={feed.entries} />);
  expect(collapsed).toContain('Тайный бросок');
  expect(collapsed).not.toMatch(/Тайный автор|Вожак|1d20|session-feed-entry/);
  expect(updateSessionFeed(feed, { ...frame, rolls: frame.rolls.slice(1) })!.entries).toEqual(feed.entries);
});

it('bounds the window history even when the server trims older rolls', () => {
  let state = start;
  for (let n = 1; n <= 13; n++) state = updateSessionFeed(state, { ...gm, rolls: [roll(String(n), n)] })!;
  expect(state.entries.map(e => e.total)).toEqual([13, 12, 11, 10, 9, 8, 7, 6, 5, 4]);
});
