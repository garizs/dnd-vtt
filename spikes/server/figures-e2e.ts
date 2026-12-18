import { strict as assert } from 'node:assert';
import type { Page } from 'playwright';
import { cols, coord, rows, type Cell, type Command, type Response } from '@vtt/shared/table/protocol.ts';
import { revealedCells } from '@vtt/shared/table/fog.ts';
import type { Figure } from '@vtt/shared/table/footprint.ts';
import { tapCell } from './actions-e2e.ts';
import { rehearseTable } from './party-fixture.ts';

// PHB 2014 pp. 191–192. The 2×2 square is anchored at its top left.
// Sharing a cell between four Tiny figures is a table convention (spec §6).
const large: Figure = { size: 'large', side: 'party', facing: 135 };
const small: Figure = { size: 'small', side: 'enemy', facing: 270 };
const tiny: Figure = { size: 'tiny', side: 'neutral', facing: 90 };
const start = { x: 10, y: 4 }; // K5, L5, K6, L6
const end = { x: 7, y: 2 }; // H3, I3, H4, I4
const packed = { x: 5, y: 6 }; // F7
const piece = (page: Page, id: string) => page.locator('.board .piece[data-id="' + id + '"]');

// Separate socket on the same synthetic player's seat. The regular browser
// clients must see no rejection while the server rejects a GM-only command.
async function playerCannotEdit(url: string, key: string, command: Command) {
  const socket = new WebSocket(new URL('/api/table', url.replace(/^http/, 'ws')));
  try {
    const result = await new Promise<Response>((resolve, reject) => {
      let joined = false;
      socket.onopen = () => socket.send(JSON.stringify({ type: 'login', key }));
      socket.onmessage = event => {
        const message: Response = JSON.parse(String(event.data));
        if (!joined && message.type === 'ack') {
          joined = true;
          socket.send(JSON.stringify(command));
        } else if (message.type === 'reject' || message.type === 'ack') {
          if (joined) resolve(message);
          else reject(Error('Test player could not resume'));
        }
      };
      AbortSignal.timeout(5000).onabort = () => reject(Error('Missing permission check reply'));
    });
    assert(result.type === 'reject' && result.reason === 'access', 'Players must not be able to edit figures');
  } finally {
    socket.close();
  }
}

