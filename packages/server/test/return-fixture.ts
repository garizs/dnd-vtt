import { randomInt } from 'node:crypto';
import { expect, type Mock } from 'vitest';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { colors, type Command } from '@vtt/shared/table/protocol.ts';
import { bindingFields, campaignFields, everyone, sceneFields, tokenFields } from '../src/fields.ts';
import { play } from './battle-play.ts';
import type { Campaign } from '../src/locations.ts';
import { monsterDetails } from '../src/srd/catalog.ts';
import { profile as base, token, type Client } from './battle-fixture.ts';
import { ack, connect, database, lastSave, setup } from './table-fixture.ts';

/* Стол для проверок возврата. Кости подменяет vi.mock('node:crypto') самой проверки. */

export const random = randomInt as unknown as Mock<() => number>;
export const dice = (...faces: number[]) => { for (const face of faces) random.mockReturnValueOnce(face); };
export const refused = (reason: string) => ({ type: 'reject', reason });

const spell: HeroProfile['spells'][number] = { ...base.spells[0]!, id: 'shield', level: 1, economy: 'reaction', save: null };
export const mira: HeroProfile = { ...base, characterId: 'mira', name: 'Мира', ac: 13, hp: { current: 40, max: 40, temp: 0 },
  slots: { max: [2, 0, 0, 0, 0, 0, 0, 0, 0], used: Array(9).fill(0) }, spells: [spell, { ...spell, id: 'bless', economy: 'action', concentration: true }] };
export const lev: HeroProfile = { ...base, characterId: 'lev', name: 'Лев', ac: 16, spells: [] };
export const torin: HeroProfile = { ...mira, characterId: 'torin', name: 'Торин' };

/** Мира и Лев с телефонами, рядом с Мирой гоблин. Вторая сцена, «Подвал», пустая. */
export async function table() {
  const path = database(), opened = await setup(path), { app, gm, player, code } = opened;
  for (const { id } of [...gm.view.tokens]) ack(await gm.send({ type: 'remove', id }));
  const join = async (name: string, profile?: HeroProfile, client?: Client) => {
    client ??= await connect(app);
    const { id, key } = ack(await client.send({ type: 'join', code, name, speed: 30, color: colors[0], profile }));
    return { id: id!, key: key!, client };
  };
  const a = await join('Мира', mira, player), b = await join('Лев', lev);
  const put = async (id: string, x: number, y: number) => {
    const from = token(gm, id);
    if (from.x !== x || from.y !== y) ack(await gm.send({ type: 'move', id, turn: gm.view.turn, relocate: true, from: { x: from.x, y: from.y }, at: { x, y } }));
  };
  for (const { id, client } of [a, b]) ack(await client.send({ type: 'habit', id, dice: 'self' }));
  await put(a.id, 2, 4);
  await put(b.id, 2, 6);
  const add = async (kind: string, x: number, y: number) =>
    ack(await gm.send({ ...monsterDetails(kind)!.mob, type: 'add', hidden: false, at: { x, y } })).id!;
  const foe = await add('goblin', 3, 4), yard = gm.view.activeId!;
  const cellar = ack(await gm.send({ type: 'createScene', name: 'Подвал', music: null })).id!;
  ack(await gm.send({ type: 'selectScene', id: yard }));
  const turn = async (id: string | null) => ack(await gm.send({ type: 'turn', id }));
  return {
    ...opened, path, a, b, join, add, foe, yard, cellar, turn, save: () => lastSave(path),
    effect: async (targets: string[], what: Extract<Extract<Command, { type: 'effect' }>['change'], { kind: 'add' }>['what'], more: object = {}) =>
      ack(await gm.send({ type: 'effect', change: { kind: 'add', targets, what, ...more } })),
    damage: async (id: string, amount: number) =>
      ack(await gm.send({ type: 'health', id, revision: token(gm, id).healthRevision ?? 0, change: { kind: 'damage', amount } })),
    strike: async () => ack(await play(gm, foe, /Скимитар/, { targets: [a.id] })),
    round: async (n: number) => { while (gm.view.initiative!.round < n) {
      ack(await gm.send({ type: 'advance', id: gm.view.turn!, revision: gm.view.initiative!.revision }));
    } },
    show: async (id: string) => ack(await gm.send({ type: 'showScene', id })),
  };
}
export type Game = Awaited<ReturnType<typeof table>>;

export const copyOf = <T>(value: T): T => JSON.parse(JSON.stringify(value));
export const answer = (client: Client, id: string, choice = 'pass') => {
  const { to } = client.view.prompts![0]!;
  return client.send({ type: 'answerPrompt', id: to, prompt: id, choice, context: client.view.locationId });
};

type Values = Record<string, unknown>;
export const marked = (fields: object, mark: string) => Object.entries(fields).filter(([, field]) => mark in field).map(([key]) => key);
const drop = (owner: object, keys: string[]) => { for (const key of keys) delete (owner as Values)[key]; };
/** Без счётчиков, номеров запросов, вопросов и начатых действий и всего, что возврат не трогает. */
export function bare(campaign: Campaign) {
  let text = JSON.stringify(campaign);
  campaign.scenes.flatMap(s => [...s.waiting?.asked ?? [], ...s.waiting ? [s.waiting] : []]).forEach(({ id }, i) => { text = text.replaceAll(id, 'question ' + i); });
  const copy: Campaign = JSON.parse(text);
  for (const mark of ['counter', 'back']) drop(copy, marked(campaignFields, mark));
  for (const binding of Object.values(copy.sheets ?? {})) {
    for (const mark of ['counter', 'back']) drop(binding, marked(bindingFields, mark));
    delete binding.operation;
  }
  for (const row of copy.rest?.heroes ?? []) if (row.result && 'base' in row.result) drop(row.result, ['base']);
  for (const scene of copy.scenes) {
    drop(scene, marked(sceneFields, 'counter'));
    for (const one of [scene.initiativeCall]) if (one) drop(one, ['request', 'id', 'revision']);
    for (const t of everyone(scene)) {
      drop(t, marked(tokenFields, 'counter'));
      for (const one of [t.slots, t.actions]) if (one) drop(one, ['revision']);
    }
  }
  return copy;
}
export const figures = (campaign: Campaign, id: string) => campaign.scenes.flatMap(s => s.tokens.filter(t => t.id === id));

/** Раунд 3 во дворе: лава, концентрация Миры на «Благословении» Льва, удар гоблина ждёт ответа «Щит». */
export async function third(game: Game) {
  const { gm, a, b, foe, yard, turn } = game;
  ack(await gm.send({ type: 'place', context: yard, revision: gm.view.fieldRevision ?? 0, change: { kind: 'put', what: { preset: 'lava' }, cells: [{ x: 9, y: 7 }] } }));
  await turn(foe);
  await game.round(3);
  await game.effect([b.id], { known: 'bless' }, { from: a.id, concentration: true });
  await turn(foe);
  dice(12);
  await game.strike();
  expect(gm.view.prompts).toMatchObject([{ kind: 'reaction', to: a.id }]);
}
