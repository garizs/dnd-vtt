import { expect, it } from 'vitest';
import { ack, database, setup } from './table-fixture.ts';
import { colors, command, type Token } from '@vtt/shared/table/protocol.ts';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import { enemyFor, type Reveal } from '@vtt/shared/table/reveal.ts';

const masked = { name: false, portrait: false };
const dossier = { defenses: 'Обсидиан', conditions: 'Иней', features: 'Похищает тени' };
const sample = {
  type: 'add', at: { x: 7, y: 2 }, hidden: false, color: colors[3], name: 'Архонт', speed: 35,
  note: 'Припрятал кристалл', hp: 73, ac: 19, portrait: 'data:image/jpeg;base64,/9j/FAKE',
  reveal: masked, dossier,
  creature: {
    size: 'medium', initiative: 6, darkvision: 80, type: 'Секрет', speeds: { fly: 50, swim: 0 },
    attacks: [{ name: 'Вихрь', hit: 4, damage: '2d6' }],
  },
} as const;

async function encounter(path?: string) {
  const game = await setup(path);
  const { gm, player, code } = game;
  const hero = ack(await player.send({ type: 'join', name: 'Мира', color: colors[0], code, speed: 25 }));
  const id = ack(await gm.send(command.parse(sample))).id!;
  return { ...game, id, hero };
}

it('sends neither the masked portrait nor a private edit to other roles and rejects forged disclosures', async () => {
  const { gm, tv, player, id, hero } = await encounter();
  const edit = { type: 'reveal', id, revision: 0, reveal: masked, dossier: { ...dossier, conditions: 'Сон' } } as const;
  expect(await gm.send({ ...edit, id: hero.id! })).toMatchObject({ reason: 'access' });
  expect(command.safeParse({ ...edit, reveal: { ...masked, note: true } }).success).toBe(false);
  expect(command.safeParse({ ...edit, dossier: { features: 'X'.repeat(801) } }).success).toBe(false);
  for (const client of [tv, player]) {
    expect(await client.send(edit)).toMatchObject({ reason: 'access' });
    const mob = client.view.tokens.find(t => t.id === id);
    expect(mob).toMatchObject({ name: '???', portrait: null });
    expect(mob).not.toHaveProperty('enemy');
    expect(JSON.stringify(client.traffic)).not.toMatch(/Архонт|Вихрь|Припрятал|Обсидиан|Иней|Похищает|FAKE|Секрет|dossier|reveal/);
  }
  const lengths = () => [tv.traffic.length, player.traffic.length];
  const before = lengths();
  ack(await gm.send(edit));
  expect(lengths()).toEqual(before);
  expect(await gm.send(edit)).toMatchObject({ reason: 'stale' });
  ack(await gm.send({ ...edit, revision: 1, reveal: { ...masked, portrait: true, defenses: true } }));
  for (const client of [tv, player]) {
    expect(client.traffic.filter(m => m.type === 'image' && m.data === sample.portrait)).toHaveLength(1);
    expect(client.view.tokens.find(t => t.id === id)?.enemy).toEqual({ defenses: dossier.defenses });
    expect(JSON.stringify(client.view)).not.toMatch(/Архонт|Вихрь|Припрятал|Иней|Похищает|Секрет|dossier|reveal/);
  }
  expect(gm.view.preview?.tokens.find(t => t.id === id)).toEqual(tv.view.tokens.find(t => t.id === id));
});

it('publishes only approved health detail, omits temp HP and keeps a GM decision separate from zero HP', async () => {
  const { gm, tv, player, id } = await encounter();
  const update = async (revision: number, reveal: Reveal) =>
    ack(await gm.send({ type: 'reveal', id, revision, reveal: { ...masked, ...reveal } }));
  const publicHealth = () => tv.view.tokens.find(t => t.id === id)?.enemy?.hp;
  await update(0, { health: 'status' });
  expect(publicHealth()).toEqual({ mode: 'status', value: 'whole' });
  ack(await gm.send({ type: 'health', id, revision: 0, change: { kind: 'set', current: 52, max: 73, temp: 16 } }));
  expect(publicHealth()).toEqual({ mode: 'status', value: 'wounded' });
  await update(1, { health: 'bar' });
  expect(publicHealth()).toEqual({ mode: 'bar', percent: 70 });
  const before = player.traffic.length;
  ack(await gm.send({ type: 'health', id, revision: 1, change: { kind: 'damage', amount: 17 } }));
  expect(player.traffic).toHaveLength(before);
  await update(2, { health: 'exact' });
  expect(publicHealth()).toEqual({ mode: 'exact', current: 51, max: 73 });
  await update(3, { health: 'status' });
  ack(await gm.send({ type: 'health', id, revision: 2, change: { kind: 'damage', amount: 51 } }));
  expect(publicHealth()).toEqual({ mode: 'status', value: 'wounded' });
  ack(await gm.send({ type: 'defeat', id, defeated: true }));
  expect(publicHealth()).toEqual({ mode: 'status', value: 'defeated' });
  await update(4, { health: 'hidden' });
  expect(publicHealth()).toBeUndefined();
});

