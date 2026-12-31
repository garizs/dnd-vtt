import { expect, it } from 'vitest';
import { fillFog, paintFog } from '@vtt/shared/table/fog.ts';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { colors, defaultGrid, type Cell, type Token } from '@vtt/shared/table/protocol.ts';
import { currentScene, loadCampaign, spawnCell, syncParty } from '../src/locations.ts';
import { ack, connect, database, mapClosed, setup } from './table-fixture.ts';

type Client = Awaited<ReturnType<typeof connect>>;
const cell = (x: number, y: number) => ({ x, y });
const start = cell(2, 4);
const closed = fillFog(defaultGrid, false);
const open = (a: Cell, b = a, mask = closed) =>
  paintFog(mask, defaultGrid, { kind: 'rect', radius: 0, points: [a, b] }, true);
const join = (code: string, name = 'Ада') => ({ type: 'join', name, code, speed: 30, color: colors[0] } as const);
const token = (client: Client, id = client.view.self) => client.view.tokens.find(t => t.id === id)!;
async function fog(gm: Client, mask: string) {
  ack(await gm.send({ type: 'fog', context: gm.view.locationId, revision: gm.view.fogRevision!,
    mapRevision: gm.view.mapRevision!, mask }));
}

it('skips fog and occupied squares on direct entry while preserving the usual C5-first order', async () => {
  const { app, gm, tv, player, code } = await setup();
  const first = cell(3, 4), second = cell(3, 5);
  await fog(gm, open(first, second));
  const id = ack(await player.send(join(code))).id!;
  expect(token(player)).toMatchObject(first);
  expect(token(tv, id)).toMatchObject(first);
  const guest = await connect(app);
  ack(await guest.send(join(code, 'Лея')));
  expect(token(guest)).toMatchObject(second);
  expect(token(gm, id)).toMatchObject(first);
  expect(JSON.stringify(guest.traffic)).not.toContain('Дозорный');
});

it.each([false, true])('keeps a hidden arrival private until revealed when all open spaces are taken (%s)', async occupied => {
  const { gm, tv, player, code } = await setup();
  const guard = gm.view.tokens.find(t => t.name === 'Дозорный')!;
  await fog(gm, occupied ? open(guard) : closed);
  const before = tv.traffic.length;
  const id = ack(await player.send(join(code))).id!;
  expect(token(gm, id)).toMatchObject(start);
  expect(gm.view.online).toContain(id);
  mapClosed(player, { fogged: true });
  expect(player.traffic.filter(m => m.type === 'view')).toHaveLength(1);
  expect(tv.traffic).toHaveLength(before);
  expect(await player.send({ type: 'move', id, from: start, at: cell(2, 5), turn: null }))
    .toMatchObject({ reason: 'paused' });
  await fog(gm, open(start));
  expect(player.view.self).toBe(id);
  expect(token(player)).toMatchObject(start);
  expect(tv.view.online).toContain(id);
});

it('enters by the current mask, then keeps a saved position on a reconnect even when another cell is open', async () => {
  const path = database();
  const { app, gm, player, code } = await setup(path);
  await fog(gm, open(start));
  const spot = cell(8, 6);
  await fog(gm, open(spot));
  const { id, key } = ack(await player.send(join(code)));
  expect(token(player)).toMatchObject({ ...spot, id });
  await fog(gm, open(start));
  mapClosed(player, { fogged: true });
  await app.close();
  const restored = await setup(path);
  ack(await restored.player.send({ type: 'login', key: key! }));
  mapClosed(restored.player, { fogged: true });
  expect(token(restored.gm, id)).toMatchObject(spot);
  await fog(restored.gm, open(spot));
  expect(token(restored.player)).toMatchObject({ ...spot, id });
});

it('places a small sheet once and preserves a manually enlarged hero when the character returns', async () => {
  const { app, gm, player, code } = await setup();
  const stats = { str: 0, dex: 1, con: 2, int: 4, wis: 0, cha: 1 };
  const profile: HeroProfile = {
    version: 1, characterId: 'fog-test', name: 'Ада', level: 1, ac: 12, speed: 30, size: 'small', initiative: 1,
    hp: { current: 8, max: 8, temp: 0 }, slots: { max: Array(9).fill(0), used: Array(9).fill(0) },
    pact: null, resources: [], checks: stats, saves: stats, skills: {
      acrobatics: 1, 'animal-handling': 0, arcana: 4, athletics: 0, deception: 1, history: 4,
      insight: 0, intimidation: 1, investigation: 4, medicine: 0, nature: 4, perception: 0,
      performance: 1, persuasion: 1, religion: 4, 'sleight-of-hand': 1, stealth: 1, survival: 0,
    },
    attacksPerAction: 1, attacks: [], abilities: [], spells: [], concentration: null,
  };
  const spot = cell(6, 2);
  await fog(gm, open(spot, cell(7, 3)));
  const id = ack(await player.send({ ...join(code), profile })).id!;
  expect(token(player)).toMatchObject({ ...spot, figure: { size: 'small', side: 'party', facing: 0 } });
  const figure = { size: 'large', side: 'party', facing: 90 } as const;
  ack(await gm.send({ type: 'figure', id, revision: 0, figure }));
  await fog(gm, open(start, cell(3, 5), open(spot)));
  const replacement = await connect(app);
  expect(ack(await replacement.send({ ...join(code), profile })).id).toBe(id);
  mapClosed(replacement, { fogged: true });
  expect(replacement.view.sheet?.characterId).toBe(profile.characterId);
  expect(token(gm, id)).toMatchObject({ ...spot, figure });
  await fog(gm, open(spot, cell(7, 3)));
  expect(token(replacement)).toMatchObject({ ...spot, figure, id });
  expect(replacement.view.sheet?.characterId).toBe(profile.characterId);
});

it('checks every occupied square of a late arrival against each destination mask without moving residents', () => {
  const campaign = loadCampaign(), home = currentScene(campaign);
  const hero: Token = {
    ...start, id: 'new', name: 'Ада', color: colors[0], portrait: null, kind: 'hero',
    figure: { size: 'large', side: 'party', facing: 0 }, movement: { speed: 30, spent: 0 },
  };
  home.tokens = [hero];
  const partial = paintFog(open(start, cell(3, 5)), defaultGrid,
    { kind: 'brush', radius: 0, points: [cell(3, 5)] }, false);
  const resident: Token = { ...hero, ...cell(5, 5), id: 'resident', kind: 'mob', figure: undefined };
  const fog = open(cell(7, 6), cell(8, 7), open(cell(4, 4), cell(5, 5), partial));
  const away = { ...home, id: 'away', tokens: [resident], fog };
  campaign.scenes.push(away);
  expect(syncParty(campaign, home)).toBe(true);
  expect(away.tokens[0]).toMatchObject(cell(5, 5));
  expect(away.tokens[1]).toMatchObject({ ...cell(7, 6), figure: hero.figure });
  away.fog = open(start, cell(3, 5));
  expect(syncParty(campaign, home)).toBe(true);
  expect(away.tokens[1]).toMatchObject(cell(7, 6));
  expect(spawnCell({ grid: { ...defaultGrid, cols: 2, rows: 2 }, tokens: [{ ...hero, ...cell(0, 0) }], fog: '0' }))
    .toBeUndefined();
});
