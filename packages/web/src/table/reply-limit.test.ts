import { expect, it } from 'vitest';
import { replyLimit } from './reply-limit.ts';

it('большой кадр получает секунду на каждые 50 КБ', () => {
  expect([replyLimit(true, 0), replyLimit(true, 400_000), replyLimit(false, 100_000)]).toEqual([1500, 9500, 6500]);
});
