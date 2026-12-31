import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const reload = vi.fn(), ask = vi.fn<(path: string, init?: RequestInit) => Promise<Response>>();
let now = 0;
beforeEach(() => {
  vi.resetModules();
  reload.mockReset();
  ask.mockReset();
  vi.stubGlobal('location', { reload });
  vi.stubGlobal('fetch', ask);
  vi.spyOn(performance, 'now').mockImplementation(() => now);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });
const settled = () => new Promise(done => setTimeout(done, 5));
async function broken(answer: () => Promise<Response>) {
  const { checkRepair } = await import('./repair-watch.ts');
  ask.mockImplementation(answer);
  checkRepair();
  await settled();
  return checkRepair;
}
const reply = (status: number, body: unknown) => async () => new Response(JSON.stringify(body), { status });

it('goes to the repair page when the program shows it', async () => {
  await broken(reply(503, { ok: false, repair: true }));
  expect(ask).toHaveBeenCalledWith('/api/health', expect.objectContaining({ cache: 'no-store' }));
  expect(reload).toHaveBeenCalledOnce();
});

it.each([
  ['nobody answers', async () => { throw new TypeError('Failed to fetch'); }], ['the table is back', reply(200, { ok: true })],
  ['another 503', reply(503, { ok: false })], ['not JSON', async () => new Response('busy', { status: 503 })],
])('keeps the page and what has been typed: %s', async (_, answer) => {
  await broken(answer);
  expect(reload).not.toHaveBeenCalled();
});

it('asks once in three seconds however often the line breaks', async () => {
  const check = await broken(reply(200, { ok: true }));
  now += 2900;
  check();
  expect(ask).toHaveBeenCalledOnce();
  now += 200;
  check();
  expect(ask).toHaveBeenCalledTimes(2);
});
