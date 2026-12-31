import type { SavePreview, SaveRow } from '@vtt/shared/table/saves.ts';
import { settled, type Game } from './campaigns.ts';
import type { Desk, SaveAct } from './desk.ts';
import { assetsOf } from './fields.ts';
import { assetsIn, type LogRow } from './game-log.ts';
import { goBack, whoStays } from './go-back.ts';
import { currentScene, fromFormer, type Campaign } from './locations.ts';
import { aboutOf, fights } from './moments.ts';
import { answer, momentWord, savedRow, stepAt, wait, whyNoCopy } from './saves-api.ts';

/* Back to a save on the spot, docs/rework/saves.md. The present game becomes a save first, and until the last step is
 * written it is what the table plays: whatever fails on the way, nothing is lost. */

const gone = 'Этого сохранения уже нет';
const unsaved = 'Не удалось сохранить нынешнюю игру, поэтому возврат не начат. ';
const crowded = 'В той точке и сейчас вместе больше восьми героев. Уберите лишнего и повторите';
const restless = 'Игра всё ещё меняется, поэтому возврат не начат. Повторите';
const unwritten = 'Возврат не записался, игра осталась прежней. Проверьте место на диске';
const tries = 3;
type Refusal = { message: string };
/** In the journal: the curtain of the table itself, down before a return and up again when it fails. Not a command, so the GM is
 * not offered a way back to it: the map would stay closed for no reason. */
const ownCurtain = 'returning';

/** state: of the present version already. log: the last entry of the journal that belongs to it. entries: the journal of a copy.
 * missing: what the copy itself has not got. */
type Save = { row: SaveRow; state: Campaign; log: number; entries: LogRow[]; missing: Set<string> };
export async function openSave(desk: Desk, game: Game, id: string): Promise<Save | Refusal> {
  const points = game.points!;
  if (id.startsWith('s:')) {
    const step = stepAt(game, Number(id.slice(2)));
    if (!step) return { message: gone };
    const { row, snapshot, log } = step;
    return { row, state: fromFormer(JSON.parse(snapshot) as Campaign), log, entries: [], missing: new Set() };
  }
  await points.ready;
  const row = savedRow(desk, id);
  if (!row) return { message: gone };
  const read = await points.read(id);
  // The rules may have taken it away while it waited for its turn.
  if ('warning' in read) return { message: savedRow(desk, id) ? read.warning : gone };
  return { row, state: fromFormer(JSON.parse(read.snapshot) as Campaign), log: read.log, entries: read.entries, missing: new Set(read.missing.map(m => m.id)) };
}

/** «21:43, раунд 3», for the journal. */
export function saveWord({ row, state }: Save): string {
  const { round } = row.about ?? aboutOf(state);
  return momentWord(row.at) + (round === undefined ? '' : ', раунд ' + round);
}

/** What a return would change. Changes nothing itself. */
export async function previewReturn(desk: Desk, id: string): Promise<SavePreview | Refusal> {
  const game = desk.game(), save = await openSave(desk, game, id);
  if ('message' in save) return save;
  const { row, state } = save, now = desk.state(), has = assetsIn(game.db);
  const { moved, late } = whoStays(now, state), then = aboutOf(state), present = aboutOf(now);
  const at = (id: string) => moved[id] ?? id, staying = new Set(late.map(t => t.id)), saved = new Set(then.heroes.map(h => h.id));
  const known = new Set(state.scenes.flatMap(s => [s.id, s.name]));
  const missing = [...assetsOf(state)].filter(a => a.kind === 'map' && (id.startsWith('s:') || save.missing.has(a.id)) && !has(a));
  return {
    // A copy of a former build says nothing of itself in the list.
    row: { ...row, about: row.about ?? then }, now: present, fight: fights(currentScene(now)),
    heroes: [
      ...then.heroes.map(hero => ({ id: hero.id, name: hero.name, then: hero, now: present.heroes.find(h => at(h.id) === hero.id) })),
      ...present.heroes.filter(h => !saved.has(at(h.id))).map(hero => ({ id: hero.id, name: hero.name, now: hero, ...staying.has(hero.id) && { stays: true as const } })),
    ],
    // The run of a prepared scene is not a place the GM has made. In a campaign begun anew the same place has another id.
    scenes: now.scenes.filter(s => !known.has(s.id) && !known.has(s.name) && !s.template).map(s => s.name),
    missing: [...new Set(missing.map(a => a.label))],
  };
}

