import { randomInt } from 'node:crypto';
import { expect, it, vi, type Mock } from 'vitest';
import { TableWatch, type Recipient } from '../../../spikes/server/hero-live-audit.ts';
import { battle, profile, type Client } from './battle-fixture.ts';
import { answer } from './battle-play.ts';
import { ack, withoutIds } from './table-fixture.ts';

vi.mock('node:crypto', async original => {
  const crypto = await original<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const die = randomInt as unknown as Mock<(min: number, max: number) => number>;
const maneuver = (key: string, name: string) => ({ id: key + '#0', key, name, economy: 'reaction' as const,
  cost: { res: 'superiority-dice', n: 1 }, perTurn: null, addsAction: false, grants: 0 });

// PHB RU, с. 74. «Парирование» отвечает на попадание, «Ответный удар» на промах. SRD 5.1: палица огра +6, 2к8+4.
it.each([['maneuver-parry', 'Парирование', 15], ['maneuver-riposte', 'Ответный удар', 2]] as const)(
  '«Палица» огра и %s: кости и прибавка врага не уходят ни до ответа, ни после', async (key, name, face) => {
  const { range, ...weapon } = profile.attacks[0]!;
  const { gm, player, guest, tv, turn, foe, hero, strike } = await battle({ kind: 'ogre', more: { attacks: [{ ...weapon, id: 'longsword', reach: 5 }],
    resources: [{ id: 'superiority-dice', max: 4, used: 0, reset: 'short', unlimited: false }], abilities: [maneuver(key, name)] } });
  await turn(foe);
  const screens: [Client, Recipient][] = [[player, { key: 'one', text: JSON.stringify({ id: profile.characterId }) }], [guest, 'guest'], [tv, 'tv']];
  const from = screens.map(([client]) => client.traffic.length);
  die.mockReturnValueOnce(face);
  ack(await strike());
  // Пока спрашивают, известен только вопрос: ни костей, ни урона, ни Сл.
  expect(player.view.prompts).toMatchObject([{ to: hero, by: foe, kind: 'reaction' }]);
  expect(withoutIds(JSON.stringify([player.view.prompts, player.view.outcome ?? null]))).not.toMatch(/2d8|1d20|"damage"|"dc"/);
  if (key === 'maneuver-riposte') die.mockReturnValueOnce(18);
  ack(await answer(player, '0'));
  expect(gm.view.prompts ?? []).toEqual([]);
  screens.forEach(([client, who], i) => {
    const watch = new TableWatch(who), frames = client.traffic.slice(from[i]);
    frames.forEach(m => watch.frame(m));
    expect([...watch.problems]).toEqual([]);
    expect(withoutIds(JSON.stringify(frames))).not.toContain('2d8');
  });
  const row = (client: Client, id: string) => client.view.outcome?.results.find(r => r.id === id);
  expect(row(player, hero)).not.toHaveProperty('damage');
  if (key === 'maneuver-parry') return;
  // Свои кости ответного удара видит только их хозяин.
  expect(row(player, foe)?.damage).toMatchObject({ formula: '1d8+4+1d6' });
  for (const other of [guest, tv]) expect(row(other, foe)).not.toHaveProperty('damage');
});
