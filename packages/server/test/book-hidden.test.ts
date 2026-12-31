import { play } from './battle-play.ts';
import { expect, it } from 'vitest';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import { battle, token, type Client } from './battle-fixture.ts';
import { ack, connect, database, setup } from './table-fixture.ts';

const priest = 'Хранитель колодца', spell = 'Священное пламя';

function secret(foe: string, clients: Client[]) {
  for (const client of clients) {
    const sent = JSON.stringify(client.traffic);
    expect(sent.includes(foe), 'Утечка в сообщениях: ' + foe).toBe(false);
    // «2d8» may turn up by chance in a random id and in the key of one's own seat, 48 hex digits in the answer to the login.
    const wire = sent.replace(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, '').replace(/"key":"[0-9a-f]{48}"/g, '').replace(/"build":"[0-9a-f]{8}"/g, '');
    for (const word of [priest, spell, 'sacred-flame', '"dc":', '"mobDice"', '"creatureActs"', '"resisted"', '2d8', '2к8'])
      expect(wire.includes(word), 'Утечка в сообщениях: ' + word + ' ' + wire.slice(Math.max(0, wire.indexOf(word) - 42), wire.indexOf(word) + 46)).toBe(false);
    for (const frame of client.traffic) {
      if (frame.type !== 'view') continue;
      expect(frame.view.prompts?.some(q => q.secret || q.to !== frame.view.self)).not.toBe(true);
      for (const row of frame.view.outcome?.results ?? []) {
        // Грани открытого спасброска героя видны, бросок урона моба — только суммой.
        expect(JSON.stringify(row.types ?? [])).not.toMatch(/"faces"|"groups"|"formula"|"natural"/);
      }
    }
  }
}

const answer = (client: Client, to: string, id: string, ...faces: number[]) => client.send({
  type: 'answerPrompt', id: to, prompt: id, choice: 'roll', context: client.view.locationId, roll: { by: 'hand', faces },
});

// SRD 5.1, с. 401. Жрец пятого уровня, «Священное пламя», Сл 13, 2к8.
// Спасбросок вместо атаки оставляет скрывшегося за завесой. Вопрос игроку не раскрывает источник.
it('О-4, О-5, О-6. Скрытый жрец, свои кости у двоих, перезапуск на обоих вопросах и отмена', async () => {
  const path = database(), hp = { current: 50, max: 50, temp: 0 };
  const game = await battle({ path, kind: 'priest', hp, more: { spells: [] }, foe: { name: priest, hidden: true } });
  const { gm, player, guest, tv, foe, hero } = game;
  const guestEntry = guest.traffic.find(row => row.type === 'ack' && row.key);
  if (guestEntry?.type !== 'ack' || !guestEntry.key) throw Error('Гость не вошёл');
  const guestKey = guestEntry.key;
  const restart = async (app: typeof game.app) => {
    await app.close();
    const back = await setup(path), other = await connect(back.app);
    ack(await back.player.send({ type: 'login', key: game.login.key! }));
    ack(await other.send({ type: 'login', key: guestKey }));
    return { ...back, other };
  };
  ack(await player.send({ type: 'habit', id: hero, dice: 'hand' }));
  ack(await gm.send({ type: 'mobDice', dice: 'hand' }));
  await game.turn(foe);
  ack(await play(gm, foe, /священное пламя/i, { targets: [hero] }));
  const question = gm.view.prompts![0]!;
  expect(question).toMatchObject({ kind: 'save', to: hero, label: spell, dc: 13 });
  expect(player.view.prompts).toMatchObject([{ id: question.id, kind: 'save', label: 'Удар из завесы', ability: 'dex', plan: { kind: 'save' } }]);
  const visible = player.view.prompts!;
  ack(await gm.send({ type: 'curtain', closed: true }));
  expect(player.view.prompts).toEqual(visible);
  ack(await gm.send({ type: 'curtain', closed: false }));
  expect((await answer(player, hero, question.id, 21)).type).toBe('reject');
  expect(token(gm, hero).health).toEqual(hp);
  const second = await restart(game.app);
  expect(second.player.view.prompts).toEqual(player.view.prompts);
  ack(await answer(second.player, hero, question.id, 1));
  const damage = second.gm.view.prompts![0]!;
  expect(damage).toMatchObject({ kind: 'damage', to: foe, plan: { kind: 'damage' } });
  expect(second.player.view.prompts).toBeUndefined();
  expect((await answer(second.gm, foe, damage.id, 9, 1)).type).toBe('reject');
  expect(token(second.gm, hero).health).toEqual(hp);
  const third = await restart(second.app);
  expect(third.gm.view.prompts).toEqual([damage]);
  ack(await answer(third.gm, foe, damage.id, 8, 4));
  expect(token(third.player, hero).health!.current).toBe(38);
  expect(third.gm.view.outcome).toMatchObject({ actor: foe, label: spell });
  expect(third.player.view.outcome).toMatchObject({ actor: '', unseen: true, results: [{ id: hero, amount: 12 }] });
  ack(await third.gm.send({ type: 'undo', id: third.gm.view.outcome!.id }));
  expect(token(third.player, hero).health).toEqual(hp);
  expect(actionsOf(token(third.gm, foe)).action).toBeNull();
  secret(foe, [player, guest, tv, second.player, second.other, second.tv, third.player, third.other, third.tv]);
});