const lastRow = ({ db }: Game) => Number(db.prepare('SELECT max(id) AS id FROM journal').get()!.id);

/** Where the journal of the save ends in the one of this database. back 0: they are two different journals, and the former entries
 * can only be read. older: entries on the way to it that this database has not got. */
function placeIn({ db }: Game, { log, entries }: Save): { back: number; older?: LogRow[] } {
  const read = db.prepare('SELECT event FROM log WHERE id=?');
  const here = read.get(log), own = entries.find(e => e.id === log);
  // An action of this very database.
  if (!entries.length) return { back: here ? log : 0 };
  if (here || !own) return { back: here && here.event === own?.event ? log : 0 };
  const older: LogRow[] = [];
  for (const entry of entries) {
    if (entry.id > log) continue;
    const same = read.get(entry.id);
    if (!same) older.push(entry);
    else if (same.event !== entry.event) return { back: 0 };
  }
  return { back: log, older };
}

/** Everything that can refuse without touching the game: whoever plays sees nothing of it. The maps and pictures of the save are
 * brought into this database, where nothing shows them yet. All of it before «Перед возвратом» is made: a full folder makes room for
 * that one by the older ones, and this save may be one of them. */
async function ready(desk: Desk, game: Game, id: string): Promise<Save | Refusal> {
  const points = game.points!, save = await openSave(desk, game, id);
  if ('message' in save) return save;
  if (goBack(desk.state(), save.state, assetsIn(game.db), false) === 'full') return { message: crowded };
  if (!id.startsWith('s:')) {
    const { warning } = await points.run({ kind: 'assets', id, file: points.file });
    if (warning) return { message: warning };
  }
  return save;
}

/** A copy of the present game first, then the save over it. row: what the copy is made of. curtain: whether it was down before.
 * Returns when the return is on the disk, and nobody has seen it yet. */
async function goTo(desk: Desk, game: Game, save: Save, { row, curtain }: { row: number; curtain: boolean }) {
  const points = game.points!;
  async function keepNow(row: number): Promise<Refusal | undefined> {
    const { id, warning } = await points.mark('return', undefined, row);
    if (!id) return { message: unsaved + whyNoCopy(points, warning) };
  }
  let last = lastRow(game);
  const failed = await keepNow(row);
  if (failed) return failed;
  // Whoever has come in meanwhile with another phone is written down as well.
  for (let n = 0; lastRow(game) !== last; n++) {
    if (n === tries) return { message: restless };
    last = lastRow(game);
    const failed = await keepNow(last);
    if (failed) return failed;
  }
  // Asked once more: somebody can have come in since.
  const made = goBack(desk.state(), save.state, assetsIn(game.db), curtain);
  if (made === 'full') return { message: crowded };
  const { moved, renamed } = made, next = settled(made.next, game.maps), { back, older } = placeIn(game, save);
  game.save.run('return', next, { ...game.log.returned(next, { title: saveWord(save), back, renamed }), older });
  return { next, moved };
}

/** The table is alone here: nobody but this function and a player who comes in writes anything. */
async function returnTo(desk: Desk, id: string): Promise<Refusal | undefined> {
  const game = desk.game();
  function broken(error: unknown): Refusal {
    console.error(error);
    return { message: unwritten };
  }
  const save = await ready(desk, game, id).catch(broken);
  if ('message' in save) return save;
  // From here on the players see the curtain.
  const { curtain } = desk.state(), row = lastRow(game);
  function show(curtain: boolean | undefined) {
    const next = { ...desk.state(), curtain };
    game.save.run(ownCurtain, next);
    desk.change(game, next, false);
  }
  try {
    if (!curtain) show(true);
  } catch (error) {
    console.error(error);
    return { message: unsaved + 'Проверьте место на диске' };
  }
  const done = await goTo(desk, game, save, { row, curtain: !!curtain }).catch(broken);
  if ('next' in done) return void desk.change(game, done.next, false, done.moved);
  // Not written either: the GM sees the curtain and raises it.
  if (!curtain) try { show(curtain); } catch (error) { console.error(error); }
  return done;
}

/** Back to a save on the spot. */
export const saveReturn: SaveAct<'return'> = async (desk, { game, id }) => {
  if (desk.returning) return { message: wait };
  const refusal = await desk.alone(() => returnTo(desk, id));
  return refusal ?? answer(desk, game);
};
