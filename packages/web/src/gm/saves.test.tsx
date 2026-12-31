import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, expect, it, vi } from 'vitest';
import type { View } from '@vtt/shared/table/protocol.ts';
import { momentKinds, saveAction, type SaveAbout, type SavePreview, type SaveRow, type SavesInfo } from '@vtt/shared/table/saves.ts';
import { GmUi } from '../table/Ui.tsx';
import { OfferLine, RestartLine, SaveMark } from './SaveMark.tsx';
import { HeroDialog, ReturnDialog, SaveList, Saves, StepList, Storage } from './Saves.tsx';
import { act, daysOf, dayTitle, heroesOf, kindName, limitIn, limitText, lineOf, readPreview, readSaves, readSteps, returnLines, sizeWord } from './saves.ts';

const master = vi.hoisted(() => vi.fn<(path: string, init: RequestInit) => Promise<Response>>());
vi.mock('../table/connection.ts', () => ({ confirmDesktop() {}, tileSession() {}, libraryFetch() {}, masterFetch: master, logPage() {} }));
beforeEach(() => { master.mockReset(); });

const mira = '00000000-0000-4000-8000-000000000001', lev = '00000000-0000-4000-8000-000000000002';
const about: SaveAbout = { scene: 'Склеп', round: 3, turn: 'Мира', heroes: [
  { id: mira, name: 'Мира', level: 5, hp: { current: 12, max: 38 } }, { id: lev, name: 'Лев', hp: { current: 40, max: 40 } }] };
const today = '2026-12-24';
const row = (more: Partial<SaveRow> = {}): SaveRow => ({ id: 'a'.repeat(64), row: 7, kind: 'auto', at: new Date(2026, 11, 24, 21, 43).getTime(), day: today, about, ...more });
const on = (day: string, hour: number, id: string): SaveRow => row({ id, day, at: new Date(`${day}T${hour}:05`).getTime() });
const info = (more: Partial<SavesInfo> = {}): SavesInfo => ({ game: 'home', today, rows: [row()], bytes: 1.2 * 1024 ** 3, limit: 5 * 1024 ** 3, free: null, disks: [], ...more });
const view = (more: Partial<View> = {}): View => ({ tokens: [], map: null, turn: null, ...more });
const mark = (saved?: View['saved'], more: Partial<View> = {}) => renderToStaticMarkup(<SaveMark view={view({ saved, ...more })} disabled={false} />);
const shown = (node: React.ReactNode) => renderToStaticMarkup(<GmUi>{node}</GmUi>);
const row0 = { off: false, onReturn() {}, onHero() {}, onApart() {}, onDelete() {} };
const reply = (body: unknown, status = 200) => master.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));

it('puts saves under their days, the newest first', () => {
  const days = daysOf([on('2025-12-14', 20, 'd'), on(today, 19, 'a'), on('2026-12-23', 20, 'b'), on(today, 21, 'e'), on('2026-12-14', 20, 'c')], today);
  expect(days.map(({ title, rows }) => [title, ...rows.map(r => r.id)])).toEqual([['Сегодня', 'e', 'a'], ['Вчера', 'b'], ['14 декабря', 'c'], ['14 декабря 2025', 'd']]);
  expect([dayTitle('2026-12-31', '2027-01-01'), dayTitle('2026-12-30', '2027-01-01')]).toEqual(['Вчера', '30 декабря 2026']);
});

it('names every kind in the words of the table', () => {
  expect(lineOf(row())).toBe('21:43 · Склеп · бой, раунд 3');
  const calm: SaveAbout = { scene: 'Склеп', heroes: [] };
  expect(lineOf(row({ about: calm }))).toBe('21:43 · Склеп');
  expect(lineOf(row({ about: { ...calm, gather: true } }))).toBe('21:43 · Склеп · сбор инициативы');
  expect(lineOf(row({ kind: 'own', name: 'Перед драконом' }))).toBe('21:43 · Перед драконом · Склеп, раунд 3');
  expect(kindName(row({ kind: 'own' }))).toBe('Своё сохранение');
  expect(momentKinds.map(kind => kindName(row({ kind })))).toEqual(['Перед файлом героя', 'Перед новым уровнем', 'Перед боем', 'Перед удалением', 'Перед переходом',
    'Перед отдыхом', 'После боя', 'Перед возвратом', 'Игроки ушли', 'Закрыли программу', 'Открыли другую кампанию', 'Перед обновлением программы']);
  expect(lineOf(row({ kind: 'fight', about: calm }))).toBe('21:43 · Перед боем · Склеп');
  expect(lineOf(row({ kind: 'step', title: 'Заклинание' }))).toBe('21:43 · Раунд 3, ходит Мира · Заклинание');
  expect(lineOf(row({ kind: 'step', title: 'Перемещение', about: calm }))).toBe('21:43 · Склеп · Перемещение');
  // A copy of a former build knows nothing about the scene.
  expect([lineOf(row({ about: undefined })), lineOf(row({ kind: 'fight', about: undefined }))]).toEqual(['21:43 · Автосохранение · прежняя версия программы', '21:43 · Перед боем · прежняя версия программы']);
  expect(shown(<SaveList info={info({ rows: [row({ about: undefined })] })} opened={'a'.repeat(64)} {...row0} />)).toContain('прежняя версия программы');
  expect(heroesOf(row())).toBe('Мира 12/38, Лев 40/40');
});

