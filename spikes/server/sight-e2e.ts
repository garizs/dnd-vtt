/** Run after lab:build. Four independent browsers. Save only public counts and rendered game screens. */
import { battlePhone } from './battle-phone.ts';
import { strict as assert } from 'node:assert';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Page } from 'playwright';
import sharp from 'sharp';
import { cols, rows, type Command, type Response } from '@vtt/shared/table/protocol.ts';
import { paintFog, visibleCell } from '@vtt/shared/table/fog.ts';
import { monsterDetails } from '@vtt/server/srd/catalog.ts';
import { args, DATA, ensureDir } from './paths.ts';
import { rehearseTable } from './party-fixture.ts';

const point = (x: number, y: number) => ({ x, y });
const cell = 80;
const name = 'Караульная.dd2vtt';
const folder = 'sight-e2e';
const out = args().shots;
const dest = ensureDir(resolve(typeof out === 'string' ? out : DATA, folder));

// A test map with a gate, a narrow sightline and a recessed guard post.
// C5 sees K5 through the open door while C6 still looks into the wall.
async function fixture() {
  const repeat = (n: number, draw: (i: number) => string) => Array.from({ length: n }, (_, i) => draw(i)).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1280" height="720">
    <defs>
      <pattern id="flags" width="180" height="108" patternUnits="userSpaceOnUse">
        <rect width="180" height="108" fill="#27353a"/>
        ${repeat(6, i => `<rect x="${(i % 3) * 60 + 1}" y="${i > 2 ? 55 : 1}" width="58" height="52" rx="4"
          stroke="#6c7977" fill="${['#495959', '#596767', '#56635f', '#475656', '#536262', '#566669'][i]}"/>`)}
      </pattern>
      <pattern id="brick" width="48" height="48" patternUnits="userSpaceOnUse">
        <rect width="48" height="48" fill="#172429"/>
        <rect x="2" y="2" width="44" height="42" rx="4" fill="#758180" stroke="#94a49e" stroke-width="2"/>
        <path d="M2 44L46 44 46 3" fill="none" stroke="#38494c" stroke-width="4"/>
      </pattern>
      <radialGradient id="glow">
        <stop stop-color="#ffbd59"/><stop offset=".24" stop-color="#ff9230" stop-opacity=".44"/>
        <stop offset="1" stop-color="#ff9230" stop-opacity="0"/>
      </radialGradient>
      <g id="flame">
        <circle r="22" fill="#332629" stroke="#1c1816" stroke-width="4"/>
        <circle r="16" fill="#b18042" stroke="#ffdb7c" stroke-width="3"/>
        <circle r="134" fill="url(#glow)"/><circle r="9" fill="#ffedb5"/>
      </g>
      <g id="stone">
        <rect x="-46" y="-46" width="92" height="92" fill="#233337" rx="4"/>
        <rect x="-39" y="-39" width="78" height="78" fill="#607270" stroke="#96a39e" stroke-width="2"/>
        <path d="M-32-32H32V32H-32Z M0-28L28 0 0 28-28 0Z" stroke="#31494c" stroke-width="5" fill="#465354"/>
      </g>
    </defs>
    <rect width="1280" height="720" fill="url(#flags)"/>
    <rect width="402" height="720" fill="#103b44" opacity=".46"/>
    ${repeat(1400, i => `<path d="M${(i * 587) % 1280} ${(i * 317) % 720}l7-2 6 2" fill="none" stroke-width="2"
      stroke="${i % 2 ? '#afb495' : '#091818'}" opacity=".23"/>`)}
    <path d="M420 270H1116V450H420" fill="#6d3034" stroke="#391e24" stroke-width="10"/>
    <path d="M441 282H1102V438H441M441 288H1096V432H441" fill="none" stroke="#b9985e" stroke-width="3"/>
    ${repeat(12, i => `<path transform="translate(${470 + i * 53} 360)" d="M0-50L23 0 0 50-23 0Z M0-40L17 0 0 40-17 0Z"
      stroke="#c18f50" stroke-width="3" fill="none" opacity=".56"/>`)}
    <path d="M400 0V320M400 400V720M0 32H1280M0 688H1280" stroke="#1b2929" stroke-width="60"/>
    <path d="M400 0V320M400 400V720M0 32H1280M0 688H1280" stroke="url(#brick)" stroke-width="48"/>
    ${[140, 580].map(y => [160, 660, 1010].map(x => `<use xlink:href="#stone" x="${x}" y="${y}"/>`).join('')).join('')}
    ${[220, 500].map(y => [352, 505, 1152].map(x => `<use xlink:href="#flame" x="${x}" y="${y}"/>`).join('')).join('')}
  </svg>`;
  const image = (await sharp(Buffer.from(svg)).png().toBuffer()).toString('base64');
  const buffer = Buffer.from(JSON.stringify({
    format: .3, image, resolution: { map_origin: point(0, 0), map_size: point(cols, rows), pixels_per_grid: cell },
    line_of_sight: [[point(5, 0), point(5, rows)]],
    portals: [{ bounds: [point(5, 4), point(5, 5)], closed: true }], lights: [],
  }));
  return { name, mimeType: 'application/json', buffer };
}

await rehearseTable(folder, async ({ gm, tv, sheet, phone, master, display, owner, guest, mira, ivar, guard }) => {
  const pages = [gm, tv, sheet, phone];
  const clients = [master, display, owner, guest];
  const roles = ['gm', 'tv', 'mira', 'ivar'];
  const reports: object[] = [];
  const origin = new URL(gm.url()).origin;
  const login = master.sent.find(cmd => cmd.type === 'login');
  assert(login);
  // Fixture setup only, through a second authenticated GM connection.
  // Neither the commands nor the credentials are written to the report.
  async function update(command: Command) {
    const ws = new WebSocket(origin.replace(/^http/, 'ws') + '/api/table');
    let authenticated = false;
    try {
      return await new Promise<string | undefined>((done, fail) => {
        ws.onopen = () => ws.send(JSON.stringify(login));
        ws.onerror = () => fail(Error('Fixture connection failed'));
        ws.onmessage = ({ data }) => {
          const frame: Response = JSON.parse(String(data));
          if (frame.type === 'reject') return fail(Error(command.type + ' · ' + frame.reason));
          if (frame.type !== 'ack') return;
          if (authenticated) return done(frame.id);
          authenticated = true;
          ws.send(JSON.stringify({ ...command, context: master.latest().locationId }));
        };
      });
    } finally { ws.close(); }
  }
  const piece = (page: Page, id: string) => page.locator('.piece[data-id="' + id + '"]');
  const frame = (c: typeof guest) => c.received.length;
  const cursor = clients.map(frame);
  const shots = (p: Page, label: string) => p.screenshot({
    path: resolve(dest, label + '.png'), animations: 'disabled',
  });
  function assertNoLeak(i: number) {
    const messages = clients[i]!.received.slice(cursor[i]);
    const wire = JSON.stringify(messages);
    assert(!wire.includes(guard) && !wire.includes('Дозорный'), 'Leak on ' + roles[i]);
  }
  const tiles: object[] = [];
  async function checkTiles(stage: string) {
    const source = master.latest().art!.id;
    for (const [i, client] of clients.entries()) {
      if (!i) continue;
      const key = i === 1 ? master.latest().displayKey :
        client.received.flatMap(frame => frame.type === 'ack' && frame.key ? [frame.key] : []).at(-1);
      assert(key);
      const art = client.latest().art!.id;
      async function status(id: string, col: number) {
        const response = await pages[i]!.request.get(origin + '/api/table/tiles/' + id + '/0/' + col + '/0',
          { headers: { Authorization: 'Bearer ' + key } });
        assert.equal(response.headers()['cache-control'], 'no-store');
        const code = response.status();
        await response.dispose();
        return code;
      }
      const statuses = { allowed: await status(art, 0), covered: await status(art, 1), original: await status(source, 0) };
      assert.deepEqual(statuses, { allowed: 200, covered: 404, original: 404 });
      tiles.push({ stage, role: roles[i], ...statuses });
    }
  }
  async function check(stage: string, opened: boolean, witnesses: number, hidden = false) {
    const visibility: Record<string, boolean> = {};
    const traffic: object[] = [];
    for (const [i, page] of pages.entries()) {
      const role = roles[i]!;
      const sight = i === 0 || (opened && witnesses >= Math.max(1, i - 1));
      const expected = i === 0 || (!hidden && sight);
      await page.locator('.terrain-ink .' + (opened ? 'open' : 'closed')).waitFor({ state: 'attached' });
      await piece(page, guard).waitFor({ state: expected ? 'visible' : 'detached' });
      const view = clients[i]!.latest();
      const messages = clients[i]!.received.slice(cursor[i]);
      const wire = JSON.stringify(messages);
      assert.equal(view.initiative?.order.includes(guard), expected && !hidden, stage + ' queue ' + role);
      assert.equal(view.tokens.some(t => t.id === guard), expected);
      if (!expected) {
        assertNoLeak(i);
        assert.equal(view.riskyCells?.length ?? 0, 0, stage + ' route ' + role);
        assert(!view.pendingMove && !view.trail && !view.outcome && !view.impacts?.length);
        assert(!(await page.locator('body').innerText()).includes('Дозорный'));
      }
      if (i > 0) {
        assert(!wire.includes(login!.key) && !wire.includes('activeWeapons') && !wire.includes('heroMasks'));
        assert.equal(visibleCell(view.sightMask ?? view.fog, { cols, rows }, point(10, 4)), sight, role);
        if (i >= 2) assert.equal(master.latest().heroSight?.[i === 2 ? mira : ivar]?.includes(guard), expected);
        const mask = page.getByTestId('sight-layer');
        const box = await mask.boundingBox();
        const board = await page.locator('.board').boundingBox();
        assert(box && board && Math.abs(box.width - board.width) <= 2 && Math.abs(box.height - board.height) <= 2, role);
        assert.equal(await mask.evaluate(el => el.ownerDocument.defaultView!.getComputedStyle(el).pointerEvents), 'none');
      }
      traffic.push({ role, frames: messages.length, references: messages.filter(m => JSON.stringify(m).includes(guard)).length,
        queue: view.initiative?.order.includes(guard), risks: view.riskyCells?.length ?? 0,
        trail: !!view.trail, pending: !!view.pendingMove, sight });
      visibility[role] = expected;
      await shots(page, stage + '-' + role);
    }
    assert.deepEqual(master.latest().preview, display.latest());
    await checkTiles(stage);
    reports.push({ stage, visibility, traffic });
    cursor.splice(0, cursor.length, ...clients.map(frame));
  }
  await gm.getByTestId('map-file').setInputFiles(await fixture());
  await gm.getByText('Сетка из Universal VTT').waitFor();
  await gm.getByTestId('calibration-save').click();
  for (const page of [gm, tv]) await page.locator('.terrain-ink .closed').waitFor({ state: 'attached' });
  assert.equal(master.latest().terrain?.walls.length, 3);
  const grid = master.latest().grid!;
  const fog = paintFog(undefined, grid, { kind: 'rect', points: [point(12, 0), point(15, 8)], radius: 0 }, false);
  await update({ type: 'fog', mask: fog, revision: master.latest().fogRevision!, mapRevision: master.latest().mapRevision! });
  await gm.locator('.person').getByText('Мира', { exact: true }).click();
  for (const hero of [sheet, phone]) await battlePhone(hero, { width: 844, height: 390 });
  cursor.splice(0, cursor.length, ...clients.map(frame));
  await gm.getByText('Передать ход', { exact: true }).click();
  for (const hero of [sheet, phone]) {
    await hero.getByTestId('hud-resources').waitFor();
    await hero.locator('.tile-layer img[src^="blob:"]').first().waitFor();
  }
  assert.equal(owner.latest().self, mira);
  assert.equal(guest.latest().self, ivar);
  await gm.keyboard.press('w');
  await gm.getByTestId('terrain-select').click();
  const board = gm.locator('.board');
  await board.scrollIntoViewIfNeeded();
  const box = await board.boundingBox();
  assert(box);
  await gm.mouse.click(box.x + box.width * 5 / cols, box.y + box.height * 4.5 / rows);
  const door = gm.getByTestId('terrain-toggle');
  await door.waitFor();
  await check('01-closed', false, 0);
  await door.click();
  await door.filter({ hasText: 'Закрыть дверь' }).waitFor();
  await check('02-open', true, 1);
  const other = master.latest().tokens.find(t => t.id === ivar)!;
  await update({ type: 'move', id: ivar, from: point(other.x, other.y), at: point(3, 4), turn: mira, relocate: true });
  await piece(phone, guard).waitFor();
  await check('03-both', true, 2);
  await door.click();
  await door.filter({ hasText: 'Открыть дверь' }).waitFor();
  await check('04-closed', false, 0);
  await phone.reload();
  await phone.getByTestId('hud-resources').waitFor();
  assert.equal(guest.latest().self, ivar);
  assertNoLeak(3);
  await update({ type: 'hide', id: guard, hidden: true });
  await door.click();
  await door.filter({ hasText: 'Закрыть дверь' }).waitFor();
  await check('05-hidden', true, 2, true);
  await sheet.reload();
  await sheet.getByTestId('hud-resources').waitFor();
  await tv.reload();
  await tv.locator('.terrain-ink .open').waitFor({ state: 'attached' });
  await check('06-reconnected', true, 2, true);
  await update({ type: 'hide', id: guard, hidden: false });
  await check('07-reveal', true, 2);
  await door.click();
  await door.filter({ hasText: 'Открыть дверь' }).waitFor();
  await gm.getByTestId('terrain-close').click();
  await gm.getByTestId('lighting-panel').locator('summary').click();
  await gm.getByTestId('lighting-dark').click();
  await gm.getByTestId('lighting-dark').and(gm.locator('[aria-pressed=true]')).waitFor();
  await piece(sheet, ivar).waitFor({ state: 'detached' });
  await piece(phone, mira).waitFor({ state: 'detached' });
  const vision = gm.locator('.vision-range[data-hero="' + mira + '"]');
  await vision.getByTestId('vision-feet').fill('30');
  await vision.getByTestId('vision-set').click();
  const reset = vision.getByRole('button', { name: 'Сбросить' });
  await reset.waitFor();
  await piece(sheet, ivar).waitFor();
  assert.equal(await piece(phone, mira).count(), 0);
  assert.equal(master.latest().lighting?.darkvision[mira], 30);
  await shots(gm, '08-lighting-gm');
  await reset.click();
  await reset.waitFor({ state: 'detached' });
  await piece(sheet, ivar).waitFor({ state: 'detached' });
  await gm.getByTestId('lighting-place').click();
  const lamp = gm.locator('.lamp-item button');
  await lamp.waitFor();
  for (const [page, id] of [[sheet, ivar], [phone, mira]] as const) await piece(page, id).waitFor();
  assert.equal(master.latest().lighting?.sources.length, 1);
  await lamp.click();
  await lamp.waitFor({ state: 'detached' });
  await piece(sheet, ivar).waitFor({ state: 'detached' });
  await piece(phone, mira).waitFor({ state: 'detached' });
  await gm.getByTestId('lighting-bright').click();
  await piece(sheet, ivar).waitFor();
  await piece(phone, mira).waitFor();
  const { mob } = monsterDetails('goblin')!;
  const id = await update({ ...mob, type: 'add', at: point(2, 3), hidden: false });
  assert(id);
  await update({ type: 'turn', id });
  await gm.getByTestId('creature-attack').click();
  await gm.getByTestId('creature-target').selectOption(mira);
  await shots(gm, '09-weapon-gm');
  const before = master.latest().tokens.find(t => t.id === mira)!.health!.current;
  await gm.getByTestId('creature-apply').click();
  await gm.getByTestId('creature-applied').waitFor();
  const outcome = master.latest().outcome!;
  assert(outcome?.actor === id && outcome?.results[0]?.id === mira);
  const hit = outcome.results[0]!;
  assert(hit.attack?.kind === 'digital' && !hit.pending);
  assert.equal(hit.attack.total, hit.attack.natural! + 4);
  assert.equal(hit.critical, hit.attack.natural === 20);
  if (hit.hit) {
    assert(hit.damage?.kind === 'digital');
    assert.equal(hit.damage.formula, hit.critical ? '2d6+2' : '1d6+2');
  }
  assert.equal(hit.hit, hit.attack.natural === 20 || hit.attack.natural !== 1 && hit.attack.total >= owner.sent.find(c => c.type === 'join')!.profile!.ac);
  await shots(gm, '10-applied-gm');
  await shots(tv, '10-applied-tv');
  for (const observer of [owner, guest, display]) {
    assert.equal(observer.latest().outcome?.id, outcome.id);
    assert(!JSON.stringify(observer.received).includes('activeWeapons'));
    assert(!observer.latest().outcome?.participants);
  }
  const after = owner.latest().tokens.find(t => t.id === mira)!.health!.current;
  assert.equal(before - after, hit.applied);
  await update({ type: 'undo', id: outcome.id });
  await gm.getByTestId('creature-applied').waitFor({ state: 'detached' });
  assert.equal(owner.latest().tokens.find(t => t.id === mira)!.health!.current, before);
  const strike = { natural: hit.attack.natural, total: hit.attack.total, hit: hit.hit, critical: hit.critical,
    formula: hit.damage?.kind === 'digital' ? hit.damage.formula : undefined,
    damage: hit.amount, before, after, undone: true };
  // SRD 5.1 p. 307. The comma before the save must not disable the crossbow.
  const drow = await update({ ...monsterDetails('drow')!.mob, type: 'add', at: point(2, 1), hidden: false });
  assert(drow);
  await update({ type: 'turn', id: drow });
  await gm.locator('.details').getByText('Эльф-дроу', { exact: true }).first().waitFor();
  await gm.getByTestId('creature-attack').click();
  await gm.getByTestId('creature-weapon').selectOption('1');
  await gm.getByTestId('creature-target').selectOption(mira);
  await gm.getByText(/30\/120 фт/).first().waitFor();
  await shots(gm, '11-crossbow');
  await gm.getByTestId('creature-apply').click();
  await gm.getByTestId('creature-applied').waitFor();
  const crossbow = master.latest().outcome!;
  assert.equal(crossbow.actor, drow);
  assert.equal(crossbow.results[0]?.attack?.kind, 'digital');
  assert.match(crossbow.rider!, /Сл 13/);
  for (const observer of [owner, guest, display]) {
    assert(!JSON.stringify(observer.received).includes('отдельно проверьте яд'));
  }
  const report = { reports, tiles, strike, reconnect: true, ambient: true, darkvision: true, localLight: true, frames: clients.map(frame) };
  await writeFile(resolve(dest, 'vision.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report));
}, { secondSheet: true });
