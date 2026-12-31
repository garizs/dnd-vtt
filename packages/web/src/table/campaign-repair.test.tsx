import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import type { View } from '@vtt/shared/table/protocol.ts';

vi.stubGlobal('location', { pathname: '/gm', hash: '#key', origin: 'http://127.0.0.1:8080' });
vi.stubGlobal('history', { replaceState() {} });
vi.stubGlobal('sessionStorage', { getItem: () => null, setItem() {} });
const { RepairOffer } = await import('./Campaigns.tsx');
const { campaignAction, RepairError } = await import('./connection.ts');
afterEach(() => { vi.unstubAllGlobals(); });

const words = 'Файл кампании «Склеп» повреждён. Есть копия от 14 декабря, 22:10.';
it('offers the copy with two buttons, and only waits while it is put together', () => {
  const show = (busy: boolean) => renderToStaticMarkup(<RepairOffer message={words} busy={busy} blocked={busy} onLater={() => {}} onRepair={() => {}} onRetry={() => {}} />);
  const html = show(false);
  expect(html).toContain(words + ' Открыть её?');
  expect(html.match(/<button[^>]*>[^<]*/g)!.map(button => button.replace(/.*>/, ''))).toEqual(['Не сейчас', 'Открыть копию']);
  expect(html).toContain('data-testid="campaign-repair"');
  expect(html).not.toContain('disabled');
  // It comes back as it was, the curtain too: nothing here may promise that the map stays hidden.
  expect(html).toContain('Если карта там открыта, игроки увидят её сразу.');
  expect(html).not.toContain('за заставкой');
  expect(show(true).match(/disabled=""/g)).toHaveLength(2);
  // A file that may be whole: another try comes first, the copy after it.
  const again = renderToStaticMarkup(<RepairOffer message={words} maybeWhole busy={false} blocked={false} onLater={() => {}} onRepair={() => {}} onRetry={() => {}} />);
  expect(again.match(/<button[^>]*>[^<]*/g)!.map(button => button.replace(/.*>/, ''))).toEqual(['Не сейчас', 'Открыть копию', 'Попробовать ещё раз']);
  expect(again.match(/<button[^>]*primary[^>]*>[^<]*/g)!.map(button => button.replace(/.*>/, ''))).toEqual(['Попробовать ещё раз']);
});

it('the refusal brings the copy along, another one only its words', async () => {
  const view = { campaign: { id: 'home', name: 'Игра', rules: '', version: 1 } } as unknown as View, repair = { of: 'x', name: 'Склеп', id: 'a'.repeat(64), at: 1 };
  const answers = [{ message: words, repair }, { message: 'Копий этой кампании нет.' }];
  vi.stubGlobal('fetch', async () => new Response(JSON.stringify(answers.shift()), { status: 409 }));
  const refused = await campaignAction(view, { kind: 'select', id: 'x' }).catch(error => error);
  expect(refused).toBeInstanceOf(RepairError);
  expect(refused).toMatchObject({ message: words, repair });
  const plain = await campaignAction(view, { kind: 'select', id: 'x' }).catch(error => error);
  expect(plain).not.toBeInstanceOf(RepairError);
  expect(plain.message).toBe('Копий этой кампании нет.');
});
