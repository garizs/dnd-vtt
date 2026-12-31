import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';

/* The form of the entry with a real sheet behind it: the numbers the player checks are the numbers of his sheet. */
const sheet = new URL('../../../../dnd-sheet/src/', import.meta.url).href;
const parts = ['state/store.ts', 'table/profile.ts', 'table/transfer.ts', 'table/heroTexts.ts', 'table/catalogWarnings.ts', 'state/heroFields.ts', 'rules/derive.ts', 'rules/character.ts'];
async function neighbour() {
  const host = Object.assign({}, ...await Promise.all(parts.map(path => import(/* @vite-ignore */ sheet + path)))), { useStore } = host;
  return { ...host,
    // The sheet has a React of its own, its hooks do not work under the one of the table.
    useStore: Object.assign((pick: any) => pick(useStore.getState()), useStore), useCurrent: () => null,
    // Only the window «Стол» is drawn here, open from the start.
    TableProvider: ({ value }: any) => <value.Session {...open} close={() => {}} showMap={() => {}} /> };
}
let open: { c: any; sheet: any };

afterEach(() => { vi.unstubAllGlobals(); vi.doUnmock('@garizs/sheet-host'); vi.doUnmock('../src/table/PlayerSignals.tsx'); });

/** What the page shows when the window is opened for this hero, one word of it between two lines. */
async function form() {
  const local = { getItem: () => null, setItem() {}, removeItem() {} };
  vi.stubGlobal('localStorage', local);
  vi.stubGlobal('window', { localStorage: local, addEventListener() {} });
  vi.stubGlobal('location', { pathname: '/sheet/', search: '', origin: 'http://t', host: 't', hostname: 't', href: 'http://t/' });
  vi.stubGlobal('history', { state: null, length: 1 });
  vi.resetModules();
  vi.doMock('@garizs/sheet-host', neighbour);
  vi.doMock('../src/table/PlayerSignals.tsx', () => ({ PlayerSignals: ({ children }: any) => children, FigureLegend: () => null, SignalSettings: () => null }));
  const host: any = await import('@garizs/sheet-host'), { SessionProvider } = await import('./Session.tsx');
  const html = (c: any, sheet?: any) => {
    open = { c, sheet };
    return renderToStaticMarkup(<SessionProvider>{null}</SessionProvider>);
  };
  const wizard = host.blankCharacter();
  Object.assign(wizard, { name: 'Мира', created: true, classes: [{ classId: 'wizard', subclassId: 'evocation', level: 5, hpRolls: [] }] });
  wizard.hp.current = 5;
  return { host, wizard, html, text: (c: any, sheet?: any) => html(c, sheet).replace(/<[^>]+>/g, '|') };
}

it.skipIf(!existsSync(fileURLToPath(sheet)))('shows the numbers of the sheet with its effects, while the table gets them without', async () => {
  const { host, wizard: plain, text } = await form();
  const cast = (id: string, remaining: number, cast: number) => ({ id, target: 'self', slot: 1, remaining, cast });
  const acting = { ...plain, vitals: { effects: [cast('shield-of-faith', 600, 1), cast('longstrider', 3600, 2)] } };
  const own = host.derive(plain), now = host.derive(acting), profile = host.heroProfile(acting);
  // Shield of Faith and Longstrider, pages in dnd-core/src/data/effects.ts.
  expect([now.ac.value - own.ac.value, now.speed.value - own.speed.value]).toEqual([2, 10]);
  expect([profile.ac, profile.speed]).toEqual([own.ac.value, own.speed.value]);

  for (const html of [text(acting), text(acting, now)]) {
    expect(html).toContain(`|КД ${now.ac.value}|`);
    expect(html).toContain(`|${now.speed.value} фт|`);
  }
  expect(text(plain)).toContain(`|КД ${own.ac.value}|`);
// The whole sheet is compiled for it: five seconds are not enough on a busy machine.
}, 20_000);

it.skipIf(!existsSync(fileURLToPath(sheet)))('keeps out a hero who lacks a book: the table would take him, and no phone could open him', async () => {
  const { wizard, html } = await form(), nowhere = { id: 'nowhere', classId: 'wizard', prepared: true };
  const thing = { uid: 'thing', baseId: 'nowhere', magicId: null, custom: null, qty: 1, equipped: false, attuned: false };
  for (const [change, whose] of [[{ spells: [nowhere] }, 'заклинаний'], [{ inventory: [thing] }, 'снаряжения']] as const)
    expect(html({ ...wizard, ...change })).toContain(`<p role="alert">В файле нет книг для ${whose} героя. Сохраните файл заново в личном листе.</p>`);
  expect(html(wizard)).not.toContain('нет книг');
}, 20_000);
