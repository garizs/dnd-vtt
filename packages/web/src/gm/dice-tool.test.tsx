import { useState } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { Command, View } from '@vtt/shared/table/protocol.ts';
import { GmUi } from '../table/Ui.tsx';
import { useTools } from './useTools.tsx';

vi.mock('../table/connection.ts', () => ({ confirmDesktop() {}, tileSession() {}, libraryFetch() {}, masterFetch() {}, logPage() {} }));

const view = (more: Partial<View> = {}): View => ({ tokens: [], map: null, turn: null, fieldRevision: 0, ...more });
function panel(scene: View) {
  const sent: Command[] = [];
  function Screen() {
    const [open, go] = useState(false), tools = useTools({ view: scene, images: new Map(), disabled: false, stage: { current: null }, take() {}, say() {}, send: cmd => { sent.push(cmd); } });
    if (!open) { tools.pick('dice'); go(true); }
    return tools.panel;
  }
  return renderToStaticMarkup(<GmUi screen="gm"><Screen /></GmUi>);
}
/** The names of the pressed buttons. */
const pressed = (page: string) => [...page.matchAll(/<button[^>]*aria-pressed="true"[^>]*>(.*?)<\/button>/g)].map(m => m[1]!.replace(/<small>.*?<\/small>|<[^>]*>/g, ''));

it('shows who throws for the mobs and who strikes after those who leave', () => {
  expect(pressed(panel(view()))).toEqual(['Обычно', 'Только мне', 'Кидает стол', 'Бьют сами']);
  expect(pressed(panel(view({ chaseBy: 'gm', mobDice: 'hand' })))).toEqual(['Обычно', 'Только мне', 'Кидаю сам', 'Решаю я']);
  expect(pressed(panel(view({ opportunities: false, chaseBy: 'gm' }))).at(-1)).toBe('Без них');
});

it('keeps the last three throws in sight and the others out of a scene the players do not see', () => {
  const rolls = [7, 8, 9, 10].map(total => ({ id: 'r' + total, author: 'Мастер', visibility: 'gm' as const, at: total, kind: 'physical' as const, total }));
  const page = panel(view({ rolls, activeId: 'a', locationId: 'b' }));
  expect([...page.matchAll(/data-id="(r\d+)"/g)].map(m => m[1])).toEqual(['r7', 'r8', 'r9']);
  expect(/<button[^>]*>Всем<\/button>/.exec(page)![0]).toContain('disabled');
});
