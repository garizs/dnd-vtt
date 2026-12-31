import { isDeepStrictEqual } from 'node:util';
import type { Response } from '@vtt/shared/table/protocol.ts';
import { TableWatch } from '../../../spikes/server/hero-live-audit.ts';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import { bindingFields, campaignFields, everyone, sceneFields, tokenFields } from '../src/fields.ts';
import type { Campaign } from '../src/locations.ts';

const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value));
const counters = (fields: object) => Object.entries(fields).filter(([, rule]) => 'counter' in rule).map(([name]) => name);
const revisions = [campaignFields, bindingFields, sceneFields, tokenFields].map(counters);
function drop(one: object, fields: string[]) {
  for (const name of fields) Reflect.deleteProperty(one, name);
}

// В журнале появляется запись об отмене. Сама кампания должна вернуться целиком.
// Номера правок растут и назад не идут. Данные всех сцен, очереди и чужих листов входят в сравнение.
function state(original: Campaign) {
  const copy = plain(original);
  drop(copy, revisions[0]!);
  for (const one of Object.values(copy.sheets ?? {})) drop(one, revisions[1]!);
  for (const scene of copy.scenes) {
    drop(scene, revisions[2]!);
    for (const token of everyone(scene)) {
      drop(token, revisions[3]!);
      token.actions = actionsOf(token);
      drop(token.actions, ['revision']);
      // У моба номер правки появляется при первой трате. Пустой список
      // равнозначен исходному запасу, как в tokenFields.slots.undo и slotsOf.
      if (token.kind === 'mob') token.slots ??= { levels: [], revision: 0 };
      if (token.slots) drop(token.slots, ['revision']);
    }
  }
  return copy;
}

// Не печатать целые сохранения и ключи входа при ошибке.
function changed(a: unknown, b: unknown, path = ''): string {
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (k === 'owners') {
        if (!isDeepStrictEqual(Reflect.get(a, k), Reflect.get(b, k))) return 'owners';
        continue;
      }
      const left = Reflect.get(a, k), right = Reflect.get(b, k);
      if (!isDeepStrictEqual(left, right)) return changed(left, right, path ? path + '.' + k : k);
    }
  }
  const brief = (x: unknown) => x == null || typeof x === 'number' || typeof x === 'boolean' ? String(x) : Array.isArray(x) ? 'элементов ' + x.length : typeof x;
  return path + ' (' + brief(a) + ' → ' + brief(b) + ')';
}

export function equal(a: unknown, b: unknown, title: string) {
  if (!isDeepStrictEqual(a, b)) throw Error(title + ': ' + changed(a, b));
}
export function restored(before: Campaign, now: Campaign, actors = new Set<string>()) {
  const prev = state(before), next = state(now);
  // Квитанция команды привязана к правке листа. После отмены она сброшена
  // (GameLog) или прежняя. Чужую или новую квитанцию пропускать нельзя.
  for (const [id, row] of Object.entries(prev.sheets ?? {})) {
    const current = now.sheets?.[id];
    if (current && !current.operation && actors.has(id)) delete row.operation;
  }
  equal(prev, next, 'Отмена не вернула стол');
}

export function safe(frames: Response[], role: 'player' | 'guest' | 'tv', character?: string) {
  const guard = new TableWatch(character ? { key: role, text: JSON.stringify({ id: character }) } : role === 'tv' ? 'tv' : 'guest');
  for (const frame of frames) guard.frame(frame);
  if (guard.problems.size) throw Error('Закрытые данные у ' + role + ': ' + [...guard.problems].join(', '));
}
