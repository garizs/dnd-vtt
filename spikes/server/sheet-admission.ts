import type { FastifyInstance } from 'fastify';
import type { Page } from 'playwright';
import { testId } from '@vtt/shared/table/test-ids.ts';
import type { StandHero } from './sheet-heroes.ts';
import { atTable } from './hud.ts';

// Nobody lets a player in: the sheet sits down by itself. The GM's window stays
// in the signatures for the scenarios that are open to it.
const connected = (phone: Page) => atTable(phone);
export const admitSheet = (_gm: Page, phone: Page) => connected(phone);
export const admitProbe = (_table: { app: FastifyInstance; gm: string }, phone: Page) => connected(phone);

/** The file of a hero by the QR of the TV: the sheet opens at once, whatever is on the map. */
export async function bringFile(phone: Page, invitation: string, hero: Pick<StandHero, 'game'> & { file: { name: string } }, nickname: string) {
  await phone.goto(invitation);
  await phone.getByTestId(testId('game-file')).setInputFiles({ name: hero.file.name, mimeType: 'application/json', buffer: Buffer.from(hero.game) });
  await phone.getByTestId(testId('game-preview')).waitFor();
  await phone.getByTestId(testId('sheet-nickname')).fill(nickname);
  await phone.getByTestId(testId('sheet-join')).tap();
}