it('shows the mark in five looks, and nothing without saves', () => {
  const at = row().at, looks = [mark({ n: 1, at, bad: 'Вторая папка недоступна. Вставьте флешку' }), mark({ n: 1, at, note: 'Карты не поместились' }), mark({ n: 1, at, busy: true }),
    mark({ n: 1, at, returning: true }), mark({ n: 1, at })];
  expect(looks.map(look => /data-state="(\w+)"/.exec(look)?.[1])).toEqual(['bad', 'note', 'busy', 'returning', 'ok']);
  for (const [i, words] of [['Сохранение: нужна помощь', 'Вторая папка недоступна. Вставьте флешку'], ['Сохранение: нужна помощь', 'Карты не поместились'], ['Сохраняем…'], ['Возвращаемся…'],
    ['Сохранено 21:43', 'Каждое действие уже на диске']].entries()) for (const word of words) expect(looks[i]).toContain(word);
  expect(mark({ n: 0 })).toContain('Сохраняется');
  expect([mark(), mark(undefined, { restarted: { at: 5 } })]).toEqual(['', '']);
});

it('tells of a restart, and of what has been skipped until it is closed', () => {
  const plain = shown(<RestartLine restarted={{ at: 5 }} onClose={() => {}} />), skipped = shown(<RestartLine restarted={{ at: 5, skipped: 'Мира · Заклинание' }} onClose={() => {}} />);
  expect(plain).toContain('Стол перезапустился, всё на месте');
  expect(plain).not.toContain('<button');
  expect(skipped).toContain('Действие роняет стол, поэтому пропущено: Мира · Заклинание');
  expect(skipped).toContain('<button');
});

it('asks about the second disk', async () => {
  const answers: unknown[] = [], line = OfferLine({ disk: 'D:\\', disabled: false, onAnswer: path => answers.push(path), onOther: () => answers.push('other'), onLater() {} }) as React.ReactElement;
  const text = shown(line);
  expect(text).toContain('Хранить копии ещё и на диске D:? Сломается этот диск — кампания останется');
  expect(text).toContain('Туда попадут герои и заметки игроков');
  type Node = React.ReactElement<{ children?: React.ReactNode; onClick?(): void }>;
  const buttons = ((line as Node).props.children as Node[]).at(-1)!.props.children as Node[];
  expect(buttons.map(button => button.props.children)).toEqual(['Да', 'Другая папка', 'Не нужно']);
  for (const button of buttons) button.props.onClick!();
  expect(answers).toEqual(['D:\\', 'other', null]);
  reply({ info: info() });
  await act({ game: 'home', kind: 'second', path: null });
  expect(JSON.parse(master.mock.calls[0]![1].body as string)).toEqual({ game: 'home', kind: 'second', path: null });
});

it('keeps the form above the list, and shows the words of the server first', () => {
  const window = shown(<Saves view={view({ saved: { n: 1, bad: 'Мало места на диске' } })} disabled onClose={() => {}} />);
  expect(window).toMatch(/Мало места на диске.*data-testid="saves-name".*data-testid="saves-now".*Загружаем список/);
  // The table is busy or the turn is another's: saving is open all the same.
  expect(/<button[^>]*data-testid="saves-now"[^>]*>/.exec(window)?.[0]).not.toContain('disabled');
});

