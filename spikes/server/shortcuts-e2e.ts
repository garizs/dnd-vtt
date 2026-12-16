/** Run with node spikes/server/shortcuts-e2e.ts after building spikes/dist-web. */
import { strict as assert } from 'node:assert';
import { rehearseTable } from './party-fixture.ts';

await rehearseTable('shortcuts-e2e', async ({
  gm, tv, phone, sheet, master, display, owner, guest, mira, wolf, capture,
}) => {
  const keyboard = gm.keyboard;
  const focused = gm.locator(':focus');
  const details = gm.locator('.details');
  const select = (name: string) => gm.locator('.list .person').getByText(name, { exact: true }).click();
  const focusTable = () => gm.locator('.scene h2').click();
  const wolfPiece = '.board .piece[data-id="' + wolf + '"]';
  async function checkWolf(state: 'shown' | 'hidden' | 'removed') {
    const piece = state === 'hidden' ? wolfPiece + '.hidden' : state === 'shown' ? wolfPiece + ':not(.hidden)' : wolfPiece;
    await gm.locator(piece).waitFor({ state: state === 'removed' ? 'detached' : 'attached' });
    await Promise.all([tv, phone, sheet].map(page => page.locator(wolfPiece)
      .waitFor({ state: state === 'shown' ? 'attached' : 'detached' })));
    for (const client of [master, display, guest, owner]) {
      const { tokens, initiative, turn } = client.latest();
      assert.equal(turn, mira, 'Работа с другим участником не передаёт ход');
      assert.equal(tokens.some(t => t.id === wolf), state === 'shown' || (state === 'hidden' && client === master));
      assert.equal(initiative?.order.includes(wolf), state === 'shown');
    }
  }

  await select('Мира');
  await details.getByText('Передать ход', { exact: true }).click();
  // The wolf is visible even before initiative starts. A rendered turn on
  // the sheet alone cannot tell us that all three other views have arrived.
  await Promise.all([
    sheet.getByText('Ваш ход', { exact: true }).waitFor(),
    ...[gm, tv, phone].map(page => page.locator('[data-initiative-role=current]')
      .getByText('Мира', { exact: true }).waitFor()),
  ]);
  await checkWolf('shown');

  // Keep Shift down for the whole amount and Enter. The second physical
  // digit generates a symbol in a text field on a desktop keyboard.
  const amount = gm.getByTestId('health-amount');
  const health = details.getByTestId('health-button');
  const initial = master.latest().tokens.find(t => t.id === mira)!.health!;
  const beforeHealth = master.sent.length;
  await focusTable();
  await keyboard.press('h'); // A player's hero cannot be hidden with H.
  await keyboard.press('1');
  await amount.and(focused).waitFor();
  await keyboard.press('4');
  await keyboard.press('Enter');
  await health.filter({ hasText: (initial.current - 14) + '/' + initial.max }).waitFor();
  await keyboard.down('Shift');
  try {
    await keyboard.press('Digit1');
    await amount.and(focused).waitFor();
    await keyboard.press('Digit2');
    assert.equal(await amount.inputValue(), '12');
    await keyboard.press('Enter');
  } finally {
    await keyboard.up('Shift');
  }
  await health.filter({ hasText: (initial.current - 2) + '/' + initial.max }).waitFor();
  assert.deepEqual(master.sent.slice(beforeHealth).map(c => c.type === 'health' ? c.change : c.type),
    [{ kind: 'damage', amount: 14 }, { kind: 'heal', amount: 12 }]);

  await select('Волк');
  await focusTable();
  const beforeHide = master.sent.length;
  await keyboard.down('h');
  await checkWolf('hidden');
  await keyboard.down('h'); // Auto-repeat must not immediately reveal the token.
  await keyboard.up('h');
  await keyboard.press('Shift+KeyH');
  await checkWolf('shown');
  assert.deepEqual(master.sent.slice(beforeHide).map(c => c.type === 'hide' ? [c.id, c.hidden] : c.type),
    [[wolf, true], [wolf, false]]);
  const visibilityUndo = master.latest().undo!.id;

  // These controls are inline, with no modal to absorb the keys.
  const beforeEdit = master.sent.length;
  const figure = gm.getByTestId('figure-toggle');
  const angle = gm.getByTestId('figure-facing');
  await figure.press('Space');
  await angle.press('Control+a');
  await angle.pressSequentially('123');
  await angle.press('ArrowLeft');
  await angle.press('Delete');
  assert.equal(await angle.inputValue(), '12');
  await angle.press('Control+z');
  assert.equal(await angle.inputValue(), '123', 'Ctrl+Z отменяет ввод, пока фокус в поле');
  for (const key of ['h', 'f', 'r', 'Space', 'Shift+Digit2']) await angle.press(key);
  const size = gm.getByTestId('figure-size');
  for (const key of ['h', 'f', 'r', 'Delete', 'Control+z']) await size.press(key);
  await angle.press('Escape');
  await angle.waitFor({ state: 'detached' });
  await details.getByRole('heading', { name: 'Волк' }).waitFor();
  assert.deepEqual(master.sent.slice(beforeEdit), []);

  // The guide owns its dialog independently of the GM's main editor.
  // Test both a search input and a scrollable list, which is not an input.
  const guide = gm.getByTestId('movement-guide');
  const search = gm.getByTestId('movement-search');
  const topics = gm.getByTestId('movement-topics');
  await guide.press('Enter');
  await search.pressSequentially('hfr 123');
  assert.equal(await search.inputValue(), 'hfr 123');
  await search.press('Escape');
  assert.equal(await search.inputValue(), '');
  await search.press('Enter');
  await topics.and(focused).waitFor();
  for (const key of ['Space', 'Control+z', 'Delete', 'h', 'f', 'r', '3', 'Shift+Digit4']) await keyboard.press(key);
  await capture(gm, 'gm-guide-keyboard');
  await keyboard.press('Escape');
  await topics.waitFor({ state: 'detached' });
  await guide.and(focused).waitFor();
  assert.equal(await gm.locator('dialog[open], .fog-editor, .ruler-panel').count(), 0);
  assert.deepEqual(master.sent.slice(beforeEdit), []);
  assert.equal(master.latest().undo?.id, visibilityUndo);

  // Delete is a request for confirmation. Escape keeps the token and its
  // undo ticket. Enter on the destructive button commits exactly once.
  const remove = gm.getByRole('dialog', { name: 'Удалить с карты?' });
  await keyboard.press('Delete');
  await remove.getByText(/Волк/).waitFor();
  await keyboard.press('Escape');
  await remove.waitFor({ state: 'detached' });
  assert.deepEqual(master.sent.slice(beforeEdit), []);
  await checkWolf('shown');
  await keyboard.press('Delete');
  await remove.getByRole('button', { name: 'Удалить', exact: true }).press('Enter');
  await checkWolf('removed');
  const deletionUndo = master.latest().undo!.id;
  assert.notEqual(deletionUndo, visibilityUndo);
  await focusTable();
  await keyboard.press('Control+z');
  await checkWolf('shown');
  assert.deepEqual(master.sent.slice(beforeEdit).map(c => 'id' in c ? [c.type, c.id] : c.type),
    [['remove', wolf], ['undo', deletionUndo]]);
});
console.log('Проверены клавиши мастера, ввод в полях, работа с диалогом, удаление и отмена на четырёх экранах.');
