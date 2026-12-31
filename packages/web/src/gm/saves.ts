import { useSyncExternalStore } from 'react';
import type { View } from '@vtt/shared/table/protocol.ts';
import { replyMessage } from '@vtt/shared/table/reply-message.ts';
import { dayOf, type HeroLine, type SaveAbout, type SaveAction, type SaveAnswer, type SaveKind, type SavePreview, type SaveRow, type SavesInfo } from '@vtt/shared/table/saves.ts';
import { masterFetch } from '../table/connection.ts';
import { msg } from '../table/i18n.ts';

/** The campaign on this screen. The server refuses whatever was meant for another one. */
export const gameOf = (view: View): string => view.campaign?.id ?? 'home';

const time = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit' });
const date = new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'long' });
export const clock = (at: number): string => time.format(at);

const names: Readonly<Record<SaveKind | 'step', string>> = {
  auto: msg('Автосохранение'), own: msg('Своё сохранение'), step: msg('Действие'),
  fight: msg('Перед боем'), fought: msg('После боя'), scene: msg('Перед переходом'), rest: msg('Перед отдыхом'),
  level: msg('Перед новым уровнем'), file: msg('Перед файлом героя'), delete: msg('Перед удалением'),
  return: msg('Перед возвратом'), left: msg('Игроки ушли'), closed: msg('Закрыли программу'), switched: msg('Открыли другую кампанию'),
  update: msg('Перед обновлением программы'),
};
export const kindName = (row: SaveRow): string => (row.kind === 'own' ? row.name : row.kind === 'step' ? row.title : undefined) || names[row.kind];

/** The fight of that moment. Empty outside one. */
const fightOf = ({ round, gather }: SaveAbout) => round !== undefined ? msg`раунд ${round}` : gather ? msg('сбор инициативы') : '';
const joined = (parts: readonly (string | undefined)[], by: string) => parts.filter(Boolean).join(by);

/** «Склеп, раунд 3» */
export const placeOf = (about: SaveAbout): string => joined([about.scene, fightOf(about)], ', ');

/** «21:43 · Перед боем · Склеп, раунд 3» */
export function lineOf(row: SaveRow): string {
  const { about } = row, at = clock(row.at);
  if (!about) return joined([at, kindName(row), msg('прежняя версия программы')], ' · ');
  const fight = fightOf(about);
  if (row.kind === 'auto') return joined([at, about.scene, about.round !== undefined ? msg`бой, ${fight}` : fight], ' · ');
  if (row.kind === 'step') {
    const turn = about.round === undefined ? joined([about.scene, fight], ', ')
      : about.turn ? msg`Раунд ${about.round}, ходит ${about.turn}` : msg`Раунд ${about.round}`;
    return joined([at, turn, kindName(row)], ' · ');
  }
  return joined([at, kindName(row), placeOf(about)], ' · ');
}

/** «Мира 12/38, Лев 40/40» */
export const heroesOf = (row: Pick<SaveRow, 'about'>): string => (row.about?.heroes ?? [])
  .map(({ name, hp, dead }) => dead ? name + ': ' + msg('погиб') : hp ? `${name} ${hp.current}/${hp.max}` : name).join(', ');

/** Yesterday is the date before today, not the previous game. */
export function dayTitle(day: string, today: string): string {
  const of = (day: string) => new Date(day + 'T12:00'), last = of(today), then = of(day);
  if (day === today) return msg('Сегодня');
  last.setDate(last.getDate() - 1);
  if (then.getTime() === last.getTime()) return msg('Вчера');
  const words = date.format(then);
  return day.slice(0, 4) === today.slice(0, 4) ? words : words + ' ' + then.getFullYear();
}

export function daysOf(rows: readonly SaveRow[], today: string): { day: string; title: string; rows: SaveRow[] }[] {
  const days = new Map<string, SaveRow[]>();
  for (const row of rows.toSorted((a, b) => b.at - a.at || b.row - a.row)) {
    const same = days.get(row.day);
    if (same) same.push(row); else days.set(row.day, [row]);
  }
  return [...days].sort(([a], [b]) => a < b ? 1 : -1).map(([day, rows]) => ({ day, title: dayTitle(day, today), rows }));
}

/** «Сегодня, 21:43» */
export const momentWord = (at: number, today: string): string => dayTitle(dayOf(at), today) + ', ' + clock(at);

const gigabyte = 1024 ** 3, number = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 1 });
export const sizeWord = (bytes: number): string => bytes < gigabyte ? msg`${number.format(Math.ceil(bytes / 1024 ** 2))} МБ` : msg`${number.format(bytes / gigabyte)} ГБ`;
export const limitText = (bytes: number): string => String(Math.round(bytes / gigabyte * 10) / 10).replace('.', ',');
/** Nothing when the text is not a limit the server takes. */
export function limitIn(text: string): number | undefined {
  const plain = text.trim().replace(',', '.'), gb = /^\d+(?:\.\d+)?$/.test(plain) ? Number(plain) : 0;
  return gb >= 1 && gb <= 1000 ? gb : undefined;
}
/** «D:» for «D:\» */
export const diskName = (path: string): string => path.replace(/[\\/]+$/, '') || path;

