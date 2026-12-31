// The three heroes of the mockups as files of the real sheet. The sources of the sheet lie beside this
// checkout. They are read with the SRD alone: the sheet inside the table knows nothing of other books,
// and a hero counted by a fuller catalogue would be another hero for the table.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';
import { heroProfile, type HeroProfile } from '@vtt/shared/table/profile.ts';

export type StandHero = {
  id: string; name: string;
  /** What the phone sends when it joins with this hero, see Session.tsx in the client. */
  profile: HeroProfile; character: string;
  file: { name: string; text: string };
  /** «Взять на игру» of an earlier build: the table admits a new player with it, too. */
  game: string;
};
type Hero = { id: string; name: string; slotsUsed: number[]; spells: { id: string; classId: string; prepared: boolean }[] };
/** Spells this hero has prepared besides the usual ones, with every slot unspent. */
export type Prepared = Readonly<Record<string, { classId: string; ids: readonly string[] }>>;
const slash = (path: string) => path.replaceAll('\\', '/');
const mockups = slash(resolve(import.meta.dirname, '../../docs/rework/mockups/battle-src/heroes.ts'));

/** The sheet of a neighbouring checkout, as a module of this program. srd: with the books of the table alone.
 * The client of the table finds it by the name it is packed under. */
export async function openSheet(srd: boolean, sheet = resolve(import.meta.dirname, '../../../dnd-sheet')) {
  if (!existsSync(join(sheet, 'src/table/host.ts'))) throw Error('Рядом нет репозитория dnd-sheet: ' + sheet);
  const temp = mkdtempSync(join(tmpdir(), 'vtt-heroes-')), book = slash(join(temp, 'data')), home = slash(join(sheet, 'src/data'));
  /** The generated part of the catalogue. */
  const generated = (path: string) => !srd ? undefined : path.startsWith(home + '/gen/') ? book + path.slice(home.length) : undefined;
  if (srd) execFileSync(process.execPath, [join(sheet, 'tools/build-data.mjs'), '--srd-only', book], { cwd: sheet, stdio: 'ignore' });
  const vite = await createServer({
    configFile: false, root: sheet, envDir: false, publicDir: false, logLevel: 'error', appType: 'custom', cacheDir: join(temp, 'cache'),
    resolve: { alias: { '@garizs/sheet-host': slash(join(sheet, 'src/table/host.ts')) } },
    server: { middlewareMode: true, hmr: false, ws: false, watch: null, fs: { strict: false } }, optimizeDeps: { noDiscovery: true, include: [] },
    ssr: { noExternal: [/^@garizs\//] },
    define: { 'import.meta.env.VITE_STANDALONE_SHEET': '"false"', __APP_BUILD__: '"stand"', __APP_BUILT_AT__: '""' },
    plugins: [{
      name: 'srd-heroes', enforce: 'pre',
      async resolveId(source, importer, options) {
        const from = importer && slash(importer);
        if (from === mockups && source === '../rules/character') return slash(join(sheet, 'src/rules/character.ts'));
        const found = await this.resolve(source, from?.startsWith(book + '/') ? home + from.slice(book.length) : importer, { ...options, skipSelf: true });
        return found && (generated(slash(found.id)) ?? found);
      },
    }],
  });
  return {
    load: <T>(path: string) => vite.ssrLoadModule(path) as Promise<T>,
    async close() {
      await vite.close();
      rmSync(temp, { recursive: true, force: true });
    },
  };
}

export async function sheetHeroes(sheet?: string, prepared: Prepared = {}): Promise<StandHero[]> {
  const { load, close } = await openSheet(true, sheet);
  try {
    const { heroes } = await load<{ heroes: Record<string, Hero> }>(mockups);
    const { writeHeroFile } = await load<{ writeHeroFile(hero: Hero): string }>('/src/table/heroFile.ts');
    const { exportFile } = await load<{ exportFile(text: string, name: string): Promise<void> }>('/src/state/download.ts');
    const { heroProfile: derive } = await load<{ heroProfile(hero: Hero, sheet: undefined, items: true): unknown }>('/src/table/profile.ts');
    const { campaignCharacter } = await load<{ campaignCharacter(hero: Hero): string }>('/src/table/transfer.ts');
    const { portable } = await load<{ portable(hero: Hero): object }>('/src/table/portable.ts');
    // The sheet hands the file over to the device. Here the device is this folder.
    const shared: File[] = [];
    Object.assign(navigator, { canShare: () => true, share: async ({ files }: { files: File[] }) => { shared.push(...files); } });
    const ready: StandHero[] = [];
    for (const drawn of Object.values(heroes)) {
      const { classId, ids } = prepared[drawn.id] ?? { ids: [] }, fresh = ids.filter(id => !drawn.spells.some(s => s.id === id));
      const hero = !classId ? drawn : { ...drawn, slotsUsed: drawn.slotsUsed.map(() => 0),
        spells: [...drawn.spells, ...fresh.map(id => ({ id, classId, prepared: true }))] };
      await exportFile(writeHeroFile(hero), hero.name + '.dnd.json');
      const file = shared.pop()!;
      const game = { kind: 'dnd-game', version: 1, transferId: 'stand-' + hero.id, exportedAt: Date.now(), ...portable(hero) };
      ready.push({ id: hero.id, name: hero.name, profile: heroProfile.parse(derive(hero, undefined, true)), character: campaignCharacter(hero),
        file: { name: file.name, text: await file.text() }, game: JSON.stringify(game) });
    }
    return ready;
  } finally {
    await close();
  }
}
