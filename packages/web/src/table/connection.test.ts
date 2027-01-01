import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/* The screen «Герой открыт на другом телефоне»: the phone waits there without a connection, and both of its buttons
 * answer at any moment. The real useTable runs over a small stand-in for React and for the line.
 * The clock is the test's own. By the real one a pause of 30 ms on a busy machine ended before the answers of 1 ms that
 * it waited for, and the phone gave a slow line up by itself. */
const cells: any[] = [];
let at = 0, draw = () => {};
vi.mock('react', () => ({
  useState(v: any) {
    const c = cells[at++] ??= { v };
    return [c.v, c.set ??= (n: any) => { c.v = typeof n === 'function' ? n(c.v) : n; queueMicrotask(() => draw()); }];
  },
  useRef(v: any) { return cells[at++] ??= { current: v }; },
  useEffect(run: any, deps: any[]) {
    const i = at++, old = cells[i];
    if (!old || deps.some((d, n) => d !== old.deps[n])) cells[i] = { deps, run, old, wait: true };
  },
}));

const seat = 'a'.repeat(48), me = 'hero';
const view = { type: 'view', view: { self: me, tokens: [], locationId: 's' } }, no = (reason: string) => ({ type: 'reject', reason });
let up = true, slow = 1, serve: (m: any) => any, sent: any[] = [], line: Line;
class Line {
  static OPEN = 1; static CONNECTING = 0;
  readyState = 0; onopen: any; onmessage: any; onclose: any;
  constructor() { line = this; setTimeout(() => up ? (this.readyState = 1, this.onopen?.()) : this.end(), slow); }
  end() { if (this.readyState !== 3) { this.readyState = 3; this.onclose?.(); } }
  close() { setTimeout(() => this.end(), 1); }
  send(raw: string) {
    const m = JSON.parse(raw), reply = serve(m);
    sent.push(m);
    if (reply) setTimeout(() => this.onmessage?.({ data: JSON.stringify(reply) }), 1);
  }
}
const pause = (ms = 30) => vi.advanceTimersByTimeAsync(ms);
const fire = (name: string) => window.dispatchEvent(new Event(name));
/** A phone with the key of a hero, and what the table answers to it. */
async function phone(answer: typeof serve, entering = false, heroes?: { current: (moved: boolean) => any[] }) {
  const kept = new Map([['rehearsal.play', seat]]);
  vi.stubGlobal('window', Object.assign(new EventTarget(), { setTimeout, clearTimeout }));
  vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }));
  vi.stubGlobal('location', { pathname: '/play', hash: '', origin: 'http://x' });
  vi.stubGlobal('WebSocket', Line);
  vi.stubGlobal('indexedDB', undefined);
  vi.stubGlobal('localStorage', { getItem: (n: string) => kept.get(n) ?? null, setItem: (n: string, v: string) => kept.set(n, v), removeItem: (n: string) => kept.delete(n) });
  cells.length = 0; up = true; slow = 1; sent = []; serve = answer;
  vi.resetModules();
  const { useTable } = await import('./connection.ts'), p = { kept } as { t: ReturnType<typeof useTable>; kept: typeof kept };
  draw = () => {
    at = 0;
    p.t = useTable(true, '', '', 0, entering, heroes);
    for (const c of cells) if (c?.wait) { c.wait = false; c.old?.off?.(); c.off = c.run(); }
  };
  draw();
  await pause();
  return p;
}
beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { for (const c of cells) c?.off?.(); draw = () => {}; vi.unstubAllGlobals(); vi.useRealTimers(); });

const join = { type: 'join', name: 'Лев', color: '#68dcca', speed: 30, code: '1234' } as any;
const joins = () => sent.filter(m => m.type === 'join');

it('takes the hero back after the network has gone and come again', async () => {
  const p = await phone(m => m.take ? view : no('taken'));
  up = false; line.end(); await pause();
  fire('offline'); await pause();
  up = true; fire('online'); await pause();
  expect(p.t).toMatchObject({ status: 'taken', busy: false });
  expect(sent).toHaveLength(1);   // the phone has not come back by itself
  p.t.take(); await pause();
  expect(p.t.status).toBe('ready');
});