it('offers the deeds that fit the save', () => {
  const list = (one: SaveRow, more: Partial<SavesInfo> = {}) => shown(<SaveList info={info({ rows: [one], ...more })} opened={one.id} {...row0} />);
  const auto = list(row({ missing: ['Башня'], only: 'second' })), own = list(row({ kind: 'own', name: 'Перед драконом' }));
  for (const word of ['Мира 12/38, Лев 40/40', 'Без карт: Башня', 'Только во второй папке', 'Вернуться сюда', 'Открыть отдельной кампанией', 'Вернуть только героя: Мира']) expect(auto).toContain(word);
  expect(auto).not.toContain('saves-delete');
  expect(own).toContain('saves-delete');
  expect(list(row({ only: 'second' }), { second: { path: 'E:\\', state: 'lost' } })).toContain('Вторая папка недоступна');
  expect(list(row({ about: undefined }))).not.toContain('saves-hero');
  // Льва завели без листа: возвращать нечего.
  expect(auto).not.toContain('Вернуть только героя: Лев');
  expect(shown(<SaveList info={info({ rows: [] })} {...row0} />)).toContain('Сохранений пока нет');
  const steps = shown(<StepList rows={[row({ id: 's:12', kind: 'step', title: 'Заклинание' })]} today={today} off={false} onReturn={() => {}} />);
  expect(steps).toContain('data-testid="saves-return"');
  expect(steps).not.toContain('saves-apart');
});

it('changes the limit and tells where the second copy lies', async () => {
  const store = (more: Partial<SavesInfo> = {}) => shown(<Storage info={info(more)} off={false} onDeed={() => {}} />);
  expect(store()).toMatch(/<input(?=[^>]*data-testid="saves-limit")(?=[^>]*value="5")/);
  expect(store()).toContain('Занято 1,2 ГБ');
  expect([limitText(2.5 * 1024 ** 3), sizeWord(300 * 1024 ** 2)]).toEqual(['2,5', '300 МБ']);
  expect(['8', ' 2,5 ', '0', '0,5', '1001', '', 'пять', '1e3'].map(limitIn)).toEqual([8, 2.5, undefined, undefined, undefined, undefined, undefined, undefined]);
  const lost = store({ second: { path: 'E:\\', state: 'lost', at: row().at }, disks: [{ path: 'D:\\', free: 120 * 1024 ** 3 }] });
  for (const word of ['E:\\', 'Папка недоступна, последняя копия: сегодня, 21:43', 'Хранить на диске', 'D: · свободно 120 ГБ', 'Не хранить во второй папке', 'Если папку синхронизирует облако']) expect(lost).toContain(word);
  expect(store()).not.toContain('Не хранить во второй папке');
  reply({});
  await act({ game: 'home', kind: 'limit', gb: limitIn('8')! });
  const [path, init] = master.mock.calls[0]!, sent = JSON.parse(init.body as string);
  expect([path, init.method, sent]).toEqual(['/api/table/saves', 'POST', { game: 'home', kind: 'limit', gb: 8 }]);
  expect(saveAction.safeParse(sent).success).toBe(true);
});

