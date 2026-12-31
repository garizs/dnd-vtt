import { randomUUID } from 'node:crypto';
import { ack } from './table-fixture.ts';
import type { BattleCard, BattlePick, Command } from '@vtt/shared/table/protocol.ts';
import type { Client } from './battle-fixture.ts';

type CommandOf<N> = Extract<Command, { type: N }>;
type Selector = string | RegExp | ((c: BattleCard) => boolean);
const matches = (c: BattleCard, test: Selector) => typeof test === 'string'
  ? [c.art, c.name, c.arm, c.weapon, c.item].includes(test)
  : typeof test === 'function' ? test(c) : test.test(c.name) || !!(c.part && test.test(c.part));

/** Участник видит только карточки, полученные в последнем снимке сервера. */
export function commandFor(client: Client, id: string, test: Selector, pick: BattlePick = {}): CommandOf<'battle'> {
  const row = client.view.battle?.find(r => r.id === id);
  const offered = row?.cards.filter(c => matches(c, test) && (pick.slot == null || c.level === pick.slot));
  const choice = offered?.find(c => !c.reason) ?? offered?.[0];
  if (!row || !choice) throw Error('Нет действия ' + String(test) + ' у ' + id + ' — ' +
    JSON.stringify(row?.cards.map(c => [c.art, c.name, c.part, c.level, c.reason])));
  return { type: 'battle', id, context: client.view.locationId, revision: row.revision,
    initiativeRevision: row.initiativeRevision, card: choice.id, pick };
}

export const play = (client: Client, id: string, test: Selector, pick?: BattlePick) =>
  client.send(commandFor(client, id, test, pick));

export function answer(client: Client, choice: string | RegExp, extra: Partial<CommandOf<'answerPrompt'>> = {}) {
  const q = client.view.prompts?.find(p => !extra.prompt || p.id === extra.prompt);
  if (!q) throw Error('Ожидался вопрос');
  const option = q.choices.find(c => typeof choice === 'string'
    ? c.id === choice || c.label === choice : choice.test(c.label ?? ''));
  if (!option && !['point', 'number', 'choices'].includes(String(choice)))
    throw Error('Нет ответа ' + String(choice) + ' — ' + JSON.stringify(q.choices));
  return client.send({ type: 'answerPrompt', id: q.to, prompt: q.id, context: client.view.locationId,
    choice: option?.id ?? String(choice), ...extra });
}

export async function preview(client: Client, id: string, test: Selector, pick: BattlePick) {
  const query = randomUUID();
  const response = ack(await client.send({ ...commandFor(client, id, test, pick), type: 'battlePreview', query }));
  if (response.forecast?.query !== query) throw Error('Сервер не подтвердил запрос прогноза');
  return response.forecast;
}

export async function chance(client: Client, id: string, test: Selector, target: string) {
  const row = client.view.battle?.find(r => r.id === id);
  if (!row?.cards.some(c => matches(c, test) && !c.reason)) return;
  const forecast = await preview(client, id, test, { targets: [target] });
  const line = forecast.targets.find(t => t.id === target);
  if (!forecast.legal || line?.chance == null) return;
  return { percent: Math.round(line.chance * 100), mode: line.adv ? 'advantage' : line.dis ? 'disadvantage' : 'normal' };
}