it('lets another hero in over a closed line, or says that there is none', async () => {
  const p = await phone(m => m.type === 'login' ? no('taken') : no('code'));
  up = false; line.end(); await pause();
  p.t.send(join); await pause();
  expect(p.t).toMatchObject({ status: 'taken', busy: false, error: expect.stringContaining('Нет связи со столом') });
  up = true;
  p.t.send(join); await pause();
  // Refused, the player stays on the same screen: the former key is not tried.
  expect(p.t).toMatchObject({ status: 'taken', busy: false, error: expect.stringContaining('код') });
  expect(sent.map(m => m.type)).toEqual(['login', 'join']);
  expect(p.kept.get('rehearsal.play')).toBe(seat);
  line.end(); await pause();
  serve = m => (setTimeout(() => line.onmessage({ data: JSON.stringify(view) }), 5), { type: 'ack', key: m.key, id: me });
  p.t.send(join); await pause();
  expect(p.t.status).toBe('ready');
  expect(p.kept.get('rehearsal.play')).toBe(joins()[1].key + ' ' + seat);
});

it('takes the hero back at the second press when the first one could not be saved', async () => {
  const p = await phone(m => m.take ? no('save') : no('taken'));
  p.t.take(); await pause();
  expect(p.t).toMatchObject({ status: 'taken', busy: false, error: expect.stringContaining('Стол не сохранил') });
  serve = m => m.take ? view : no('taken');
  p.t.take(); await pause();
  expect(p.t.status).toBe('ready');
});

it('asks the table anew when the player comes in with a file, whatever key the last attempt has left', async () => {
  const p = await phone(m => m.type === 'login' ? view : undefined, true);
  expect(p.t.status).toBe('guest');
  // The answer is lost, and meanwhile the hero has been opened on another phone.
  p.t.send(join); await pause();
  serve = m => m.type === 'login' ? view : no('taken');
  line.end(); await pause(400);
  expect(p.t).toMatchObject({ status: 'guest', busy: false, error: expect.stringContaining('другом телефоне') });
  serve = m => (setTimeout(() => line.onmessage({ data: JSON.stringify(view) }), 5), { type: 'ack', key: m.key, id: me });
  p.t.send(join); await pause();
  expect(p.t.status).toBe('ready');
  expect(sent.map(m => m.type)).toEqual(['join', 'join', 'join']);
  // The place is this phone's now, and its key brings the player back.
  serve = () => view;
  line.end(); await pause(400);
  expect(sent.at(-1)).toMatchObject({ type: 'login', key: joins()[2].key });
});

it('finds the other hero of this phone when the GM comes back to his campaign, and never without that', async () => {
  const mira = { seat: 'sheet.seat.v1.mira', key: 'b'.repeat(48), hero: 'mira' }, asked: boolean[] = [];
  const p = await phone(() => view, false, { current: moved => (asked.push(moved), [mira]) });
  expect(p.t).toMatchObject({ status: 'ready', found: undefined });
  serve = m => m.key === mira.key ? view : no('campaign');
  line.onmessage({ data: JSON.stringify(no('campaign')) }); await pause();
  expect(p.t.found).toEqual(mira);
  expect(p.t.view).toBeUndefined();
  expect(sent.map(m => m.key)).toEqual([seat, mira.key]);
  expect(p.kept.get('rehearsal.play')).toBe(seat);   // each hero keeps his own keys
  expect(asked).toEqual([false, true]);
  // Taken over by another phone, the hero of this one waits for the button.
  const q = await phone(() => no('taken'), false, { current: () => [mira] });
  expect(q.t).toMatchObject({ status: 'taken', found: undefined });
  expect(sent).toHaveLength(1);
});

const choosing = { type: 'level', id: me, change: { kind: 'choosing', on: true } } as any;
/** The table is there and refuses every command. */
const refusing = () => phone(m => m.type === 'login' ? view : no('stale'));