it('restores a redacted card through undo and restart, rejecting late writes from other windows', async () => {
  const path = database();
  const { gm, tv, id, app, hero } = await encounter(path);
  const change = { type: 'reveal', id, revision: 0, reveal: { ...masked, features: true, attacks: true } } as const;
  ack(await gm.send(change));
  expect(tv.view.tokens.find(t => t.id === id)?.enemy).toEqual({ features: dossier.features, attacks: sample.creature.attacks });
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect(tv.view.tokens.find(t => t.id === id)?.enemy).toBeUndefined();
  expect(await gm.send(change)).toMatchObject({ reason: 'stale' });
  expect(await gm.send({ ...change, revision: 1 })).toMatchObject({ reason: 'stale' });
  ack(await gm.send({ ...change, revision: 2, reveal: { ...masked, speeds: true, ac: true } }));
  await app.close();
  const next = await setup(path);
  ack(await next.player.send({ type: 'login', key: hero.key! }));
  for (const c of [next.tv, next.player]) {
    expect(c.view.tokens.find(t => t.id === id)?.enemy).toEqual({ speeds: { walk: 35, fly: 50, swim: 0 }, ac: 19 });
    expect(JSON.stringify(c.traffic)).not.toMatch(/Похищает|Вихрь|FAKE|Архонт/);
  }
  expect(next.gm.view.tokens.find(t => t.id === id)).toMatchObject({ dossier, revealRevision: 3 });
});

it('shows prone only with states, handles missing HP and never exposes a hero as an enemy', () => {
  const t: Token = { id: 'sample', name: 'Моб', x: 0, y: 0, portrait: null, color: colors[2], kind: 'mob', dossier };
  t.actions = { ...actionsOf(t), prone: true };
  expect(enemyFor(t)).toBeUndefined();
  t.reveal = { health: 'bar', conditions: true };
  expect(enemyFor(t)).toEqual({ conditions: 'Лёжа · Иней' });
  t.kind = 'hero';
  expect(enemyFor(t)).toBeUndefined();
});

it('shares only confirmed condition labels and keeps changed levels, sizes and fear sources private', async () => {
  const { gm, tv, player, id, hero } = await encounter();
  const source = gm.view.tokens.find(t => t.hidden)!;
  const update = async (exhaustion: number, dragging: 'huge' | 'small', fearSource: string) =>
    ack(await gm.send({
      type: 'action', id, revision: actionsOf(gm.view.tokens.find(t => t.id === id)!).revision,
      initiativeRevision: gm.view.initiativeRevision!,
      change: { kind: 'conditions', fearSource, conditions: {
        grappled: true, restrained: true, paralyzed: true, stunned: true, unconscious: true, petrified: true,
        exhaustion, dragging,
      } },
    }));
  const sizes = () => [tv.traffic.length, player.traffic.length];
  const before = sizes();
  await update(3, 'huge', source.id);
  expect(sizes()).toEqual(before);
  ack(await gm.send({ type: 'reveal', id, revision: 0, reveal: { ...masked, conditions: true } }));
  const conditions = 'Схвачен · Опутан · Парализован · Ошеломлён · Без сознания · Окаменел · Истощение · Тащит существо · Испуг · Иней';
  for (const view of [gm.view.preview!, tv.view, player.view]) {
    const published = view.tokens.find(t => t.id === id)!;
    expect(published.enemy).toEqual({ conditions });
    expect(published).not.toHaveProperty('movement');
    expect(published).not.toHaveProperty('fearSource');
    expect(published).not.toHaveProperty('actions');
    expect(JSON.stringify(view)).not.toContain(source.id);
  }
  const opened = sizes();
  await update(5, 'small', hero.id!);
  expect(sizes()).toEqual(opened);
  ack(await gm.send({ type: 'reveal', id, revision: 1, reveal: masked }));
  for (const view of [gm.view.preview!, tv.view, player.view]) {
    expect(view.tokens.find(t => t.id === id)?.enemy).toBeUndefined();
  }
  for (const client of [tv, player]) {
    const wire = JSON.stringify(client.traffic);
    expect(wire).not.toContain(source.id);
    expect(wire).not.toMatch(/fearSource|dragging|exhaustion|grappled|petrified/);
  }
});
