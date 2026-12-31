import { expect, it } from 'vitest';
import { replyMessage } from './reply-message.ts';

it('passes on the words of the table and never those of the framework', () => {
  expect(replyMessage({ message: 'Кампания с таким названием уже есть.' })).toBe('Кампания с таким названием уже есть.');
  expect(replyMessage({ message: 'Файл кампании «Склеп» повреждён.', repair: { of: 'a' } })).toBe('Файл кампании «Склеп» повреждён.');
  expect(replyMessage({ statusCode: 500, error: 'Internal Server Error', message: 'database disk image is malformed' })).toBeUndefined();
  for (const body of [null, 'слова', {}, { message: '' }, { message: 5 }]) expect(replyMessage(body)).toBeUndefined();
});