it('writes no error about a refusal that the sender hears himself', async () => {
  const p = await refusing(), why: unknown[] = [];
  // Called last: the table is free by then, and the reason has come once.
  p.t.send(choosing, undefined, r => why.push(r, p.t.error)); await pause();
  expect(why).toEqual(['stale', '']);
  expect(p.t).toMatchObject({ error: '', busy: false });
  p.t.send(choosing); await pause();
  expect(p.t.error).not.toBe('');
});

it('says what has to be undone first instead of the common words', async () => {
  const p = await phone(m => m.type === 'login' ? view : { ...no('stale'), kept: ['Мира: лист изменили позже'] });
  p.t.send({ type: 'undo', id: 'entry' } as any); await pause();
  expect(p.t.error).toBe('Отменить нельзя. Мира: лист изменили позже');
});

/* «Клетка занята» стояла на закрытой карте вместо «Смотрите на общий экран». */
it('отказ относится к открытой карте: под картинкой или занавесом его уже нет, а сказанное под ними остаётся', async () => {
  const p = await refusing(), frame = (paused: boolean) => line.onmessage({ data: JSON.stringify({ type: 'view', view: { ...view.view, paused } }) });
  frame(false); p.t.send(choosing); await pause();
  const said = p.t.error;
  expect(said).not.toBe('');
  frame(false); await pause();
  expect(p.t.error).toBe(said);
  frame(true); await pause();
  expect(p.t.error).toBe('');
  p.t.send(choosing); await pause();
  frame(true); await pause();
  expect(p.t.error).toBe(said);
});

it('keeps the words said in onFail', async () => {
  const p = await refusing();
  p.t.send(choosing, undefined, () => p.t.setError('свои слова')); await pause();
  expect(p.t.error).toBe('свои слова');
});

it('tells the second command at once that the table is busy', async () => {
  const p = await phone(m => m.type === 'login' ? view : undefined), why: string[] = [];
  p.t.send(choosing);
  p.t.send(choosing, undefined, r => why.push(r));
  expect(why).toEqual(['busy']);
});

it('repeats a command after the line is lost and hears its answer', async () => {
  let back = false;
  const p = await phone(m => m.type === 'login' ? view : back ? { type: 'ack' } : undefined), told: string[] = [];
  p.t.send(choosing, () => told.push('done'), r => told.push(r)); await pause();
  back = true; line.end(); await pause(400);
  expect(sent.filter(m => m.type === 'level')).toHaveLength(2);
  expect(told).toEqual(['done']);
});

it('says lost, once, when the hero turns out to be on another phone after the line is lost', async () => {
  const p = await phone(m => m.type === 'login' ? view : undefined), why: string[] = [];
  p.t.send(choosing, undefined, r => why.push(r)); await pause();
  serve = () => no('taken');
  line.end(); await pause(400);
  expect(why).toEqual(['lost']);
});

it('asks for the texts of the hero with the key and the campaign of the view', async () => {
  const p = await phone(() => ({ type: 'view', view: { self: me, tokens: [], locationId: 's', sheet: { root: 'r', epoch: 2 } } }));
  const asked = vi.fn(async (_url: string, _init: RequestInit) => new Response());
  vi.stubGlobal('fetch', asked);
  const { heroFetch } = await import('./connection.ts');
  await heroFetch(p.t.view!, '/texts', { method: 'PUT', body: '{}' });
  const [url, init] = asked.mock.calls[0]!;
  expect(url).toBe('http://x/api/table/hero/texts');
  expect(Object.fromEntries(init.headers as Headers)).toMatchObject(
    { authorization: 'Bearer ' + seat, 'x-hero-root': 'r 2', 'content-type': 'application/json' });
  // A copy of the view is not the view that has come.
  await expect(heroFetch({ ...p.t.view! }, '/texts')).rejects.toThrow();
});

it('долгий обрыв: браузер придерживает новые соединения, и телефон дожидается своего', async () => {
  const p = await phone(m => m.type === 'login' ? view : { type: 'ack' });
  expect(p.t.status).toBe('ready');
  up = false;
  line.end();
  await pause(20_000);
  sent = [];
  up = true;
  slow = 4000;
  fire('online');
  await pause(4500);
  expect(sent).toMatchObject([{ type: 'login', key: seat }]);
  expect(p.t.status).toBe('ready');
});