it('says what a return will change', () => {
  const [then, other] = about.heroes as [SaveAbout['heroes'][number], SaveAbout['heroes'][number]];
  const preview: SavePreview = { row: row({ kind: 'fight' }), now: { scene: 'Склеп', round: 7, heroes: [] }, fight: true, heroes: [
    { id: mira, name: 'Мира', then: { ...then, hp: { current: 38, max: 38 } }, now: then }, { id: lev, name: 'Лев', then: other, now: other },
    { id: 't', name: 'Торин', now: { id: 't', name: 'Торин' }, stays: true }], scenes: ['Башня'], missing: ['Болото'] };
  const lines = ['Будет раунд 3, сейчас раунд 7', 'Мира: 12 → 38 из 38', 'Лев: 40 из 40', 'Торин: тогда в игре ещё не было, останется с нынешним листом вне карты', 'Этих мест тогда не было: Башня', 'Карты нет в копии: Болото'];
  expect(returnLines(preview)).toEqual(lines);
  const dialog = { preview, today, busy: false, onYes() {}, onNo() {} }, page = shown(<ReturnDialog {...dialog} />);
  for (const word of [...lines, 'Сегодня, 21:43 · Перед боем · Склеп, раунд 3', 'Передумаете — вернитесь на «Перед возвратом»', 'Вернуться', 'Нет']) expect(page).toContain(word);
  const hero = (fight: boolean) => shown(<HeroDialog {...dialog} preview={{ ...preview, fight }} hero={mira} />);
  expect(hero(true)).toContain('>Вернуть<');
  expect(hero(true)).toContain('Хиты, эффекты и место останутся нынешними');
  expect(hero(true)).not.toContain('12 → 38');
  for (const word of ['>Хиты: 12 → 38 из 38<', '>Эффекты и место тоже будут как тогда<']) expect(hero(false)).toContain(word);
  const elsewhere = { ...preview, fight: false, now: { scene: 'Башня', heroes: [] } };
  expect(shown(<HeroDialog {...dialog} preview={elsewhere} hero={mira} />)).toContain('Эффекты тоже будут как тогда, место останется нынешним');
  const gone = shown(<HeroDialog {...dialog} preview={{ ...preview, heroes: [{ id: mira, name: 'Мира', then }] }} hero={mira} />);
  expect(gone).toContain('Мира: сейчас этого героя нет в игре, вернуть его отдельно нельзя');
  expect(gone).toContain('Вместе со всей игрой его вернёт «Вернуться сюда»');
  expect(gone).not.toContain('отменяется');
  expect(/<button[^>]*data-testid="saves-confirm"[^>]*>/.exec(gone)?.[0]).toContain('disabled');
  const first = (now: Partial<SaveAbout>, row1 = row()) => returnLines({ ...preview, row: row1, now: { scene: 'Склеп', heroes: [], ...now }, heroes: [], scenes: [], missing: [] });
  expect(first({ round: 3, turn: 'Лев' })).toEqual(['Будет раунд 3, ходит Мира, сейчас раунд 3, ходит Лев']);
  // The same turn is said once, as the hit points of a hero are.
  expect(first({ round: 3, turn: 'Мира' })).toEqual(['Раунд 3, ходит Мира']);
  expect(first({ scene: 'Башня' })).toEqual(['Будет место «Склеп», сейчас «Башня»', 'Будет раунд 3, сейчас боя нет']);
  expect(first({ round: 2 }, row({ about: { scene: 'Склеп', heroes: [] } }))).toEqual(['Боя не будет, сейчас раунд 2']);
  // A hero without a sheet may have no hit points: a bare name says nothing.
  const fate = (then?: object, now?: object) => returnLines({ ...preview, row: row({ about: undefined }), scenes: [], missing: [], heroes: [{ id: mira, name: 'Мира', ...then && { then: { id: mira, name: 'Мира', ...then } }, ...now && { now: { id: mira, name: 'Мира', ...now } } }] });
  const hp = { current: 12, max: 24 };
  expect(fate({}, {})).toEqual([]);
  expect(fate({}, { hp })).toEqual(['Мира: сейчас 12 из 24, тогда хиты не были заданы']);
  expect(fate({ hp }, {})).toEqual(['Мира: 12 из 24']);
  expect(fate({}, { hp, dead: true })).toEqual(['Мира: сейчас погиб, тогда хиты не были заданы']);
  expect(fate({ dead: true }, { hp })).toEqual(['Мира: 12 → погиб']);
  expect(fate({})).toEqual(['Мира: вернётся']);
  expect(fate(undefined, {})).toEqual(['Мира: тогда ещё не было, останется только в сохранении «Перед возвратом»']);
  // A former build kept nothing to compare with.
  expect(first({ round: 2 }, row({ about: undefined }))).toEqual([]);
});

it('asks for the right thing and repeats the refusal of the server', async () => {
  reply(info()); reply([]); reply({ row: row(), heroes: [] });
  await readSaves('home'); await readSteps('home'); await readPreview('home', 's:12');
  expect(master.mock.calls.map(([path]) => path)).toEqual(['/api/table/saves?game=home', '/api/table/saves/steps?game=home', '/api/table/saves/preview?game=home&id=s%3A12']);
  reply({ message: 'Дождитесь конца возврата' }, 409);
  await expect(act({ game: 'home', kind: 'save' })).rejects.toThrow('Дождитесь конца возврата');
  // Until the server knows these addresses it answers with its own page.
  master.mockResolvedValueOnce(new Response('<html>', { status: 404 }));
  await expect(readSaves('home')).rejects.toThrow('Стол не ответил на запрос о сохранениях');
  master.mockRejectedValueOnce(new TypeError('Failed to fetch'));
  await expect(readSteps('home')).rejects.toThrow('Не удалось связаться со столом');
});
