import { channel } from 'node:diagnostics_channel';

/** Чей и какой бросок сейчас сделает стол. Без слушателя не стоит ничего и ничего не меняет: игра им не пользуется.
 * Слушает только стенд, чтобы назвать бросок, которому не досталось заданной грани. */
export const throwing = channel('vtt:throwing');
export type Throwing = { title: string; who?: string };