await rehearseTable('figures-e2e', async ({
  gm, tv, sheet, phone, master, owner, guest, display, guard, ivar, capture,
}) => {
  const players = [phone, sheet];
  const pages = [gm, tv, ...players];
  const audience = [display, guest, owner];
  const board = gm.locator('.board');
  const field = (key: string) => gm.getByTestId('figure-' + key);
  const at = async (id: string, cell: Cell) => Promise.all(pages.map(page =>
    piece(page, id).and(page.locator('[title*=" · ' + coord(cell) + ' · "]')).waitFor()));
  const actor = (id: string) => master.latest().tokens.find(token => token.id === id)!;
  const row = (id: string) => gm.locator('.list .row[data-token-id="' + id + '"]');
  async function select(id: string) {
    if (!await row(id).and(gm.locator('.chosen')).count()) await row(id).locator('.person').click();
    await row(id).and(gm.locator('.chosen')).waitFor();
  }
  async function setFigure(id: string, figure: Figure) {
    await select(id);
    await field('toggle').click();
    await field('size').selectOption(figure.size);
    await field('side').selectOption(figure.side);
    await field('facing').fill(String(figure.facing));
    if (figure === large) {
      await gm.locator('.figure-controls').getByText('2 × 2').waitFor();
      await capture(gm, 'gm-editor-1366');
    }
    await field('save').click();
    await field('save').waitFor({ state: 'hidden' });
    const attr = '[data-side="' + figure.side + '"][data-facing="' + figure.facing + '"]';
    for (const page of pages) await piece(page, id).and(page.locator(attr)).waitFor();
    assert.deepEqual(actor(id).figure, figure);
    for (const client of audience) {
      const token = client.latest().tokens.find(t => t.id === id);
      assert.deepEqual(token?.figure, figure);
      assert(token && !Object.hasOwn(token, 'figureRevision'));
    }
  }
  async function geometry(cell: Cell, span = 2) {
    await at(guard, cell);
    for (const page of pages) {
      const figure = piece(page, guard);
      // Titles and target coordinates update before the slide finishes.
      await figure.evaluate(async el => {
        for (const animation of el.getAnimations()) await animation.finished;
      });
      const b = (await page.locator('.board').boundingBox())!;
      const p = (await figure.boundingBox())!;
      const w = b.width / cols, h = b.height / rows;
      assert(Math.abs(p.x - b.x - cell.x * w) < 1 && Math.abs(p.y - b.y - cell.y * h) < 1, 'Incorrect anchor');
      assert(Math.abs(p.width - span * w) < 1 && Math.abs(p.height - span * h) < 1, 'Wrong footprint');
      const avatar = (await figure.locator('.avatar').boundingBox())!;
      assert(Math.abs(avatar.x + avatar.width / 2 - b.x - (cell.x + span / 2) * w) < 1.5, 'Horizontal grid shift');
      // On TV a one-cell portrait makes room for the name inside the same square.
      const caption = page === tv && span === 1 && await figure.locator('.tag').isVisible();
      const expected = b.y + cell.y * h + (caption ? avatar.height : span * h) / 2;
      assert(Math.abs(avatar.y + avatar.height / 2 - expected) < 1.5,
        `Vertical grid shift on page ${pages.indexOf(page)}: expected ${expected}, got ${avatar.y + avatar.height / 2}`);
    }
  }
  async function drag(id: string, destination: Cell, grip = .5) {
    const b = (await board.boundingBox())!;
    const p = (await piece(gm, id).boundingBox())!;
    await gm.mouse.move(p.x + grip * p.width, p.y + grip * p.height);
    await gm.mouse.down();
    await gm.mouse.move(b.x + (destination.x + .5) * b.width / cols,
      b.y + (destination.y + .5) * b.height / rows, { steps: 10 });
    await gm.mouse.up();
  }
  for (const page of players) await page.getByRole('button', { name: 'Вся карта' }).tap();
  await geometry(start, 1);
  await setFigure(guard, large);
  await geometry(start);
  // An unsaved change to a custom space must not move or resize anyone.
  const beforeDraft = master.sent.length;
  await field('toggle').click();
  await field('size').selectOption('gargantuan');
  await field('space').fill('6');
  await field('facing').fill('360');
  assert(await field('save').isDisabled());
  await field('facing').press('Escape');
  await field('save').waitFor({ state: 'hidden' });
  assert.equal(master.sent.length, beforeDraft);
  await geometry(start);
  await drag(guard, { x: 8, y: 3 }, .75);
  await geometry(end);
  const moved = master.sent.at(-1);
  assert(moved?.type === 'move' && moved.id === guard);
  assert.deepEqual(moved.at, end);
  await gm.getByTestId('undo').click();
  await geometry(start);
  await drag(guard, { x: 8, y: 3 }, .75);
  await geometry(end);

  // The non-anchor cell I4 is part of this creature on both player boards.
  for (const page of players) {
    await page.locator('.board:not(.enlarged)').scrollIntoViewIfNeeded();
    await tapCell(page, 8, 3);
    const card = page.getByTestId('enemy-card');
    await card.getByText('Дозорный').waitFor();
    assert.equal(await card.getAttribute('data-enemy-id'), guard);
    await card.getByTestId('enemy-close').tap();
    assert.equal(await page.getByTestId('figure-toggle').count(), 0);
  }
  await setFigure(ivar, small);
  assert.equal(guest.latest().self, ivar, 'A side change must not transfer ownership');
  const key = guest.received.filter(f => f.type === 'ack').find(f => f.key)?.key;
  assert(key);
  await playerCannotEdit(phone.url(), key, {
    type: 'figure', id: ivar, context: guest.latest().locationId, revision: actor(ivar).figureRevision!, figure: tiny,
  });
  assert.deepEqual(actor(ivar).figure, small);

  // Place a group, shrink the figures, then stack them on a free cell.
  await gm.locator('.details > header').getByTitle('Закрыть').click();
  await gm.getByText('Добавить существо', { exact: true }).click();
  await gm.getByTestId('bestiary-manual').click();
  const editor = gm.locator('form.editor');
  await editor.getByLabel('Имя', { exact: true }).fill('Светлячок');
  await editor.getByLabel('Количество').fill('4');
  await editor.getByLabel('Скрыть от игроков').uncheck();
  await editor.getByText(/Поставить на карту/).click();
  await gm.locator('.list .person').getByText('Светлячок 4', { exact: true }).waitFor();
  const group = master.latest().tokens.filter(t => t.name.startsWith('Светлячок'));
  assert.equal(group.length, 4);
  for (const { id } of group) {
    await setFigure(id, tiny);
    await drag(id, packed);
    await at(id, packed);
  }
  for (const page of pages) {
    await page.locator('.board').scrollIntoViewIfNeeded();
    const quarters = [];
    for (const { id, name } of group) {
      const p = piece(page, id);
      quarters.push(await p.getAttribute('data-quarter'));
      if (page === tv) continue;
      if (page === gm) {
        await p.click();
        await gm.locator('.details > header').getByText(name, { exact: true }).waitFor();
      } else {
        await p.tap();
        const card = page.getByTestId('enemy-card');
        await card.getByText(name, { exact: true }).waitFor();
        assert.equal(await card.getAttribute('data-enemy-id'), id);
        await card.getByTestId('enemy-close').tap();
      }
    }
    assert.deepEqual(quarters.sort(), ['0', '1', '2', '3']);
    if (page === phone || page === sheet) {
      await page.getByTestId('enemy-list-open').tap();
      const list = page.getByTestId('enemy-list');
      const row = list.getByTestId('enemy-list-row').filter({ hasText: group[3]!.name });
      await row.waitFor();
      assert((await row.boundingBox())!.height >= 44);
      assert.match(await row.innerText(), /справа внизу/);
      await row.tap();
      const card = page.getByTestId('enemy-card');
      assert.equal(await card.getAttribute('data-enemy-id'), group[3]!.id);
      await card.getByTestId('enemy-close').tap();
      await page.getByTestId('enemy-list-close').tap();
      await list.waitFor({ state: 'detached' });
    }
  }
  await capture(tv, 'tv-figures-1920');
  await capture(sheet, 'sheet-figures-800');
  await capture(phone, 'phone-figures-800');

  await select(guard);
  await gm.getByText('Передать ход', { exact: true }).click();
  await tv.locator('[data-initiative-role=current]').getByText('Дозорный').waitFor();
  const beforeMove = master.sent.length;
  // B4 is free but the opposite corner C5 overlaps the wizard.
  await drag(guard, { x: 2, y: 4 }, .75);
  const preview = gm.locator('.route-preview');
  await preview.getByText('Клетка занята. Выберите другую.').waitFor();
  await preview.getByText(/H3 → B4/).waitFor();
  assert.equal(await preview.getByTestId('move-confirm').count(), 0);
  assert.equal(await preview.getByTestId('move-relocate').count(), 0);
  await capture(gm, 'gm-overlap-1366');
  await preview.getByTitle('Отмена').click();
  await preview.waitFor({ state: 'detached' });
  await geometry(end);
  await drag(guard, { x: 6, y: 3 }, .75);
  await preview.getByTestId('move-confirm').filter({ hasText: 'Переместить · F3' }).waitFor();
  await preview.getByTitle('Отмена').click();
  await preview.waitFor({ state: 'detached' });
  assert.equal(master.sent.length, beforeMove);
  await geometry(end);

  // Mask only I4. No corner of the figure, initiative entry or card may
  // remain in the public projection while its top-left cell is still open.
  await gm.getByTestId('fog-open').click();
  await gm.getByTestId('fog-hide').click();
  const aim = gm.getByTestId('fog-aim');
  const bounds = (await aim.boundingBox())!;
  await aim.click({ position: { x: 8.5 * bounds.width / cols, y: 3.5 * bounds.height / rows } });
  const beforeFog = audience.map(c => c.received.length);
  await gm.getByTestId('fog-apply').click();
  for (const page of pages) await page.getByTestId('fog-shared').waitFor();
  await piece(gm, guard).waitFor();
  for (const page of [phone, sheet, tv]) await piece(page, guard).waitFor({ state: 'detached' });
  for (const [index, client] of audience.entries()) {
    const visible = revealedCells(client.latest().fog, { cols, rows });
    assert(visible && visible.size === rows * cols - 1 && !visible.has(3 * cols + 8));
    const wire = JSON.stringify(client.received.slice(beforeFog[index]));
    assert(!wire.includes(guard) && !wire.includes('Дозорный'), 'Partially covered figure leaked');
    assert(!client.sent.some(c => c.type === 'figure'));
  }
  await capture(tv, 'tv-fog-1920');
  await gm.getByTestId('fog-open').click();
  await gm.getByTestId('fog-reveal-all').click();
  await gm.getByTestId('fog-apply').click();
  await geometry(end);
  assert.deepEqual(actor(guard).figure, large);
});
console.log('Размер, сторона, поворот, перенос, общая клетка и видимость фигур проверены на четырёх экранах.');