/* ── What a return will change ── */
const life = (hero: HeroLine) => hero.dead ? msg('погиб') : hero.hp && msg`${hero.hp.current} из ${hero.hp.max}`;
/** «Мира: 12 → 38 из 38»: now, then. Nothing when neither then nor now has hit points to tell of. */
export function heroChange({ name, then, now, stays }: SavePreview['heroes'][number]): string | undefined {
  if (stays) return msg`${name}: тогда в игре ещё не было, останется с нынешним листом вне карты`;
  if (!then) return msg`${name}: тогда ещё не было, останется только в сохранении «Перед возвратом»`;
  const next = life(then), past = now && life(now);
  if (!now) return name + ': ' + joined([msg('вернётся'), next], ', ');
  if (!next) return past && msg`${name}: сейчас ${past}, тогда хиты не были заданы`;
  if (!past || past === next) return name + ': ' + next;
  const short = !now.dead && now.hp && (then.dead || now.hp.max === then.hp?.max) ? String(now.hp.current) : past;
  return `${name}: ${short} → ${next}`;
}

/** What differs between then and now, a sentence a line. */
export function returnLines({ row, now, heroes, scenes, missing }: SavePreview): string[] {
  const then = row.about, lines: string[] = [];
  if (then) {
    if (then.scene !== now.scene) lines.push(msg`Будет место «${then.scene}», сейчас «${now.scene}»`);
    const next = fightOf(then), past = fightOf(now);
    // Two actions of one round differ only by the turn.
    const turn = (about: SaveAbout) => about.turn && next === past ? msg`, ходит ${about.turn}` : '';
    if (next && next + turn(then) === past + turn(now)) lines.push(then.round === undefined ? msg('Сбор инициативы') : then.turn ? msg`Раунд ${then.round}, ходит ${then.turn}` : msg`Раунд ${then.round}`);
    else if (next) lines.push(msg`Будет ${next}${turn(then)}, сейчас ${past ? past + turn(now) : msg('боя нет')}`);
    else if (past) lines.push(msg`Боя не будет, сейчас ${past}`);
  }
  lines.push(...heroes.flatMap(hero => heroChange(hero) ?? []));
  if (scenes.length) lines.push(msg`Этих мест тогда не было: ${scenes.join(', ')}`);
  if (missing.length) lines.push(msg`Карты нет в копии: ${missing.join(', ')}`);
  return lines;
}

/* ── Requests ── */
const path = '/api/table/saves';
async function call<T>(url: string, init: RequestInit, whole: (data: T) => boolean): Promise<T> {
  let response: globalThis.Response;
  try { response = await masterFetch(url, init); } catch (error) {
    // The browser speaks of its own failures in its own language.
    throw error instanceof TypeError || error instanceof DOMException ? Error(msg('Не удалось связаться со столом. Проверьте подключение и повторите попытку.')) : error;
  }
  const data = await response.json().catch(() => undefined);
  if (!response.ok || !data || !whole(data)) throw Error(replyMessage(data) ?? msg('Стол не ответил на запрос о сохранениях. Повторите попытку.'));
  return data;
}
const read = <T,>(what: string, fields: Record<string, string>, whole: (data: T) => boolean, signal?: AbortSignal) => {
  const wait = AbortSignal.timeout(30_000);
  return call<T>(path + what + '?' + new URLSearchParams(fields), { signal: signal ? AbortSignal.any([signal, wait]) : wait }, whole);
};
export const readSaves = (game: string, signal?: AbortSignal): Promise<SavesInfo> =>
  read<SavesInfo>('', { game }, data => Array.isArray(data.rows) && Array.isArray(data.disks), signal);
export const readSteps = (game: string): Promise<SaveRow[]> => read<SaveRow[]>('/steps', { game }, Array.isArray);
export const readPreview = (game: string, id: string): Promise<SavePreview> =>
  read<SavePreview>('/preview', { game, id }, data => Array.isArray(data.heroes) && !!data.row);
/** A copy with all its maps can take minutes, and a dead connection fails by itself. A refusal is an Error in the words of the server. */
export const act = (cmd: SaveAction): Promise<SaveAnswer> => call<SaveAnswer>(path, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cmd), signal: AbortSignal.timeout(600_000),
}, data => typeof data === 'object').then(answer => {
  // Another campaign is on the table by now, and whatever has asked for it may be gone.
  if (answer.note) tellNote(answer.note, answer.opened);
  return answer;
});
export const wordsOf = (error: unknown): string => error instanceof Error ? error.message : String(error);

/* ── What the GM has to read after the window has closed ── */
type Note = { text: string; /** The campaign it is about. */ game?: string };
let note: Note | undefined;
const kept = 'gm.note', listeners = new Set<() => void>();
export function tellNote(text: string, game?: string): void {
  note = { text, ...game && { game } };
  // A reloaded page has it still: the answer comes only once.
  sessionStorage.setItem(kept, JSON.stringify(note));
  for (const listener of listeners) listener();
}
const listen = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const now = () => note ??= JSON.parse(sessionStorage.getItem(kept) ?? '{"text":""}') as Note;
/** Stays until the GM closes it, on whichever screen the mark is. Another campaign does not show it. */
export function useNote(game: string): string {
  const { text, game: of } = useSyncExternalStore(listen, now, now);
  return of && of !== game ? '' : text;
}
