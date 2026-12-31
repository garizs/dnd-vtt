import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPresence, watchLines } from '../src/presence.ts';

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] }); });
afterEach(() => { vi.useRealTimers(); });

function line(delay?: number) {
  const told: [string, boolean][] = [];
  const presence = createPresence((id, here) => told.push([id, here]), delay);
  return { told, presence, is: (id: string) => [presence.here(id), presence.linked(id)] };
}

it('короткий обрыв никто не замечает, долгий называют один раз', () => {
  const { told, presence, is } = line();
  presence.sync(['мира'], ['мира']);
  expect([told, is('мира')]).toEqual([[['мира', true]], [true, true]]);
  presence.sync(['мира'], []);
  vi.advanceTimersByTime(9999);
  expect(is('мира')).toEqual([true, false]);
  presence.sync(['мира'], ['мира']);
  vi.advanceTimersByTime(60_000);
  expect(told).toHaveLength(1);
  // Чужие изменения срока не продлевают.
  presence.sync(['мира'], []);
  vi.advanceTimersByTime(6000);
  presence.sync(['мира', 'лев'], ['лев']);
  vi.advanceTimersByTime(4000);
  expect([told.slice(1), is('мира')]).toEqual([[['лев', true], ['мира', false]], [false, false]]);
  vi.advanceTimersByTime(60_000);
  presence.sync(['мира', 'лев'], ['мира', 'лев']);
  expect(told.slice(3)).toEqual([['мира', true]]);
});

it('два телефона одного героя: на связи, пока есть хотя бы один', () => {
  const { told, presence, is } = line();
  presence.sync(['мира'], ['мира', 'мира']);
  presence.sync(['мира'], ['мира']);
  vi.advanceTimersByTime(60_000);
  expect([told, is('мира')]).toEqual([[['мира', true]], [true, true]]);
});

it('после запуска никого нет, но это ещё обрыв', () => {
  const { told, presence, is } = line(300);
  presence.sync(['мира', 'лев'], []);
  expect([is('мира'), is('чужой')]).toEqual([[true, false], [false, false]]);
  presence.sync(['мира', 'лев'], ['мира']);
  vi.advanceTimersByTime(300);
  expect(told).toEqual([['лев', false]]);
});

it('место забрал мастер, открыта другая кампания или стол закрыт: таймеры погашены, никто не «пропал»', () => {
  const { told, presence, is } = line();
  presence.sync(['мира', 'лев'], ['лев']);
  presence.sync(['лев'], ['лев']);
  expect([is('мира'), vi.getTimerCount()]).toEqual([[false, false], 0]);
  presence.sync(['лев'], []);
  presence.reset();
  expect([is('лев'), vi.getTimerCount()]).toEqual([[false, false], 0]);
  presence.sync(['ивар'], []);
  presence.close();
  // Сокеты закрываются уже после стола.
  presence.sync(['ивар'], []);
  vi.advanceTimersByTime(60_000);
  // Стол закрывают посреди боя: паузу из-за «пропавшего» записывать нельзя.
  expect([told, vi.getTimerCount(), is('ивар')]).toEqual([[['лев', true]], 0, [true, false]]);
});

it('на связи только тот, чей телефон в этом запуске уже подключался', () => {
  const told: [string, boolean][] = [], counts = new Set<number>();
  // Стол десять раз открыли и закрыли без игроков.
  for (let i = 0; i < 10; i++) {
    const presence = createPresence((id, here) => { told.push([id, here]); counts.add(presence.online()); });
    presence.sync(['мира'], []);
    for (let second = 0; second < 15; second++) { counts.add(presence.online()); vi.advanceTimersByTime(1000); }
    expect([presence.here('мира'), presence.seen('мира')]).toEqual([false, false]);
    presence.close();
  }
  expect([[...counts], told]).toEqual([[0], Array(10).fill(['мира', false])]);

  const { presence } = line();
  presence.sync(['мира', 'лев'], ['мира']);
  presence.sync(['мира', 'лев'], []);
  vi.advanceTimersByTime(9999);
  expect([presence.online(), presence.seen('мира'), presence.seen('лев')]).toEqual([1, true, false]);
  vi.advanceTimersByTime(1);
  expect([presence.online(), presence.seen('мира')]).toEqual([0, false]);
  presence.sync(['мира', 'лев'], ['мира']);
  expect(presence.online()).toBe(1);
  // В другой кампании телефон ещё не подключался.
  presence.reset();
  presence.sync(['мира'], []);
  expect([presence.online(), presence.here('мира')]).toEqual([0, true]);
});

it('кто пропал ещё до запуска, того сразу нет, а у остальных свои десять секунд', () => {
  const { told, presence, is } = line();
  presence.sync(['мира', 'лев'], [], ['мира']);
  expect([is('мира'), is('лев'), vi.getTimerCount()]).toEqual([[false, false], [true, false], 1]);
  vi.advanceTimersByTime(60_000);
  expect(told).toEqual([['лев', false]]);
  presence.sync(['мира', 'лев'], ['мира'], ['мира']);
  expect([told.slice(1), is('мира')]).toEqual([[['мира', true]], [true, true]]);
  // Линия уже есть: обрыв считается как обычно.
  presence.sync(['мира', 'лев'], [], ['мира']);
  expect([is('мира'), vi.getTimerCount()]).toEqual([[true, false], 1]);
});

it('телефон, который молча ушёл из сети, отключается, а живой — нет', () => {
  const phone = (alive: boolean) => {
    const socket = Object.assign(new EventEmitter(), { readyState: 1 as const, terminate: vi.fn(), ping: vi.fn(() => { if (alive) socket.emit('pong'); }) });
    return socket;
  };
  const alive = phone(true), lost = phone(false);
  const stop = watchLines(() => [alive, lost] as unknown as ReturnType<Parameters<typeof watchLines>[0]>, 1000);
  vi.advanceTimersByTime(1000);
  expect(lost.terminate).not.toHaveBeenCalled();
  vi.advanceTimersByTime(1000);
  expect([lost.terminate.mock.calls.length, alive.terminate.mock.calls.length, alive.ping.mock.calls.length]).toEqual([1, 0, 2]);
  stop();
  vi.advanceTimersByTime(5000);
  expect(alive.ping).toHaveBeenCalledTimes(2);
});
